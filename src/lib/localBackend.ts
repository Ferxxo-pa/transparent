// In-browser stand-in for the Supabase client the game already calls.
// Same query shape (from/insert/select/update/upsert/delete/eq/order/single/rpc
// + realtime channels). Swap back to hosted Supabase by setting VITE_SUPABASE_URL
// and VITE_DEMO_MODE=off — no call-site changes.
//
// State lives in localStorage and echoes across tabs via BroadcastChannel,
// which is enough for a same-machine demo (two windows, one room).

import { DEMO_BOTS, DEMO_HOST_BOT, DEMO_ROOM_CODE } from './demoMode';

type Row = Record<string, any>;

interface Database {
  games: Row[];
  players: Row[];
  votes: Row[];
  question_submissions: Row[];
  predictions: Row[];
  player_stats: Row[];
  waitlist: Row[];
}

const STORAGE_KEY = 'transparent_local_db_v1';
const CHANNEL_NAME = 'transparent-local-db';

const EMPTY = (): Database => ({
  games: [],
  players: [],
  votes: [],
  question_submissions: [],
  predictions: [],
  player_stats: [],
  waitlist: [],
});

function seed(db: Database): Database {
  if (db.games.some((g) => g.room_code === DEMO_ROOM_CODE)) return db;
  const now = new Date().toISOString();
  const gameId = 'demo-friday-table';
  db.games.push({
    id: gameId,
    room_code: DEMO_ROOM_CODE,
    room_name: 'Friday table',
    host_wallet: DEMO_HOST_BOT.id,
    buy_in_lamports: 0,
    status: 'waiting',
    current_question_index: 0,
    current_hot_seat_player: null,
    question_mode: 'classic',
    custom_questions: null,
    game_phase: null,
    current_round: 0,
    payout_mode: 'split-pot',
    num_questions: 3,
    current_pot: 0,
    created_at: now,
  });
  [DEMO_HOST_BOT, ...DEMO_BOTS].forEach((seat, i) => {
    db.players.push({
      id: `demo-seat-${seat.name.replace(/\s/g, '-')}`,
      game_id: gameId,
      wallet_address: seat.id,
      display_name: seat.name,
      has_paid: true,
      is_ready: true,
      joined_at: new Date(Date.now() - (3 - i) * 60_000).toISOString(),
    });
  });
  db.player_stats.push(
    {
      wallet_address: DEMO_BOTS[0].id,
      display_name: 'mira',
      games_played: 4,
      sol_won: 0.42,
      sol_lost: 0.1,
      total_transparent_votes: 9,
      total_fake_votes: 3,
      updated_at: now,
    },
    {
      wallet_address: DEMO_BOTS[1].id,
      display_name: 'leo',
      games_played: 4,
      sol_won: 0.15,
      sol_lost: 0.37,
      total_transparent_votes: 5,
      total_fake_votes: 8,
      updated_at: now,
    },
  );
  return db;
}

function load(): Database {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Database) : EMPTY();
    for (const key of Object.keys(EMPTY()) as (keyof Database)[]) {
      if (!Array.isArray(parsed[key])) parsed[key] = [];
    }
    return seed(parsed);
  } catch {
    return seed(EMPTY());
  }
}

type PgHandler = (payload: { new: Row; old: Row | null; eventType: string }) => void;
type BroadcastHandler = (msg: { payload: unknown }) => void;

interface PgListener {
  table: string;
  event: string;
  filter: { col: string; val: string } | null;
  cb: PgHandler;
}

class LocalChannel {
  name: string;
  pg: PgListener[] = [];
  broadcasts: { event: string; cb: BroadcastHandler }[] = [];

  constructor(name: string) {
    this.name = name;
  }

  on(kind: string, filter: Record<string, unknown>, cb: (...args: any[]) => void) {
    if (kind === 'postgres_changes') {
      const raw = typeof filter.filter === 'string' ? filter.filter : '';
      const splitAt = raw.indexOf('=eq.');
      const parsed =
        splitAt > 0
          ? { col: raw.slice(0, splitAt), val: raw.slice(splitAt + 4) }
          : null;
      this.pg.push({
        table: String(filter.table ?? ''),
        event: String(filter.event ?? '*'),
        filter: parsed,
        cb: cb as PgHandler,
      });
    } else if (kind === 'broadcast') {
      this.broadcasts.push({ event: String(filter.event ?? ''), cb: cb as BroadcastHandler });
    }
    return this;
  }

