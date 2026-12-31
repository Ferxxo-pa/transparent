// Devnet-only Metaplex Core mint/transfer for power-up cards and afterparty recaps.
// Behind POWERUP_CHAIN_ENABLED=true. Mainnet is refused.
// Needs SOLANA_DEVNET_PAYER_SECRET and POWERUP_COLLECTION.
// If those are missing, the function reports stubbed and the database stays authoritative.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createUmi } from 'npm:@metaplex-foundation/umi-bundle-defaults@0.9.2';
import { createSignerFromKeypair, generateSigner, publicKey, signerIdentity } from 'npm:@metaplex-foundation/umi@0.9.2';
import { create, fetchAsset, mplCore, transfer } from 'npm:@metaplex-foundation/mpl-core@1.2.0';
import { base58 } from 'npm:@metaplex-foundation/umi/serializers';
import { jsonResponse, corsHeadersForRequest } from '../_shared/gameAuth.ts';
import { blockhashExpired, verifyCoreMove } from '../_shared/coreVerify.ts';
import { slot0Signature } from '../_shared/txMessage.ts';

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
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if ((req.headers.get('authorization') ?? '') !== `Bearer ${service}`) return respond({ error: 'service authorization required' }, 401);

  const network = Deno.env.get('SOLANA_NETWORK') ?? 'devnet';
  if (network !== 'devnet') return respond({ error: 'power-up chain is devnet only' }, 400);

  const enabled = Deno.env.get('POWERUP_CHAIN_ENABLED') === 'true';
  if (!enabled) return respond({ error: 'power-up chain is disabled' }, 409);

  const payer = Deno.env.get('SOLANA_DEVNET_PAYER_SECRET') ?? '';
  const collection = Deno.env.get('POWERUP_COLLECTION') ?? '';
  const rpc = Deno.env.get('SOLANA_RPC') ?? 'https://api.devnet.solana.com';
  if (!payer || !collection) {
    return respond({ error: 'SOLANA_DEVNET_PAYER_SECRET or POWERUP_COLLECTION is not set' }, 503);
  }

  const body = await req.json() as {
    action?: 'mint' | 'transfer' | 'claim' | 'recap';
    cardId?: string;
    owner?: string;
    recipient?: string;
    matchId?: string;
    leaseOwner?: string;
    name?: string;
    uri?: string;
  };

  const umi = createUmi(rpc).use(mplCore());
  const payerKeypair = umi.eddsa.createKeypairFromSecretKey(payerBytes(payer));
  const custodySecret = Deno.env.get('FOUNDER_CUSTODY_SECRET') ?? '';
  const custodyKeypair = custodySecret
    ? umi.eddsa.createKeypairFromSecretKey(payerBytes(custodySecret))
    : payerKeypair;
  const configuredCustody = Deno.env.get('FOUNDER_CUSTODY') ?? String(custodyKeypair.publicKey);
  if (!custodySecret && configuredCustody !== String(payerKeypair.publicKey)) {
    return respond({ error: 'founder custody must match the payer or FOUNDER_CUSTODY_SECRET must be set' }, 503);
  }
  umi.use(signerIdentity(createSignerFromKeypair(umi, payerKeypair)));

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  const confirmMove = async (signature: string, mint: string, recipient: string, source?: string, afterUnix?: number) => {
    return verifyCoreMove(umi, signature, mint, recipient, source, { afterUnix });
  };

  if (body.action === 'claim') {
    if (!body.cardId || !body.recipient) return respond({ error: 'card and recipient required' }, 400);
    const { data: claim } = await supabase.from('powerup_claims').select('*').eq('card_id', body.cardId).eq('wallet', body.recipient).in('status', ['pending', 'claimed']).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (!claim) return respond({ error: 'claim is not pending' }, 409);
    const { data: card } = await supabase.from('powerup_cards').select('mint_address, owner_wallet').eq('id', body.cardId).maybeSingle();
    if (!card?.mint_address) return respond({ error: 'card is not minted' }, 409);
    const custody = configuredCustody;
    const afterUnix = Math.floor((Date.parse(String(claim.created_at ?? '')) || 0) / 1000);
    if (claim.tx_sig) {
      const verified = await confirmMove(claim.tx_sig, card.mint_address, body.recipient, custody, afterUnix);
      if (verified.ok) {
        const moved = await fetchAsset(umi, card.mint_address);
        if (String(moved.owner) !== body.recipient) return respond({ error: 'claim ownership was not confirmed' }, 409);
        await supabase.from('powerup_claims').update({ confirmed_at: new Date().toISOString() }).eq('id', claim.id);
        return respond({ ok: true, signature: verified.signature });
      }
      if (verified.pending || verified.rpcError) return respond({ error: verified.error }, 409);
      const held = await fetchAsset(umi, card.mint_address);
      if (String(held.owner) === body.recipient) return respond({ error: 'claim ownership is not confirmed yet' }, 409);
      const expired = await blockhashExpired(umi, claim.tx_last_valid_height);
      if (!verified.failed && !expired) return respond({ error: verified.error }, 409);
      if (!verified.missing && !verified.failed) return respond({ error: verified.error }, 409);
      if (String(held.owner) !== custody) return respond({ error: 'claim delivery is not proven' }, 409);
      await supabase.from('powerup_claims').update({ tx_sig: null, tx_blockhash: null, tx_last_valid_height: null }).eq('id', claim.id).eq('status', 'pending');
    }
    const asset = await fetchAsset(umi, card.mint_address);
    if (String(asset.owner) === body.recipient) {
      if (!claim.tx_sig) return respond({ error: 'claim signature missing for an asset already moved' }, 409);
      const verified = await confirmMove(claim.tx_sig, card.mint_address, body.recipient, custody, afterUnix);
      if (!verified.ok) return respond({ error: verified.error }, 409);
      return respond({ ok: true, signature: claim.tx_sig });
    }
    if (String(asset.owner) !== custody) return respond({ error: 'asset is not in founder custody' }, 409);
    const latest = await umi.rpc.getLatestBlockhash();
    const custodySigner = createSignerFromKeypair(umi, custodyKeypair);
    const payerSigner = createSignerFromKeypair(umi, payerKeypair);
    const builder = transfer(umi, {
      asset,
      newOwner: publicKey(body.recipient),
      collection: { publicKey: publicKey(collection) },
      authority: custodySigner,
      payer: payerSigner,
    }).setBlockhash({ blockhash: latest.blockhash, lastValidBlockHeight: Number(latest.lastValidBlockHeight) });
    const signed = await builder.buildAndSign(umi);
    const signature = slot0Signature(signed);
    const { error: persistError } = await supabase.from('powerup_claims').update({
      tx_sig: signature,
      tx_blockhash: String(latest.blockhash ?? ''),
      tx_last_valid_height: Number(latest.lastValidBlockHeight ?? 0) || null,
    }).eq('id', claim.id).eq('status', 'pending');
    if (persistError) return respond({ error: persistError.message }, 500);
    const sent = await umi.rpc.sendTransaction(signed);
    const confirmed = await builder.confirm(umi, sent);
    if (confirmed.value?.err) return respond({ error: 'claim confirmation failed' }, 409);
    const moved = await fetchAsset(umi, card.mint_address);
    if (String(moved.owner) !== body.recipient) return respond({ error: 'claim ownership was not confirmed' }, 409);
    const verified = await verifyCoreMove(umi, signature, card.mint_address, body.recipient, custody);
    if (!verified.ok) return respond({ error: verified.error }, 409);
    await supabase.from('powerup_claims').update({ confirmed_at: new Date().toISOString() }).eq('id', claim.id);
    return respond({ ok: true, signature });
  }

  if (body.action === 'transfer') {
    if (!body.cardId || !body.recipient || !body.matchId || !body.leaseOwner) {
      return respond({ error: 'card, recipient, match, and lease required' }, 400);
    }
    const { data: draw } = await supabase.from('powerup_draws')
      .select('recipient, transfer_status, transfer_sig, match_id, lease_owner, transfer_last_valid_height, transfer_blockhash, transfer_attempt_at, created_at')
      .eq('card_id', body.cardId)
      .eq('match_id', body.matchId)
      .eq('recipient', body.recipient)
      .eq('lease_owner', body.leaseOwner)
      .neq('transfer_status', 'transferred')
      .maybeSingle();
    if (!draw) return respond({ error: 'transfer does not match the persisted draw' }, 409);
    const { data: card } = await supabase.from('powerup_cards').select('mint_address, owner_wallet').eq('id', body.cardId).maybeSingle();
    if (!card?.mint_address) return respond({ error: 'card is not minted' }, 409);
    const escrow = String(payerKeypair.publicKey);
    const afterUnix = Math.floor((Date.parse(String(draw.transfer_attempt_at ?? draw.created_at ?? '')) || 0) / 1000);
    if (draw.transfer_sig) {
      const verified = await confirmMove(draw.transfer_sig, card.mint_address, body.recipient, escrow, afterUnix);
      if (verified.ok) {
        const moved = await fetchAsset(umi, card.mint_address);
        if (String(moved.owner) !== body.recipient) return respond({ error: 'drawn recipient is not the current chain owner' }, 409);
        await supabase.from('powerup_draws').update({
          transfer_sig: verified.signature,
          transfer_confirmed_at: new Date().toISOString(),
        }).eq('match_id', body.matchId).eq('card_id', body.cardId);
        return respond({ ok: true, stubbed: false, signature: verified.signature });
      }
      if (verified.pending || verified.rpcError) return respond({ error: verified.error }, 409);
      const held = await fetchAsset(umi, card.mint_address);
      if (String(held.owner) === body.recipient) return respond({ error: 'drawn recipient holds the asset but the transfer is not confirmed' }, 409);
      const expired = await blockhashExpired(umi, draw.transfer_last_valid_height);
      if (!verified.failed && !expired) return respond({ error: verified.error }, 409);
      if (!verified.missing && !verified.failed) return respond({ error: verified.error }, 409);
      if (String(held.owner) !== escrow) return respond({ error: 'transfer delivery is not proven' }, 409);
      await supabase.from('powerup_draws').update({ transfer_sig: null, transfer_blockhash: null, transfer_last_valid_height: null }).eq('match_id', body.matchId).eq('card_id', body.cardId).eq('lease_owner', body.leaseOwner);
    }
    const asset = await fetchAsset(umi, card.mint_address);
    if (String(asset.owner) === body.recipient) {
      if (!draw.transfer_sig) return respond({ error: 'destination already holds the asset but the transfer is not confirmed' }, 409);
      const verified = await confirmMove(draw.transfer_sig, card.mint_address, body.recipient, escrow, afterUnix);
      if (!verified.ok) return respond({ error: verified.error }, 409);
      await supabase.from('powerup_draws').update({ transfer_sig: verified.signature, transfer_confirmed_at: new Date().toISOString() }).eq('match_id', body.matchId).eq('card_id', body.cardId);
      return respond({ ok: true, stubbed: false, signature: verified.signature });
    }
    if (String(asset.owner) !== escrow) return respond({ error: 'asset is not in escrow' }, 409);
    const latest = await umi.rpc.getLatestBlockhash();
    const escrowSigner = createSignerFromKeypair(umi, payerKeypair);
    const builder = transfer(umi, {
      asset,
      newOwner: publicKey(body.recipient),
      collection: { publicKey: publicKey(collection) },
      authority: escrowSigner,
      payer: escrowSigner,
    }).setBlockhash({ blockhash: latest.blockhash, lastValidBlockHeight: Number(latest.lastValidBlockHeight) });
    const signed = await builder.buildAndSign(umi);
    const signature = slot0Signature(signed);
    if (!signature) return respond({ error: 'transfer confirmation failed' }, 409);
    const { error: persistError } = await supabase.from('powerup_draws')
      .update({
        transfer_sig: signature,
        transfer_attempt_at: new Date().toISOString(),
        transfer_blockhash: String(latest.blockhash ?? ''),
        transfer_last_valid_height: Number(latest.lastValidBlockHeight ?? 0) || null,
      })
      .eq('match_id', body.matchId)
      .eq('card_id', body.cardId)
      .eq('lease_owner', body.leaseOwner)
      .eq('recipient', body.recipient);
    if (persistError) return respond({ error: persistError.message }, 500);
    const { data: persisted } = await supabase.from('powerup_draws').select('transfer_sig').eq('match_id', body.matchId).eq('card_id', body.cardId).maybeSingle();
    if (persisted?.transfer_sig !== signature) return respond({ error: 'could not persist the signed transfer' }, 409);
    const sent = await umi.rpc.sendTransaction(signed);
    const confirmed = await builder.confirm(umi, sent);
    if (confirmed.value?.err) return respond({ error: 'transfer confirmation failed' }, 409);
    const moved = await fetchAsset(umi, card.mint_address);
    if (String(moved.owner) !== body.recipient) return respond({ error: 'drawn recipient is not the current chain owner' }, 409);
    const verified = await verifyCoreMove(umi, signature, card.mint_address, body.recipient, escrow);
    if (!verified.ok) return respond({ error: verified.error }, 409);
    await supabase.from('powerup_draws').update({ transfer_confirmed_at: new Date().toISOString() }).eq('match_id', body.matchId).eq('card_id', body.cardId);
    return respond({ ok: true, stubbed: false, network: 'devnet', mint: card.mint_address, signature });
  }

  const assetSigner = generateSigner(umi);
  await create(umi, {
    asset: assetSigner,
    name: body.name ?? (body.action === 'recap' ? 'Afterparty' : `Power-up ${body.cardId ?? ''}`),
    uri: body.uri ?? 'https://transparent-five.vercel.app/',
    collection: { publicKey: publicKey(collection) },
    owner: publicKey(body.owner ?? payerKeypair.publicKey),
  }).sendAndConfirm(umi);

  const mint = assetSigner.publicKey;
  if (body.cardId) {
    const { error } = await supabase.from('powerup_cards').update({ mint_address: mint, chain_status: 'minted' }).eq('id', body.cardId);
    if (error) return respond({ error: error.message }, 500);
  }
  const { error: historyError } = await supabase.from('powerup_history').insert({
    card_id: body.cardId ?? 'afterparty',
    asset_address: mint,
    to_wallet: body.owner ?? null,
    event: body.action === 'recap' ? 'afterparty-mint' : 'mint',
  });
  if (historyError) return respond({ error: historyError.message }, 500);
  return respond({ ok: true, stubbed: false, network: 'devnet', mint });
}, { port: Number(Deno.env.get('PORT') ?? '8000') });
