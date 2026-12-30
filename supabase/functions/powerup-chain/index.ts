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

  const network = Deno.env.get('SOLANA_NETWORK') ?? 'devnet';
  if (network !== 'devnet') return respond({ error: 'power-up chain is devnet only' }, 400);

  const enabled = Deno.env.get('POWERUP_CHAIN_ENABLED') === 'true';
  const payer = Deno.env.get('SOLANA_DEVNET_PAYER_SECRET') ?? '';
  const collection = Deno.env.get('POWERUP_COLLECTION') ?? '';
  const rpc = Deno.env.get('SOLANA_RPC') ?? 'https://api.devnet.solana.com';
  if (!enabled || !payer || !collection) {
    return respond({
      ok: true,
      stubbed: true,
      network: 'devnet',
      reason: 'POWERUP_CHAIN_ENABLED, SOLANA_DEVNET_PAYER_SECRET, or POWERUP_COLLECTION is not set',
    });
  }

  const body = await req.json() as {
    action?: 'mint' | 'transfer' | 'recap';
    cardId?: string;
    owner?: string;
    recipient?: string;
    name?: string;
    uri?: string;
  };

  const umi = createUmi(rpc).use(mplCore());
  const keypair = umi.eddsa.createKeypairFromSecretKey(payerBytes(payer));
  umi.use(signerIdentity(createSignerFromKeypair(umi, keypair)));

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  if (body.action === 'transfer') {
    if (!body.cardId || !body.recipient) return respond({ error: 'card and recipient required' }, 400);
    const { data: card } = await supabase.from('powerup_cards').select('mint_address, owner_wallet').eq('id', body.cardId).maybeSingle();
    if (!card?.mint_address) return respond({ error: 'card is not minted' }, 409);
    const asset = await fetchAsset(umi, card.mint_address);
    const result = await transfer(umi, {
      asset,
      newOwner: publicKey(body.recipient),
      collection: { publicKey: publicKey(collection) },
    }).sendAndConfirm(umi);
    await supabase.from('powerup_cards').update({ owner_wallet: body.recipient, chain_status: 'transferred' }).eq('id', body.cardId);
    await supabase.from('powerup_history').insert({
      card_id: body.cardId,
      asset_address: card.mint_address,
      from_wallet: card.owner_wallet,
      to_wallet: body.recipient,
      event: 'transfer',
      tx_sig: base58.deserialize(result.signature)[0],
    });
    return respond({ ok: true, stubbed: false, network: 'devnet', mint: card.mint_address });
  }

  const assetSigner = generateSigner(umi);
  await create(umi, {
    asset: assetSigner,
    name: body.name ?? (body.action === 'recap' ? 'Afterparty' : `Power-up ${body.cardId ?? ''}`),
    uri: body.uri ?? 'https://transparent-five.vercel.app/',
    collection: { publicKey: publicKey(collection) },
    owner: publicKey(body.owner ?? keypair.publicKey),
  }).sendAndConfirm(umi);

  const mint = assetSigner.publicKey;
  if (body.cardId) {
    await supabase.from('powerup_cards').update({ mint_address: mint, chain_status: 'minted' }).eq('id', body.cardId);
  }
  await supabase.from('powerup_history').insert({
    card_id: body.cardId ?? 'afterparty',
    asset_address: mint,
    to_wallet: body.owner ?? null,
    event: body.action === 'recap' ? 'afterparty-mint' : 'mint',
  });
  return respond({ ok: true, stubbed: false, network: 'devnet', mint });
});
