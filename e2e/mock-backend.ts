/**
 * In-memory Supabase-compatible backend for local multiplayer E2E.
 * Serves PostgREST-ish REST, RPCs, claim-card, and a no-op realtime socket.
 */
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import {
  diversifyKey,
  hexToBytes,
  mintSun,
  verifySun,
} from '../supabase/functions/_shared/ntag424.ts';
import { decideNtagTap, MAX_CARDS_PER_USER, STARTER_CREDITS } from '../supabase/functions/_shared/cards.ts';
import { applyLiarScore, applyStorytellerScore, canCastLiarVote, canIssuePlayerSession, pickLiarWallet } from '../src/lib/gameDesign.ts';
import { Keypair } from '@solana/web3.js';
import { buildCoreEscrowTransaction } from '../tests/coreEscrowBuild.ts';
import { drawRecipient } from '../supabase/functions/_shared/circulation.ts';

const PORT = Number(process.env.E2E_BACKEND_PORT || 54321);
const META_KEY = new Uint8Array(16);
const MASTER_1 = new Uint8Array(16);

type Row = Record<string, unknown>;

const db = {
  games: [] as Row[],
  players: [] as Row[],
  votes: [] as Row[],
  question_submissions: [] as Row[],
  question_votes: [] as Row[],
  predictions: [] as Row[],
  player_stats: [] as Row[],
  cards: [] as Row[],
  credits_ledger: [] as Row[],
  storyteller_secrets: [] as Row[],
  liar_secrets: [] as Row[],
  liar_votes: [] as Row[],
  player_sessions: [] as Row[],
  powerup_cards: [] as Row[],
  powerup_plays: [] as Row[],
  powerup_receipts: [] as Row[],
  powerup_history: [] as Row[],
  powerup_draws: [] as Row[],
  card_join_requests: [] as Row[],
  name_consent: [] as Row[],
  card_claim_rate: new Map<string, number>(),
};

function provisionHands(game: Row) {
  const players = db.players.filter((p) => p.game_id === game.id);
  for (const player of players) {
    const wallet = String(player.wallet_address);
    if (db.powerup_cards.some((card) => card.owner_wallet === wallet && !card.game_key)) continue;
    claimCustody(wallet);
  }
}

function cors(res: http.ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'content-range, prefer');
}

function json(res: http.ServerResponse, status: number, body: unknown) {
  cors(res);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function parseFilters(url: URL): Record<string, string> {
  const filters: Record<string, string> = {};
  for (const [key, value] of url.searchParams.entries()) {
    if (key === 'select' || key === 'order' || key === 'limit') continue;
    const match = value.match(/^eq\.(.*)$/);
    if (match) filters[key] = decodeURIComponent(match[1]!);
    const isNull = value === 'is.null';
    if (isNull) filters[key] = '__null__';
  }
  return filters;
}

function matches(row: Row, filters: Record<string, string>): boolean {
  return Object.entries(filters).every(([key, value]) => {
    if (value === '__null__') return row[key] == null;
    return String(row[key] ?? '') === value;
  });
}

function tableOf(name: string): Row[] | null {
  if (name in db && Array.isArray((db as Record<string, unknown>)[name])) {
    return (db as Record<string, Row[]>)[name]!;
  }
  return null;
}

function applyOrder(rows: Row[], url: URL): Row[] {
  const order = url.searchParams.get('order');
  if (!order) return rows;
  const [col, dir] = order.split('.');
  const copy = [...rows];
  copy.sort((a, b) => String(a[col!] ?? '').localeCompare(String(b[col!] ?? '')));
  if (dir === 'desc') copy.reverse();
  return copy;
}

async function readBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  if (!chunks.length) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(raw); } catch { return {}; }
}

function seedCustody() {
  if (db.powerup_cards.some((card) => card.edition === 'e2e-custody' || card.edition === 'e2e')) return;
  for (let copy = 1; copy <= 3; copy += 1) {
    for (const kind of ['reverse', 'double', 'crack']) {
      const asset = Keypair.generate().publicKey.toBase58();
      db.powerup_cards.push({
        id: `custody-${kind}-${copy}`,
        serial: `c-${kind}-${copy}`,
        kind,
        owner_wallet: 'unclaimed',
        mint_address: asset,
        asset_id: asset,
        escrow_wallet: Keypair.generate().publicKey.toBase58(),
        games_played: 0,
        tables_played: 0,
        uses: 0,
        game_key: false,
        edition: 'e2e-custody',
        chain_status: 'minted',
        nfc_serial: `04${kind === 'reverse' ? 'AA' : kind === 'double' ? 'BB' : 'CC'}0000000${copy}`,
      });
    }
  }
}

function initializeNextRound(game: Row, nextRound: number, nextPlayer: string) {
  let bag = Array.isArray(game.ffa_bag) ? [...(game.ffa_bag as string[])] : [];
  let mode = String(game.question_mode ?? 'classic');
  if (mode === 'free-for-all') {
    if (!bag.length) bag = ['classic', 'exposer', 'storyteller', 'liar'].sort(() => Math.random() - 0.5);
    mode = bag.shift() ?? 'classic';
  }
  game.current_round = nextRound;
  game.current_hot_seat_player = nextPlayer;
  game.current_round_mode = mode;
  game.ffa_bag = bag;
  game.pot_raise = { bounty: 0, raises: 0, escrow: {}, status: 'open' };
  game.hot_seat_history = { ...((game.hot_seat_history as Record<string, string>) ?? {}), [String(nextRound)]: nextPlayer };
  if (mode === 'liar') {
    const seated = db.players.filter((p) => p.game_id === game.id).map((p) => String(p.wallet_address));
    const prev = db.liar_secrets.find((s) => s.game_id === game.id && s.round === nextRound - 1);
    const liar = pickLiarWallet(seated, (prev?.liar_wallet as string | undefined) ?? null);
    const existing = db.liar_secrets.find((s) => s.game_id === game.id && s.round === nextRound);
    if (existing) existing.liar_wallet = liar;
    else db.liar_secrets.push({ game_id: game.id, round: nextRound, liar_wallet: liar });
    game.game_phase = 'liar-discuss';
    game.current_question_text = 'What is a small habit you hope nobody notices?';
    game.phase_deadline_at = new Date(Date.now() + 12_000).toISOString();
    game.liar_wallet = null;
  } else if (mode === 'storyteller') {
    game.game_phase = 'storyteller-prep';
    game.current_question_text = 'Tell us about the most embarrassing thing that happened to you in public.';
    game.storyteller_prompt = game.current_question_text;
    game.phase_deadline_at = new Date(Date.now() + 4_000).toISOString();
  } else if (mode === 'exposer') {
    game.game_phase = 'submitting-questions';
    game.current_question_text = '';
    game.phase_deadline_at = new Date(Date.now() + 6_000).toISOString();
  } else {
    game.game_phase = 'answering';
    game.current_round_mode = 'classic';
    game.phase_deadline_at = null;
  }
}

function claimCustody(wallet: string) {
  seedCustody();
  if (db.powerup_cards.some((card) => card.owner_wallet === wallet && card.edition === 'e2e')) return;
  for (const kind of ['reverse', 'double', 'crack']) {
    const card = db.powerup_cards.find((row) => row.edition === 'e2e-custody' && row.kind === kind && row.owner_wallet === 'unclaimed');
    if (!card) continue;
    card.owner_wallet = wallet;
    card.edition = 'e2e';
  }
}

function seedCard() {
  if (db.cards.length) return;
  db.cards.push({
    id: 'ntag-e2e-1',
    serial: 'P4241',
    role: 'player',
    claimed_at: null,
    claimed_by: null,
    card_type: 'ntag424',
    uid_hex: '04DE5F1EACC040',
    last_counter: 0,
    key_version: 1,
    status: 'unclaimed',
  });
}

function applyNtagTap(uidHex: string, counter: number, userId: string | null) {
  const card = db.cards.find((c) => c.uid_hex === uidHex && c.card_type === 'ntag424');
  const claimedCount = userId ? db.cards.filter((c) => c.claimed_by === userId).length : 0;
  const decision = decideNtagTap({
    found: Boolean(card),
    status: card?.status as 'unclaimed' | 'claimed' | 'blocked' | undefined,
    lastCounter: Number(card?.last_counter ?? 0),
    claimedBy: (card?.claimed_by as string | null) ?? null,
    claimedCount,
  }, counter, userId);
  if (!card || decision.result === 'unknown' || decision.result === 'blocked' || decision.result === 'stale' || decision.result === 'cap') {
    return { result: decision.result, card_id: card?.id ?? null, serial: card?.serial ?? null, role: card?.role ?? null, granted: 0 };
  }
  card.last_counter = counter;
  card.last_tap_at = new Date().toISOString();
  if (decision.result === 'claimed' && userId) {
    card.claimed_by = userId;
    card.claimed_at = new Date().toISOString();
    card.status = 'claimed';
    let granted = 0;
    if (card.role === 'player') {
      granted = STARTER_CREDITS;
      const key = `card_claim:${card.id}`;
      if (!db.credits_ledger.some((r) => r.idempotency_key === key)) {
        db.credits_ledger.push({ user_id: userId, delta: granted, reason: 'card_claim', card_id: card.id, idempotency_key: key });
      }
    }
    return { result: 'claimed', card_id: card.id, serial: card.serial, role: card.role, granted };
  }
  return { result: decision.result, card_id: card.id, serial: card.serial, role: card.role, granted: 0 };
}

function captureRpc(name: string, body: Row): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve) => {
    const stub = {
      statusCode: 200,
      setHeader() {},
      writeHead(status: number) { stub.statusCode = status; },
      end(payload?: string) {
        resolve({ status: stub.statusCode, body: payload ? JSON.parse(payload) : null });
      },
    };
    void handleRpc(name, body, stub as unknown as http.ServerResponse);
  });
}

