// Authoritative circulation settlement. Devnet only.
// Draw state and transfer state are stored separately. A retry finishes only
// transfers that are still open, to the recipient drawn the first time.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { jsonResponse, corsHeadersForRequest } from '../_shared/gameAuth.ts';
import { verifyPrivyAccessToken } from '../_shared/privyAuth.ts';

function draw(roster: string[], playedBy: string, seed: string, owner?: string): string | null {
  const pool = roster.filter((id) => id && id !== playedBy && id !== owner);
  if (pool.length < 2) return null;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return pool[Math.abs(hash) % pool.length] ?? null;
}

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
  const { data: abandoned } = await supabase.from('games').select('id').eq('status', 'playing').lt('host_seen_at', abandonBefore);
  const { data: unfinished } = await supabase.from('games').select('id, status, host_seen_at, powerup_state').in('status', ['playing', 'gameover']);
  const recoverable = (unfinished ?? []).filter((game) => {
    const state = (game.powerup_state ?? {}) as { plays?: unknown[]; circulated?: boolean };
    const stale = !game.host_seen_at || game.host_seen_at < abandonBefore;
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
  for (const gameId of ids) {
    const { data: game } = await supabase.from('games').select('powerup_state, status, match_id').eq('id', gameId).maybeSingle();
    const matchId = game?.match_id;
    const state = (game?.powerup_state ?? {}) as {
      hands?: Record<string, Array<Record<string, unknown>>>;
      plays?: Array<{ cardId: string; playerWallet: string; kind: string }>;
      roster?: string[];
      draws?: Array<{ cardId: string; from: string; to: string; seed: string }>;
      archive?: Record<string, Array<Record<string, unknown>>>;
    };
    const roster = state.roster ?? [];
    if (roster.length < 3) {
      if (body.gameId) return respond({ error: 'circulation needs 3 players' }, 400);
      continue;
    }
    const draws = [...(state.draws ?? [])];
    const hands = { ...(state.hands ?? {}) };
    const archive = { ...(state.archive ?? {}) };
    let pending = false;
    for (const play of state.plays ?? []) {
      const seed = `${matchId}:${play.cardId}`;
      const { data: owned } = await supabase.from('powerup_cards').select('owner_wallet').eq('id', play.cardId).maybeSingle();
      const proposed = draw(roster, play.playerWallet, seed, owned?.owner_wallet ?? undefined);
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
        if (!draws.some((d) => d.cardId === play.cardId)) draws.push({ cardId: play.cardId, from: play.playerWallet, to: recipient, seed });
        continue;
      }
      if (logged.lease_owner !== owner) {
        pending = true;
        continue;
      }
      let signature = logged.transfer_sig as string | null;
      const chainOn = Deno.env.get('POWERUP_CHAIN_ENABLED') === 'true';
      if (logged.transfer_attempt_at && !signature) {
        const { data: current } = await supabase.from('powerup_cards').select('owner_wallet').eq('id', play.cardId).maybeSingle();
        if (current?.owner_wallet === recipient) {
          pending = true;
          continue;
        }
      }
      if (chainOn && !signature) {
        const { error: attemptError } = await supabase.from('powerup_draws').update({ transfer_attempt_at: new Date().toISOString() }).eq('match_id', matchId).eq('card_id', play.cardId).eq('lease_owner', owner);
        if (attemptError) {
          pending = true;
          continue;
        }
        const chain = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/powerup-chain`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}` },
          body: JSON.stringify({ action: 'transfer', cardId: play.cardId, recipient }),
        });
        const result = await chain.json().catch(() => ({})) as { stubbed?: boolean; ok?: boolean; signature?: string };
        if (!chain.ok || result.stubbed || !result.ok) {
          pending = true;
          continue;
        }
        if (!result.signature) {
          pending = true;
          continue;
        }
        signature = result.signature;
        const { error: sigError } = await supabase.from('powerup_draws').update({ transfer_sig: signature }).eq('match_id', matchId).eq('card_id', play.cardId).eq('lease_owner', owner);
        if (sigError) {
          pending = true;
          continue;
        }
      }
      const { data: minted } = await supabase.from('powerup_cards').select('mint_address').eq('id', play.cardId).maybeSingle();
      if (!chainOn && minted?.mint_address && Deno.env.get('POWERUP_LOCAL_FIXTURE') !== 'true') {
        pending = true;
        continue;
      }
      if (!chainOn && !signature) signature = `fixture-${matchId}-${play.cardId}`;
      if (!signature) {
        pending = true;
        continue;
      }
      if (!chainOn) {
        const { error: sigError } = await supabase.from('powerup_draws').update({ transfer_sig: signature }).eq('match_id', matchId).eq('card_id', play.cardId).eq('lease_owner', owner);
        if (sigError) {
          pending = true;
          continue;
        }
      }
      const { error: finalizeError } = await supabase.rpc('finalize_transfer', { p_match_id: matchId, p_card_id: play.cardId, p_recipient: recipient, p_sig: signature, p_lease_owner: owner });
      if (finalizeError) {
        pending = true;
        continue;
      }
      const { data: row } = await supabase.from('powerup_cards').select('*').eq('id', play.cardId).maybeSingle();
      const gamesPlayed = Number(row?.games_played ?? 0);
      const tablesPlayed = Number(row?.tables_played ?? 0);
      const uses = Number(row?.uses ?? 0);
      const moved = {
        id: play.cardId,
        serial: String(row?.serial ?? ''),
        kind: String(row?.kind ?? play.kind),
        ownerWallet: recipient,
        edition: String(row?.edition ?? 'first'),
        gamesPlayed,
        tablesPlayed,
        uses,
      };
      if (!draws.some((d) => d.cardId === play.cardId)) draws.push({ cardId: play.cardId, from: play.playerWallet, to: recipient, seed });
      for (const id of Object.keys(hands)) hands[id] = (hands[id] ?? []).filter((c) => c.id !== play.cardId);
      hands[recipient] = [...(hands[recipient] ?? []), moved];
      archive[play.playerWallet] = [...(archive[play.playerWallet] ?? []).filter((c) => c.id !== play.cardId), moved];
    }
    const powerups = { ...state, hands, archive, draws, circulated: !pending, settledAt: pending ? undefined : Date.now(), settlement: pending ? 'pending' : 'settled' };
    const stale = game?.status === 'playing';
    await supabase.from('games').update({
      powerup_state: powerups,
      status: stale && !pending ? 'gameover' : game?.status,
    }).eq('id', gameId).eq('match_id', matchId);
    last = powerups;
  }
  const incomplete = Boolean(last && (last as { settlement?: string }).settlement === 'pending');
  if (scheduled) {
    await supabase.from('scheduler_runs').upsert({
      job: 'powerup-settle',
      last_success_at: incomplete ? null : new Date().toISOString(),
      last_error: incomplete ? 'settlement pending' : null,
    });
  }
  return respond({ ok: !incomplete, scheduled, powerups: last }, incomplete ? 409 : 200);
});
