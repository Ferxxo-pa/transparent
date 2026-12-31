// Authenticated game mutations. The browser anon key cannot call the RPCs.
// This function verifies the Privy login, binds the Solana wallet, and then
// calls the service-role RPC with that wallet and the player session token.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { corsHeadersForRequest, jsonResponse } from '../_shared/gameAuth.ts';
import { resolveSolanaWallet } from '../_shared/walletIdentity.ts';
import {
  assertJoinAllowed,
  assertPhaseAdvance,
  CREATE_RATE_LIMIT,
  WAITLIST_RATE_LIMIT,
  clientIp,
  economyAlreadyOpen,
  economyPlayStarted,
  generateRoomCode,
  normalizeWaitlistEmail,
  sanitizeCreateGame,
  sanitizeDisplayName,
  sanitizeLamports,
  sanitizeLobby,
  sanitizeQuestionText,
  sanitizeStake,
  sanitizeStats,
  sanitizeVote,
} from '../_shared/gameActionPolicy.ts';

type Body = {
  action?: string;
  gameId?: string;
  wallet?: string;
  sessionToken?: string | null;
  previousToken?: string | null;
  walletMessage?: string;
  walletSignature?: string;
  hotSeat?: string;
  rounds?: number;
  matchId?: string;
  fromRound?: number;
  nextHotSeat?: string;
  start?: boolean;
  round?: number;
  amount?: number;
  questionId?: string;
  choice?: string;
  target?: string;
  name?: string;
  prompt?: string;
  deadline?: string | null;
  scores?: unknown;
  ffaBag?: unknown;
  usedPrompts?: string[];
  history?: unknown;
  numQuestions?: number;
  credits?: unknown;
  status?: string;
  questionIndex?: number;
  questionText?: string;
  roundMode?: string;
  updates?: Record<string, unknown>;
  displayName?: string;
  stats?: Record<string, unknown>;
  game?: Record<string, unknown>;
  vote?: string;
  stake?: number;
  toPhase?: string;
  email?: string;
};

const HOST_ACTIONS = new Set([
  'start_table',
  'reset_match',
  'initialize_next_round',
  'start_liar_round',
  'touch_host',
  'set_lobby',
  'cancel_waiting',
  'finish_match',
  'open_match_economy',
  'record_round_scores',
  'host_pick_question',
]);

type Deps = {
  resolveWallet: typeof resolveSolanaWallet;
  createServiceClient: () => SupabaseClient;
};

function defaultDeps(): Deps {
  return {
    resolveWallet: resolveSolanaWallet,
    createServiceClient: () => createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    ),
  };
}