async function handleRpc(name: string, body: Row, res: http.ServerResponse) {
  if (name === 'offer_pot') {
    const game = db.games.find((g) => g.id === body.p_game_id);
    if (!game) return json(res, 404, { message: 'game missing' });
    if (body.p_match_id && game.match_id !== body.p_match_id) return json(res, 400, { message: 'stale match' });
    if (body.p_round != null && Number(game.current_round) !== Number(body.p_round)) return json(res, 400, { message: 'stale match' });
    if (game.game_phase !== 'answering' || game.skip_mode === 'chill') return json(res, 400, { message: 'offers are closed' });
    const wallet = String(body.p_wallet ?? '');
    if (wallet === game.current_hot_seat_player) return json(res, 400, { message: 'the hot seat cannot offer' });
    const amount = Number(body.p_amount ?? 0);
    if (amount !== 20) return json(res, 400, { message: 'each offer is 20' });
    const raise = (game.pot_raise ?? { bounty: 0, raises: 0, escrow: {}, status: 'open' }) as { bounty: number; raises: number; escrow: Record<string, number>; status: string };
    if ((raise.status ?? 'open') !== 'open') return json(res, 400, { message: 'pot is closed' });
    const credits = { ...((game.player_credits as Record<string, number>) ?? {}) };
    if ((raise.raises ?? 0) >= 3 || (raise.bounty ?? 0) + 20 > 60) return json(res, 400, { message: 'pot is closed' });
    if ((credits[wallet] ?? 100) < 20) return json(res, 400, { message: 'not enough tokens' });
    credits[wallet] = (credits[wallet] ?? 100) - 20;
    const next = {
      ...raise,
      status: 'open',
      bounty: (raise.bounty ?? 0) + 20,
      raises: (raise.raises ?? 0) + 1,
      escrow: { ...(raise.escrow ?? {}), [wallet]: (raise.escrow?.[wallet] ?? 0) + 20 },
    };
    game.player_credits = credits;
    game.pot_raise = next;
    return json(res, 200, { player_credits: credits, pot_raise: next });
  }
  if (name === 'collect_offer') {
    const game = db.games.find((g) => g.id === body.p_game_id);
    if (body.p_match_id && game?.match_id !== body.p_match_id) return json(res, 400, { message: 'stale match' });
    if (!game || game.current_hot_seat_player !== body.p_wallet) return json(res, 400, { message: 'only the hot seat can collect' });
    const raise = (game.pot_raise ?? { bounty: 0, status: 'open' }) as { bounty: number; status: string };
    if ((raise.status ?? 'open') !== 'open') return json(res, 400, { message: 'pot is closed' });
    const credits = { ...((game.player_credits as Record<string, number>) ?? {}) };
    const wallet = String(body.p_wallet);
    credits[wallet] = (credits[wallet] ?? 100) + Number(raise.bounty ?? 0);
    game.player_credits = credits;
    game.pot_raise = { bounty: 0, raises: 0, escrow: {}, status: 'closed' };
    game.game_phase = 'cross-exam';
    return json(res, 200, { player_credits: credits, pot_raise: game.pot_raise, game_phase: 'cross-exam' });
  }
  if (name === 'pass_question') {
    const game = db.games.find((g) => g.id === body.p_game_id);
    if (body.p_match_id && game?.match_id !== body.p_match_id) return json(res, 400, { message: 'stale match' });
    if (!game || game.current_hot_seat_player !== body.p_wallet) return json(res, 400, { message: 'only the hot seat can pass' });
    if ((game.pot_raise as { status?: string } | undefined)?.status === 'closed') {
      return json(res, 200, { player_credits: game.player_credits, pot_raise: game.pot_raise, cost: 0, replay: true });
    }
    const raise = (game.pot_raise ?? { bounty: 0, escrow: {} }) as { bounty: number; escrow: Record<string, number> };
    const credits = { ...((game.player_credits as Record<string, number>) ?? {}) };
    for (const [wallet, amount] of Object.entries(raise.escrow ?? {})) credits[wallet] = (credits[wallet] ?? 100) + Number(amount);
    const wallet = String(body.p_wallet);
    let cost = game.skip_mode === 'chill' ? 0 : (raise.bounty > 0 ? raise.bounty : 10);
    if ((credits[wallet] ?? 100) < cost) cost = 0;
    credits[wallet] = (credits[wallet] ?? 100) - cost;
    game.player_credits = credits;
    game.pot_raise = { bounty: 0, raises: 0, escrow: {}, status: 'closed' };
    return json(res, 200, { player_credits: credits, pot_raise: game.pot_raise, cost });
  }
  if (name === 'start_table') {
    const game = db.games.find((g) => g.id === body.p_game_id);
    if (!game) return json(res, 404, { message: 'game missing' });
    if (game.status !== 'waiting') return json(res, 400, { message: 'table is not waiting' });
    game.match_id = randomUUID();
    game.room_id = game.id;
    game.status = 'playing';
    game.current_round = 0;
    game.current_hot_seat_player = game.current_hot_seat_player ?? body.p_hot_seat;
    game.num_questions = body.p_rounds;
    game.scored_rounds = [];
    return json(res, 200, game.match_id);
  }
  if (name === 'reset_match') {
    const game = db.games.find((g) => g.id === body.p_game_id);
    if (!game) return json(res, 404, { message: 'game missing' });
    game.match_id = randomUUID();
    game.status = 'waiting';
    game.game_phase = null;
    game.current_round = 0;
    game.scores = {};
    game.scored_rounds = [];
    game.powerup_state = null;
    game.current_hot_seat_player = null;
    for (const player of db.players.filter((p) => p.game_id === game.id)) player.is_ready = false;
    db.player_sessions = db.player_sessions.filter((session) => session.game_id !== game.id);
    return json(res, 200, game.match_id);
  }
  if (name === 'request_card_join') {
    db.card_join_requests.push({ game_id: body.p_game_id, wallet: body.p_wallet, name: body.p_name });
    return json(res, 200, null);
  }
  if (name === 'pass_and_advance') {
    const game = db.games.find((g) => g.id === body.p_game_id);
    if (!game) return json(res, 404, { message: 'game missing' });
    const replayKey = `${game.match_id}:${body.p_round}`;
    const priorPass = (game.pass_results ?? {}) as Record<string, unknown>;
    if (priorPass[replayKey] || game.status === 'gameover') {
      return json(res, 200, priorPass[replayKey] ?? { player_credits: game.player_credits, pot_raise: game.pot_raise, replay: true });
    }
    const raise = (game.pot_raise ?? { bounty: 0, escrow: {} }) as { bounty: number; escrow: Record<string, number> };
    const credits = { ...((game.player_credits as Record<string, number>) ?? {}) };
    for (const [wallet, amount] of Object.entries(raise.escrow ?? {})) credits[wallet] = (credits[wallet] ?? 100) + Number(amount);
    const wallet = String(body.p_wallet);
    let cost = game.skip_mode === 'chill' ? 0 : (raise.bounty > 0 ? raise.bounty : 10);
    if ((credits[wallet] ?? 100) < cost) cost = 0;
    credits[wallet] = (credits[wallet] ?? 100) - cost;
    game.player_credits = credits;
    const nextRound = Number(body.p_round ?? 0) + 1;
    if (nextRound >= Number(game.num_questions ?? 3)) {
      game.status = 'gameover';
      game.pot_raise = { bounty: 0, raises: 0, escrow: {}, status: 'closed' };
    } else {
      initializeNextRound(game, nextRound, String(body.p_next_hot_seat ?? game.current_hot_seat_player ?? ''));
    }
    const saved = {
      player_credits: credits,
      pot_raise: game.pot_raise,
      advanced: true,
      status: game.status,
      current_round: game.current_round,
      game_phase: game.game_phase,
      current_round_mode: game.current_round_mode,
      phase_deadline_at: game.phase_deadline_at,
      ffa_bag: game.ffa_bag,
    };
    game.pass_results = { ...priorPass, [replayKey]: saved };
    return json(res, 200, saved);
  }
  if (name === 'initialize_next_round') {
    const game = db.games.find((g) => g.id === body.p_game_id);
    if (!game) return json(res, 404, { message: 'game missing' });
    const nextRound = body.p_start ? 0 : Number(body.p_from_round ?? 0) + 1;
    initializeNextRound(game, nextRound, String(body.p_next_hot_seat ?? ''));
    if (body.p_start) game.status = 'playing';
    return json(res, 200, {
      current_round: game.current_round,
      game_phase: game.game_phase,
      current_round_mode: game.current_round_mode,
      phase_deadline_at: game.phase_deadline_at,
      ffa_bag: game.ffa_bag,
      pot_raise: game.pot_raise,
      player_credits: game.player_credits,
      status: game.status,
    });
  }
  if (name === 'finalize_transfer') {
    const draw = db.powerup_draws.find((d) => d.match_id === body.p_match_id && d.card_id === body.p_card_id);
    if (draw?.counts_applied) return json(res, 200, null);
    const card = db.powerup_cards.find((c) => c.id === body.p_card_id);
    if (card) {
      card.owner_wallet = body.p_recipient;
      card.uses = Number(card.uses ?? 0) + 1;
      card.games_played = Number(card.games_played ?? 0) + 1;
      card.tables_played = Number(card.tables_played ?? 0) + 1;
      card.chain_status = 'transferred';
    }
    db.powerup_history.push({ card_id: body.p_card_id, tx_sig: body.p_sig, event: 'transfer' });
    if (draw) {
      draw.transfer_status = 'transferred';
      draw.counts_applied = true;
      draw.transfer_sig = body.p_sig;
    }
    return json(res, 200, null);
  }
  if (name === 'claim_draw') {
    const existing = db.powerup_draws.find((d) => d.match_id === body.p_match_id && d.card_id === body.p_card_id);
    if (existing) return json(res, 200, existing);
    const row = { game_id: body.p_game_id, match_id: body.p_match_id, card_id: body.p_card_id, seed: body.p_seed, recipient: body.p_recipient, transfer_status: 'drawn', counts_applied: false };
    db.powerup_draws.push(row);
    return json(res, 200, row);
  }
  if (name === 'accept_play') {
    const game = db.games.find((g) => g.id === body.p_game_id);
    if (!game) return json(res, 404, { message: 'game missing' });
    const prior = db.powerup_receipts.find((r) => r.id === body.p_receipt);
    if (prior?.result) return json(res, 200, prior.result);
    const state = (game.powerup_state ?? { hands: {}, plays: [] }) as { hands: Record<string, Row[]>; plays: Row[] };
    const wallet = String(body.p_wallet);
    state.hands[wallet] = (state.hands[wallet] ?? []).filter((card) => card.id !== body.p_card_id);
    state.plays = [...(state.plays ?? []), { cardId: body.p_card_id, playerWallet: wallet, round: body.p_round, kind: body.p_kind }];
    game.powerup_state = state;
    const result = { powerup_state: state, card_id: body.p_card_id };
    db.powerup_receipts.push({ id: body.p_receipt, result, accepted: true });
    db.powerup_plays.push({ game_id: game.id, match_id: game.match_id, card_id: body.p_card_id, player_wallet: wallet, round: body.p_round, kind: body.p_kind });
    return json(res, 200, result);
  }
  if (name === 'increment_card_claim_rate') {
    const key = `${body.p_bucket_key}:${body.p_minute_bucket}`;
    const next = (db.card_claim_rate.get(key) ?? 0) + 1;
    db.card_claim_rate.set(key, next);
    return json(res, 200, next);
  }
  if (name === 'credits_balance_for') {
    const sum = db.credits_ledger.filter((r) => r.user_id === body.p_user).reduce((s, r) => s + Number(r.delta ?? 0), 0);
    return json(res, 200, sum);
  }
  if (name === 'cast_question_vote') {
    const game = db.games.find((g) => g.id === body.p_game_id);
    if (!game || game.status === 'gameover' || game.status === 'cancelled') {
      return json(res, 409, { message: 'game is over' });
    }
    if (!game || game.current_round !== body.p_round || game.game_phase !== 'voting-question') {
      return json(res, 409, { message: 'vote is for another round' });
    }
    const q = db.question_submissions.find((row) => row.id === body.p_question_id);
    if (!q || q.match_id !== game.match_id || q.round !== body.p_round) {
      return json(res, 409, { message: 'question not found for this match' });
    }
    const exists = db.question_votes.find((v) => v.match_id === game.match_id && v.round === body.p_round && v.voter_wallet === body.p_voter);
    if (exists) return json(res, 409, { message: 'already voted on a question this round' });
    db.question_votes.push({
      id: randomUUID(),
      game_id: body.p_game_id,
      match_id: game.match_id,
      round: body.p_round,
      voter_wallet: body.p_voter,
      question_id: body.p_question_id,
    });
    if (q) q.votes = Number(q.votes ?? 0) + 1;
    return json(res, 200, null);
  }
  if (name === 'highlight_question') {
    const q = db.question_submissions.find((row) => row.id === body.p_question_id);
    if (q) q.votes = Number(q.votes ?? 0) + 1;
    return json(res, 200, null);
  }
  if (name === 'put_storyteller_secret') {
    const game = db.games.find((g) => g.id === body.p_game_id);
    if (!game || game.current_hot_seat_player !== body.p_wallet) {
      return json(res, 400, { message: 'only the hot-seat player may set the storyteller choice' });
    }
    const existing = db.storyteller_secrets.find((s) => s.game_id === body.p_game_id && s.round === body.p_round);
    if (existing) existing.choice = body.p_choice;
    else db.storyteller_secrets.push({ game_id: body.p_game_id, round: body.p_round, choice: body.p_choice, hot_seat_wallet: body.p_wallet });
    return json(res, 200, null);
  }
  if (name === 'issue_player_session') {
    const existing = db.player_sessions.find((s) => s.game_id === body.p_game_id && s.wallet === body.p_wallet);
    const allowed = canIssuePlayerSession({
      existingToken: (existing?.token as string | undefined) ?? null,
      nextToken: String(body.p_token ?? ''),
      previousToken: (body.p_previous_token as string | null) ?? null,
    });
    if (!allowed) return json(res, 409, { message: 'player session already issued' });
    if (existing) existing.token = body.p_token;
    else db.player_sessions.push({ game_id: body.p_game_id, wallet: body.p_wallet, token: body.p_token });
    return json(res, 200, null);
  }
  if (name === 'reveal_and_score_storyteller') {
    const game = db.games.find((g) => g.id === body.p_game_id);
    if (!game) return json(res, 404, { message: 'game not found' });
    const session = db.player_sessions.find((s) => s.game_id === body.p_game_id && s.token === body.p_token);
    if (!session) return json(res, 401, { message: 'player session required' });
    const secret = db.storyteller_secrets.find((s) => s.game_id === body.p_game_id && s.round === game.current_round);
    if (!secret) return json(res, 400, { message: 'storyteller choice missing' });
    const round = Number(game.current_round ?? 0);
    const scored = Array.isArray(game.scored_rounds) ? [...(game.scored_rounds as number[])] : [];
    if (scored.includes(round)) {
      game.game_phase = 'storyteller-reveal';
      game.storyteller_choice = secret.choice;
      return json(res, 200, {
        choice: secret.choice,
        scores: game.scores ?? {},
        deltas: game.last_round_deltas ?? {},
        scored_rounds: scored,
      });
    }
    const votes: Record<string, 'transparent' | 'fake'> = {};
    for (const vote of db.votes.filter((v) => v.game_id === body.p_game_id && v.round === round)) {
      votes[String(vote.voter_wallet)] = vote.vote as 'transparent' | 'fake';
    }
    const total = Number(game.num_questions ?? 0) > 0
      ? Number(game.num_questions)
      : db.players.filter((p) => p.game_id === body.p_game_id).length;
    const multiplier = total > 0 && round === total - 1 ? 2 : 1;
    const scoredResult = applyStorytellerScore(
      (game.scores as Record<string, { transparent: number; fake: number; rounds: number; points?: number }>) ?? {},
      String(game.current_hot_seat_player ?? ''),
      secret.choice as 'truth' | 'fake',
      votes,
      multiplier,
    );
    scored.push(round);
    game.game_phase = 'storyteller-reveal';
    game.storyteller_choice = secret.choice;
    game.scores = scoredResult.scores;
    game.last_round_deltas = scoredResult.deltas;
    game.scored_rounds = scored;
    game.phase_deadline_at = new Date(Date.now() + 2000).toISOString();
    return json(res, 200, {
      choice: secret.choice,
      scores: scoredResult.scores,
      deltas: scoredResult.deltas,
      scored_rounds: scored,
    });
  }
  if (name === 'start_liar_round') {
    const game = db.games.find((g) => g.id === body.p_game_id);
    const session = db.player_sessions.find((s) => s.game_id === body.p_game_id && s.token === body.p_token);
    if (!game || !session || session.wallet !== game.host_wallet) {
      return json(res, 403, { message: 'only the host may start a liar round' });
    }
    const round = Number(body.p_round ?? 0);
    const prev = db.liar_secrets.find((s) => s.game_id === body.p_game_id && s.round === round - 1);
    const seated = db.players
      .filter((p) => p.game_id === body.p_game_id && Number(p.joined_round ?? 0) <= round)
      .map((p) => String(p.wallet_address));
    const liar = pickLiarWallet(seated, (prev?.liar_wallet as string | undefined) ?? null);
    if (!liar) return json(res, 400, { message: 'no players' });
    const existing = db.liar_secrets.find((s) => s.game_id === body.p_game_id && s.round === round);
    if (existing) existing.liar_wallet = liar;
    else db.liar_secrets.push({ game_id: body.p_game_id, round, liar_wallet: liar });
    db.liar_votes = db.liar_votes.filter((v) => !(v.game_id === body.p_game_id && v.round === round));
    Object.assign(game, {
      status: game.status === 'waiting' ? 'playing' : game.status,
      current_round: round,
      game_phase: 'liar-discuss',
      current_round_mode: 'liar',
      current_question_text: body.p_prompt,
      storyteller_prompt: body.p_prompt,
      phase_deadline_at: body.p_deadline,
      liar_wallet: null,
      liar_votes: {},
      scores: body.p_scores ?? game.scores,
      ffa_bag: body.p_ffa_bag ?? game.ffa_bag,
      used_liar_prompts: body.p_used_prompts ?? game.used_liar_prompts,
      hot_seat_history: body.p_hot_seat_history ?? game.hot_seat_history,
      num_questions: body.p_num_questions ?? game.num_questions,
      player_credits: body.p_player_credits ?? game.player_credits,
      last_round_deltas: {},
      storyteller_choice: null,
      dig_deeper: { lifetime: Number((game.dig_deeper as { lifetime?: number } | undefined)?.lifetime ?? 0) },
    });
    return json(res, 200, null);
  }
  if (name === 'get_liar_role') {
    const game = db.games.find((g) => g.id === body.p_game_id);
    const session = db.player_sessions.find((s) => s.game_id === body.p_game_id && s.token === body.p_token);
    if (!game || !session) return json(res, 200, null);
    const secret = db.liar_secrets.find((s) => s.game_id === body.p_game_id && Number(s.round) === Number(game.current_round));
    if (!secret) return json(res, 200, null);
    return json(res, 200, { isLiar: session.wallet === secret.liar_wallet });
  }
  if (name === 'cast_liar_vote') {
    const game = db.games.find((g) => g.id === body.p_game_id);
    const session = db.player_sessions.find((s) => s.game_id === body.p_game_id && s.token === body.p_token);
    if (!game || !session) return json(res, 401, { message: 'player session required' });
    if (!canCastLiarVote(String(session.wallet), String(body.p_target ?? ''))) {
      return json(res, 400, { message: 'cannot vote for yourself' });
    }
    if (game.status === 'gameover' || game.status === 'cancelled') return json(res, 409, { message: 'game is over' });
    if (game.game_phase !== 'liar-vote') return json(res, 400, { message: 'voting is closed' });
    const round = Number(game.current_round ?? 0);
    const existing = db.liar_votes.find((v) => v.game_id === body.p_game_id && v.round === round && v.voter_wallet === session.wallet);
    if (!existing) {
      db.liar_votes.push({ game_id: body.p_game_id, round, voter_wallet: session.wallet, target_wallet: body.p_target });
    }
    const votes: Record<string, string> = {};
    for (const vote of db.liar_votes.filter((v) => v.game_id === body.p_game_id && v.round === round)) {
      votes[String(vote.voter_wallet)] = String(vote.target_wallet);
    }
    game.liar_votes = votes;
    return json(res, 200, votes);
  }
  if (name === 'reveal_and_score_liar') {
    const game = db.games.find((g) => g.id === body.p_game_id);
    const session = db.player_sessions.find((s) => s.game_id === body.p_game_id && s.token === body.p_token);
    if (!game) return json(res, 404, { message: 'game not found' });
    if (!session) return json(res, 401, { message: 'player session required' });
    const round = Number(game.current_round ?? 0);
    const secret = db.liar_secrets.find((s) => s.game_id === body.p_game_id && s.round === round);
    if (!secret) return json(res, 400, { message: 'liar missing' });
    const scored = Array.isArray(game.scored_rounds) ? [...(game.scored_rounds as number[])] : [];
    if (scored.includes(round)) {
      game.game_phase = 'liar-reveal';
      game.liar_wallet = secret.liar_wallet;
      return json(res, 200, {
        liar: secret.liar_wallet,
        scores: game.scores ?? {},
        deltas: game.last_round_deltas ?? {},
        scored_rounds: scored,
        votes: game.liar_votes ?? {},
      });
    }
    const votes: Record<string, string> = {};
    for (const vote of db.liar_votes.filter((v) => v.game_id === body.p_game_id && v.round === round)) {
      votes[String(vote.voter_wallet)] = String(vote.target_wallet);
    }
    const total = Number(game.num_questions ?? 0) > 0
      ? Number(game.num_questions)
      : db.players.filter((p) => p.game_id === body.p_game_id).length;
    const multiplier = total > 0 && round === total - 1 ? 2 : 1;
    const scoredResult = applyLiarScore(
      (game.scores as Record<string, { transparent: number; fake: number; rounds: number; points?: number }>) ?? {},
      String(secret.liar_wallet),
      votes,
      multiplier,
    );
    scored.push(round);
    game.game_phase = 'liar-reveal';
    game.liar_wallet = secret.liar_wallet;
    game.liar_votes = votes;
    game.scores = scoredResult.scores;
    game.last_round_deltas = scoredResult.deltas;
    game.scored_rounds = scored;
    game.phase_deadline_at = new Date(Date.now() + 10000).toISOString();
    return json(res, 200, {
      liar: secret.liar_wallet,
      scores: scoredResult.scores,
      deltas: scoredResult.deltas,
      scored_rounds: scored,
      votes,
    });
  }
  if (name === 'get_storyteller_choice') {
    const game = db.games.find((g) => g.id === body.p_game_id);
    if (!game) return json(res, 200, null);
    const secret = db.storyteller_secrets.find((s) => s.game_id === body.p_game_id && s.round === game.current_round);
    if (!secret) return json(res, 200, null);
    if (game.game_phase === 'storyteller-reveal') {
      return json(res, 200, secret.choice);
    }
    const token = typeof body.p_token === 'string' ? body.p_token : '';
    const session = db.player_sessions.find((s) => s.game_id === body.p_game_id && s.token === token);
    if (!session) return json(res, 200, null);
    if (session.wallet === game.current_hot_seat_player && (!body.p_wallet || body.p_wallet === session.wallet)) {
      return json(res, 200, secret.choice);
    }
    return json(res, 200, null);
  }
  if (name === 'apply_ntag424_tap') {
    return json(res, 200, [applyNtagTap(String(body.p_uid_hex), Number(body.p_counter), (body.p_user_id as string | null) ?? null)]);
  }
  return json(res, 404, { message: `unknown rpc ${name}` });
}

