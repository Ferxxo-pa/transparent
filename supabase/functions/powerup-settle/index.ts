// Authoritative circulation settlement. Devnet only.
// Draw state and transfer state are stored separately. A retry finishes only
// transfers that are still open, to the recipient drawn the first time.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { jsonResponse, corsHeadersForRequest } from '../_shared/gameAuth.ts';
import { verifyPrivyAccessToken } from '../_shared/privyAuth.ts';
import { drawRecipient } from '../_shared/circulation.ts';
import { localFixtureEnabled } from '../_shared/walletIdentity.ts';

serve(async (req) => {
  const cors = corsHeadersForRequest(req);
  const respond = (body: unknown, status = 200) => jsonResponse(body, status, cors);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if ((Deno.env.get('SOLANA_NETWORK') ?? 'devnet') !== 'devnet') return respond({ error: 'devnet only' }, 400);
  const authorization = req.headers.get('authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return respond({ error: 'authorization required' }, 401);
  const scheduled = authorization === `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''}`;
  if (!scheduled) {
    const privy = req.headers.get('x-privy-token') ?? '';
    try {
      await verifyPrivyAccessToken(privy, Deno.env.get('PRIVY_APP_ID') ?? '');
    } catch {
      return respond({ error: 'player login required' }, 401);
    }
  }

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const body = req.method === 'POST' ? await req.json().catch(() => ({})) as { gameId?: string } : {};
  const abandonBefore = new Date(Date.now() - 90_000).toISOString();
  const chainOn = Deno.env.get('POWERUP_CHAIN_ENABLED') === 'true';
  if (chainOn) {
    const recover = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/powerup-escrow`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}` },
      body: JSON.stringify({ action: 'recover' }),
    }).catch(() => null);
    const recoverBody = recover ? await recover.json().catch(() => null) as { ok?: boolean; recovered?: number } | null : null;
    if (!recover || recover.status === 404 || !recover.ok || !recoverBody || recoverBody.ok !== true || typeof recoverBody.recovered !== 'number') {
      return respond({ error: 'deposit recovery is incomplete', status: recover?.status ?? 0 }, 409);
    }
  }
  const { data: unfinished, error: unfinishedError } = await supabase.from('games').select('id, status, host_seen_at, powerup_state, match_id');
  if (unfinishedError) return respond({ error: unfinishedError.message }, 500);
  const { data: openRows } = await supabase.from('powerup_receipts').select('game_id, match_id, card_id, accepted, deposit_state, reconciled');
  const { data: drawRows } = await supabase.from('powerup_draws').select('match_id, card_id, transfer_status, transfer_sig, transfer_confirmed_at');
  const openGames = new Set((openRows ?? []).filter((row) => !row.reconciled && ['broadcast', 'confirmed', 'return_pending'].includes(String(row.deposit_state))).map((row) => row.game_id));
  const missingDraw = new Set((openRows ?? []).filter((row) => row.accepted && row.deposit_state === 'applied' && !(drawRows ?? []).some((draw) => draw.match_id === row.match_id && draw.card_id === row.card_id && draw.transfer_status === 'transferred' && draw.transfer_sig && draw.transfer_confirmed_at)).map((row) => row.game_id));
  const recoverable = (unfinished ?? []).filter((game) => {
    const state = (game.powerup_state ?? {}) as { plays?: unknown[]; circulated?: boolean };
    const stale = !game.host_seen_at || game.host_seen_at < abandonBefore;
    if (openGames.has(game.id) || missingDraw.has(game.id)) return true;
    if (game.status === 'playing' && stale) return true;
    if (game.status === 'gameover' && (state.plays?.length ?? 0) > 0 && !state.circulated) return true;
    return false;
  }).map((game) => game.id);
  if (body.gameId) {
    const { data: requested } = await supabase.from('games').select('id, status, host_seen_at').eq('id', body.gameId).maybeSingle();
    const stale = !requested?.host_seen_at || requested.host_seen_at < abandonBefore;
    if (requested?.status === 'playing' && !stale) return respond({ error: 'match is still active' }, 409);
  }
  const ids = body.gameId ? [body.gameId] : recoverable;

  let last: unknown = null;
  const failures: Array<{ gameId: string; error: string }> = [];
  for (const gameId of ids) {
    const { data: game, error: gameError } = await supabase.from('games').select('powerup_state, status, match_id').eq('id', gameId).maybeSingle();
    if (gameError || !game) {
      failures.push({ gameId, error: gameError?.message ?? 'game missing' });
      continue;
    }
    const matchId = game.match_id;
    const settleOwner = crypto.randomUUID();
    const { data: locked } = await supabase.rpc('claim_settlement', { p_game_id: gameId, p_match_id: matchId, p_owner: settleOwner });
    if (!locked) {
      failures.push({ gameId, error: 'settlement is already running' });
      continue;
    }
    const { data: lockedGame, error: lockedError } = await supabase.from('games').select('powerup_state, status, match_id').eq('id', gameId).maybeSingle();
    if (lockedError || !lockedGame || lockedGame.match_id !== matchId) {
      await supabase.from('games').update({ settle_lock: null, settle_lock_at: null }).eq('id', gameId).eq('settle_lock', settleOwner);
      failures.push({ gameId, error: lockedError?.message ?? 'game changed before settlement' });
      continue;
    }
    game.powerup_state = lockedGame.powerup_state;
    game.status = lockedGame.status;
    const { data: openReceipts, error: receiptError } = await supabase.from('powerup_receipts')
      .select('id, deposit_state, accepted, reconciled')
      .eq('game_id', gameId)
      .eq('reconciled', false)
      .in('deposit_state', ['broadcast', 'confirmed', 'return_pending']);
    if (receiptError) {
      await supabase.from('games').update({ settle_lock: null, settle_lock_at: null }).eq('id', gameId).eq('settle_lock', settleOwner);
      failures.push({ gameId, error: receiptError.message });
      continue;
    }
    if ((openReceipts ?? []).length > 0) {
      await supabase.from('games').update({ settle_lock: null, settle_lock_at: null }).eq('id', gameId).eq('settle_lock', settleOwner);
      failures.push({ gameId, error: 'unresolved deposit receipts remain' });
      continue;
    }
    const state = (game.powerup_state ?? {}) as {
      hands?: Record<string, Array<Record<string, unknown>>>;
      plays?: Array<{ cardId: string; playerWallet: string; kind: string }>;
      roster?: string[];
      draws?: Array<{ cardId: string; from: string; to: string; seed: string }>;
      archive?: Record<string, Array<Record<string, unknown>>>;
    };
    const roster = state.roster ?? [];
    if (roster.length < 3) {
      await supabase.from('games').update({ settle_lock: null, settle_lock_at: null }).eq('id', gameId).eq('settle_lock', settleOwner);
      if (body.gameId) return respond({ error: 'circulation needs 3 players' }, 400);
      failures.push({ gameId, error: 'circulation needs 3 players' });
      continue;
    }
    const { data: storedDraws, error: drawReadError } = await supabase.from('powerup_draws').select('*').eq('match_id', matchId);
    if (drawReadError) {
      await supabase.from('games').update({ settle_lock: null, settle_lock_at: null }).eq('id', gameId).eq('settle_lock', settleOwner);
      failures.push({ gameId, error: drawReadError.message });
      continue;
    }
    const draws: Array<{ cardId: string; from: string; to: string; seed: string }> = [];
    const hands = { ...(state.hands ?? {}) };
    const archive = { ...(state.archive ?? {}) };
    let pending = false;
    const rebuilt = new Set<string>();
    const applyMoved = async (play: { cardId: string; playerWallet: string; kind: string }, recipient: string, seed: string) => {
      const { data: settledCard } = await supabase.from('powerup_cards').select('*').eq('id', play.cardId).maybeSingle();
      const moved = {
        id: play.cardId,
        serial: String(settledCard?.serial ?? ''),
        kind: String(settledCard?.kind ?? play.kind),
        ownerWallet: recipient,
        edition: String(settledCard?.edition ?? 'first'),
        gamesPlayed: Number(settledCard?.games_played ?? 0),
        tablesPlayed: Number(settledCard?.tables_played ?? 0),
        uses: Number(settledCard?.uses ?? 0),
      };
      if (!draws.some((d) => d.cardId === play.cardId)) draws.push({ cardId: play.cardId, from: play.playerWallet, to: recipient, seed });
      for (const id of Object.keys(hands)) hands[id] = (hands[id] ?? []).filter((c) => c.id !== play.cardId);
      hands[recipient] = [...(hands[recipient] ?? []).filter((c) => c.id !== play.cardId), moved];
      archive[play.playerWallet] = [...(archive[play.playerWallet] ?? []).filter((c) => c.id !== play.cardId), moved];
      rebuilt.add(play.cardId);
    };
    for (const play of state.plays ?? []) {
      const stored = (storedDraws ?? []).find((row) => row.card_id === play.cardId && row.transfer_status === 'transferred' && row.counts_applied);
      if (!stored) continue;
      await applyMoved(play, String(stored.recipient), String(stored.seed));
    }
    for (const play of state.plays ?? []) {
      if (rebuilt.has(play.cardId)) continue;
      const seed = `${matchId}:${play.cardId}`;
      const stored = (storedDraws ?? []).find((row) => row.card_id === play.cardId);
      const { data: owned, error: ownedError } = await supabase.from('powerup_cards').select('owner_wallet').eq('id', play.cardId).maybeSingle();
      if (ownedError) {
        pending = true;
        continue;
      }
      const proposed = stored?.recipient ? String(stored.recipient) : drawRecipient(roster, play.playerWallet, seed, owned?.owner_wallet ?? undefined);
      if (!proposed) continue;
      const owner = crypto.randomUUID();
      const { data: claimed, error: claimError } = await supabase.rpc('claim_draw', {
        p_match_id: matchId,
        p_game_id: gameId,
        p_card_id: play.cardId,
        p_seed: seed,
        p_recipient: proposed,
        p_owner: owner,
      });
      const logged = Array.isArray(claimed) ? claimed[0] : claimed;
      const recipient = logged?.recipient ?? proposed;
      if (claimError || !logged) {
        pending = true;
        continue;
      }
      if (logged?.transfer_status === 'transferred' && logged?.counts_applied) {
        await applyMoved(play, recipient, seed);
        continue;
      }
      if (logged.lease_owner !== owner) {
        pending = true;
        continue;
      }
      let signature = logged.transfer_sig as string | null;
      if (chainOn) {
        const chain = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/powerup-chain`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}` },
          body: JSON.stringify({ action: 'transfer', cardId: play.cardId, recipient, matchId, leaseOwner: owner }),
        });
        const result = await chain.json().catch(() => ({})) as { stubbed?: boolean; ok?: boolean; signature?: string };
        if (!chain.ok || result.stubbed || !result.ok || !result.signature) {
          pending = true;
          continue;
        }
        signature = result.signature;
      }
      if (!chainOn) {
        if (!localFixtureEnabled()) {
          pending = true;
          continue;
        }
        if (!signature) signature = `fixture-${matchId}-${play.cardId}`;
        const { error: sigError } = await supabase.from('powerup_draws').update({ transfer_sig: signature, transfer_confirmed_at: new Date().toISOString() }).eq('match_id', matchId).eq('card_id', play.cardId).eq('lease_owner', owner);
        if (sigError) {
          pending = true;
          continue;
        }
      }
      if (!signature) {
        pending = true;
        continue;
      }
      const { error: finalizeError } = await supabase.rpc('finalize_transfer', { p_match_id: matchId, p_card_id: play.cardId, p_recipient: recipient, p_sig: signature, p_lease_owner: owner });
      if (finalizeError) {
        pending = true;
        continue;
      }
      await applyMoved(play, recipient, seed);
    }
    const applied = (openReceipts ?? []).length === 0;
    const { data: appliedRows } = await supabase.from('powerup_receipts').select('card_id').eq('game_id', gameId).eq('match_id', matchId).eq('accepted', true).eq('deposit_state', 'applied');
    const { data: confirmedDraws } = await supabase.from('powerup_draws').select('card_id, transfer_status, transfer_sig, transfer_confirmed_at').eq('match_id', matchId);
    const missing = (appliedRows ?? []).some((row) => !(confirmedDraws ?? []).some((draw) => draw.card_id === row.card_id && draw.transfer_status === 'transferred' && draw.transfer_sig && draw.transfer_confirmed_at));
    const complete = !pending && applied && !missing;
    const powerups = { ...state, hands, archive, draws, circulated: complete, settledAt: complete ? Date.now() : undefined, settlement: complete ? 'settled' : 'pending' };
    const stale = game.status === 'playing';
    const { data: finished, error: writeError } = await supabase.rpc('finish_circulation', {
      p_game_id: gameId,
      p_match_id: matchId,
      p_owner: settleOwner,
      p_state: powerups,
      p_status: stale && complete ? 'gameover' : game.status,
    });
    if (writeError || !finished || !complete) failures.push({ gameId, error: writeError?.message ?? 'settlement pending' });
    last = powerups;
  }
  const incomplete = failures.length > 0;
  if (scheduled) {
    const { error: schedError } = await supabase.from('scheduler_runs').upsert({
      job: 'powerup-settle',
      last_success_at: incomplete ? null : new Date().toISOString(),
      last_error: incomplete ? JSON.stringify(failures) : null,
    });
    if (schedError) return respond({ ok: false, scheduled, failures, error: schedError.message }, 500);
  }
  return respond({ ok: !incomplete, scheduled, powerups: last, failures }, incomplete ? 409 : 200);
}, { port: Number(Deno.env.get('PORT') ?? '8000') });
