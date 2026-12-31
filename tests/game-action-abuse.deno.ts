import { handleGameAction } from '../supabase/functions/game-action/index.ts';
import {
  protectedColumnsIn,
  sanitizeCreateGame,
  sanitizeQuestionText,
  sanitizeStake,
  sanitizeLobby,
  sanitizeStats,
  clientIp,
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
    predictions: [] as Row[],
    question_submissions: [] as Row[],
    waitlist: [] as Row[],
    action_rate_limits: [] as Row[],
  };
  let createLock = Promise.resolve();

  function table(name: keyof typeof db) {
    const rows = db[name];
    const filters: Array<(row: Row) => boolean> = [];
    const api = {
      select() { return api; },
      insert(row: Row | Row[]) {
        const list = Array.isArray(row) ? row : [row];
        if (name === 'games' && list.some((item) => rows.some((existing) => existing.room_code === item.room_code))) {
          return {
            select() {
              return {
                single: async () => ({ data: null, error: { message: 'duplicate room_code' } }),
              };
            },
          };
        }
        rows.push(...list.map((item) => ({ id: item.id ?? `${name}-${rows.length + 1}`, ...item })));
        return {
          select() {
            return {
              single: async () => ({ data: rows[rows.length - 1], error: null }),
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
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === 'take_rate_limit') {
        const bucket = String(args.p_bucket ?? '');
        const limit = Number(args.p_limit ?? 0);
        const existing = db.action_rate_limits.find((row) => row.bucket === bucket);
        if (!existing) {
          db.action_rate_limits.push({ bucket, hits: 1 });
          return { data: true, error: null };
        }
        existing.hits = Number(existing.hits ?? 0) + 1;
        return { data: Number(existing.hits) <= limit, error: null };
      }
      if (name === 'create_waiting_game') {
        const run = createLock.then(() => {
          const host = String(args.p_host ?? '');
          const game = (args.p_game ?? {}) as Row;
          const waiting = db.games.filter((row) => row.host_wallet === host && row.status === 'waiting');
          if (waiting.length >= 3) return { data: null, error: { message: 'too many waiting rooms' } };
          if (db.games.some((row) => row.room_code === game.room_code)) {
            return { data: null, error: { message: 'duplicate room_code' } };
          }
          const created = { id: `game-${db.games.length + 1}`, ...game, host_wallet: host, status: 'waiting' };
          db.games.push(created);
          return { data: created, error: null };
        });
        createLock = run.then(() => undefined, () => undefined);
        return run;
      }
      if (name === 'cast_stake_vote_server') {
        const game = db.games.find((row) => row.id === args.p_game_id);
        if (!game) return { data: null, error: { message: 'game missing' } };
        const wallet = String(args.p_wallet ?? '');
        const stake = Number(args.p_stake ?? 0);
        const credits = { ...((game.player_credits as Record<string, number>) ?? {}) };
        const available = credits[wallet] ?? 100;
        if (stake > available) return { data: null, error: { message: 'stake exceeds credits' } };
        if (stake > 0) credits[wallet] = available - stake;
        game.player_credits = credits;
        game.stake_votes = { ...((game.stake_votes as Row) ?? {}), [wallet]: { vote: args.p_vote, stake } };
        return { data: { player_credits: credits }, error: null };
      }
      return { data: null, error: null };
    },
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
    room_code: '123-456',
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

Deno.test('economy reopen mid-match does not reset credits or plays', async () => {
  const client = seeded('playing');
  client.db.games[0]!.player_credits = { [HOST]: 40, [GUEST]: 80 };
  client.db.games[0]!.powerup_state = {
    plays: [{ cardId: 'card-1' }],
    openedMatchId: 'match-1',
  };
  const again = await handleGameAction(request({
    action: 'open_match_economy',
    gameId: GAME,
    sessionToken: 'host-session-token-xx',
  }, HOST), deps(client));
  if (!again.ok) throw new Error('same-match economy reopen was not idempotent');
  const credits = client.db.games[0]!.player_credits as Record<string, number>;
  const plays = (client.db.games[0]!.powerup_state as { plays?: unknown[] }).plays ?? [];
  if (credits[HOST] !== 40 || plays.length !== 1) throw new Error('economy reopen reset the match');

  const fresh = seeded('playing');
  fresh.db.games[0]!.current_round = 2;
  fresh.db.games[0]!.powerup_state = { plays: [{ cardId: 'card-2' }] };
  const blocked = await handleGameAction(request({
    action: 'open_match_economy',
    gameId: GAME,
    sessionToken: 'host-session-token-xx',
  }, HOST), deps(fresh));
  if (blocked.status !== 409) throw new Error('mid-match economy open was allowed');
});

Deno.test('out-of-range stakes and predictions fail', async () => {
  const client = seeded('playing');
  client.db.games[0]!.game_phase = 'storyteller-voting';
  const stake = await handleGameAction(request({
    action: 'cast_stake_vote',
    gameId: GAME,
    sessionToken: 'guest-session-token-x',
    vote: 'transparent',
    stake: 1000,
  }, GUEST), deps(client));
  if (stake.status < 400) throw new Error('out-of-range stake succeeded');

  const prediction = await handleGameAction(request({
    action: 'place_prediction',
    gameId: GAME,
    sessionToken: 'guest-session-token-x',
    predictedWinner: HOST,
    amountLamports: 1.5,
  }, GUEST), deps(client));
  if (prediction.status < 400) throw new Error('non-integer prediction succeeded');
  if (client.db.predictions.length) throw new Error('bad prediction was stored');
});

Deno.test('wrong-phase actions fail', async () => {
  const client = seeded('playing');
  const pick = await handleGameAction(request({
    action: 'host_pick_question',
    gameId: GAME,
    sessionToken: 'host-session-token-xx',
    questionIndex: 1,
    questionText: '  a picked question  ',
  }, HOST), deps(client));
  if (pick.status < 400) throw new Error('host pick succeeded outside pick phase');

  const submit = await handleGameAction(request({
    action: 'submit_question',
    gameId: GAME,
    sessionToken: 'guest-session-token-x',
    questionText: '   ',
  }, GUEST), deps(client));
  if (submit.status < 400) throw new Error('blank question submit succeeded');

  const finished = seeded('gameover');
  const prediction = await handleGameAction(request({
    action: 'place_prediction',
    gameId: GAME,
    sessionToken: 'guest-session-token-x',
    predictedWinner: HOST,
    amountLamports: 1000,
  }, GUEST), deps(finished));
  if (prediction.status < 400) throw new Error('prediction after gameover succeeded');
});

Deno.test('client room_code is ignored and waiting rooms are capped', async () => {
  const client = memoryClient({ games: [], players: [], sessions: [], stats: [] });
  const created = await handleGameAction(request({
    action: 'create_game',
    game: { room_code: '111-111', room_name: 'Room', question_mode: 'classic' },
  }, HOST), deps(client));
  if (!created.ok) throw new Error('create_game failed');
  const row = await created.json() as { room_code?: string };
  if (!row.room_code || row.room_code === '111-111') throw new Error('client room_code was kept');

  for (let i = 0; i < 2; i++) {
    const next = await handleGameAction(request({
      action: 'create_game',
      game: { room_name: `Room ${i}`, question_mode: 'classic' },
    }, HOST), deps(client));
    if (!next.ok) throw new Error('waiting room under the cap failed');
  }
  const capped = await handleGameAction(request({
    action: 'create_game',
    game: { room_name: 'Room 4', question_mode: 'classic' },
  }, HOST), deps(client));
  if (capped.status !== 409) throw new Error('waiting room cap was not enforced');
});

Deno.test('stake rejects non-integers and amounts above credits', async () => {
  for (const stake of [1.5, '50', '']) {
    let failed = false;
    try { sanitizeStake(stake); } catch { failed = true; }
    if (!failed) throw new Error(`stake ${JSON.stringify(stake)} was accepted`);
  }
  const client = seeded('playing');
  client.db.games[0]!.game_phase = 'storyteller-voting';
  client.db.games[0]!.player_credits = { [GUEST]: 4 };
  const over = await handleGameAction(request({
    action: 'cast_stake_vote',
    gameId: GAME,
    sessionToken: 'guest-session-token-x',
    vote: 'transparent',
    stake: 5,
  }, GUEST), deps(client));
  if (over.status < 400) throw new Error('stake above credits succeeded');
  if ((client.db.games[0]!.player_credits as Record<string, number>)[GUEST] !== 4) {
    throw new Error('rejected stake still debited credits');
  }
});

Deno.test('zero-width question text is rejected', async () => {
  let failed = false;
  try { sanitizeQuestionText('\u200B\u200C'); } catch { failed = true; }
  if (!failed) throw new Error('zero-width question was accepted');
  const client = seeded('playing');
  client.db.games[0]!.game_phase = 'submitting-questions';
  const res = await handleGameAction(request({
    action: 'submit_question',
    gameId: GAME,
    sessionToken: 'guest-session-token-x',
    questionText: '\u200B',
  }, GUEST), deps(client));
  if (res.status < 400) throw new Error('zero-width submit succeeded');
});

Deno.test('concurrent creates cannot exceed the waiting room cap', async () => {
  const client = memoryClient({ games: [], players: [], sessions: [], stats: [] });
  const results = await Promise.all(Array.from({ length: 5 }, (_, i) => handleGameAction(request({
    action: 'create_game',
    game: { room_name: `Race ${i}`, question_mode: 'classic' },
  }, HOST), deps(client))));
  const created = results.filter((res) => res.ok).length;
  const waiting = client.db.games.filter((game) => game.status === 'waiting').length;
  if (created !== 3 || waiting !== 3) throw new Error(`concurrent creates made ${waiting} waiting rooms`);
});

function ipRequest(headers: Record<string, string>) {
  return new Request('http://127.0.0.1/game-action', { headers });
}

Deno.test('clientIp prefers edge headers and the rightmost forwarded hop', () => {
  if (clientIp(ipRequest({
    'cf-connecting-ip': '198.51.100.10',
    'x-real-ip': '198.51.100.11',
    'x-forwarded-for': '203.0.113.1, 192.0.2.8',
  })) !== '198.51.100.10') {
    throw new Error('cf-connecting-ip was not preferred');
  }
  if (clientIp(ipRequest({
    'x-real-ip': '198.51.100.11',
    'x-forwarded-for': '203.0.113.1, 192.0.2.8',
  })) !== '198.51.100.11') {
    throw new Error('x-real-ip was not preferred');
  }
  if (clientIp(ipRequest({
    'x-forwarded-for': '203.0.113.1, 192.0.2.8',
  })) !== '192.0.2.8') {
    throw new Error('leftmost forwarded hop was trusted');
  }
  if (clientIp(ipRequest({})) !== 'unknown') {
    throw new Error('missing client IP was not unknown');
  }
});

Deno.test('create and waitlist rate limits trip', async () => {
  const client = memoryClient({ games: [], players: [], sessions: [], stats: [] });
  let lastCreate = 0;
  for (let i = 0; i < 6; i++) {
    const res = await handleGameAction(request({
      action: 'create_game',
      game: { room_name: `Rate ${i}`, question_mode: 'classic' },
    }, OTHER), deps(client));
    lastCreate = res.status;
    for (const game of client.db.games) game.status = 'cancelled';
    if (i < 5 && !res.ok) throw new Error('create failed before the rate limit');
  }
  if (lastCreate !== 429) throw new Error('create rate limit did not trip');

  let lastWaitlist = 0;
  for (let i = 0; i < 6; i++) {
    const res = await handleGameAction(new Request('http://127.0.0.1/game-action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.9' },
      body: JSON.stringify({ action: 'waitlist_join', email: i === 5 ? 'rate+alias@example.com' : 'rate@example.com' }),
    }), deps(client));
    lastWaitlist = res.status;
    if (!res.ok) throw new Error('waitlist rate limit locked the signup out');
  }
  if (lastWaitlist !== 200) throw new Error('repeat waitlist signup was not a silent success');
  if (client.db.waitlist.length !== 1) throw new Error('waitlist stored an alias or a rate-limited repeat');

  const rotated = memoryClient({ games: [], players: [], sessions: [], stats: [] });
  for (let i = 0; i < 6; i++) {
    const res = await handleGameAction(new Request('http://127.0.0.1/game-action', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'cf-connecting-ip': '198.51.100.20',
        'x-forwarded-for': `203.0.113.${i}, 192.0.2.8`,
      },
      body: JSON.stringify({ action: 'waitlist_join', email: 'rotate@example.com' }),
    }), deps(rotated));
    if (!res.ok) throw new Error('rotated waitlist signup failed');
  }
  const buckets = rotated.db.action_rate_limits.filter((row) => String(row.bucket).startsWith('waitlist:'));
  if (buckets.length !== 1 || Number(buckets[0]?.hits) !== 6) {
    throw new Error('waitlist rate limit followed a spoofed forwarded hop');
  }
});