async function handleClaim(req: http.IncomingMessage, res: http.ServerResponse) {
  const body = await readBody(req) as Row;
  const token = String(req.headers['x-privy-token'] ?? '');
  const userId = token.startsWith('e2e:') ? token.slice(4) : null;
  if (body.picc || body.cmac) {
    const uid = hexToBytes('04DE5F1EACC040')!;
    const fileKey = diversifyKey(MASTER_1, uid, 1);
    const verified = verifySun({
      piccHex: String(body.picc ?? ''),
      cmacHex: String(body.cmac ?? ''),
      metaKey: META_KEY,
      fileReadKeyForUid: () => fileKey,
    });
    if (!verified.ok) return json(res, 400, { error: 'this tap could not be verified' });
    const row = applyNtagTap(verified.uidHex, verified.counter, userId);
    if (row.result === 'stale') return json(res, 409, { error: 'Tap your card again to get a fresh link', result: 'stale' });
    if (row.result === 'unknown' || row.result === 'blocked') return json(res, 400, { error: 'this tap could not be verified' });
    if (row.result === 'cap') return json(res, 409, { error: 'this account already claimed the maximum number of cards', result: 'cap' });
    if (!userId && row.result === 'claimable') {
      return json(res, 200, { ok: true, result: row.result, card: { id: row.card_id, serial: row.serial, role: row.role } });
    }
    if (!userId) return json(res, 401, { error: 'log in to claim this card' });
    const balance = db.credits_ledger.filter((r) => r.user_id === userId).reduce((s, r) => s + Number(r.delta ?? 0), 0);
    return json(res, 200, {
      ok: true,
      result: row.result,
      alreadyClaimed: row.result === 'owner_tap',
      granted: row.granted,
      balance,
      card: { id: row.card_id, serial: row.serial, role: row.role },
    });
  }
  return json(res, 400, { error: 'this card link is not valid' });
}

