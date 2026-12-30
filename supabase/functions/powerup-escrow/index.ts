// Devnet escrow for one power-up play.
// prepare registers an immutable intent, then builds a Core transfer.
// accept verifies the confirmed deposit against that intent, then records the play once.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createUmi } from 'npm:@metaplex-foundation/umi-bundle-defaults@0.9.2';
import { createSignerFromKeypair, publicKey, signerIdentity } from 'npm:@metaplex-foundation/umi@0.9.2';
import { fetchAsset, mplCore, transfer } from 'npm:@metaplex-foundation/mpl-core@1.2.0';
import { base58 } from 'npm:@metaplex-foundation/umi/serializers';
import { jsonResponse, corsHeadersForRequest } from '../_shared/gameAuth.ts';
import { resolveSolanaWallet } from '../_shared/walletIdentity.ts';
import { buildCoreEscrowTransaction } from '../_shared/coreEscrow.ts';
import { decodeCoreTransfer } from '../_shared/coreTransfer.ts';

function payerBytes(secret: string): Uint8Array {
  const trimmed = secret.trim();
  if (trimmed.startsWith('[')) return Uint8Array.from(JSON.parse(trimmed) as number[]);
  return base58.serialize(trimmed);
}

serve(async (req) => {
  const cors = corsHeadersForRequest(req);
  const respond = (body: unknown, status = 200) => jsonResponse(body, status, cors);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return respond({ error: 'method not allowed' }, 405);
  if ((Deno.env.get('SOLANA_NETWORK') ?? 'devnet') !== 'devnet') return respond({ error: 'escrow is devnet only' }, 400);

  const body = await req.json() as {
    action?: 'prepare' | 'accept' | 'confirm' | 'pending' | 'record' | 'cancel';
    receiptId?: string;
    gameId?: string;
    cardId?: string;
    wallet?: string;
    round?: number;
    kind?: string;
    txSig?: string;
    transaction?: string;
    walletMessage?: string;
    walletSignature?: string;
  };
  if (!body.gameId || !body.wallet) return respond({ error: 'receipt required' }, 400);
  if (body.action !== 'pending' && body.action !== 'cancel' && (!body.receiptId || !body.cardId)) return respond({ error: 'receipt required' }, 400);
  if (body.action === 'cancel' && !body.receiptId) return respond({ error: 'receipt required' }, 400);
  if (!(req.headers.get('authorization') ?? '').startsWith('Bearer ')) return respond({ error: 'authorization required' }, 401);
  const privy = req.headers.get('x-privy-token') ?? '';
  if (!privy) return respond({ error: 'player login required' }, 401);

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  try {
    const resolved = await resolveSolanaWallet({
      token: privy,
      wallet: body.wallet,
      walletMessage: body.walletMessage,
      walletSignature: body.walletSignature,
      requireProof: !(body.action === 'pending' && !body.walletSignature),
    });
    const { error: bindError } = await supabase.from('privy_wallets').upsert({ user_id: resolved.userId, wallet: resolved.wallet });
    if (bindError) return respond({ error: 'could not bind this wallet' }, 500);
  } catch (err) {
    const message = (err as Error).message;
    const status = message.includes('does not own') ? 403 : 401;
    return respond({ error: message }, status);
  }

  const chainOn = Deno.env.get('POWERUP_CHAIN_ENABLED') === 'true';
  const payer = Deno.env.get('SOLANA_DEVNET_PAYER_SECRET') ?? '';
  const collection = Deno.env.get('POWERUP_COLLECTION') ?? '';
  const rpc = Deno.env.get('SOLANA_RPC') ?? 'https://api.devnet.solana.com';
  const { data: gameRow } = await supabase.from('games').select('match_id, current_round, status').eq('id', body.gameId).maybeSingle();

  if (body.action === 'pending') {
    const { data: pending, error } = await supabase.from('powerup_receipts').select('*')
      .eq('player_wallet', body.wallet)
      .eq('accepted', false)
      .eq('reconciled', false)
      .in('deposit_state', ['unsigned', 'broadcast', 'confirmed'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return respond({ error: error.message }, 500);
    return respond({ ok: true, receipt: pending });
  }

  const { data: card } = await supabase.from('powerup_cards').select('*').eq('id', body.cardId).maybeSingle();
  if (!card || card.game_key) return respond({ error: 'card asset is not ready' }, 409);

  if (body.action === 'prepare') {
    const { data: intent, error: intentError } = await supabase.rpc('register_play_intent', {
      p_receipt: body.receiptId,
      p_game_id: body.gameId,
      p_card_id: body.cardId,
      p_wallet: body.wallet,
      p_round: body.round ?? 0,
    });
    if (intentError || !intent) return respond({ error: intentError?.message ?? 'could not register this play' }, 409);
    const locked = Array.isArray(intent) ? intent[0] : intent;
    if (!chainOn) {
      if (!payer) return respond({ error: 'escrow wallet is not configured' }, 503);
      const keypairBytes = payerBytes(payer);
      const umi = createUmi(rpc);
      const escrow = umi.eddsa.createKeypairFromSecretKey(keypairBytes).publicKey;
      const asset = String(card.mint_address || card.asset_id || card.id);
      const bytes = await buildCoreEscrowTransaction({ rpc, asset: card.mint_address || asset, owner: body.wallet, escrow: String(escrow), collection: collection || null });
      return respond({
        ok: true,
        chainRequired: true,
        network: 'devnet',
        asset: card.mint_address || asset,
        owner: body.wallet,
        escrow: String(escrow),
        intent: locked,
        transaction: btoa(String.fromCharCode(...bytes)),
      });
    }
    if (!payer || !card.mint_address) return respond({ error: 'card asset is not minted' }, 409);
    if (card.owner_wallet !== body.wallet) return respond({ error: 'this card is not in your hand' }, 403);
    const keypair = createUmi(rpc).eddsa.createKeypairFromSecretKey(payerBytes(payer));
    const bytes = await buildCoreEscrowTransaction({
      rpc,
      asset: card.mint_address,
      owner: body.wallet,
      escrow: String(keypair.publicKey),
      collection: collection || null,
    });
    return respond({
      ok: true,
      chainRequired: true,
      network: 'devnet',
      asset: card.mint_address,
      owner: body.wallet,
      escrow: String(keypair.publicKey),
      intent: locked,
      transaction: btoa(String.fromCharCode(...bytes)),
    });
  }

  if (body.action === 'record') {
    if (!body.txSig) return respond({ error: 'signed asset transfer required' }, 400);
    const { data: prior } = await supabase.from('powerup_receipts').select('*').eq('id', body.receiptId).maybeSingle();
    if (!prior?.intent_locked) return respond({ error: 'play intent required' }, 409);
    const { data: recorded, error } = await supabase.rpc('record_play_signature', { p_receipt: body.receiptId, p_sig: body.txSig });
    if (error) return respond({ error: error.message }, 409);
    return respond({ ok: true, receipt: recorded ?? { ...prior, pending_sig: body.txSig, deposit_state: 'broadcast' } });
  }

  if (body.action === 'cancel') {
    const { error } = await supabase.rpc('cancel_unsigned_intent', { p_receipt: body.receiptId, p_wallet: body.wallet });
    if (error) return respond({ error: error.message }, 409);
    return respond({ ok: true, cancelled: true });
  }

  if (body.action !== 'accept' && body.action !== 'confirm') return respond({ error: 'unknown action' }, 400);
  if (!body.receiptId) return respond({ error: 'receipt required' }, 400);

  const { data: prior } = await supabase.from('powerup_receipts').select('*').eq('id', body.receiptId).maybeSingle();
  if (!prior?.intent_locked) return respond({ error: 'play intent required' }, 409);
  if (prior.accepted) {
    return respond({ ok: true, replay: true, receipt: prior.id, result: prior.result });
  }
  if (prior.card_id !== body.cardId || prior.player_wallet !== body.wallet || prior.round !== (body.round ?? prior.round)) {
    return respond({ error: 'play intent does not match this deposit' }, 409);
  }
  const txSig = prior.pending_sig || body.txSig || prior.tx_sig;
  if (txSig && prior.pending_sig && body.txSig && body.txSig !== prior.pending_sig) {
    return respond({ error: 'the first recorded signature is immutable' }, 409);
  }
  if (txSig && !prior.pending_sig) {
    const { error: recordError } = await supabase.rpc('record_play_signature', { p_receipt: prior.id, p_sig: txSig });
    if (recordError) return respond({ error: recordError.message }, 409);
  }
  if (!txSig) return respond({ error: 'signed asset transfer required' }, 400);

  const stale = gameRow?.match_id !== prior.match_id || gameRow?.status === 'gameover' || gameRow?.current_round !== prior.round;
  if (chainOn) {
    if (!txSig) return respond({ error: 'signed asset transfer required' }, 400);
    const umi = createUmi(rpc).use(mplCore());
    if (payer) umi.use(signerIdentity(createSignerFromKeypair(umi, umi.eddsa.createKeypairFromSecretKey(payerBytes(payer)))));
    const signature = base58.serialize(txSig);
    const statuses = await umi.rpc.getSignatureStatuses([signature]);
    const status = statuses?.[0];
    if (!status || status.error) return respond({ error: 'transfer failed' }, 409);
    if (status.commitment !== 'confirmed' && status.commitment !== 'finalized') {
      return respond({ error: 'transfer not confirmed' }, 409);
    }
    const escrow = payer ? String(createUmi(rpc).eddsa.createKeypairFromSecretKey(payerBytes(payer)).publicKey) : '';
    const fetched = await umi.rpc.getTransaction(signature);
    if (!fetched || fetched.meta?.err) return respond({ error: 'deposit transaction missing' }, 409);
    const fetchedTx = fetched as { message?: unknown; transaction?: { message?: unknown } };
    const message = fetchedTx.message ?? fetchedTx.transaction?.message;
    if (!message) return respond({ error: 'deposit transaction missing' }, 409);
    let decoded;
    try {
      decoded = decodeCoreTransfer(message);
    } catch {
      return respond({ error: 'confirmed transaction is not a Core TransferV1' }, 409);
    }
    const sponsor = Deno.env.get('SOLANA_SPONSOR_PUBKEY') ?? escrow;
    if (decoded.asset !== String(prior.intent_mint ?? card.mint_address) || decoded.authority !== body.wallet || decoded.newOwner !== escrow) {
      return respond({ error: 'confirmed transfer does not match the card, owner, and escrow' }, 409);
    }
    if (decoded.feePayer !== body.wallet && decoded.feePayer !== sponsor) return respond({ error: 'fee payer must be the owner or the configured sponsor' }, 409);
    if (stale) {
      const asset = await fetchAsset(umi, String(prior.intent_mint ?? card.mint_address));
      if (String(asset.owner) === escrow) {
        const returned = await transfer(umi, {
          asset,
          newOwner: publicKey(body.wallet),
          collection: collection ? { publicKey: publicKey(collection) } : undefined,
        }).sendAndConfirm(umi);
        if (returned.result?.value?.err) return respond({ error: 'could not return the deposited card' }, 409);
      }
      const { error: reconError } = await supabase.from('powerup_receipts').update({ reconciled: true, accepted: false, deposit_state: 'returned' }).eq('id', prior.id);
      if (reconError) return respond({ error: reconError.message }, 500);
      return respond({ ok: true, reconciled: true, receipt: prior.id });
    }
  } else if (stale) {
    const { error: reconError } = await supabase.from('powerup_receipts').update({ reconciled: true, deposit_state: 'returned' }).eq('id', prior.id);
    if (reconError) return respond({ error: reconError.message }, 500);
    return respond({ ok: true, reconciled: true, receipt: prior.id });
  }

  const { data: accepted, error } = await supabase.rpc('accept_play', {
    p_receipt: prior.id,
    p_game_id: prior.game_id,
    p_card_id: prior.card_id,
    p_wallet: prior.player_wallet,
    p_round: prior.round,
    p_kind: prior.intent_kind ?? card.kind,
    p_tx_sig: txSig ?? null,
  });
  if (error) return respond({ error: error.message }, 409);
  return respond({ ok: true, receipt: prior.id, result: accepted });
});
