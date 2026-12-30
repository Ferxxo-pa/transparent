// Authenticated game mutations. The browser anon key cannot call the RPCs.
// This function verifies the Privy login, binds the Solana wallet, and then
// calls the service-role RPC with that wallet and the player session token.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeadersForRequest, jsonResponse } from '../_shared/gameAuth.ts';
import { resolveSolanaWallet } from '../_shared/walletIdentity.ts';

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
};

const HOST_ACTIONS = new Set(['start_table', 'reset_match', 'initialize_next_round', 'start_liar_round']);

serve(async (req) => {
  const cors = corsHeadersForRequest(req);
  const respond = (body: unknown, status = 200) => jsonResponse(body, status, cors);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const body = (await req.json()) as Body;
    const action = body.action ?? '';
    const gameId = body.gameId ?? '';
    if (!action) return respond({ error: 'action required' }, 400);
    if (!gameId && action !== 'create_game' && action !== 'waitlist_join') {
      return respond({ error: 'action and gameId required' }, 400);
    }

    const supabaseEarly = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );
    if (action === 'waitlist_join') {
      const entry = body as { email?: string; displayName?: string };
      const email = (entry.email ?? '').trim().toLowerCase();
      if (!email.includes('@')) return respond({ error: 'email required' }, 400);
      const { error } = await supabaseEarly.from('waitlist').upsert(
        { email, name: entry.displayName ?? null },
        { onConflict: 'email', ignoreDuplicates: true },
      );
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    const token = req.headers.get('x-privy-token') ?? '';
    let wallet: string;
    try {
      const resolved = await resolveSolanaWallet({
        token,
        wallet: body.wallet ?? '',
        walletMessage: body.walletMessage,
        walletSignature: body.walletSignature,
      });
      wallet = resolved.wallet;
    } catch (err) {
      return respond({ error: (err as Error).message }, 401);
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    if (action === 'upsert_stats') {
      const stats = body as { displayName?: string; stats?: Record<string, unknown> };
      const { error } = await supabase.from('player_stats').upsert({
        wallet_address: wallet,
        display_name: stats.displayName,
        ...(stats.stats ?? {}),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'wallet_address' });
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'create_game') {
      const created = body as { game?: Record<string, unknown> };
      const row = { ...(created.game ?? {}), host_wallet: wallet, status: 'waiting' };
      const { data, error } = await supabase.from('games').insert(row).select().single();
      if (error) return respond({ error: error.message }, 409);
      return respond(data);
    }

    const { data: game, error: gameErr } = await supabase
      .from('games')
      .select('id, host_wallet, status, game_phase, current_hot_seat_player')
      .eq('id', gameId)
      .maybeSingle();
    if (gameErr || !game) return respond({ error: 'game not found' }, 404);

    const { data: seated } = await supabase
      .from('players')
      .select('wallet_address')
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
        p_name: body.name ?? 'player',
      });
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'update_game') {
      const updates = (body as { updates?: Record<string, unknown> }).updates;
      if (!updates || typeof updates !== 'object') return respond({ error: 'updates required' }, 400);
      const { error } = await supabase.from('games').update(updates).eq('id', gameId);
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'join_player') {
      const { data, error } = await supabase.from('players').upsert({
        game_id: gameId,
        wallet_address: wallet,
        display_name: body.name ?? 'player',
        has_paid: true,
      }, { onConflict: 'game_id,wallet_address' }).select().single();
      if (error) return respond({ error: error.message }, 409);
      return respond(data);
    }

    if (action === 'ready_player') {
      const { error } = await supabase.from('players').update({ is_ready: true }).eq('game_id', gameId).eq('wallet_address', wallet);
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'leave_player') {
      const target = (body as { target?: string }).target ?? wallet;
      if (target !== wallet && !isHost) return respond({ error: 'only the host can remove another player' }, 403);
      const { error } = await supabase.from('players').delete().eq('game_id', gameId).eq('wallet_address', target);
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'cast_vote') {
      const { data, error } = await supabase.from('votes').insert({
        game_id: gameId,
        match_id: body.matchId,
        round: body.round,
        voter_wallet: wallet,
        vote: (body as { vote?: string }).vote,
      }).select().single();
      if (error) return respond({ error: error.message }, 409);
      return respond(data);
    }

    if (action === 'submit_question') {
      const { data, error } = await supabase.from('question_submissions').insert({
        game_id: gameId,
        match_id: body.matchId,
        round: body.round,
        submitter_wallet: wallet,
        question_text: (body as { questionText?: string }).questionText,
      }).select().single();
      if (error) return respond({ error: error.message }, 409);
      return respond(data);
    }

    if (action === 'place_prediction') {
      const prediction = body as { bettorName?: string; predictedWinner?: string; amountLamports?: number };
      const { data, error } = await supabase.from('predictions').insert({
        game_id: gameId,
        bettor_wallet: wallet,
        bettor_name: prediction.bettorName,
        predicted_winner_wallet: prediction.predictedWinner,
        amount_lamports: prediction.amountLamports,
      }).select().single();
      if (error) return respond({ error: error.message }, 409);
      return respond(data);
    }

    if (action === 'name_consent') {
      const consent = body as { matchId?: string; showName?: boolean };
      const { error } = await supabase.from('name_consent').upsert({
        game_id: gameId,
        match_id: consent.matchId,
        wallet,
        show_name: Boolean(consent.showName),
      });
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    if (action === 'upsert_stats') {
      const stats = body as { displayName?: string; stats?: Record<string, unknown> };
      const { error } = await supabase.from('player_stats').upsert({
        wallet_address: wallet,
        display_name: stats.displayName,
        ...(stats.stats ?? {}),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'wallet_address' });
      if (error) return respond({ error: error.message }, 409);
      return respond({ ok: true });
    }

    return respond({ error: 'unknown action' }, 400);
  } catch (err) {
    return respond({ error: (err as Error).message ?? 'internal error' }, 500);
  }
});
