// Devnet escrow for one power-up play.
// prepare registers an immutable intent, then builds a Core transfer.
// broadcast co-signs as sponsor, persists signature slot 0, then sends.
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
import { encodeTx, messagesMatch, slot0Signature } from '../_shared/txMessage.ts';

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
    action?: 'prepare' | 'accept' | 'confirm' | 'pending' | 'record' | 'cancel' | 'sweep' | 'broadcast' | 'recover';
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
  const scheduled = (req.headers.get('authorization') ?? '') === `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''}`;
  if (body.action === 'recover') {
    if (!scheduled) return respond({ error: 'service authorization required' }, 401);
  } else {
    if (!body.gameId || !body.wallet) return respond({ error: 'receipt required' }, 400);
    if (body.action !== 'pending' && body.action !== 'cancel' && body.action !== 'sweep' && (!body.receiptId || !body.cardId)) {
      return respond({ error: 'receipt required' }, 400);
    }
    if ((body.action === 'cancel' || body.action === 'sweep') && body.action === 'cancel' && !body.receiptId) {
      return respond({ error: 'receipt required' }, 400);
    }
  }
  if (!(req.headers.get('authorization') ?? '').startsWith('Bearer ')) return respond({ error: 'authorization required' }, 401);
  const privy = req.headers.get('x-privy-token') ?? '';
  if (!scheduled && !privy) return respond({ error: 'player login required' }, 401);

  const chainOn = Deno.env.get('POWERUP_CHAIN_ENABLED') === 'true';
  if (!chainOn) return respond({ error: 'power-up chain is disabled' }, 409);

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  if (!scheduled) {
    try {
      const resolved = await resolveSolanaWallet({
        token: privy,
        wallet: body.wallet ?? '',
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
  }

  const payer = Deno.env.get('SOLANA_DEVNET_PAYER_SECRET') ?? '';
  const collection = Deno.env.get('POWERUP_COLLECTION') ?? '';
  const rpc = Deno.env.get('SOLANA_RPC') ?? 'https://api.devnet.solana.com';
  const { data: gameRow } = body.gameId
    ? await supabase.from('games').select('match_id, current_round, status, game_phase, pot_raise, dig_deeper').eq('id', body.gameId).maybeSingle()
    : { data: null };

  const escrowAddress = () => {
    if (!payer) return '';
    return String(createUmi(rpc).eddsa.createKeypairFromSecretKey(payerBytes(payer)).publicKey);
  };

  const persistSlot0 = async (receiptId: string, signature: string) => {
    const { data, error } = await supabase.rpc('record_play_signature', { p_receipt: receiptId, p_sig: signature });
    if (error || !data) throw new Error(error?.message ?? 'could not persist the deposit signature');
    return data;
  };

  const returnDeposit = async (receipt: Record<string, unknown>) => {
    const wallet = String(receipt.player_wallet ?? '');
    if (!wallet) throw new Error('stored depositor missing');
    const umi = createUmi(rpc).use(mplCore());
    const escrowSigner = createSignerFromKeypair(umi, umi.eddsa.createKeypairFromSecretKey(payerBytes(payer)));
    umi.use(signerIdentity(escrowSigner));
    const mint = String(receipt.intent_mint ?? '');
    const escrow = escrowAddress();
    const asset = await fetchAsset(umi, mint);
    let returnSig = String(receipt.return_attempt_sig ?? receipt.return_sig ?? '');
    const storedTx = String(receipt.return_attempt_tx ?? '');
    if (returnSig) {
      const existing = await verifyCoreMove(umi, returnSig, mint, wallet, escrow);
      if (existing.ok) {
        const moved = await fetchAsset(umi, mint);
        if (String(moved.owner) !== wallet) throw new Error('return ownership was not confirmed');
        const { error } = await supabase.rpc('close_returned_deposit', { p_receipt: receipt.id, p_return_sig: returnSig });
        if (error) throw new Error(error.message);
        return { ok: true, reconciled: true, receipt: receipt.id };
      }
      if (existing.rpcError || existing.pending) throw new Error(existing.error);
      const expired = await blockhashExpired(umi, receipt.return_last_valid_height as number | null);
      if (!existing.failed && !expired && storedTx) {
        const resent = umi.transactions.deserialize(Uint8Array.from(atob(storedTx), (c) => c.charCodeAt(0)));
        await umi.rpc.sendTransaction(resent);
        throw new Error('return is still confirming');
      }
      if (!existing.failed && (!expired || !existing.missing)) throw new Error(existing.error);
      const held = await fetchAsset(umi, mint);
      if (String(held.owner) !== escrow) throw new Error('return delivery is not proven');
    }
    if (String(asset.owner) === escrow) {
      const latest = await umi.rpc.getLatestBlockhash();
      const builder = transfer(umi, {
        asset,
        newOwner: publicKey(wallet),
        authority: escrowSigner,
        payer: escrowSigner,
        collection: collection ? { publicKey: publicKey(collection) } : undefined,
      }).setBlockhash({ blockhash: latest.blockhash, lastValidBlockHeight: Number(latest.lastValidBlockHeight) });
      const signed = await builder.buildAndSign(umi);
      const nextSig = slot0Signature(signed);
      const encoded = encodeTx(umi.transactions.serialize(signed));
      if (returnSig) {
        const { error: replaceError } = await supabase.rpc('replace_return_attempt', {
          p_receipt: receipt.id,
          p_previous_sig: returnSig,
          p_sig: nextSig,
          p_tx: encoded,
          p_blockhash: String(latest.blockhash ?? ''),
          p_height: Number(latest.lastValidBlockHeight ?? 0) || null,
        });
        if (replaceError) throw new Error(replaceError.message);
      } else {
        const { error: persistError } = await supabase.rpc('store_return_attempt', {
          p_receipt: receipt.id,
          p_sig: nextSig,
          p_tx: encoded,
          p_blockhash: String(latest.blockhash ?? ''),
          p_height: Number(latest.lastValidBlockHeight ?? 0) || null,
        });
        if (persistError) throw new Error(persistError.message);
      }
      returnSig = nextSig;
      const sent = await umi.rpc.sendTransaction(signed);
      const confirmed = await builder.confirm(umi, sent);
      if (confirmed.value?.err) throw new Error('could not return the deposited card');
    } else if (String(asset.owner) === wallet) {
      if (!returnSig) throw new Error('return signature missing for a card already back with the player');
    } else {
      throw new Error('deposited card is not in escrow');
    }
    const verified = await verifyCoreMove(umi, returnSig, mint, wallet, escrow);
    if (!verified.ok) throw new Error(verified.error);
    const moved = await fetchAsset(umi, mint);
    if (String(moved.owner) !== wallet) throw new Error('return ownership was not confirmed');
    const { error } = await supabase.rpc('close_returned_deposit', { p_receipt: receipt.id, p_return_sig: returnSig });
    if (error) throw new Error(error.message);
    return { ok: true, reconciled: true, receipt: receipt.id };
  };

  const sweepReceipt = async (receipt: Record<string, unknown>) => {
    if (!payer) return receipt;
    const mint = String(receipt.intent_mint ?? '');
    const wallet = String(receipt.player_wallet ?? '');
    const escrow = escrowAddress();
    if (!mint || !wallet || !escrow) return receipt;
    const umi = createUmi(rpc).use(mplCore());
    let signature = String(receipt.pending_sig ?? receipt.tx_sig ?? '');
    const createdAt = Date.parse(String(receipt.created_at ?? '')) || 0;
    const afterUnix = Math.floor(createdAt / 1000);
    const { data: consumedRows } = await supabase.from('powerup_receipts').select('pending_sig, tx_sig').neq('id', receipt.id);
    const consumed = new Set((consumedRows ?? []).flatMap((row) => [row.pending_sig, row.tx_sig].filter(Boolean).map(String)));
    if (signature) {
      if (consumed.has(signature)) return receipt;
      const verified = await verifyCoreMove(umi, signature, mint, escrow, wallet, { afterUnix });
      if (verified.ok) {
        const asset = await fetchAsset(umi, mint);
        if (String(asset.owner) !== escrow) return receipt;
        await supabase.rpc('mark_deposit_state', { p_receipt: receipt.id, p_state: 'confirmed' });
        return { ...receipt, pending_sig: signature, deposit_state: 'confirmed' };
      }
      if (verified.rpcError || verified.pending) return receipt;
      if (verified.failed) {
        const failedAsset = await fetchAsset(umi, mint);
        if (String(failedAsset.owner) === escrow) return receipt;
        if (String(failedAsset.owner) !== wallet) return receipt;
        await supabase.rpc('mark_deposit_state', { p_receipt: receipt.id, p_state: 'failed' });
        return { ...receipt, deposit_state: 'failed', reconciled: true };
      }
      if (verified.missing && await blockhashExpired(umi, receipt.deposit_last_valid_height as number | null)) {
        const recovered = await findCoreMove(rpc, umi, mint, escrow, wallet, { afterUnix, consumed, preparedTx: String(receipt.prepared_tx ?? receipt.signed_tx ?? '') });
        if (recovered) {
          const asset = await fetchAsset(umi, mint);
          if (String(asset.owner) !== escrow) return receipt;
          await persistSlot0(String(receipt.id), recovered);
          await supabase.rpc('mark_deposit_state', { p_receipt: receipt.id, p_state: 'confirmed' });
          return { ...receipt, pending_sig: recovered, deposit_state: 'confirmed' };
        }
        const held = await fetchAsset(umi, mint);
        if (String(held.owner) === escrow) return receipt;
        if (String(held.owner) !== wallet) return receipt;
        await supabase.rpc('mark_deposit_state', { p_receipt: receipt.id, p_state: 'expired' });
        return { ...receipt, deposit_state: 'expired', reconciled: true };
      }
      return receipt;
    }
    const recovered = await findCoreMove(rpc, umi, mint, escrow, wallet, { afterUnix, consumed, preparedTx: String(receipt.prepared_tx ?? receipt.signed_tx ?? '') });
    if (!recovered) return receipt;
    const asset = await fetchAsset(umi, mint);
    if (String(asset.owner) !== escrow) return receipt;
    await persistSlot0(String(receipt.id), recovered);
    await supabase.rpc('mark_deposit_state', { p_receipt: receipt.id, p_state: 'confirmed' });
    return { ...receipt, pending_sig: recovered, deposit_state: 'confirmed' };
  };

  if (body.action === 'cancel') {
    const { error } = await supabase.rpc('cancel_unsigned_intent', { p_receipt: body.receiptId, p_wallet: body.wallet });
    if (error) return respond({ error: error.message }, 409);
    return respond({ ok: true, cancelled: true });
  }

  if (body.action === 'recover') {
    const { data: openRows, error } = await supabase.from('powerup_receipts').select('*')
      .eq('accepted', false)
      .eq('reconciled', false)
      .in('deposit_state', ['broadcast', 'confirmed', 'return_pending'])
      .order('created_at', { ascending: true })
      .limit(25);
    if (error) return respond({ error: error.message }, 500);
    const recovered = [];
    const failures = [];
    for (const row of openRows ?? []) {
      try {
        if (row.deposit_state === 'return_pending') {
          recovered.push(await returnDeposit(row as Record<string, unknown>));
          continue;
        }
        const swept = await sweepReceipt(row as Record<string, unknown>) as Record<string, unknown>;
        if (swept.deposit_state === 'confirmed' && swept.pending_sig) {
          const { data: accepted, error: acceptError } = await supabase.rpc('accept_play', {
            p_receipt: swept.id,
            p_game_id: swept.game_id,
            p_card_id: swept.card_id,
            p_wallet: swept.player_wallet,
            p_round: swept.round,
            p_kind: swept.intent_kind,
            p_tx_sig: swept.pending_sig,
          });
          if (acceptError) throw new Error(acceptError.message);
          if (accepted && typeof accepted === 'object' && (accepted as { return?: boolean }).return) {
            recovered.push(await returnDeposit({ ...swept, deposit_state: 'return_pending' }));
            continue;
          }
        }
        recovered.push(swept);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'recovery failed';
        await supabase.rpc('note_recovery_failure', { p_receipt: row.id, p_error: message });
        failures.push({ receipt: row.id, error: message });
      }
    }
    if (failures.length) return respond({ ok: false, recovered: recovered.length, failures }, 409);
    return respond({ ok: true, recovered: recovered.length, failures });
  }

  if (body.action === 'pending' || body.action === 'sweep') {
    let pendingQuery = supabase.from('powerup_receipts').select('*')
      .eq('player_wallet', body.wallet)
      .eq('game_id', body.gameId)
      .eq('accepted', false)
      .eq('reconciled', false)
      .in('deposit_state', ['unsigned', 'broadcast', 'confirmed', 'return_pending'])
      .order('created_at', { ascending: false })
      .limit(5);
    if (gameRow?.match_id) pendingQuery = pendingQuery.eq('match_id', gameRow.match_id);
    if (body.cardId) pendingQuery = pendingQuery.eq('card_id', body.cardId);
    if (body.round != null) pendingQuery = pendingQuery.eq('round', body.round);
    const { data: pendingRows, error } = await pendingQuery;
    if (error) return respond({ error: error.message }, 500);
    const recovered = [];
    for (const row of pendingRows ?? []) {
      if (row.deposit_state === 'return_pending') {
        try {
          recovered.push(await returnDeposit(row as Record<string, unknown>));
        } catch {
          recovered.push(row);
        }
        continue;
      }
      recovered.push(await sweepReceipt(row as Record<string, unknown>));
    }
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
    if (!card.mint_address || card.owner_wallet !== body.wallet) {
      return respond({ error: card.mint_address ? 'this card is not in your hand' : 'card asset is not minted' }, 409);
    }
    const latest = await umi.rpc.getLatestBlockhash();
    const bytes = await buildCoreEscrowTransaction({
      rpc,
      asset: card.mint_address || asset,
      owner: body.wallet ?? '',
      escrow: String(escrow),
      collection: collection || null,
      feePayer: String(escrow),
      blockhash: String(latest.blockhash),
    });
    const transaction = encodeTx(bytes);
    const { error: storeError } = await supabase.rpc('store_prepared_deposit', {
      p_receipt: locked.id ?? body.receiptId,
      p_tx: transaction,
      p_blockhash: String(latest.blockhash ?? ''),
      p_height: Number(latest.lastValidBlockHeight ?? 0) || null,
    });
    if (storeError) return respond({ error: storeError.message }, 409);
    return respond({
      ok: true,
      chainRequired: true,
      network: 'devnet',
      asset: card.mint_address || asset,
      owner: body.wallet,
      escrow: String(escrow),
      intent: locked,
      transaction,
    });
  }

  if (body.action === 'record') {
    if (!body.txSig) return respond({ error: 'signed asset transfer required' }, 400);
    const { data: prior } = await supabase.from('powerup_receipts').select('*').eq('id', body.receiptId).maybeSingle();
    if (!prior?.intent_locked) return respond({ error: 'play intent required' }, 409);
    if (prior.deposit_state === 'returned' || prior.reconciled) return respond({ error: 'this deposit is already closed' }, 409);
    const { error } = await supabase.rpc('store_player_signature', {
      p_receipt: body.receiptId,
      p_player_sig: body.txSig,
      p_signed_tx: body.transaction ?? prior.signed_tx ?? null,
    });
    if (error) return respond({ error: error.message }, 409);
    return respond({ ok: true, receipt: { ...prior, player_sig: body.txSig } });
  }

  if (body.action === 'broadcast') {
    const { data: prior } = await supabase.from('powerup_receipts').select('*').eq('id', body.receiptId).maybeSingle();
    if (!prior?.intent_locked) return respond({ error: 'play intent required' }, 409);
    if (!payer) return respond({ error: 'escrow wallet is not configured' }, 503);
    const submitted = body.signedTransaction || prior.signed_tx;
    if (!submitted) return respond({ error: 'signed asset transfer required' }, 400);
    if (!prior.prepared_tx) return respond({ error: 'prepared transaction required' }, 409);
    if (!messagesMatch(String(prior.prepared_tx), String(submitted))) {
      return respond({ error: 'submitted transaction does not match the prepared deposit' }, 409);
    }
    const { error: playerError } = await supabase.rpc('store_player_signature', {
      p_receipt: body.receiptId,
      p_player_sig: body.txSig ?? prior.player_sig ?? 'player',
      p_signed_tx: submitted,
    });
    if (playerError) return respond({ error: playerError.message }, 409);
    const umi = createUmi(rpc);
    const signer = createSignerFromKeypair(umi, umi.eddsa.createKeypairFromSecretKey(payerBytes(payer)));
    umi.use(signerIdentity(signer));
    const signed = umi.transactions.deserialize(Uint8Array.from(atob(String(submitted)), (c) => c.charCodeAt(0)));
    const withFeePayer = await umi.identity.signTransaction(signed);
    const signature = slot0Signature(withFeePayer);
    if (!signature) return respond({ error: 'sponsor signature missing' }, 409);
    if (prior.pending_sig && prior.pending_sig !== signature) {
      return respond({ error: 'the first recorded signature is immutable' }, 409);
    }
    try {
      await persistSlot0(String(body.receiptId), signature);
    } catch (err) {
      return respond({ error: (err as Error).message }, 409);
    }
    const sent = await umi.rpc.sendTransaction(withFeePayer);
    return respond({ ok: true, signature, sent: String(sent) });
  }

  if (body.action !== 'accept' && body.action !== 'confirm') return respond({ error: 'unknown action' }, 400);
  if (!body.receiptId) return respond({ error: 'receipt required' }, 400);

  let { data: prior } = await supabase.from('powerup_receipts').select('*').eq('id', body.receiptId).maybeSingle();
  if (!prior?.intent_locked) return respond({ error: 'play intent required' }, 409);
  if (prior.accepted) {
    if (prior.game_id !== body.gameId || prior.card_id !== body.cardId || prior.player_wallet !== body.wallet) {
      return respond({ error: 'play intent does not match this deposit' }, 409);
    }
    return respond({ ok: true, replay: true, receipt: prior.id, result: prior.result });
  }
  if (prior.game_id !== body.gameId || prior.card_id !== body.cardId || prior.player_wallet !== body.wallet || prior.round !== (body.round ?? prior.round)) {
    return respond({ error: 'play intent does not match this deposit' }, 409);
  }
  if (gameRow?.match_id && prior.match_id && prior.match_id !== gameRow.match_id) {
    return respond({ error: 'play intent belongs to another match' }, 409);
  }
  if (prior.deposit_state === 'return_pending') {
    try {
      return respond(await returnDeposit(prior as Record<string, unknown>));
    } catch (err) {
      return respond({ error: (err as Error).message }, 409);
    }
  }
  if (prior.deposit_state === 'returned' || prior.deposit_state === 'failed' || prior.deposit_state === 'expired' || prior.reconciled) {
    return respond({ error: 'this deposit is already closed' }, 409);
  }
  prior = await sweepReceipt(prior as Record<string, unknown>) as typeof prior;
  if (prior.deposit_state === 'failed' || prior.deposit_state === 'expired' || prior.reconciled) {
    return respond({ error: 'this deposit is already closed' }, 409);
  }
  const txSig = prior.pending_sig || prior.tx_sig;
  if (!txSig) return respond({ error: 'signed asset transfer required' }, 400);
  if (body.txSig && body.txSig !== txSig && body.txSig !== prior.player_sig) {
    return respond({ error: 'the first recorded signature is immutable' }, 409);
  }

  const umi = createUmi(rpc).use(mplCore());
  if (payer) umi.use(signerIdentity(createSignerFromKeypair(umi, umi.eddsa.createKeypairFromSecretKey(payerBytes(payer)))));
  const escrow = escrowAddress();
  const createdAt = Math.floor((Date.parse(String(prior.created_at ?? '')) || 0) / 1000);
  const verified = await verifyCoreMove(umi, String(txSig), String(prior.intent_mint ?? card.mint_address), escrow, body.wallet, { afterUnix: createdAt });
  if (!verified.ok) {
    if (verified.failed) await supabase.rpc('mark_deposit_state', { p_receipt: prior.id, p_state: 'failed' });
    return respond({ error: verified.error }, 409);
  }
  const held = await fetchAsset(umi, String(prior.intent_mint ?? card.mint_address));
  if (String(held.owner) !== escrow) return respond({ error: 'escrow does not currently hold this card' }, 409);
  await supabase.rpc('mark_deposit_state', { p_receipt: prior.id, p_state: 'confirmed' });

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
  if (accepted && typeof accepted === 'object' && (accepted as { return?: boolean }).return) {
    try {
      return respond(await returnDeposit({ ...prior, deposit_state: 'return_pending' }));
    } catch (err) {
      return respond({ error: (err as Error).message }, 409);
    }
  }
  return respond({ ok: true, receipt: prior.id, result: accepted });
}, { port: Number(Deno.env.get('PORT') ?? '8000') });
