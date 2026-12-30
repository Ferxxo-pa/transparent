// Verify an NTAG424 SUN tap and open or join the table bound to that card.
// Single use: the rolling counter must advance. Short expiry is enforced by the client
// tap timestamp and again here. No geolocation.
// Dev taps are accepted only when CARD_KEY_DEV=true. Mainnet is not used.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { jsonResponse, corsHeadersForRequest } from '../_shared/gameAuth.ts';
import { resolveSolanaWallet } from '../_shared/walletIdentity.ts';
import { diversifyKey, parseHexKey, verifySun } from '../_shared/ntag424.ts';

const TAP_TTL_MS = 30_000;
const DEV_UID = '04DE5F1EACC040';

function roomCode(): string {
  const a = Math.floor(100 + Math.random() * 900);
  const b = Math.floor(100 + Math.random() * 900);
  return `${a}-${b}`;
}

serve(async (req) => {
  const cors = corsHeadersForRequest(req);
  const respond = (body: unknown, status = 200) => jsonResponse(body, status, cors);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return respond({ error: 'method not allowed' }, 405);

  try {
    const body = await req.json() as {
      action?: 'reserve' | 'open' | 'approve';
      picc?: string;
      cmac?: string;
      savedAt?: number;
      wallet?: string;
      name?: string;
      dev?: boolean;
      reservation?: string;
      gameId?: string;
      guest?: string;
      questionMode?: string;
      spice?: string;
      walletMessage?: string;
      walletSignature?: string;
    };
    const supabaseEarly = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );
    if (body.action === 'reserve') {
      const savedAt = Number(body.savedAt ?? 0);
      if (!savedAt || Date.now() - savedAt > TAP_TTL_MS) {
        return respond({ error: 'Tap your card again to get a fresh link' }, 409);
      }
      let counter = 0;
      let uid = '';
      if (!(body.dev && Deno.env.get('CARD_KEY_DEV') === 'true')) {
        const metaKey = parseHexKey(Deno.env.get('NTAG424_SDM_META_KEY'));
        const master1 = parseHexKey(Deno.env.get('NTAG424_MASTER_KEY_1'));
        if (!metaKey || !master1) return respond({ error: 'card room is not configured' }, 503);
        const verified = verifySun({
          piccHex: body.picc ?? '',
          cmacHex: body.cmac ?? '',
          metaKey,
          fileReadKeyForUid: (id) => diversifyKey(master1, id, 1),
        });
        if (!verified.ok) return respond({ error: 'this tap could not be verified' }, 400);
        uid = verified.uidHex;
        counter = verified.counter;
        const { data: card } = await supabaseEarly.from('cards').select('id, last_counter, status').eq('uid_hex', uid).maybeSingle();
        if (!card || card.status === 'blocked') return respond({ error: 'this tap could not be verified' }, 400);
        if (verified.counter <= Number(card.last_counter ?? 0)) return respond({ error: 'Tap your card again to get a fresh link' }, 409);
      }
      const reservation = crypto.randomUUID();
      const { error: reserveError } = await supabaseEarly.rpc('reserve_card_tap', {
        p_id: reservation,
        p_uid: uid,
        p_counter: counter,
        p_picc: body.picc ?? null,
        p_cmac: body.cmac ?? null,
        p_dev: Boolean(body.dev && Deno.env.get('CARD_KEY_DEV') === 'true'),
      });
      if (reserveError) return respond({ error: reserveError.message }, 409);
      return respond({ ok: true, reservation });
    }
    if (body.action === 'approve') {
      const token = req.headers.get('x-privy-token') ?? '';
      const host = (body.wallet ?? '').trim();
      const guest = (body.guest ?? '').trim();
      if (!token || !host || !guest || !body.gameId) return respond({ error: 'host approval required' }, 401);
      try {
        const resolved = await resolveSolanaWallet({ token, wallet: host, requireProof: false });
        const { data: bound } = await supabaseEarly.from('privy_wallets').select('wallet').eq('user_id', resolved.userId).eq('wallet', host).maybeSingle();
        if (!bound && resolved.wallet !== host) return respond({ error: 'this login does not own the host wallet' }, 403);
        await supabaseEarly.from('privy_wallets').upsert({ user_id: resolved.userId, wallet: resolved.wallet });
      } catch {
        return respond({ error: 'this login does not own the host wallet' }, 403);
      }
      const { error: seatError } = await supabaseEarly.rpc('approve_card_join', { p_game_id: body.gameId, p_host: host, p_guest: guest });
      if (seatError) return respond({ error: seatError.message }, 409);
      return respond({ ok: true });
    }

    const wallet = (body.wallet ?? '').trim();
    if (!wallet) return respond({ error: 'wallet required' }, 400);

    let reserved = false;
    let reservedUid = '';
    if (body.reservation) {
      const { data: held } = await supabaseEarly.from('tap_reservations').select('*').eq('id', body.reservation).maybeSingle();
      if (held && Date.parse(String(held.expires_at)) > Date.now() && !held.used_at) {
        reserved = true;
        reservedUid = String(held.uid_hex ?? '');
        body.picc = body.picc ?? held.picc ?? undefined;
        body.cmac = body.cmac ?? held.cmac ?? undefined;
        body.dev = body.dev || Boolean(held.dev);
        if (held.wallet && body.wallet && held.wallet !== body.wallet) {
          return respond({ error: 'this tap belongs to another login' }, 409);
        }
      }
    }
    const savedAt = Number(body.savedAt ?? 0);
    if (!reserved && (!savedAt || Date.now() - savedAt > TAP_TTL_MS)) {
      return respond({ error: 'Tap your card again to get a fresh link' }, 409);
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    let uid = '';
    const devAllowed = Deno.env.get('CARD_KEY_DEV') === 'true';
    if (reserved && reservedUid) {
      uid = reservedUid;
    } else if (body.dev && devAllowed) {
      uid = DEV_UID;
    } else {
      const metaKey = parseHexKey(Deno.env.get('NTAG424_SDM_META_KEY'));
      const master1 = parseHexKey(Deno.env.get('NTAG424_MASTER_KEY_1'));
      if (!metaKey || !master1) return respond({ error: 'card room is not configured' }, 503);
      const verified = verifySun({
        piccHex: body.picc ?? '',
        cmacHex: body.cmac ?? '',
        metaKey,
        fileReadKeyForUid: (id) => diversifyKey(master1, id, 1),
      });
      if (!verified.ok) return respond({ error: 'this tap could not be verified' }, 400);
      uid = verified.uidHex;
      const { data: card } = await supabase.from('cards').select('id, last_counter, status').eq('uid_hex', uid).maybeSingle();
      if (!card || card.status === 'blocked') return respond({ error: 'this tap could not be verified' }, 400);
      if (verified.counter <= Number(card.last_counter ?? 0)) {
        return respond({ error: 'Tap your card again to get a fresh link' }, 409);
      }
      const { error: bumpErr } = await supabase
        .from('cards')
        .update({ last_counter: verified.counter, last_tap_at: new Date().toISOString() })
        .eq('id', card.id)
        .lt('last_counter', verified.counter);
      if (bumpErr) return respond({ error: 'could not use this tap' }, 500);
    }

    const { data: mapped } = await supabase
      .from('game_keys')
      .select('uid_hex, owner_wallet, first_finder')
      .eq('uid_hex', uid)
      .maybeSingle();
    const token = req.headers.get('x-privy-token') ?? '';
    if (!token) return respond({ error: 'log in to use this card' }, 401);
    try {
      const resolved = await resolveSolanaWallet({
        token,
        wallet,
        walletMessage: body.walletMessage,
        walletSignature: body.walletSignature,
      });
      const { error: bindError } = await supabase.from('privy_wallets').upsert({ user_id: resolved.userId, wallet: resolved.wallet });
      if (bindError) return respond({ error: 'could not bind this wallet' }, 500);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'log in to use this card';
      return respond({ error: message }, message.includes('does not own') ? 403 : 401);
    }
    const { data: powerup } = await supabase.from('powerup_cards').select('id, serial, kind, owner_wallet, mint_address, chain_status, nfc_serial, first_finder, games_played, tables_played, uses').eq('nfc_serial', uid).maybeSingle();
    if (powerup) {
      const chainEnabled = Deno.env.get('POWERUP_CHAIN_ENABLED') === 'true';
      if (!chainEnabled && powerup.owner_wallet === 'unclaimed') return respond({ error: 'power-up chain is disabled' }, 409);
      const { data: claim, error: claimError } = await supabase.rpc('begin_powerup_claim', { p_uid: uid, p_wallet: wallet, p_chain_enabled: chainEnabled });
      if (claimError || !claim) return respond({ error: claimError?.message ?? 'could not start the claim' }, 409);
      const started = Array.isArray(claim) ? claim[0] : claim;
      if (started.status === 'claimed') {
        const { data: owned } = await supabase.from('powerup_cards').select('*').eq('id', started.card_id).maybeSingle();
        const { data: history } = await supabase.from('powerup_history').select('from_wallet, to_wallet, event, created_at, tx_sig').eq('card_id', started.card_id).order('created_at', { ascending: true });
        const wallets = [...new Set((history ?? []).flatMap((row) => [row.from_wallet, row.to_wallet]).filter(Boolean).map(String))];
        const { data: named } = wallets.length
          ? await supabase.from('players').select('wallet_address, display_name').in('wallet_address', wallets)
          : { data: [] as Array<{ wallet_address: string; display_name: string }> };
        const names = new Map((named ?? []).map((row) => [String(row.wallet_address), String(row.display_name || '')]));
        const currentHolder = String(owned?.owner_wallet ?? '');
        const firstFinder = owned?.first_finder ?? null;
        const historyNamed = (history ?? []).map((row) => ({
          ...row,
          from_name: names.get(String(row.from_wallet ?? '')) || (row.from_wallet ? 'player' : 'custody'),
          to_name: names.get(String(row.to_wallet ?? '')) || (row.to_wallet ? 'player' : 'unknown'),
        }));
        const tapState = currentHolder === wallet ? 'current_owner' : 'former_owner';
        if (body.reservation) {
          const { error: usedError } = await supabase.from('tap_reservations').update({ used_at: new Date().toISOString(), wallet }).eq('id', body.reservation).is('used_at', null);
          if (usedError) return respond({ error: 'could not finish this tap' }, 409);
        }
        return respond({
          ok: true,
          action: 'claim-powerup',
          tapState,
          journey: true,
          card: owned,
          history: historyNamed,
          firstFinder,
          currentHolder,
        });
      }
      const chain = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/powerup-chain`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}` },
        body: JSON.stringify({ action: 'claim', cardId: started.card_id, recipient: wallet }),
      });
      const moved = await chain.json().catch(() => ({})) as { signature?: string; error?: string };
      if (!chain.ok || !moved.signature) return respond({ error: moved.error ?? 'claim transfer is still pending' }, 409);
      const { data: claimed, error: finishError } = await supabase.rpc('finish_powerup_claim', { p_claim: started.id, p_sig: moved.signature });
      if (finishError) return respond({ error: finishError.message }, 409);
      if (body.reservation) {
        const { error: usedError } = await supabase.from('tap_reservations').update({ used_at: new Date().toISOString(), wallet }).eq('id', body.reservation).is('used_at', null);
        if (usedError) return respond({ error: 'could not finish this tap' }, 409);
      }
      return respond({
        ok: true,
        action: 'claim-powerup',
        tapState: 'first_claim',
        card: claimed,
        firstFinder: wallet,
        currentHolder: wallet,
        history: [],
      });
    }
    if (!mapped) {
      await supabase.from('game_keys').insert({
        uid_hex: uid,
        owner_wallet: wallet,
        first_finder: wallet,
      });
    }

    const { data: open } = await supabase
      .from('games')
      .select('id, room_code, status, host_wallet')
      .eq('card_uid', uid)
      .in('status', ['waiting', 'playing', 'voting'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const name = (body.name ?? '').trim() || 'player';

    if (body.reservation) {
      const mode = ['classic', 'exposer', 'storyteller', 'liar', 'free-for-all'].includes(String(body.questionMode)) ? body.questionMode : 'classic';
      const { data: game, error } = await supabase.rpc('create_card_room', {
        p_reservation: body.reservation,
        p_uid: uid,
        p_wallet: wallet,
        p_name: name,
        p_mode: mode,
        p_spice: body.spice === 'spicy' ? 'spicy' : 'mild',
        p_room: roomCode(),
      });
      if (error || !game) return respond({ error: error?.message ?? 'could not open the table' }, 409);
      const created = Array.isArray(game) ? game[0] : game;
      const action = created.host_wallet === wallet && !open ? 'create' : (created.host_wallet === wallet ? 'rejoin' : 'join');
      return respond({ ok: true, action, roomCode: created.room_code, gameId: created.id });
    }
    if (!open) return respond({ error: 'tap reservation required' }, 409);

    const { data: seated } = await supabase
      .from('players')
      .select('wallet_address')
      .eq('game_id', open.id)
      .eq('wallet_address', wallet)
      .maybeSingle();
    if (!seated && open.status !== 'waiting') {
      return respond({ error: 'this table already started. ask the host to approve a join.' }, 409);
    }
    if (body.reservation) {
      const { error: seatError } = await supabase.rpc('finish_tap_seat', { p_reservation: body.reservation, p_game_id: open.id, p_wallet: wallet, p_name: name });
      if (seatError) return respond({ error: seatError.message }, 409);
    } else if (!seated && open.status === 'waiting') {
      const { error: insertError } = await supabase.from('players').insert({
        game_id: open.id,
        wallet_address: wallet,
        display_name: name,
        has_paid: true,
      });
      if (insertError) return respond({ error: 'could not seat the player' }, 409);
    }
    return respond({
      ok: true,
      action: seated ? 'rejoin' : 'join',
      roomCode: open.room_code,
      gameId: open.id,
    });
  } catch (err) {
    console.error('card-room', (err as Error).message);
    return respond({ error: 'could not use this tap' }, 500);
  }
}, { port: Number(Deno.env.get('PORT') ?? '8000') });