const tapReservations = new Map<string, { picc?: string; cmac?: string; dev?: boolean; expires: number; counter?: number; used?: boolean }>();

async function handleCardRoom(req: http.IncomingMessage, res: http.ServerResponse) {
  const body = await readBody(req) as Row;
  if (body.action === 'reserve') {
    seedCard();
    const card = db.cards[0]!;
    if (!body.dev) {
      const verified = verifySun({
        piccHex: String(body.picc ?? ''),
        cmacHex: String(body.cmac ?? ''),
        metaKey: META_KEY,
        fileReadKeyForUid: () => diversifyKey(MASTER_1, hexToBytes('04DE5F1EACC040')!, 1),
      });
      if (!verified.ok) return json(res, 400, { error: 'this tap could not be verified' });
      if (verified.counter <= Number(card.last_counter ?? 0)) return json(res, 409, { error: 'Tap your card again to get a fresh link' });
      card.last_counter = verified.counter;
    } else {
      card.last_counter = Number(card.last_counter ?? 0) + 1;
    }
    const id = randomUUID();
    tapReservations.set(id, { picc: String(body.picc ?? ''), cmac: String(body.cmac ?? ''), dev: Boolean(body.dev), expires: Date.now() + 600_000, counter: Number(card.last_counter) });
    return json(res, 200, { ok: true, reservation: id });
  }
  if (body.action === 'approve') {
    const token = String(req.headers['x-privy-token'] ?? '');
    if (!token.startsWith('e2e:')) return json(res, 401, { error: 'host approval required' });
    const game = db.games.find((g) => g.id === body.gameId);
    if (!game || game.host_wallet !== body.wallet) return json(res, 403, { error: 'only the host can approve' });
    const reqJoin = db.card_join_requests.find((r) => r.game_id === body.gameId && r.wallet === body.guest);
    if (!reqJoin) return json(res, 404, { error: 'no join request' });
    if (!db.players.some((p) => p.game_id === body.gameId && p.wallet_address === body.guest)) {
      db.players.push({ game_id: body.gameId, wallet_address: body.guest, display_name: reqJoin.name || 'player', has_paid: true });
    }
    db.card_join_requests = db.card_join_requests.filter((r) => !(r.game_id === body.gameId && r.wallet === body.guest));
    return json(res, 200, { ok: true });
  }
  if (body.reservation) {
    const held = tapReservations.get(String(body.reservation));
    if (held && held.expires > Date.now()) {
      body.picc = body.picc ?? held.picc;
      body.cmac = body.cmac ?? held.cmac;
      body.dev = true;
      body.savedAt = Date.now();
      body.reservedCounter = held.counter;
      body.skipBump = true;
    }
  }
  const wallet = String(body.wallet ?? '');
  if (!wallet) return json(res, 400, { error: 'wallet required' });
  if (body.nfc) {
    seedCustody();
    const card = db.powerup_cards.find((row) => row.nfc_serial === body.nfc);
    if (body.reservation) {
      const held = tapReservations.get(String(body.reservation));
      if (!held || held.expires <= Date.now() || held.used) return json(res, 409, { error: 'Tap your card again to get a fresh link' });
      held.used = true;
    }
    if (!card) return json(res, 404, { error: 'not a power-up card' });
    if (card.owner_wallet === 'unclaimed') {
      card.owner_wallet = wallet;
      card.first_finder = wallet;
      card.edition = 'e2e';
      db.powerup_history.push({ card_id: card.id, from_wallet: 'custody', to_wallet: wallet, event: 'claim' });
      if (body.reservation) tapReservations.delete(String(body.reservation));
      return json(res, 200, { ok: true, action: 'claim-powerup', tapState: 'first_claim', card, firstFinder: wallet, currentHolder: wallet, history: [] });
    }
    const history = db.powerup_history.filter((row) => row.card_id === card.id);
    const tapState = card.owner_wallet === wallet ? 'current_owner' : 'former_owner';
    if (body.reservation) tapReservations.delete(String(body.reservation));
    return json(res, 200, {
      ok: true,
      action: 'claim-powerup',
      tapState,
      journey: tapState !== 'first_claim',
      card,
      history,
      firstFinder: card.first_finder ?? null,
      currentHolder: card.owner_wallet,
    });
  }
  const savedAt = Number(body.savedAt ?? 0);
  if (!savedAt || Date.now() - savedAt > 30_000) {
    return json(res, 409, { error: 'Tap your card again to get a fresh link' });
  }
  seedCard();
  const card = db.cards[0]!;
  if (body.skipBump) {
    // The reservation already advanced the SUN counter.
  } else if (body.dev) {
    card.last_counter = Number(card.last_counter ?? 0) + 1;
  } else {
    const uid = hexToBytes('04DE5F1EACC040')!;
    const verified = verifySun({
      piccHex: String(body.picc ?? ''),
      cmacHex: String(body.cmac ?? ''),
      metaKey: META_KEY,
      fileReadKeyForUid: () => diversifyKey(MASTER_1, uid, 1),
    });
    if (!verified.ok) return json(res, 400, { error: 'this tap could not be verified' });
    if (verified.counter <= Number(card.last_counter ?? 0)) {
      return json(res, 409, { error: 'Tap your card again to get a fresh link' });
    }
    card.last_counter = verified.counter;
  }
  const uidHex = String(card.uid_hex);
  const open = [...db.games].reverse().find((g) => g.card_uid === uidHex && ['waiting', 'playing', 'voting'].includes(String(g.status)));
  const name = String(body.name ?? 'player');
  if (!open) {
    const code = `${Math.floor(100 + Math.random() * 900)}-${Math.floor(100 + Math.random() * 900)}`;
    const game = {
      id: randomUUID(),
      room_code: code,
      room_name: 'table',
      host_wallet: wallet,
      buy_in_lamports: 0,
      question_mode: ['classic', 'exposer', 'storyteller', 'liar', 'free-for-all'].includes(String(body.questionMode)) ? body.questionMode : 'classic',
      status: 'waiting',
      host_plays: true,
      card_uid: uidHex,
      spice: body.spice === 'spicy' ? 'spicy' : 'mild',
      current_round: 0,
      join_requests: [],
      created_at: new Date().toISOString(),
    };
    db.games.push(game);
    db.players.push({
      id: randomUUID(),
      game_id: game.id,
      wallet_address: wallet,
      display_name: name,
      has_paid: true,
      is_ready: false,
      joined_round: 0,
    });
    return json(res, 200, { ok: true, action: 'create', roomCode: code, gameId: game.id });
  }
  const seated = db.players.find((p) => p.game_id === open.id && p.wallet_address === wallet);
  if (!seated && open.status !== 'waiting') {
    return json(res, 409, { error: 'this table already started. ask the host to approve a join.' });
  }
  if (!seated) {
    db.players.push({
      id: randomUUID(),
      game_id: open.id,
      wallet_address: wallet,
      display_name: name,
      has_paid: true,
      is_ready: false,
      joined_round: 0,
    });
  }
  return json(res, 200, { ok: true, action: seated ? 'rejoin' : 'join', roomCode: open.room_code, gameId: open.id });
}

