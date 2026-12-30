// Devnet escrow for one power-up play.
// prepare registers an immutable intent, then builds a Core transfer.
// accept verifies the confirmed deposit against that intent, then records the play once.
// pending sweeps escrow for stranded deposits even when the hand UI never recorded a signature.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createUmi } from 'npm:@metaplex-foundation/umi-bundle-defaults@0.9.2';
import { createSignerFromKeypair, publicKey, signerIdentity } from 'npm:@metaplex-foundation/umi@0.9.2';
import { fetchAsset, mplCore, transfer } from 'npm:@metaplex-foundation/mpl-core@1.2.0';
import { base58 } from 'npm:@metaplex-foundation/umi/serializers';
import { jsonResponse, corsHeadersForRequest } from '../_shared/gameAuth.ts';
import { resolveSolanaWallet } from '../_shared/walletIdentity.ts';
import { buildCoreEscrowTransaction } from '../_shared/coreEscrow.ts';
import { blockhashExpired, findCoreMove, verifyCoreMove } from '../_shared/coreVerify.ts';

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
    action?: 'prepare' | 'accept' | 'confirm' | 'pending' | 'record' | 'cancel' | 'sweep' | 'broadcast';
    signedTransaction?: string;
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
  if (body.action !== 'pending' && body.action !== 'cancel' && body.action !== 'sweep' && (!body.receiptId || !body.cardId)) {
    return respond({ error: 'receipt required' }, 400);
  }
  if ((body.action === 'cancel' || body.action === 'sweep') && body.action === 'cancel' && !body.receiptId) {
    return respond({ error: 'receipt required' }, 400);
  }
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
  const { data: gameRow } = await supabase.from('games').select('match_id, current_round, status, game_phase, pot_raise, dig_deeper').eq('id', body.gameId).maybeSingle();

  const escrowAddress = () => {
    if (!payer) return '';
    return String(createUmi(rpc).eddsa.createKeypairFromSecretKey(payerBytes(payer)).publicKey);
  };

  const sweepReceipt = async (receipt: Record<string, unknown>) => {
    if (!chainOn || !payer) return receipt;
    const mint = String(receipt.intent_mint ?? '');
    const wallet = String(receipt.player_wallet ?? '');
    const escrow = escrowAddress();
    if (!mint || !wallet || !escrow) return receipt;
    const umi = createUmi(rpc).use(mplCore());
    let signature = String(receipt.pending_sig ?? receipt.tx_sig ?? '');
    const createdAt = Date.parse(String(receipt.created_at ?? '')) || 0;
    const { data: consumedRows } = await supabase.from('powerup_receipts').select('pending_sig, tx_sig').neq('id', receipt.id);
    const consumed = new Set((consumedRows ?? []).flatMap((row) => [row.pending_sig, row.tx_sig].filter(Boolean).map(String)));
    if (signature) {
      if (consumed.has(signature)) return receipt;
      const verified = await verifyCoreMove(umi, signature, mint, escrow, wallet);
      if (verified.ok) {
        const asset = await fetchAsset(umi, mint);
        if (String(asset.owner) !== escrow) return receipt;
        await supabase.rpc('mark_deposit_state', { p_receipt: receipt.id, p_state: 'confirmed' });
        return { ...receipt, pending_sig: signature, deposit_state: 'confirmed' };
      }
      if (verified.failed) {
        await supabase.rpc('mark_deposit_state', { p_receipt: receipt.id, p_state: 'failed' });
        return { ...receipt, deposit_state: 'failed', reconciled: true };
      }
      if (verified.missing && await blockhashExpired(umi, receipt.deposit_last_valid_height as number | null)) {
        const recovered = await findCoreMove(rpc, umi, mint, escrow, wallet, { afterUnix: Math.floor(createdAt / 1000), consumed });
        if (recovered) {
          const asset = await fetchAsset(umi, mint);
          if (String(asset.owner) !== escrow) return receipt;
          await supabase.rpc('record_play_signature', { p_receipt: receipt.id, p_sig: recovered });
          await supabase.rpc('mark_deposit_state', { p_receipt: receipt.id, p_state: 'confirmed' });
          return { ...receipt, pending_sig: recovered, deposit_state: 'confirmed' };
        }
        await supabase.rpc('mark_deposit_state', { p_receipt: receipt.id, p_state: 'expired' });
        return { ...receipt, deposit_state: 'expired', reconciled: true };
      }
      return receipt;
    }
    const recovered = await findCoreMove(rpc, umi, mint, escrow, wallet, { afterUnix: Math.floor(createdAt / 1000), consumed });
    if (!recovered) return receipt;
    const asset = await fetchAsset(umi, mint);
    if (String(asset.owner) !== escrow) return receipt;
    await supabase.rpc('record_play_signature', { p_receipt: receipt.id, p_sig: recovered });
    await supabase.rpc('mark_deposit_state', { p_receipt: receipt.id, p_state: 'confirmed' });
    return { ...receipt, pending_sig: recovered, deposit_state: 'confirmed' };
  };

  if (body.action === 'cancel') {
    const { error } = await supabase.rpc('cancel_unsigned_intent', { p_receipt: body.receiptId, p_wallet: body.wallet });
    if (error) return respond({ error: error.message }, 409);
    return respond({ ok: true, cancelled: true });
  }

  if (body.action === 'pending' || body.action === 'sweep') {
    const { data: pendingRows, error } = await supabase.from('powerup_receipts').select('*')
      .eq('player_wallet', body.wallet)
      .eq('accepted', false)
      .eq('reconciled', false)
      .in('deposit_state', ['unsigned', 'broadcast', 'confirmed'])
      .order('created_at', { ascending: false })
      .limit(5);
    if (error) return respond({ error: error.message }, 500);
    const recovered = [];
    for (const row of pendingRows ?? []) recovered.push(await sweepReceipt(row as Record<string, unknown>));
    const pending = recovered.find((row) => !row.reconciled && row.deposit_state !== 'failed' && row.deposit_state !== 'expired') ?? null;
    return respond({ ok: true, receipt: pending, swept: recovered.length });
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
    if (!payer) return respond({ error: 'escrow wallet is not configured' }, 503);
    const keypairBytes = payerBytes(payer);
    const umi = createUmi(rpc);
    const escrow = umi.eddsa.createKeypairFromSecretKey(keypairBytes).publicKey;
    const asset = String(card.mint_address || card.asset_id || card.id);
    if (chainOn && (!card.mint_address || card.owner_wallet !== body.wallet)) {
      return respond({ error: card.mint_address ? 'this card is not in your hand' : 'card asset is not minted' }, 409);
    }
    const latest = await umi.rpc.getLatestBlockhash();
    const bytes = await buildCoreEscrowTransaction({
      rpc,
      asset: card.mint_address || asset,
      owner: body.wallet,
      escrow: String(escrow),
      collection: collection || null,
      feePayer: String(escrow),
      blockhash: String(latest.blockhash),
    });
    await supabase.from('powerup_receipts').update({
      deposit_blockhash: String(latest.blockhash ?? ''),
      deposit_last_valid_height: Number(latest.lastValidBlockHeight ?? 0) || null,
    }).eq('id', locked.id ?? body.receiptId);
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

  if (body.action === 'record') {
    if (!body.txSig) return respond({ error: 'signed asset transfer required' }, 400);
    const { data: prior } = await supabase.from('powerup_receipts').select('*').eq('id', body.receiptId).maybeSingle();
    if (!prior?.intent_locked) return respond({ error: 'play intent required' }, 409);
    if (prior.deposit_state === 'returned' || prior.reconciled) return respond({ error: 'this deposit is already closed' }, 409);
    const { data: recorded, error } = await supabase.rpc('record_play_signature', { p_receipt: body.receiptId, p_sig: body.txSig });
    if (error) return respond({ error: error.message }, 409);
    return respond({ ok: true, receipt: recorded ?? { ...prior, pending_sig: body.txSig, deposit_state: 'broadcast' } });
  }

  if (body.action === 'broadcast') {
    if (!body.signedTransaction || !body.txSig) return respond({ error: 'signed asset transfer required' }, 400);
    const { data: prior } = await supabase.from('powerup_receipts').select('*').eq('id', body.receiptId).maybeSingle();
    if (!prior?.intent_locked) return respond({ error: 'play intent required' }, 409);
    if (prior.pending_sig && prior.pending_sig !== body.txSig) return respond({ error: 'the first recorded signature is immutable' }, 409);
    if (!prior.pending_sig) {
      const { error } = await supabase.rpc('record_play_signature', { p_receipt: body.receiptId, p_sig: body.txSig });
      if (error) return respond({ error: error.message }, 409);
    }
    if (!payer) return respond({ error: 'escrow wallet is not configured' }, 503);
    const umi = createUmi(rpc);
    const signer = createSignerFromKeypair(umi, umi.eddsa.createKeypairFromSecretKey(payerBytes(payer)));
    umi.use(signerIdentity(signer));
    const signed = umi.transactions.deserialize(Uint8Array.from(atob(body.signedTransaction), (c) => c.charCodeAt(0)));
    const withFeePayer = await umi.identity.signTransaction(signed);
    const sent = await umi.rpc.sendTransaction(withFeePayer);
    return respond({ ok: true, signature: body.txSig, sent: String(sent) });
  }

  if (body.action !== 'accept' && body.action !== 'confirm') return respond({ error: 'unknown action' }, 400);
  if (!body.receiptId) return respond({ error: 'receipt required' }, 400);

  let { data: prior } = await supabase.from('powerup_receipts').select('*').eq('id', body.receiptId).maybeSingle();
  if (!prior?.intent_locked) return respond({ error: 'play intent required' }, 409);
  if (prior.accepted) {
    return respond({ ok: true, replay: true, receipt: prior.id, result: prior.result });
  }
  if (prior.deposit_state === 'returned' || prior.deposit_state === 'failed' || prior.deposit_state === 'expired' || prior.reconciled) {
    return respond({ error: 'this deposit is already closed' }, 409);
  }
  if (prior.card_id !== body.cardId || prior.player_wallet !== body.wallet || prior.round !== (body.round ?? prior.round)) {
    return respond({ error: 'play intent does not match this deposit' }, 409);
  }
  prior = await sweepReceipt(prior as Record<string, unknown>) as typeof prior;
  if (prior.deposit_state === 'failed' || prior.deposit_state === 'expired' || prior.reconciled) {
    return respond({ error: 'this deposit is already closed' }, 409);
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
  const kind = String(prior.intent_kind ?? card.kind);
  const bounty = Number((gameRow?.pot_raise as { bounty?: number } | null)?.bounty ?? 0);
  const cracked = Array.isArray((gameRow?.dig_deeper as { used?: unknown[] } | null)?.used) && ((gameRow?.dig_deeper as { used?: unknown[] }).used?.length ?? 0) > 0;
  const unplayable = (kind === 'reverse' && gameRow?.game_phase !== 'answering')
    || (kind === 'double' && (gameRow?.game_phase !== 'answering' || bounty !== 20))
    || (kind === 'crack' && (!['cross-exam', 'storyteller-telling', 'liar-discuss'].includes(String(gameRow?.game_phase ?? '')) || cracked));
  if (chainOn) {
    const umi = createUmi(rpc).use(mplCore());
    if (payer) umi.use(signerIdentity(createSignerFromKeypair(umi, umi.eddsa.createKeypairFromSecretKey(payerBytes(payer)))));
    const escrow = escrowAddress();
    const verified = await verifyCoreMove(umi, String(txSig), String(prior.intent_mint ?? card.mint_address), escrow, body.wallet);
    if (!verified.ok) {
      if (verified.failed) await supabase.rpc('mark_deposit_state', { p_receipt: prior.id, p_state: 'failed' });
      return respond({ error: verified.error }, 409);
    }
    await supabase.rpc('mark_deposit_state', { p_receipt: prior.id, p_state: 'confirmed' });
    if (stale || unplayable) {
      const asset = await fetchAsset(umi, String(prior.intent_mint ?? card.mint_address));
      if (String(asset.owner) === escrow) {
        const escrowSigner = createSignerFromKeypair(umi, umi.eddsa.createKeypairFromSecretKey(payerBytes(payer)));
        const returned = await transfer(umi, {
          asset,
          newOwner: publicKey(body.wallet),
          authority: escrowSigner,
          payer: escrowSigner,
          collection: collection ? { publicKey: publicKey(collection) } : undefined,
        }).sendAndConfirm(umi);
        if (returned.result?.value?.err) return respond({ error: 'could not return the deposited card' }, 409);
      }
      const { error: reconError } = await supabase.from('powerup_receipts').update({ reconciled: true, accepted: false, deposit_state: 'returned' }).eq('id', prior.id);
      if (reconError) return respond({ error: reconError.message }, 500);
      return respond({ ok: true, reconciled: true, receipt: prior.id });
    }
  } else if (stale || unplayable) {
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
