import { handleGameAction } from '../supabase/functions/game-action/index.ts';
import {
  protectedColumnsIn,
  sanitizeCreateGame,
  sanitizeLobby,
  sanitizeStats,
} from '../supabase/functions/_shared/gameActionPolicy.ts';

type Row = Record<string, unknown>;

function memoryClient(seed: {
  games: Row[];
  players: Row[];
  sessions: Row[];
  stats: Row[];
}) {
  const db = {
    games: seed.games,
    players: seed.players,
    player_sessions: seed.sessions,
    player_stats: seed.stats,
    votes: [] as Row[],
    powerup_cards: [] as Row[],
  };

  function table(name: keyof typeof db) {
    const rows = db[name];
    const filters: Array<(row: Row) => boolean> = [];
    const api = {
      select() { return api; },
      insert(row: Row | Row[]) {
        const list = Array.isArray(row) ? row : [row];
        rows.push(...list);
        return {
          select() {
            return {
              single: async () => ({ data: list[0], error: null }),
            };
          },
        };
      },
      update(patch: Row) {
        return {
          eq(column: string, value: unknown) {
            for (const row of rows) {
              if (row[column] === value) Object.assign(row, patch);
            }
            return Promise.resolve({ error: null });
          },
        };
      },
      upsert(row: Row) {
        const key = name === 'player_stats' ? 'wallet_address' : 'email';
        const existing = rows.find((item) => item[key] === row[key]);
        if (existing) Object.assign(existing, row);
        else rows.push({ ...row });
        return Promise.resolve({ error: null });
      },
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value);
        return api;
      },
      gt(column: string, value: unknown) {
        filters.push((row) => String(row[column] ?? '') > String(value));
        return api;
      },
      maybeSingle: async () => ({
        data: rows.find((row) => filters.every((fn) => fn(row))) ?? null,
        error: null,
      }),
      then(resolve: (value: { data: Row[]; error: null }) => unknown) {
        return Promise.resolve({
          data: rows.filter((row) => filters.every((fn) => fn(row))),
          error: null,
        }).then(resolve);
      },
    };
    return api;
  }

  return {
    db,
    from(name: string) {
      return table(name as keyof typeof db);
    },
    rpc: async () => ({ data: null, error: null }),
  };
}

function request(body: Record<string, unknown>, wallet: string) {
  return new Request('http://127.0.0.1/game-action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-privy-token': `e2e:${wallet}` },
    body: JSON.stringify({ wallet, ...body }),
  });
}

const HOST = 'HostWallet111111111111111111111111111';
const GUEST = 'GuestWallet11111111111111111111111111';
const OTHER = 'OtherWallet11111111111111111111111111';
const GAME = 'game-1';

function seeded(status = 'waiting') {
  return memoryClient({
    games: [{
      id: GAME,
      host_wallet: HOST,
      status,
      game_phase: status === 'playing' ? 'answering' : null,
      current_hot_seat_player: HOST,
      current_round: 0,
      match_id: 'match-1',
      scores: {},
      scored_rounds: [],
      player_credits: { [HOST]: 100 },
      powerup_state: { plays: [] },
    }],
    players: [
      { game_id: GAME, wallet_address: HOST, display_name: 'host' },
      { game_id: GAME, wallet_address: GUEST, display_name: 'guest' },
    ],
    sessions: [
      { game_id: GAME, wallet: HOST, token: 'host-session-token-xx', expires_at: '2099-01-01T00:00:00.000Z' },
      { game_id: GAME, wallet: GUEST, token: 'guest-session-token-x', expires_at: '2099-01-01T00:00:00.000Z' },
    ],
    stats: [{ wallet_address: OTHER, games_played: 4, display_name: 'other' }],
  });
}

function deps(client: ReturnType<typeof memoryClient>) {
  return {
    resolveWallet: async ({ token, wallet }: { token: string; wallet: string }) => {
      if (!token.startsWith('e2e:')) throw new Error('player login required');
      return { userId: token.slice(4), wallet };
    },
    createServiceClient: () => client as never,
  };
}

Deno.test('non-host update_game is rejected', async () => {
  const client = seeded('playing');
  const res = await handleGameAction(request({
    action: 'update_game',
    gameId: GAME,
    sessionToken: 'guest-session-token-x',
    updates: { host_wallet: GUEST, status: 'gameover' },
  }, GUEST), deps(client));
  if (res.status < 400) throw new Error('non-host update_game succeeded');
  if (client.db.games[0]?.host_wallet !== HOST) throw new Error('host wallet changed');
  if (client.db.games[0]?.status !== 'playing') throw new Error('status changed');
});

Deno.test('protected columns cannot be written through lobby or create', async () => {
  let lobbyFailed = false;
  try {
    sanitizeLobby({ status: 'gameover', scores: { x: 1 } });
  } catch {
    lobbyFailed = true;
  }
  if (!lobbyFailed) throw new Error('lobby accepted a protected column');
  if (!protectedColumnsIn({ host_wallet: GUEST, match_id: 'x', player_credits: {}, powerup_state: {} }).length) {
    throw new Error('protected columns were not detected');
  }
  const created = sanitizeCreateGame({
    room_code: '123456',
    host_wallet: GUEST,
    status: 'gameover',
    match_id: 'stolen',
    scores: { a: 1 },
  }, HOST);
  if (created.host_wallet !== HOST || created.status !== 'waiting' || created.match_id || created.scores) {
    throw new Error('create_game kept a protected column');
  }

  const client = seeded('playing');
  const res = await handleGameAction(request({
    action: 'set_lobby',
    gameId: GAME,
    sessionToken: 'host-session-token-xx',
    updates: { status: 'gameover', host_wallet: GUEST },
  }, HOST), deps(client));
  if (res.status < 400) throw new Error('protected lobby write succeeded');
  if (client.db.games[0]?.status !== 'playing') throw new Error('protected status write landed');
});

Deno.test('join during play and after gameover fails', async () => {
  for (const status of ['playing', 'gameover']) {
    const client = seeded(status);
    const res = await handleGameAction(request({
      action: 'join_player',
      gameId: GAME,
      name: 'intruder',
    }, OTHER), deps(client));
    if (res.status < 400) throw new Error(`join during ${status} succeeded`);
    if (client.db.players.some((player) => player.wallet_address === OTHER)) {
      throw new Error(`intruder seated during ${status}`);
    }
  }
});

Deno.test('stats wallet override cannot rewrite another wallet', async () => {
  const row = sanitizeStats(GUEST, 'guest', {
    wallet_address: OTHER,
    games_played: 99,
  });
  if (row.wallet_address !== GUEST) throw new Error('verified wallet was not last');

  const client = seeded();
  const res = await handleGameAction(request({
    action: 'upsert_stats',
    displayName: 'guest',
    stats: { wallet_address: OTHER, games_played: 99 },
  }, GUEST), deps(client));
  if (!res.ok) throw new Error('stats upsert failed');
  const victim = client.db.player_stats.find((item) => item.wallet_address === OTHER);
  const writer = client.db.player_stats.find((item) => item.wallet_address === GUEST);
  if (Number(victim?.games_played) !== 4) throw new Error('victim stats were overwritten');
  if (Number(writer?.games_played) !== 99) throw new Error('caller stats were not stored');
});