const server = http.createServer(async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);

  if (url.pathname === '/health') return json(res, 200, { ok: true });
  if (url.pathname === '/e2e/reset' && req.method === 'POST') {
    for (const key of Object.keys(db) as (keyof typeof db)[]) {
      const value = db[key];
      if (Array.isArray(value)) value.length = 0;
    }
    db.card_claim_rate.clear();
    seedCard();
    seedCustody();
    return json(res, 200, { ok: true });
  }
  if (url.pathname === '/e2e/mint-sun' && req.method === 'POST') {
    seedCard();
    const body = await readBody(req) as Row;
    const uid = hexToBytes('04DE5F1EACC040')!;
    const card = db.cards[0]!;
    const counter = Number(body.counter ?? Number(card.last_counter ?? 0) + 1);
    const minted = mintSun({
      uid,
      counter,
      metaKey: META_KEY,
      fileReadKey: diversifyKey(MASTER_1, uid, 1),
    });
    return json(res, 200, { ...minted, counter });
  }
  if (url.pathname === '/e2e/state') {
    return json(res, 200, {
      games: db.games,
      players: db.players,
      votes: db.votes,
      cards: db.cards.map((c) => ({ id: c.id, last_counter: c.last_counter, claimed_by: c.claimed_by, status: c.status })),
    });
  }

  if (url.pathname.startsWith('/functions/v1/claim-card') && req.method === 'POST') {
    return handleClaim(req, res);
  }
  if (url.pathname.startsWith('/functions/v1/card-room') && req.method === 'POST') {
    return handleCardRoom(req, res);
  }
  if (url.pathname.startsWith('/functions/v1/powerup-chain') && req.method === 'POST') {
    return json(res, 200, { ok: true, stubbed: true, network: 'devnet', reason: 'e2e keeps cards in the database' });
  }
  if (url.pathname === '/e2e/abandon-host' && req.method === 'POST') {
    const body = await readBody(req) as Row;
    const game = db.games.find((g) => g.id === body.gameId) ?? db.games[db.games.length - 1];
    if (!game) return json(res, 404, { error: 'missing game' });
    game.host_seen_at = new Date(Date.now() - 120_000).toISOString();
    return json(res, 200, { ok: true, gameId: game.id });
  }
  if (url.pathname.startsWith('/functions/v1/powerup-settle') && req.method === 'POST') {
    if (!String(req.headers.authorization ?? '').startsWith('Bearer ')) return json(res, 401, { error: 'authorization required' });
    const recovered = await fetch(`http://127.0.0.1:${PORT}/functions/v1/powerup-escrow`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer e2e-scheduler' },
      body: JSON.stringify({ action: 'recover' }),
    });
    const recoverBody = await recovered.json().catch(() => null) as { ok?: boolean; recovered?: number } | null;
    if (!recovered.ok || recoverBody?.ok !== true || typeof recoverBody.recovered !== 'number') {
      return json(res, 409, { error: 'deposit recovery is incomplete' });
    }
    const body = await readBody(req) as Row;
    const staleBefore = Date.now() - 90_000;
    const targets = body.gameId
      ? db.games.filter((g) => g.id === body.gameId)
      : db.games.filter((g) => g.status === 'playing' && Date.parse(String(g.host_seen_at ?? 0)) < staleBefore);
    let last: Row | null = null;
    for (const game of targets) {
      const state = (game.powerup_state ?? { hands: {}, plays: [], roster: [], draws: [] }) as Row;
      const roster = (state.roster as string[]) ?? [];
      if (roster.length < 3) {
        if (body.gameId) return json(res, 400, { error: 'circulation needs 3 players' });
        continue;
      }
      for (const receipt of db.powerup_receipts) {
        if (receipt.game_id !== game.id || receipt.reconciled || receipt.accepted) continue;
        if (receipt.deposit_state === 'return_pending' && Number(receipt.return_after ?? 0) <= Date.now()) {
          receipt.deposit_state = 'returned';
          receipt.reconciled = true;
        }
      }
      if (game.status === 'playing' && Date.parse(String(game.host_seen_at ?? 0)) >= staleBefore) {
        if (body.gameId) return json(res, 409, { error: 'match is still active' });
        continue;
      }
      const open = db.powerup_receipts.filter((receipt) => receipt.game_id === game.id && !receipt.reconciled && !receipt.accepted && !['returned', 'failed', 'expired'].includes(String(receipt.deposit_state ?? '')));
      if (open.length) {
        if (body.gameId) return json(res, 409, { error: 'unresolved deposit receipts remain' });
        continue;
      }
      const draws = [...((state.draws as Row[]) ?? [])];
      const hands = { ...((state.hands as Record<string, Row[]>) ?? {}) };
      const archive = { ...((state.archive as Record<string, Row[]>) ?? {}) };
      const rebuilt = new Set<string>();
      for (const play of (state.plays as Row[]) ?? []) {
        const prior = db.powerup_draws.find((d) => d.match_id === game.match_id && d.card_id === play.cardId);
        if (prior?.transfer_status !== 'transferred') continue;
        const to = String(prior.recipient);
        const card = db.powerup_cards.find((c) => c.id === play.cardId);
        for (const id of Object.keys(hands)) hands[id] = (hands[id] ?? []).filter((c) => c.id !== play.cardId);
        hands[to] = [...(hands[to] ?? []).filter((c) => c.id !== play.cardId), {
          id: play.cardId, serial: card?.serial, kind: card?.kind ?? play.kind, ownerWallet: to,
        }];
        archive[String(play.playerWallet)] = [...(archive[String(play.playerWallet)] ?? []).filter((c) => c.id !== play.cardId), {
          id: play.cardId, serial: card?.serial, kind: card?.kind ?? play.kind, ownerWallet: to,
        }];
        if (!draws.some((d) => d.cardId === play.cardId)) draws.push({ cardId: play.cardId, from: play.playerWallet, to, seed: prior.seed });
        rebuilt.add(String(play.cardId));
      }
      for (const play of (state.plays as Row[]) ?? []) {
        if (rebuilt.has(String(play.cardId))) continue;
        const prior = db.powerup_draws.find((d) => d.match_id === game.match_id && d.card_id === play.cardId);
        const seed = String(prior?.seed ?? `${game.match_id}:${play.cardId}`);
        const cardOwner = db.powerup_cards.find((c) => c.id === play.cardId)?.owner_wallet;
        const drawn = drawRecipient(roster, String(play.playerWallet), seed, cardOwner ? String(cardOwner) : undefined);
        const to = String(prior?.recipient ?? drawn ?? '');
        if (!to) continue;
        if (!prior) db.powerup_draws.push({ game_id: game.id, match_id: game.match_id, card_id: play.cardId, seed, recipient: to, transfer_status: 'drawn', counts_applied: false });
        const card = db.powerup_cards.find((c) => c.id === play.cardId);
        const logged = db.powerup_draws.find((d) => d.match_id === game.match_id && d.card_id === play.cardId);
        if (card && to && logged && !logged.counts_applied) {
          card.owner_wallet = to;
          card.uses = Number(card.uses ?? 0) + 1;
          card.games_played = Number(card.games_played ?? 0) + 1;
          card.tables_played = Number(card.tables_played ?? 0) + 1;
          if (logged) {
            logged.transfer_status = 'transferred';
            logged.counts_applied = true;
            logged.transfer_sig = `fixture-${game.match_id}-${play.cardId}`;
          }
          db.powerup_history.push({ card_id: play.cardId, match_id: game.match_id, from_wallet: cardOwner, to_wallet: to, tx_sig: `fixture-${game.match_id}-${play.cardId}`, event: 'transfer' });
        }
        draws.push({ cardId: play.cardId, from: play.playerWallet, to, seed });
        if (to) {
          const moved = {
            id: play.cardId,
            serial: card?.serial,
            kind: card?.kind ?? play.kind,
            ownerWallet: to,
            gamesPlayed: card?.games_played ?? 1,
            tablesPlayed: card?.tables_played ?? 1,
            uses: card?.uses ?? 1,
          };
          for (const id of Object.keys(hands)) hands[id] = (hands[id] ?? []).filter((c) => c.id !== play.cardId);
          hands[String(to)] = [...(hands[String(to)] ?? []), moved];
          archive[String(play.playerWallet)] = [...(archive[String(play.playerWallet)] ?? []).filter((c) => c.id !== play.cardId), moved];
        }
      }
      const powerups = { ...state, hands, archive, draws, circulated: true, settledAt: Date.now() };
      game.powerup_state = powerups;
      if (game.status === 'playing' && Date.parse(String(game.host_seen_at ?? 0)) < staleBefore) game.status = 'gameover';
      else if (game.status === 'playing' && body.gameId) {
        // Explicit settlement of a live match is rejected by the production handler.
      }
      last = powerups;
    }
    return json(res, 200, { ok: true, powerups: last });
  }
  if (url.pathname === '/functions/v1/claim-powerup' && req.method === 'POST') {
    return json(res, 404, { error: 'use card-room to claim a physical card' });
  }
  if (url.pathname.startsWith('/functions/v1/powerup-escrow') && req.method === 'POST') {
    const body = await readBody(req) as Row;
    if (body.action !== 'recover' && (!String(req.headers.authorization ?? '').startsWith('Bearer ') || !req.headers['x-privy-token'])) {
      return json(res, 401, { error: 'authorization required' });
    }
    const game = db.games.find((g) => g.id === body.gameId);
    if (body.action === 'recover') {
      if (!String(req.headers.authorization ?? '').includes('e2e-scheduler') && !String(req.headers.authorization ?? '').startsWith('Bearer ')) {
        return json(res, 401, { error: 'service authorization required' });
      }
      let recoveredCount = 0;
      const failures: Array<{ receipt: unknown; error: string }> = [];
      for (const receipt of db.powerup_receipts) {
        if (receipt.reconciled || receipt.accepted) continue;
        if (receipt.deposit_state === 'return_pending' && receipt.return_sig && Number(receipt.return_after ?? 0) <= Date.now()) {
          receipt.deposit_state = 'returned';
          receipt.reconciled = true;
          recoveredCount += 1;
        }
      }
      if (failures.length) return json(res, 409, { ok: false, recovered: recoveredCount, failures });
      return json(res, 200, { ok: true, recovered: recoveredCount, failures });
    }
    if (body.action === 'pending') {
      const receipt = [...db.powerup_receipts].reverse().find((r) => r.player_wallet === body.wallet && r.game_id === body.gameId && (!body.cardId || r.card_id === body.cardId) && (body.round == null || r.round === body.round) && !r.accepted && !r.reconciled && r.deposit_state !== 'returned' && r.deposit_state !== 'failed' && r.deposit_state !== 'expired') ?? null;
      if (receipt?.deposit_state === 'return_pending' && Number(receipt.return_after ?? 0) <= Date.now()) {
        receipt.deposit_state = 'returned';
        receipt.reconciled = true;
        return json(res, 200, { ok: true, receipt: { ...receipt, reconciled: true } });
      }
      return json(res, 200, { ok: true, receipt });
    }
    const id = String(body.receiptId ?? '');
    const prior = db.powerup_receipts.find((r) => r.id === id);
    if (body.action === 'cancel') {
      if (!prior) return json(res, 200, { ok: true, cancelled: true });
      if (prior.player_wallet !== body.wallet) return json(res, 409, { error: 'this deposit belongs to another wallet' });
      if (prior.deposit_state === 'returned' && prior.reconciled) return json(res, 200, { ok: true, cancelled: true });
      if ((prior.deposit_state && prior.deposit_state !== 'unsigned') || prior.pending_sig) {
        return json(res, 409, { error: 'only an unsigned deposit can be cancelled' });
      }
      prior.reconciled = true;
      prior.deposit_state = 'returned';
      return json(res, 200, { ok: true, cancelled: true });
    }
    if ((body.action === 'accept' || body.action === 'confirm') && prior?.result) return json(res, 200, { ok: true, replay: true, result: prior.result });
    if (prior && (prior.deposit_state === 'returned' || prior.deposit_state === 'failed' || prior.deposit_state === 'expired' || prior.reconciled)) {
      return json(res, 409, { error: 'this deposit is already closed' });
    }
    const cardId = String(prior?.card_id ?? body.cardId ?? '');
    const card = db.powerup_cards.find((c) => c.id === cardId);
    const owner = String(body.wallet ?? '');
    const asset = String(card?.mint_address ?? '');
    const escrow = String(card?.escrow_wallet ?? '');
    if (body.action === 'prepare') {
      if (!card || !asset || !escrow) return json(res, 409, { error: 'card asset is not ready' });
      if (!prior) {
        db.powerup_receipts.push({
          id,
          game_id: body.gameId,
          match_id: game?.match_id ?? null,
          card_id: card.id,
          player_wallet: owner,
          round: body.round ?? game?.current_round ?? 0,
          intent_kind: card.kind,
          intent_mint: card.mint_address,
          intent_locked: true,
          accepted: false,
          deposit_state: 'unsigned',
        });
      }
      const bytes = await buildCoreEscrowTransaction({ rpc: 'https://api.devnet.solana.com', asset, owner, escrow, feePayer: escrow });
      const transaction = Buffer.from(bytes).toString('base64');
      const intent = db.powerup_receipts.find((r) => r.id === id);
      if (intent) {
        intent.transaction = transaction;
        intent.prepared_tx = transaction;
      }
      return json(res, 200, {
        ok: true,
        chainRequired: true,
        asset,
        owner,
        escrow,
        transaction,
      });
    }
    if (body.action === 'record') {
      if (!prior?.intent_locked || !body.txSig) return json(res, 409, { error: 'play intent required' });
      if (prior.player_sig && prior.player_sig !== body.txSig) return json(res, 409, { error: 'the first player signature is immutable' });
      prior.player_sig = prior.player_sig ?? body.txSig;
      prior.signed_tx = body.transaction ?? prior.signed_tx;
      return json(res, 200, { ok: true, receipt: prior });
    }
    if (body.action === 'broadcast') {
      if (!prior?.intent_locked) return json(res, 409, { error: 'play intent required' });
      const submitted = String(body.signedTransaction || prior.signed_tx || '');
      if (!submitted) return json(res, 400, { error: 'signed asset transfer required' });
      if (prior.prepared_tx) {
        const { VersionedTransaction } = await import('@solana/web3.js');
        const prepared = VersionedTransaction.deserialize(Buffer.from(String(prior.prepared_tx), 'base64'));
        const signed = VersionedTransaction.deserialize(Buffer.from(submitted, 'base64'));
        if (Buffer.compare(Buffer.from(prepared.message.serialize()), Buffer.from(signed.message.serialize())) !== 0) {
          return json(res, 409, { error: 'submitted transaction does not match the prepared deposit' });
        }
      }
      prior.player_sig = prior.player_sig ?? body.txSig;
      prior.signed_tx = submitted;
      prior.pending_sig = prior.pending_sig ?? `sponsor-${prior.id}-${randomUUID()}`;
      prior.deposit_state = 'broadcast';
      prior.confirm_after = Date.now() + 800;
      return json(res, 200, { ok: true, signature: prior.pending_sig });
    }
    if (body.action === 'accept' || body.action === 'confirm') {
      if (!prior?.intent_locked) return json(res, 409, { error: 'play intent required' });
      const txSig = String(prior.pending_sig || body.txSig || '');
      if (!txSig) return json(res, 400, { error: 'signed asset transfer required' });
      const transaction = String(prior.prepared_tx || body.transaction || prior.transaction || '');
      if (!transaction) return json(res, 400, { error: 'confirmed transaction is not a Core TransferV1' });
      try {
        const { decodeCoreTransfer } = await import('../src/lib/coreEscrow.ts');
        const decoded = decodeCoreTransfer(transaction);
        if (decoded.asset !== asset || decoded.authority !== owner || decoded.newOwner !== escrow) {
          return json(res, 409, { error: 'confirmed transfer does not match the card, owner, and escrow' });
        }
      } catch {
        return json(res, 409, { error: 'confirmed transaction is not a Core TransferV1' });
      }
      if (prior.pending_sig && body.txSig && prior.pending_sig !== body.txSig && prior.player_sig !== body.txSig) return json(res, 409, { error: 'the first recorded signature is immutable' });
      if (txSig === 'unconfirmed') return json(res, 409, { error: 'transfer not confirmed' });
      if (db.powerup_receipts.some((row) => row.id !== prior.id && (row.pending_sig === txSig || row.tx_sig === txSig))) {
        return json(res, 409, { error: 'this deposit signature was already used' });
      }
      prior.pending_sig = prior.pending_sig ?? txSig;
      if (prior.confirm_after && Date.now() < Number(prior.confirm_after)) {
        await new Promise((resolve) => setTimeout(resolve, Number(prior.confirm_after) - Date.now()));
      }
      if (txSig === 'fail-confirm') return json(res, 409, { error: 'transfer confirmation failed' });
      prior.deposit_state = 'confirmed';
      if (!game) return json(res, 404, { error: 'missing game' });
      const kind = String(prior.intent_kind ?? card?.kind);
      const bounty = Number((game.pot_raise as { bounty?: number } | undefined)?.bounty ?? 0);
      if (game.status === 'gameover' || game.current_round !== prior.round || (kind === 'reverse' && game.game_phase !== 'answering') || (kind === 'double' && (game.game_phase !== 'answering' || bounty !== 20)) || (kind === 'crack' && !['cross-exam', 'storyteller-telling', 'liar-discuss'].includes(String(game.game_phase)))) {
        prior.deposit_state = 'return_pending';
        prior.return_after = Date.now() + 400;
        return json(res, 409, { error: 'return is still confirming' });
      }
      if (game.match_id !== prior.match_id) return json(res, 409, { error: 'play intent does not match this deposit' });
      if (kind === 'reverse' && game.game_phase !== 'answering') return json(res, 409, { error: 'reverse is not playable now' });
      if (kind === 'double' && (game.game_phase !== 'answering' || Number((game.pot_raise as { bounty?: number } | undefined)?.bounty ?? 0) !== 20)) {
        return json(res, 409, { error: 'double it needs a 20 pot' });
      }
      if (kind === 'crack' && !['cross-exam', 'storyteller-telling', 'liar-discuss'].includes(String(game.game_phase))) {
        return json(res, 409, { error: 'crack the glass during the grill' });
      }
      const state = (game.powerup_state ?? { hands: {}, plays: [] }) as { hands: Record<string, Row[]>; plays: Row[] };
      state.hands[owner] = (state.hands[owner] ?? []).filter((row) => row.id !== prior.card_id);
      state.plays = [...(state.plays ?? []), { cardId: prior.card_id, playerWallet: owner, round: prior.round, kind }];
      game.powerup_state = state;
      if (kind === 'reverse') {
        const roster = db.players.filter((p) => p.game_id === game.id).map((p) => String(p.wallet_address));
        const author = String(game.winning_question_author ?? '');
        const next = author && author !== game.current_hot_seat_player ? author : roster.find((seat) => seat !== game.current_hot_seat_player);
        if (next) game.current_hot_seat_player = next;
      }
      if (kind === 'double') {
        const raise = (game.pot_raise ?? { bounty: 20 }) as { bounty?: number; gamePaid?: number };
        game.pot_raise = { ...raise, bounty: 40, gamePaid: 20 };
      }
      if (kind === 'crack') {
        const caller = db.players.find((p) => p.game_id === game.id && p.wallet_address === owner);
        game.phase_deadline_at = new Date(Date.parse(String(game.phase_deadline_at ?? Date.now())) + 20_000).toISOString();
        game.dig_deeper = {
          lifetime: Number((game.dig_deeper as { lifetime?: number } | undefined)?.lifetime ?? 0) + 1,
          crackedAt: Date.now(),
          prompt: 'the card asks: what are you hiding?',
          used: [owner],
          callout: { wallet: owner, name: String(caller?.display_name ?? 'someone') },
        };
      }
      const result = { powerup_state: state, card_id: prior.card_id, hot_seat: game.current_hot_seat_player, pot_raise: game.pot_raise, dig_deeper: game.dig_deeper, phase_deadline_at: game.phase_deadline_at };
      prior.result = result;
      prior.accepted = true;
      prior.deposit_state = 'applied';
      return json(res, 200, { ok: true, result });
    }
    return json(res, 400, { error: 'unknown action' });
  }
  if (url.pathname.startsWith('/functions/v1/credits-balance') && req.method === 'POST') {
    const token = String(req.headers['x-privy-token'] ?? '');
    const userId = token.startsWith('e2e:') ? token.slice(4) : null;
    const balance = userId
      ? db.credits_ledger.filter((r) => r.user_id === userId).reduce((s, r) => s + Number(r.delta ?? 0), 0)
      : 0;
    return json(res, 200, { balance, transferable: false, cashOut: false });
  }
  if (url.pathname.startsWith('/functions/v1/game-action') && req.method === 'POST') {
    const body = await readBody(req) as Row;
    const wallet = String(body.wallet ?? '');
    const gameId = String(body.gameId ?? '');
    const action = String(body.action ?? '');
    if (action === 'waitlist_join') return json(res, 200, { ok: true });
    if (action === 'update_game') return json(res, 403, { error: 'generic game updates are closed' });
    if (action === 'create_game') {
      const game = (body.game ?? {}) as Row;
      const digits = String(100000 + Math.floor(Math.random() * 900000));
      const row = {
        id: randomUUID(),
        room_code: `${digits.slice(0, 3)}-${digits.slice(3)}`,
        room_name: game.room_name,
        buy_in_lamports: game.buy_in_lamports,
        question_mode: game.question_mode,
        custom_questions: game.custom_questions,
        payout_mode: game.payout_mode,
        num_questions: game.num_questions,
        game_pda: game.game_pda,
        spice: game.spice,
        classic_sub_mode: game.classic_sub_mode,
        host_plays: game.host_plays,
        rounds_mode: game.rounds_mode,
        host_wallet: wallet,
        status: 'waiting',
      };
      db.games.push(row);
      return json(res, 200, row);
    }
    if (action === 'upsert_stats') {
      const stats = (body.stats ?? {}) as Row;
      if (stats.wallet_address && stats.wallet_address !== wallet) {
        // Verified wallet wins. The body wallet is ignored.
      }
      const existing = db.player_stats.find((row) => row.wallet_address === wallet);
      const next = {
        wallet_address: wallet,
        display_name: body.displayName ?? existing?.display_name ?? 'player',
        games_played: stats.games_played ?? existing?.games_played ?? 0,
        sol_won: stats.sol_won ?? existing?.sol_won ?? 0,
        sol_lost: stats.sol_lost ?? existing?.sol_lost ?? 0,
        total_transparent_votes: stats.total_transparent_votes ?? existing?.total_transparent_votes ?? 0,
        total_fake_votes: stats.total_fake_votes ?? existing?.total_fake_votes ?? 0,
      };
      if (existing) Object.assign(existing, next);
      else db.player_stats.push(next);
      return json(res, 200, { ok: true });
    }
    const game = db.games.find((g) => g.id === gameId);
    if (!game) return json(res, 404, { error: 'game not found' });
    const token = String(req.headers['x-privy-token'] ?? '');
    if (!token.startsWith('e2e:') || !wallet) return json(res, 401, { error: 'player login required' });
    const seated = db.players.some((p) => p.game_id === gameId && p.wallet_address === wallet);
    if (wallet !== game.host_wallet && !seated && action !== 'request_card_join' && action !== 'join_player') {
      return json(res, 403, { error: 'not a player in this game' });
    }
    if (['start_table', 'reset_match', 'initialize_next_round', 'start_liar_round', 'touch_host', 'set_lobby', 'cancel_waiting', 'finish_match', 'open_match_economy', 'record_round_scores', 'host_pick_question'].includes(action) && wallet !== game.host_wallet) {
      return json(res, 403, { error: 'only the host can do that' });
    }
    if (action !== 'issue_session' && action !== 'request_card_join' && action !== 'join_player') {
      const bound = db.player_sessions.find((s) => s.game_id === gameId && s.token === body.sessionToken);
      if (!bound || bound.wallet !== wallet) return json(res, 401, { error: 'player session required' });
    }
    const rpcName = action === 'issue_session' ? 'issue_player_session' : action;
    const rpcBody: Row = {
      p_game_id: gameId,
      p_wallet: wallet,
      p_token: body.sessionToken,
      p_previous_token: body.previousToken ?? null,
      p_hot_seat: body.hotSeat,
      p_rounds: body.rounds,
      p_match_id: body.matchId,
      p_from_round: body.fromRound,
      p_next_hot_seat: body.nextHotSeat,
      p_start: body.start,
      p_round: body.round,
      p_amount: body.amount,
      p_question_id: body.questionId,
      p_choice: body.choice,
      p_target: body.target,
      p_name: body.name,
      p_prompt: body.prompt,
      p_deadline: body.deadline,
      p_voter: wallet,
      question_id: body.questionId,
    };
    if (action === 'start_table' || action === 'reset_match') {
      const before = await captureRpc(rpcName, rpcBody);
      return json(res, before.status, before.status === 200 ? { matchId: before.body } : { error: (before.body as Row)?.message ?? 'failed' });
    }
    if (action === 'get_storyteller_choice') {
      const choice = await captureRpc(rpcName, rpcBody);
      return json(res, choice.status, choice.status === 200 ? { choice: choice.body } : { error: 'failed' });
    }
    if (action === 'touch_host') {
      game.host_seen_at = new Date().toISOString();
      return json(res, 200, { ok: true });
    }
    if (action === 'set_lobby') {
      if (game.status !== 'waiting') return json(res, 409, { error: 'lobby settings are closed' });
      const updates = (body.updates ?? {}) as Row;
      for (const key of Object.keys(updates)) {
        if (!['skip_mode', 'question_mode', 'spice'].includes(key)) return json(res, 403, { error: `column not allowed: ${key}` });
      }
      Object.assign(game, updates);
      return json(res, 200, { ok: true });
    }
    if (action === 'cancel_waiting') {
      if (game.status !== 'waiting') return json(res, 409, { error: 'only a waiting table can be cancelled' });
      game.status = 'cancelled';
      return json(res, 200, { ok: true });
    }
    if (action === 'finish_match') {
      if (game.status !== 'playing' && game.status !== 'voting') return json(res, 409, { error: 'only a live table can finish' });
      game.status = 'gameover';
      return json(res, 200, { ok: true });
    }
    if (action === 'advance_phase') {
      game.game_phase = body.toPhase;
      if (body.deadline !== undefined) game.phase_deadline_at = body.deadline;
      return json(res, 200, { ok: true });
    }
    if (action === 'open_match_economy') {
      if (game.status !== 'playing') return json(res, 409, { error: 'the table is not playing' });
      const state = (game.powerup_state ?? {}) as { openedMatchId?: string; plays?: unknown[] };
      if (state.openedMatchId && state.openedMatchId === game.match_id) {
        return json(res, 200, { player_credits: game.player_credits ?? {}, powerup_state: game.powerup_state });
      }
      if (Number(game.current_round ?? 0) > 0 || (!state.openedMatchId && (state.plays ?? []).length > 0)) {
        return json(res, 409, { error: 'match economy is already open' });
      }
      const roster = db.players.filter((p) => p.game_id === gameId).map((p) => String(p.wallet_address));
      const credits: Record<string, number> = {};
      const hands: Record<string, Row[]> = {};
      for (const seat of roster) {
        credits[seat] = 100;
        hands[seat] = db.powerup_cards.filter((card) => card.owner_wallet === seat && card.game_key !== true).map((card) => ({
          id: card.id,
          serial: card.serial,
          kind: card.kind,
          ownerWallet: card.owner_wallet,
          edition: card.edition ?? 'first',
          gamesPlayed: card.games_played ?? 0,
          tablesPlayed: card.tables_played ?? 0,
          uses: card.uses ?? 0,
          mintAddress: card.mint_address ?? null,
          chainStatus: card.chain_status ?? 'pending',
        }));
      }
      game.player_credits = credits;
      game.powerup_state = { hands, plays: [], circulated: false, roster, archive: {}, draws: [], openedMatchId: game.match_id };
      game.pot_raise = { bounty: 0, raises: 0, escrow: {}, status: 'open' };
      return json(res, 200, { player_credits: credits, powerup_state: game.powerup_state });
    }
    if (action === 'record_round_scores') {
      return json(res, 200, { scores: game.scores ?? {}, scored_rounds: game.scored_rounds ?? [] });
    }
    if (action === 'host_pick_question') {
      game.current_question_index = body.questionIndex ?? 0;
      game.current_question_text = body.questionText ?? '';
      game.game_phase = 'answering';
      return json(res, 200, { ok: true });
    }
    if (action === 'spend_highlight') {
      const credits = { ...((game.player_credits as Record<string, number>) ?? {}) };
      credits[wallet] = (credits[wallet] ?? 100) - 10;
      game.player_credits = credits;
      return json(res, 200, { player_credits: credits });
    }
    if (action === 'cast_stake_vote') {
      game.stake_votes = { ...((game.stake_votes as Row) ?? {}), [wallet]: { vote: body.vote, stake: body.stake } };
      return json(res, 200, { ok: true });
    }
    if (action === 'join_player') {
      const existing = db.players.find((p) => p.game_id === gameId && p.wallet_address === wallet);
      if (existing) return json(res, 200, existing);
      if (game.status !== 'waiting') return json(res, 409, { error: 'this table is not waiting' });
      const seated = db.players.filter((p) => p.game_id === gameId);
      if (seated.length >= 10) return json(res, 409, { error: 'this table is full' });
      const name = String(body.name ?? 'player');
      if (seated.some((p) => String(p.display_name ?? '').toLowerCase() === name.toLowerCase())) {
        return json(res, 409, { error: 'that name is already taken' });
      }
      const player = { game_id: gameId, wallet_address: wallet, display_name: name, has_paid: true, is_ready: false };
      db.players.push(player);
      return json(res, 200, player);
    }
    if (action === 'ready_player') {
      if (game.status !== 'waiting') return json(res, 409, { error: 'ready is only open while waiting' });
      const player = db.players.find((p) => p.game_id === gameId && p.wallet_address === wallet);
      if (player) player.is_ready = true;
      return json(res, 200, { ok: true });
    }
    if (action === 'leave_player') {
      const target = String(body.target ?? wallet);
      db.players = db.players.filter((p) => !(p.game_id === gameId && p.wallet_address === target));
      return json(res, 200, { ok: true });
    }
    if (action === 'cast_vote') {
      const vote = { id: randomUUID(), game_id: gameId, match_id: body.matchId ?? game.match_id, round: body.round, voter_wallet: wallet, vote: body.vote };
      db.votes.push(vote);
      return json(res, 200, vote);
    }
    if (action === 'submit_question') {
      const question = { id: randomUUID(), game_id: gameId, match_id: body.matchId ?? game.match_id, round: body.round, submitter_wallet: wallet, question_text: body.questionText, votes: 0 };
      db.question_submissions.push(question);
      return json(res, 200, question);
    }
    if (action === 'place_prediction' || action === 'name_consent') return json(res, 200, { ok: true });
    const result = await captureRpc(rpcName, rpcBody);
    if (result.status !== 200) return json(res, result.status, { error: (result.body as Row)?.message ?? 'failed' });
    return json(res, 200, result.body ?? { ok: true });
  }
  if (url.pathname.startsWith('/functions/v1/')) {
    return json(res, 200, { ok: true });
  }

  const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/([^/]+)$/);
  if (rpc && req.method === 'POST') {
    return handleRpc(rpc[1]!, await readBody(req) as Row, res);
  }

  const tableMatch = url.pathname.match(/^\/rest\/v1\/([^/]+)$/);
  if (!tableMatch) return json(res, 404, { message: 'not found' });
  const table = tableOf(tableMatch[1]!);
  if (!table) return json(res, 404, { message: 'unknown table' });
  const filters = parseFilters(url);
  const prefer = String(req.headers.prefer ?? '');
  const wantObject = String(req.headers.accept ?? '').includes('vnd.pgrst.object');

  if (req.method === 'GET') {
    const rows = applyOrder(table.filter((row) => matches(row, filters)), url);
    if (wantObject) {
      if (!rows[0]) return json(res, 406, { code: 'PGRST116', message: 'not found' });
      return json(res, 200, rows[0]);
    }
    return json(res, 200, rows);
  }

  if (req.method === 'POST') {
    const body = await readBody(req);
    const rows = Array.isArray(body) ? body as Row[] : [body as Row];
    if (tableMatch[1] === 'votes') {
      for (const row of rows) {
        const game = db.games.find((g) => g.id === row.game_id);
        if (!game || game.status === 'gameover' || game.status === 'cancelled') {
          return json(res, 409, { message: 'game is over' });
        }
      }
    }
    const inserted = rows.map((row) => {
      const next = {
        id: row.id ?? randomUUID(),
        created_at: new Date().toISOString(),
        votes: row.votes ?? 0,
        current_round: row.current_round ?? 0,
        status: row.status ?? (tableMatch[1] === 'games' ? 'waiting' : undefined),
        ...row,
      };
      if (tableMatch[1] === 'question_submissions' && !next.match_id) {
        const game = db.games.find((g) => g.id === next.game_id);
        next.match_id = game?.match_id ?? null;
      }
      if (tableMatch[1] === 'votes') {
        const dup = table.find((v) => v.game_id === next.game_id && v.match_id === next.match_id && v.round === next.round && v.voter_wallet === next.voter_wallet);
        if (dup) return dup;
      }
      if (tableMatch[1] === 'players') {
        const existing = table.find((p) => p.game_id === next.game_id && p.wallet_address === next.wallet_address);
        if (existing) {
          Object.assign(existing, next);
          return existing;
        }
      }
      table.push(next);
      return next;
    });
    if (wantObject || prefer.includes('return=representation')) {
      return json(res, 201, wantObject ? inserted[0] : inserted);
    }
    return json(res, 201, inserted);
  }

  if (req.method === 'PATCH') {
    const body = await readBody(req) as Row;
    const updated: Row[] = [];
    for (const row of table) {
      if (!matches(row, filters)) continue;
      Object.assign(row, body);
      updated.push(row);
    }
    if (wantObject) return json(res, 200, updated[0] ?? null);
    return json(res, 200, prefer.includes('return=representation') ? updated : updated);
  }

  if (req.method === 'DELETE') {
    for (let i = table.length - 1; i >= 0; i--) {
      if (matches(table[i]!, filters)) table.splice(i, 1);
    }
    return json(res, 200, []);
  }

  return json(res, 405, { message: 'method not allowed' });
});

