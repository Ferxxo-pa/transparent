// Authoritative circulation settlement. Devnet only.
// Draws one recipient per played card, transfers the asset, then updates ownership and history.
// A retry reuses the recorded recipient. Host absence for 90s also settles.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { jsonResponse, corsHeadersForRequest } from '../_shared/gameAuth.ts';

function draw(roster: string[], playedBy: string, seed: string): string | null {
  const pool = roster.filter((id) => id && id !== playedBy);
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

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const body = req.method === 'POST' ? await req.json().catch(() => ({})) as { gameId?: string } : {};

  const abandonBefore = new Date(Date.now() - 90_000).toISOString();
  const { data: abandoned } = await supabase
    .from('games')
    .select('id')
    .eq('status', 'playing')
    .lt('host_seen_at', abandonBefore);
  const ids = body.gameId ? [body.gameId] : (abandoned ?? []).map((g) => g.id);

  let last: unknown = null;
  for (const gameId of ids) {
    const { data: game } = await supabase.from('games').select('powerup_state, status').eq('id', gameId).maybeSingle();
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
    for (const play of state.plays ?? []) {
      const { data: logged } = await supabase.from('powerup_draws').select('recipient, seed').eq('game_id', gameId).eq('card_id', play.cardId).maybeSingle();
      const seed = logged?.seed ?? `${gameId}:${play.cardId}:${crypto.randomUUID()}`;
      const recipient = logged?.recipient ?? draw(roster, play.playerWallet, seed);
      if (!recipient) continue;
      if (!logged) {
        await supabase.from('powerup_draws').insert({ game_id: gameId, card_id: play.cardId, seed, recipient });
      }
      const chainOn = Deno.env.get('POWERUP_CHAIN_ENABLED') === 'true';
      if (chainOn) {
        const chain = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/powerup-chain`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}` },
          body: JSON.stringify({ action: 'transfer', cardId: play.cardId, recipient }),
        });
        const result = await chain.json().catch(() => ({})) as { stubbed?: boolean; ok?: boolean };
        if (!chain.ok || result.stubbed || !result.ok) {
          return respond({ error: 'transfer not confirmed', recipient, seed }, 409);
        }
      }
      const { data: row } = await supabase.from('powerup_cards').select('*').eq('id', play.cardId).maybeSingle();
      const gamesPlayed = Number(row?.games_played ?? 0) + (logged ? 0 : 1);
      const tablesPlayed = Number(row?.tables_played ?? 0) + (logged ? 0 : 1);
      const uses = Number(row?.uses ?? 0) + (logged ? 0 : 1);
      await supabase.from('powerup_cards').update({
        owner_wallet: recipient,
        games_played: gamesPlayed,
        tables_played: tablesPlayed,
        uses,
      }).eq('id', play.cardId);
      const moved = {
        id: play.cardId,
        serial: String(row?.serial ?? ''),
        kind: String(row?.kind ?? play.kind),
        ownerWallet: recipient,
        edition: String(row?.edition ?? 'first'),
        gamesPlayed,
        tablesPlayed,
        uses,
        mintAddress: (row?.mint_address as string | null) ?? null,
      };
      if (!draws.some((d) => d.cardId === play.cardId)) draws.push({ cardId: play.cardId, from: play.playerWallet, to: recipient, seed });
      for (const id of Object.keys(hands)) hands[id] = (hands[id] ?? []).filter((c) => c.id !== play.cardId);
      hands[recipient] = [...(hands[recipient] ?? []), moved];
      for (const id of Object.keys(archive)) archive[id] = (archive[id] ?? []).filter((c) => c.id !== play.cardId);
      archive[play.playerWallet] = [...(archive[play.playerWallet] ?? []), moved];
    }
    const powerups = { ...state, hands, archive, draws, circulated: true, settledAt: Date.now() };
    await supabase.from('games').update({ powerup_state: powerups, status: game?.status === 'playing' ? 'gameover' : game?.status }).eq('id', gameId);
    last = powerups;
  }
  return respond({ ok: true, powerups: last });
});
