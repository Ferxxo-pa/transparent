// Devnet escrow for one power-up play.
// When POWERUP_CHAIN_ENABLED=true, prepare returns an unsigned Metaplex Core
// transfer of that asset into the escrow wallet. The player signs it.
// Mainnet is refused. A memo is not an authorization.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createUmi } from 'npm:@metaplex-foundation/umi-bundle-defaults@0.9.2';
import { createSignerFromKeypair, publicKey, signerIdentity, transactionBuilder } from 'npm:@metaplex-foundation/umi@0.9.2';
import { fetchAsset, mplCore, transfer } from 'npm:@metaplex-foundation/mpl-core@1.2.0';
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
  if (network !== 'devnet') return respond({ error: 'escrow is devnet only' }, 400);

  const body = await req.json() as {
    action?: 'prepare' | 'confirm' | 'play' | 'settle';
    receiptId?: string;
    gameId?: string;
    cardId?: string;
    wallet?: string;
    round?: number;
    txSig?: string;
  };
  if (!body.receiptId || !body.gameId || !body.cardId) {
    return respond({ error: 'receipt required' }, 400);
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  const chainOn = Deno.env.get('POWERUP_CHAIN_ENABLED') === 'true';
  const payer = Deno.env.get('SOLANA_DEVNET_PAYER_SECRET') ?? '';
  const collection = Deno.env.get('POWERUP_COLLECTION') ?? '';
  const rpc = Deno.env.get('SOLANA_RPC') ?? 'https://api.devnet.solana.com';

  if (body.action === 'prepare') {
    if (!chainOn) return respond({ ok: true, chainRequired: false, network: 'devnet' });
    if (!payer || !collection || !body.wallet) return respond({ error: 'chain escrow is not configured' }, 503);
    const { data: card } = await supabase.from('powerup_cards').select('mint_address, owner_wallet, game_key').eq('id', body.cardId).maybeSingle();
    if (!card?.mint_address || card.game_key) return respond({ error: 'card asset is not ready' }, 409);
    if (card.owner_wallet !== body.wallet) return respond({ error: 'this card is not in your hand' }, 403);
    const umi = createUmi(rpc).use(mplCore());
    const keypair = umi.eddsa.createKeypairFromSecretKey(payerBytes(payer));
    umi.use(signerIdentity(createSignerFromKeypair(umi, keypair)));
    const asset = await fetchAsset(umi, card.mint_address);
    const escrow = publicKey(keypair.publicKey);
    const builder = transfer(umi, {
      asset,
      newOwner: escrow,
      collection: { publicKey: publicKey(collection) },
    });
    const built = await transactionBuilder(builder.getInstructions()).setFeePayer(publicKey(body.wallet)).buildWithLatestBlockhash(umi);
    const serialized = umi.transactions.serialize(built);
    return respond({
      ok: true,
      chainRequired: true,
      network: 'devnet',
      asset: card.mint_address,
      escrow: keypair.publicKey,
      transaction: Buffer.from(serialized).toString('base64'),
    });
  }

  const { data: existing } = await supabase
    .from('powerup_receipts')
    .select('id, tx_sig')
    .eq('id', body.receiptId)
    .maybeSingle();
  if (existing) return respond({ ok: true, receipt: existing.id, txSig: existing.tx_sig, replay: true });

  if (chainOn) {
    if (!body.txSig) return respond({ error: 'signed asset transfer required' }, 400);
    const umi = createUmi(rpc).use(mplCore());
    const status = await umi.rpc.getSignatureStatuses([body.txSig as never]);
    const confirmed = status?.[0]?.confirmationStatus === 'confirmed' || status?.[0]?.confirmationStatus === 'finalized';
    if (!confirmed) return respond({ error: 'transfer not confirmed' }, 409);
  }

  const { error } = await supabase.from('powerup_receipts').insert({
    id: body.receiptId,
    game_id: body.gameId,
    card_id: body.cardId,
    player_wallet: body.wallet ?? '',
    round: body.round ?? 0,
    tx_sig: body.txSig ?? null,
  });
  if (error && !/duplicate|unique/i.test(error.message)) {
    return respond({ error: 'could not record play' }, 500);
  }

  await supabase.from('powerup_history').insert({
    card_id: body.cardId,
    game_id: body.gameId,
    from_wallet: body.wallet ?? null,
    event: 'escrow',
    tx_sig: body.txSig ?? null,
  });

  return respond({
    ok: true,
    receipt: body.receiptId,
    stubbed: !chainOn,
    network: 'devnet',
  });
});