const wss = new WebSocketServer({ server, path: '/realtime/v1/websocket' });
wss.on('connection', (socket) => {
  socket.on('message', (raw) => {
    try {
      const msg = JSON.parse(String(raw)) as { event?: string; ref?: string; topic?: string };
      if (msg.event === 'heartbeat' || msg.event === 'phx_join') {
        socket.send(JSON.stringify({ event: 'phx_reply', payload: { status: 'ok', response: {} }, ref: msg.ref, topic: msg.topic }));
      }
    } catch {
      // ignore malformed realtime frames
    }
  });
});

seedCard();
server.listen(PORT, '127.0.0.1', () => {
  console.log(`e2e mock backend on http://127.0.0.1:${PORT}`);
});
setInterval(() => {
  const staleBefore = Date.now() - 90_000;
  for (const game of db.games) {
    const state = (game.powerup_state ?? {}) as { plays?: unknown[]; circulated?: boolean };
    const unfinished = game.status === 'gameover' && (state.plays?.length ?? 0) > 0 && !state.circulated;
    if (game.status === 'playing' && (!game.host_seen_at || Date.parse(String(game.host_seen_at)) >= staleBefore)) continue;
    if (game.status !== 'playing' && !unfinished) continue;
    void fetch(`http://127.0.0.1:${PORT}/functions/v1/powerup-settle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer e2e-scheduler' },
      body: '{}',
    });
  }
}, 2000);

void MAX_CARDS_PER_USER;