export async function handleGameAction(req: Request, deps: Deps = defaultDeps()): Promise<Response> {
  const cors = corsHeadersForRequest(req);
  const respond = (body: unknown, status = 200) => jsonResponse(body, status, cors);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const body = (await req.json()) as Body;
    const action = body.action ?? '';
    const gameId = body.gameId ?? '';
    if (!action) return respond({ error: 'action required' }, 400);
    if (action === 'update_game') {
      return respond({ error: 'generic game updates are closed' }, 403);
    }
    if (!gameId && action !== 'create_game' && action !== 'waitlist_join' && action !== 'upsert_stats') {
      return respond({ error: 'action and gameId required' }, 400);
    }

    const supabase = deps.createServiceClient();
    if (action === 'waitlist_join') {
      const email = normalizeWaitlistEmail(body.email ?? '');
      if (!email.includes('@') || email.startsWith('@')) return respond({ error: 'email required' }, 400);
      const { data: allowed, error: rateError } = await supabase.rpc('take_rate_limit', {
        p_bucket: `waitlist:${email}:${clientIp(req)}`,
        p_limit: WAITLIST_RATE_LIMIT,
        p_window_seconds: 60,
      });
      if (rateError) return respond({ error: 'rate limit unavailable' }, 503);
      if (allowed === false) return respond({ ok: true });
      const { error } = await supabase.from('waitlist').upsert(
        { email, name: body.displayName ?? null },
        { onConflict: 'email', ignoreDuplicates: true },
      );
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    const token = req.headers.get('x-privy-token') ?? '';
    let wallet: string;
    try {
      const resolved = await deps.resolveWallet({
        token,
        wallet: body.wallet ?? '',
        walletMessage: body.walletMessage,
        walletSignature: body.walletSignature,
      });
      wallet = resolved.wallet;
    } catch (err) {
      return respond({ error: (err as Error).message }, 401);
    }

    if (action === 'upsert_stats') {
      try {
        const row = sanitizeStats(wallet, body.displayName, body.stats);
        const { error } = await supabase.from('player_stats').upsert(row, { onConflict: 'wallet_address' });
        if (error) return respond({ error: error.message }, 409);
        return respond({ ok: true });
      } catch (err) {
        return respond({ error: (err as Error).message }, 400);
      }
    }

    if (action === 'create_game') {
      try {
        const { data: allowed, error: rateError } = await supabase.rpc('take_rate_limit', {
          p_bucket: `create:${wallet}`,
          p_limit: CREATE_RATE_LIMIT,
          p_window_seconds: 60,
        });
        if (rateError || allowed !== true) {
          return respond({ error: rateError ? 'rate limit unavailable' : 'too many rooms created' }, rateError ? 503 : 429);
        }
        const row = sanitizeCreateGame(body.game, wallet);
        let lastError = 'could not create the room';
        for (let attempt = 0; attempt < 5; attempt++) {
          row.room_code = generateRoomCode();
          const { data, error } = await supabase.rpc('create_waiting_game', {
            p_host: wallet,
            p_game: row,
          });
          if (!error && data) return respond(data);
          lastError = error?.message ?? lastError;
          if (/too many waiting rooms/i.test(lastError)) return respond({ error: 'too many waiting rooms' }, 409);
          if (!/duplicate|unique|room_code/i.test(lastError)) break;
        }
        return respond({ error: lastError }, 409);
      } catch (err) {
        return respond({ error: (err as Error).message }, 400);
      }
    }

    const { data: game, error: gameErr } = await supabase
      .from('games')
      .select('id, host_wallet, status, game_phase, current_hot_seat_player, current_round, match_id, scores, scored_rounds, num_questions, player_credits, powerup_state')
      .eq('id', gameId)
      .maybeSingle();
    if (gameErr || !game) return respond({ error: 'game not found' }, 404);

    const { data: seated } = await supabase
      .from('players')
      .select('wallet_address, display_name')
      .eq('game_id', gameId)
      .eq('wallet_address', wallet)
      .maybeSingle();
    const isHost = wallet === game.host_wallet;
    if (!isHost && !seated && action !== 'request_card_join' && action !== 'join_player') {
      return respond({ error: 'not a player in this game' }, 403);
    }
    if (HOST_ACTIONS.has(action) && !isHost) {
      return respond({ error: 'only the host can do that' }, 403);
    }

    if (action !== 'issue_session' && action !== 'request_card_join' && action !== 'join_player') {
      const session = body.sessionToken ?? '';
      const { data: bound } = await supabase
        .from('player_sessions')
        .select('wallet')
        .eq('game_id', gameId)
        .eq('token', session)
        .gt('expires_at', new Date().toISOString())
        .maybeSingle();
      if (!bound || bound.wallet !== wallet) {
        return respond({ error: 'player session required' }, 401);
      }
    }

    if (action === 'issue_session') {
      const { error } = await supabase.rpc('issue_player_session', {
        p_game_id: gameId,
        p_wallet: wallet,
        p_token: body.sessionToken,
        p_previous_token: body.previousToken ?? null,
      });
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'start_table') {
      const { data, error } = await supabase.rpc('start_table', {
        p_game_id: gameId,
        p_hot_seat: body.hotSeat,
        p_rounds: body.rounds,
        p_caller: wallet,
      });
      if (error) return respond({ error: error.message }, 409);
      return respond({ matchId: data });
    }

    if (action === 'reset_match') {
      const { data, error } = await supabase.rpc('reset_match', { p_game_id: gameId, p_caller: wallet });
      if (error) return respond({ error: error.message }, 409);
      return respond({ matchId: data });
    }

    if (action === 'initialize_next_round') {
      const { data, error } = await supabase.rpc('initialize_next_round', {
        p_game_id: gameId,
        p_match_id: body.matchId,
        p_from_round: body.fromRound,
        p_next_hot_seat: body.nextHotSeat,
        p_start: Boolean(body.start),
      });
      if (error) return respond({ error: error.message }, 409);
      return respond(data);
    }

    if (action === 'pass_and_advance') {
      const { data, error } = await supabase.rpc('pass_and_advance', {
        p_game_id: gameId,
        p_wallet: wallet,
        p_match_id: body.matchId,
        p_round: body.round,
        p_next_hot_seat: body.nextHotSeat,
        p_total_rounds: 0,
        p_question_index: body.questionIndex,
        p_question_text: body.questionText,
        p_round_mode: body.roundMode,
      });
      if (error) return respond({ error: error.message }, 409);
      return respond(data);
    }

    if (action === 'offer_pot') {
      const { data, error } = await supabase.rpc('offer_pot', {
        p_game_id: gameId,
        p_wallet: wallet,
        p_amount: body.amount,
        p_match_id: body.matchId,
        p_round: body.round,
      });
      if (error) return respond({ error: error.message }, 409);
      return respond(data);
    }

    if (action === 'collect_offer') {
      const { data, error } = await supabase.rpc('collect_offer', {
        p_game_id: gameId,
        p_wallet: wallet,
        p_match_id: body.matchId,
        p_round: body.round,
      });
      if (error) return respond({ error: error.message }, 409);
      return respond(data);
    }

    if (action === 'cast_question_vote') {
      const { error } = await supabase.rpc('cast_question_vote', {
        p_game_id: gameId,
        p_round: body.round,
        p_voter: wallet,
        p_question_id: body.questionId,
      });
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'highlight_question') {
      const { error } = await supabase.rpc('highlight_question', {
        p_game_id: gameId,
        p_token: body.sessionToken,
        p_question_id: body.questionId,
      });
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'put_storyteller_secret') {
      const { error } = await supabase.rpc('put_storyteller_secret', {
        p_game_id: gameId,
        p_round: body.round,
        p_choice: body.choice,
        p_wallet: wallet,
      });
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'get_storyteller_choice') {
      const { data, error } = await supabase.rpc('get_storyteller_choice', {
        p_game_id: gameId,
        p_wallet: wallet,
        p_token: body.sessionToken,
      });
      if (error) return respond({ error: error.message }, 409);
      return respond({ choice: data });
    }

    if (action === 'get_liar_role') {
      const { data, error } = await supabase.rpc('get_liar_role', {
        p_game_id: gameId,
        p_token: body.sessionToken,
      });
      if (error) return respond({ error: error.message }, 409);
      return respond(data);
    }

    if (action === 'start_liar_round') {
      const { error } = await supabase.rpc('start_liar_round', {
        p_game_id: gameId,
        p_token: body.sessionToken,
        p_round: body.round,
        p_prompt: body.prompt,
        p_deadline: body.deadline,
        p_scores: null,
        p_ffa_bag: body.ffaBag ?? null,
        p_used_prompts: body.usedPrompts ?? null,
        p_hot_seat_history: body.history ?? null,
        p_num_questions: null,
        p_player_credits: null,
        p_status: null,
      });
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'cast_liar_vote') {
      const { data, error } = await supabase.rpc('cast_liar_vote', {
        p_game_id: gameId,
        p_token: body.sessionToken,
        p_target: body.target,
      });
      if (error) return respond({ error: error.message }, 409);
      return respond(data);
    }

    if (action === 'reveal_and_score_liar') {
      const { data, error } = await supabase.rpc('reveal_and_score_liar', {
        p_game_id: gameId,
        p_token: body.sessionToken,
      });
      if (error) return respond({ error: error.message }, 409);
      return respond(data);
    }

    if (action === 'reveal_and_score_storyteller') {
      const { data, error } = await supabase.rpc('reveal_and_score_storyteller', {
        p_game_id: gameId,
        p_token: body.sessionToken,
      });
      if (error) return respond({ error: error.message }, 409);
      return respond(data);
    }

    if (action === 'request_card_join') {
      const { error } = await supabase.rpc('request_card_join', {
        p_game_id: gameId,
        p_wallet: wallet,
        p_name: sanitizeDisplayName(body.name),
      });
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'touch_host') {
      const { error } = await supabase.from('games').update({ host_seen_at: new Date().toISOString() }).eq('id', gameId);
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'set_lobby') {
      if (game.status !== 'waiting') return respond({ error: 'lobby settings are closed' }, 409);
      try {
        const updates = sanitizeLobby(body.updates);
        const { error } = await supabase.from('games').update(updates).eq('id', gameId);
        if (error) return respond({ error: error.message }, 409);
        return respond({ ok: true });
      } catch (err) {
        return respond({ error: (err as Error).message }, 403);
      }
    }

    if (action === 'cancel_waiting') {
      if (game.status !== 'waiting') return respond({ error: 'only a waiting table can be cancelled' }, 409);
      const { error } = await supabase.from('games').update({ status: 'cancelled' }).eq('id', gameId);
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'finish_match') {
      if (game.status !== 'playing' && game.status !== 'voting') {
        return respond({ error: 'only a live table can finish' }, 409);
      }
      const { error } = await supabase.from('games').update({ status: 'gameover' }).eq('id', gameId);
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'advance_phase') {
      const toPhase = String(body.toPhase ?? '');
      try {
        assertPhaseAdvance(game.game_phase, toPhase);
      } catch (err) {
        return respond({ error: (err as Error).message }, 409);
      }
      if (!isHost && wallet !== game.current_hot_seat_player) {
        return respond({ error: 'only the host or hot seat can advance' }, 403);
      }
      const deadline = body.deadline ?? null;
      const { error } = await supabase.from('games').update({
        game_phase: toPhase,
        phase_deadline_at: deadline,
      }).eq('id', gameId);
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'open_match_economy') {
      if (game.status !== 'playing') return respond({ error: 'the table is not playing' }, 409);
      if (!game.match_id) return respond({ error: 'match is not open' }, 409);
      if (economyAlreadyOpen(game.powerup_state, game.match_id)) {
        return respond({ player_credits: game.player_credits ?? {}, powerup_state: game.powerup_state });
      }
      const openedMatchId = game.powerup_state && typeof game.powerup_state === 'object'
        ? (game.powerup_state as { openedMatchId?: unknown }).openedMatchId
        : null;
      if (openedMatchId !== game.match_id && economyPlayStarted({ currentRound: game.current_round, powerupState: openedMatchId ? {} : game.powerup_state })) {
        return respond({ error: 'match economy is already open' }, 409);
      }
      const { data: players } = await supabase.from('players').select('wallet_address').eq('game_id', gameId);
      const credits: Record<string, number> = {};
      const hands: Record<string, unknown[]> = {};
      const roster = (players ?? []).map((player) => String(player.wallet_address));
      for (const seat of roster) {
        credits[seat] = 100;
        const { data: cards } = await supabase
          .from('powerup_cards')
          .select('id, serial, kind, owner_wallet, edition, games_played, tables_played, uses, mint_address, chain_status, game_key')
          .eq('owner_wallet', seat)
          .eq('game_key', false);
        hands[seat] = ((cards ?? []) as Array<Record<string, unknown>>)
          .filter((row) => row.mint_address && (row.chain_status === 'minted' || row.chain_status === 'transferred'))
          .map((row) => ({
            id: String(row.id),
            serial: String(row.serial ?? ''),
            kind: row.kind,
            ownerWallet: String(row.owner_wallet),
            edition: String(row.edition ?? 'first'),
            gamesPlayed: Number(row.games_played ?? 0),
            tablesPlayed: Number(row.tables_played ?? 0),
            uses: Number(row.uses ?? 0),
            mintAddress: (row.mint_address as string | null) ?? null,
            chainStatus: String(row.chain_status ?? 'pending'),
          }));
      }
      const powerupState = { hands, plays: [], circulated: false, roster, archive: {}, draws: [], openedMatchId: game.match_id };
      const { error } = await supabase.from('games').update({
        player_credits: credits,
        powerup_state: powerupState,
        pot_raise: { bounty: 0, raises: 0, escrow: {}, status: 'open' },
      }).eq('id', gameId);
      if (error) return respond({ error: error.message }, 409);
      return respond({ player_credits: credits, powerup_state: powerupState });
    }

    if (action === 'record_round_scores') {
      if (game.status !== 'playing' && game.status !== 'voting') {
        return respond({ error: 'scores are closed' }, 409);
      }
      const round = Number(game.current_round ?? 0);
      const scored = Array.isArray(game.scored_rounds) ? game.scored_rounds as number[] : [];
      if (scored.includes(round)) return respond({ scores: game.scores ?? {}, scored_rounds: scored });
      const { data: votes } = await supabase
        .from('votes')
        .select('vote')
        .eq('game_id', gameId)
        .eq('round', round);
      const rows = votes ?? [];
      const transparent = rows.filter((row) => row.vote === 'transparent').length;
      const fake = rows.filter((row) => row.vote === 'fake').length;
      const hotSeat = String(game.current_hot_seat_player ?? '');
      const scores = { ...((game.scores as Record<string, Record<string, number>>) ?? {}) };
      const existing = scores[hotSeat] ?? { transparent: 0, fake: 0, rounds: 0, points: 0, fakeRounds: 0 };
      scores[hotSeat] = {
        ...existing,
        transparent: Number(existing.transparent ?? 0) + transparent,
        fake: Number(existing.fake ?? 0) + fake,
        rounds: Number(existing.rounds ?? 0) + 1,
        points: Number(existing.points ?? 0) + transparent,
        fakeRounds: Number(existing.fakeRounds ?? 0) + (fake > rows.length / 2 ? 1 : 0),
      };
      const nextScored = [...scored, round];
      const { error } = await supabase.from('games').update({ scores, scored_rounds: nextScored }).eq('id', gameId);
      if (error) return respond({ error: error.message }, 409);
      return respond({ scores, scored_rounds: nextScored });
    }

    if (action === 'host_pick_question') {
      if (!isHost) return respond({ error: 'only the host can do that' }, 403);
      if (game.status !== 'playing') return respond({ error: 'the table is not playing' }, 409);
      if (!['host-picking', 'picking-question', 'player-voting', 'voting-question'].includes(String(game.game_phase ?? ''))) {
        return respond({ error: 'question pick is closed' }, 409);
      }
      try {
        const text = sanitizeQuestionText(body.questionText);
        const index = Number(body.questionIndex ?? 0);
        if (!Number.isInteger(index) || index < -1) return respond({ error: 'invalid question index' }, 400);
        const { error } = await supabase.from('games').update({
          current_question_index: index < 0 ? 0 : index,
          current_question_text: text,
          game_phase: 'answering',
        }).eq('id', gameId);
        if (error) return respond({ error: error.message }, 409);
        return respond({ ok: true });
      } catch (err) {
        return respond({ error: (err as Error).message }, 400);
      }
    }

    if (action === 'spend_highlight') {
      if (game.game_phase !== 'voting-question') return respond({ error: 'highlight is closed' }, 409);
      const credits = { ...((game.player_credits as Record<string, number>) ?? {}) };
      if ((credits[wallet] ?? 100) < 10) return respond({ error: 'not enough tokens' }, 409);
      credits[wallet] = (credits[wallet] ?? 100) - 10;
      const { error } = await supabase.from('games').update({ player_credits: credits }).eq('id', gameId);
      if (error) return respond({ error: error.message }, 409);
      return respond({ player_credits: credits });
    }

    if (action === 'cast_stake_vote') {
      try {
        if (game.status !== 'playing' && game.status !== 'voting') {
          return respond({ error: 'voting is closed' }, 409);
        }
        if (!['storyteller-voting', 'voting-honesty', 'voting'].includes(String(game.game_phase ?? ''))) {
          return respond({ error: 'stake vote is closed' }, 409);
        }
        const vote = sanitizeVote(body.vote);
        const stake = sanitizeStake(body.stake);
        const { data, error } = await supabase.rpc('cast_stake_vote_server', {
          p_game_id: gameId,
          p_wallet: wallet,
          p_vote: vote,
          p_stake: stake,
        });
        if (error) return respond({ error: error.message }, 409);
        return respond(data ?? { ok: true });
      } catch (err) {
        return respond({ error: (err as Error).message }, 400);
      }
    }

    if (action === 'join_player') {
      const name = sanitizeDisplayName(body.name);
      const { data: roster } = await supabase.from('players').select('wallet_address, display_name').eq('game_id', gameId);
      const already = (roster ?? []).find((player) => player.wallet_address === wallet);
      const duplicateName = (roster ?? []).some((player) =>
        player.wallet_address !== wallet && String(player.display_name ?? '').toLowerCase() === name.toLowerCase()
      );
      try {
        assertJoinAllowed({
          status: game.status,
          seatedCount: (roster ?? []).length,
          alreadySeated: Boolean(already),
          duplicateName,
        });
      } catch (err) {
        return respond({ error: (err as Error).message }, 409);
      }
      if (already) return respond(already);
      const { data, error } = await supabase.from('players').insert({
        game_id: gameId,
        wallet_address: wallet,
        display_name: name,
        has_paid: true,
        is_ready: false,
      }).select().single();
      if (error) return respond({ error: error.message }, 409);
      return respond(data);
    }

    if (action === 'ready_player') {
      if (game.status !== 'waiting') return respond({ error: 'ready is only open while waiting' }, 409);
      const { error } = await supabase.from('players').update({ is_ready: true }).eq('game_id', gameId).eq('wallet_address', wallet);
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'leave_player') {
      const target = body.target ?? wallet;
      if (target !== wallet && !isHost) return respond({ error: 'only the host can remove another player' }, 403);
      const { error } = await supabase.from('players').delete().eq('game_id', gameId).eq('wallet_address', target);
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'cast_vote') {
      if (game.status !== 'playing' && game.status !== 'voting') {
        return respond({ error: 'voting is closed' }, 409);
      }
      try {
        const vote = sanitizeVote(body.vote);
        const { data, error } = await supabase.from('votes').insert({
          game_id: gameId,
          match_id: game.match_id ?? body.matchId,
          round: body.round ?? game.current_round,
          voter_wallet: wallet,
          vote,
        }).select().single();
        if (error) return respond({ error: error.message }, 409);
        return respond(data);
      } catch (err) {
        return respond({ error: (err as Error).message }, 400);
      }
    }

    if (action === 'submit_question') {
      if (game.status !== 'playing' || game.game_phase !== 'submitting-questions') {
        return respond({ error: 'question submit is closed' }, 409);
      }
      let text: string;
      try {
        text = sanitizeQuestionText(body.questionText);
      } catch (err) {
        return respond({ error: (err as Error).message }, 400);
      }
      const { data, error } = await supabase.from('question_submissions').insert({
        game_id: gameId,
        match_id: game.match_id ?? body.matchId,
        round: body.round ?? game.current_round,
        submitter_wallet: wallet,
        question_text: text,
      }).select().single();
      if (error) return respond({ error: error.message }, 409);
      return respond(data);
    }

    if (action === 'place_prediction') {
      if (!['waiting', 'playing', 'voting'].includes(String(game.status ?? ''))) {
        return respond({ error: 'predictions are closed' }, 409);
      }
      const prediction = body as { bettorName?: string; predictedWinner?: string; amountLamports?: number };
      try {
        const amount = sanitizeLamports(prediction.amountLamports ?? body.amount);
        const winner = String(prediction.predictedWinner ?? body.target ?? '').trim();
        if (winner.length < 8) return respond({ error: 'predicted winner required' }, 400);
        const { data, error } = await supabase.from('predictions').insert({
          game_id: gameId,
          bettor_wallet: wallet,
          bettor_name: sanitizeDisplayName(prediction.bettorName ?? body.name ?? body.displayName),
          predicted_winner_wallet: winner,
          amount_lamports: amount,
        }).select().single();
        if (error) return respond({ error: error.message }, 409);
        return respond(data);
      } catch (err) {
        return respond({ error: (err as Error).message }, 400);
      }
    }

    if (action === 'name_consent') {
      const { error } = await supabase.from('name_consent').upsert({
        game_id: gameId,
        match_id: body.matchId ?? game.match_id,
        wallet,
        show_name: Boolean((body as { showName?: boolean }).showName),
      });
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    return respond({ error: 'unknown action' }, 400);
  } catch (err) {
    return respond({ error: (err as Error).message ?? 'internal error' }, 500);
  }
}

if (import.meta.main) {
  serve((req) => handleGameAction(req));
}