  subscribe(cb?: (status: string) => void) {
    cb?.('SUBSCRIBED');
    return this;
  }

  send(msg: { type?: string; event?: string; payload?: unknown }) {
    const event = msg.event ?? '';
    const payload = msg.payload;
    for (const ch of channels) {
      if (ch.name !== this.name) continue;
      for (const listener of ch.broadcasts) {
        if (listener.event === event) listener.cb({ payload });
      }
    }
    bus?.postMessage({ clientId, kind: 'broadcast', name: this.name, event, payload });
    return this;
  }

  dispatchPg(table: string, eventType: string, row: Row, old: Row | null) {
    for (const listener of this.pg) {
      if (listener.table !== table) continue;
      if (listener.event !== '*' && listener.event !== eventType) continue;
      if (listener.filter) {
        const probe = row?.[listener.filter.col] ?? old?.[listener.filter.col];
        if (String(probe) !== listener.filter.val) continue;
      }
      listener.cb({ new: row, old, eventType });
    }
  }
}

const channels = new Set<LocalChannel>();
const clientId = Math.random().toString(36).slice(2);
let db = typeof localStorage === 'undefined' ? seed(EMPTY()) : load();
let bus: BroadcastChannel | null = null;

function persist(change?: { table: string; eventType: string; row: Row; old: Row | null }) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    /* private mode / quota — keep the in-memory copy */
  }
  if (change) {
    for (const ch of channels) ch.dispatchPg(change.table, change.eventType, change.row, change.old);
    bus?.postMessage({ clientId, kind: 'change', db, change });
  }
}

if (typeof BroadcastChannel !== 'undefined') {
  bus = new BroadcastChannel(CHANNEL_NAME);
  bus.onmessage = (ev) => {
    const data = ev.data;
    if (!data || data.clientId === clientId) return;
    if (data.db) {
      db = data.db;
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(db)); } catch { /* ignore */ }
    }
    if (data.kind === 'change' && data.change) {
      const c = data.change;
      for (const ch of channels) ch.dispatchPg(c.table, c.eventType, c.row, c.old);
    } else if (data.kind === 'broadcast') {
      for (const ch of channels) {
        if (ch.name !== data.name) continue;
        for (const listener of ch.broadcasts) {
          if (listener.event === data.event) listener.cb({ payload: data.payload });
        }
      }
    }
  };
}

// Write the seed the first time so a second tab sees Friday table.
persist();

function err(message: string, code: string) {
  return { message, code, details: null, hint: null };
}

function matchAll(row: Row, filters: { col: string; val: unknown }[]) {
  return filters.every((f) => row[f.col] === f.val);
}

const UNIQUES: Record<string, string[][]> = {
  games: [['room_code']],
  players: [['game_id', 'wallet_address']],
  votes: [['game_id', 'round', 'voter_wallet']],
  question_submissions: [['game_id', 'round', 'submitter_wallet']],
  player_stats: [['wallet_address']],
  waitlist: [['email']],
};

function conflicts(table: string, row: Row, ignoreId?: string): boolean {
  const keys = UNIQUES[table] ?? [];
  const rows = (db as any)[table] as Row[];
  return keys.some((cols) => {
    if (cols.some((c) => row[c] === undefined)) return false;
    return rows.some(
      (existing) => existing.id !== ignoreId && cols.every((c) => existing[c] === row[c]),
    );
  });
}

class LocalQuery implements PromiseLike<{ data: any; error: any }> {
  private op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select';
  private payload: Row | null = null;
  private filters: { col: string; val: unknown }[] = [];
  private ordering: { col: string; ascending: boolean } | null = null;
  private wantSingle = false;
  private upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } = {};

  constructor(private table: keyof Database) {}

  select() { return this; }
  insert(row: Row) { this.op = 'insert'; this.payload = row; return this; }
  update(patch: Row) { this.op = 'update'; this.payload = patch; return this; }
  delete() { this.op = 'delete'; return this; }
  upsert(row: Row, opts?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.op = 'upsert';
    this.payload = row;
    this.upsertOpts = opts ?? {};
    return this;
  }
  eq(col: string, val: unknown) { this.filters.push({ col, val }); return this; }
  order(col: string, opts?: { ascending?: boolean }) {
    this.ordering = { col, ascending: opts?.ascending !== false };
    return this;
  }
  single() { this.wantSingle = true; return this; }

  then<TResult1 = { data: any; error: any }, TResult2 = never>(
    onfulfilled?: ((value: { data: any; error: any }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.run().then(onfulfilled, onrejected);
  }

  private run(): Promise<{ data: any; error: any }> {
    try {
      return Promise.resolve(this.exec());
    } catch (e: any) {
      return Promise.resolve({ data: null, error: err(e?.message ?? 'local backend error', 'LOCAL') });
    }
  }

  private exec(): { data: any; error: any } {
    const table = this.table;
    const rows = db[table];

    if (this.op === 'select') {
      let found = rows.filter((r) => matchAll(r, this.filters));
      if (this.ordering) {
        const { col, ascending } = this.ordering;
        found = [...found].sort((a, b) => {
          if (a[col] < b[col]) return ascending ? -1 : 1;
          if (a[col] > b[col]) return ascending ? 1 : -1;
          return 0;
        });
      }
      if (this.wantSingle) {
        if (found.length !== 1) {
          return { data: null, error: err('No rows', 'PGRST116') };
        }
        return { data: { ...found[0] }, error: null };
      }
      return { data: found.map((r) => ({ ...r })), error: null };
    }

    if (this.op === 'insert') {
      const row: Row = {
        id: crypto.randomUUID(),
        created_at: new Date().toISOString(),
        ...(table === 'players' ? { is_ready: false, has_paid: false, display_name: 'Anon' } : {}),
        ...(table === 'votes' ? {} : {}),
        ...(table === 'question_submissions' ? { votes: 0 } : {}),
        ...(table === 'predictions' ? { settled: false } : {}),
        ...(table === 'games'
          ? { status: 'waiting', current_question_index: 0, current_round: 0, room_name: 'Game Room' }
          : {}),
        ...this.payload,
      };
      if (conflicts(table, row)) {
        return { data: null, error: err('duplicate key', '23505') };
      }
      rows.push(row);
      persist({ table, eventType: 'INSERT', row, old: null });
      return { data: this.wantSingle ? { ...row } : [{ ...row }], error: null };
    }

    if (this.op === 'update') {
      const hits = rows.filter((r) => matchAll(r, this.filters));
      for (const row of hits) {
        const old = { ...row };
        Object.assign(row, this.payload);
        persist({ table, eventType: 'UPDATE', row: { ...row }, old });
      }
      return { data: null, error: null };
    }

    if (this.op === 'delete') {
      const keep: Row[] = [];
      for (const row of rows) {
        if (matchAll(row, this.filters)) {
          persist({ table, eventType: 'DELETE', row, old: row });
        } else {
          keep.push(row);
        }
      }
      db[table] = keep as any;
      return { data: null, error: null };
    }

    // upsert
    const conflictCols = (this.upsertOpts.onConflict ?? 'id').split(',').map((s) => s.trim());
    const payload = { ...(this.payload ?? {}) };
    const existing = rows.find((r) => conflictCols.every((c) => r[c] === payload[c]));
    if (existing) {
      if (!this.upsertOpts.ignoreDuplicates) {
        const old = { ...existing };
        Object.assign(existing, payload);
        persist({ table, eventType: 'UPDATE', row: { ...existing }, old });
      }
      const data = this.wantSingle ? { ...existing } : [{ ...existing }];
      return { data, error: null };
    }
    const row: Row = {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      ...payload,
    };
    rows.push(row);
    persist({ table, eventType: 'INSERT', row, old: null });
    return { data: this.wantSingle ? { ...row } : [{ ...row }], error: null };
  }
}

function runRpc(fn: string, args: Record<string, unknown>) {
  if (fn === 'increment_question_votes') {
    const id = args.question_id;
    const row = db.question_submissions.find((q) => q.id === id);
    if (!row) return { data: null, error: err('question not found', 'PGRST116') };
    const old = { ...row };
    row.votes = (row.votes ?? 0) + 1;
    persist({ table: 'question_submissions', eventType: 'UPDATE', row: { ...row }, old });
    return { data: null, error: null };
  }
  return { data: null, error: err(`Unknown local rpc: ${fn}`, 'PGRST202') };
}

export function createLocalSupabase() {
  return {
    from(table: keyof Database) {
      return new LocalQuery(table);
    },
    rpc(fn: string, args: Record<string, unknown> = {}) {
      const result = runRpc(fn, args);
      return Promise.resolve(result);
    },
    channel(name: string) {
      const ch = new LocalChannel(name);
      channels.add(ch);
      return ch;
    },
    removeChannel(ch: LocalChannel) {
      channels.delete(ch);
      return Promise.resolve('ok');
    },
  };
}
