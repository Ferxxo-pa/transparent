// Devnet escrow for one power-up play.
// prepare builds a Core transfer with the player as authority and fee payer.
// accept verifies the confirmed deposit, then records the play once.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createUmi } from 'npm:@metaplex-foundation/umi-bundle-defaults@0.9.2';
import { createSignerFromKeypair, signerIdentity } from 'npm:@metaplex-foundation/umi@0.9.2';
import { base58 } from 'npm:@metaplex-foundation/umi/serializers';
import { jsonResponse, corsHeadersForRequest } from '../_shared/gameAuth.ts';
import { verifyPrivyAccessToken } from '../_shared/privyAuth.ts';
import { buildCoreEscrowTransaction } from '../_shared/coreEscrow.ts';
import { decodeCoreTransfer } from '../_shared/coreTransfer.ts';
import nacl from 'npm:tweetnacl@1.0.3';
import bs58 from 'npm:bs58@5.0.0';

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
    action?: 'prepare' | 'accept' | 'confirm';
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
  if (!body.receiptId || !body.gameId || !body.cardId || !body.wallet) return respond({ error: 'receipt required' }, 400);
  if (!(req.headers.get('authorization') ?? '').startsWith('Bearer ')) return respond({ error: 'authorization required' }, 401);
  const privy = req.headers.get('x-privy-token') ?? '';
  if (!privy) return respond({ error: 'player login required' }, 401);

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  try {
    const verified = await verifyPrivyAccessToken(privy, Deno.env.get('PRIVY_APP_ID') ?? '');
    const secret = Deno.env.get('PRIVY_APP_SECRET') ?? '';
    let linked = '';
    if (secret) {
      const userRes = await fetch(`https://auth.privy.io/api/v1/users/${verified.userId}`, {
        headers: { Authorization: `Basic ${btoa(`${Deno.env.get('PRIVY_APP_ID')}:${secret}`)}`, 'privy-app-id': Deno.env.get('PRIVY_APP_ID') ?? '' },
      });
      const user = await userRes.json().catch(() => null) as { linked_accounts?: Array<{ type?: string; address?: string; chain_type?: string }> } | null;
      linked = user?.linked_accounts?.find((account) => account.chain_type === 'solana' || account.type === 'wallet')?.address ?? '';
    }
    if (!linked) {
      const message = body.walletMessage ?? '';
      const signature = body.walletSignature ?? '';
      if (message !== `transparent-wallet:${body.wallet}` || !signature) return respond({ error: 'wallet ownership proof required' }, 401);
      const sigBytes = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0));
      const ok = nacl.sign.detached.verify(new TextEncoder().encode(message), sigBytes, bs58.decode(body.wallet));
      if (!ok) return respond({ error: 'wallet ownership proof required' }, 401);
      linked = body.wallet;
    }
    if (linked !== body.wallet) return respond({ error: 'this login does not own that wallet' }, 403);
    await supabase.from('privy_wallets').upsert({ user_id: verified.userId, wallet: linked });
  } catch {
    return respond({ error: 'player login required' }, 401);
  }
  const chainOn = Deno.env.get('POWERUP_CHAIN_ENABLED') === 'true';
  const payer = Deno.env.get('SOLANA_DEVNET_PAYER_SECRET') ?? '';
  const collection = Deno.env.get('POWERUP_COLLECTION') ?? '';
  const rpc = Deno.env.get('SOLANA_RPC') ?? 'https://api.devnet.solana.com';

  const { data: card } = await supabase.from('powerup_cards').select('*').eq('id', body.cardId).maybeSingle();
  if (!card || card.game_key) return respond({ error: 'card asset is not ready' }, 409);

  if (body.action === 'prepare') {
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
      transaction: btoa(String.fromCharCode(...bytes)),
    });
  }

  if (body.action === 'pending') {
    const { data: pending } = await supabase.from('powerup_receipts').select('*').eq('game_id', body.gameId).eq('player_wallet', body.wallet).eq('accepted', false).not('pending_sig', 'is', null).order('round', { ascending: false }).limit(1).maybeSingle();
    return respond({ ok: true, receipt: pending });
  }

  if (body.action !== 'accept' && body.action !== 'confirm') return respond({ error: 'unknown action' }, 400);

  const { data: gameRow } = await supabase.from('games').select('match_id').eq('id', body.gameId).maybeSingle();
  const { data: prior } = await supabase.from('powerup_receipts').select('*').eq('id', body.receiptId).maybeSingle();
  if (prior?.accepted) {
    return respond({ ok: true, replay: true, receipt: prior.id, result: prior.result });
  }
  const txSig = body.txSig || prior?.pending_sig || prior?.tx_sig;
  if (txSig) {
    await supabase.from('powerup_receipts').upsert({
      id: body.receiptId,
      game_id: body.gameId,
      match_id: gameRow?.match_id ?? null,
      card_id: body.cardId,
      player_wallet: body.wallet,
      round: body.round ?? 0,
      tx_sig: txSig,
      pending_sig: txSig,
      accepted: false,
    });
  }

  if (chainOn) {
    if (!txSig) return respond({ error: 'signed asset transfer required' }, 400);
    const umi = createUmi(rpc);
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
    const message = fetched.message ?? fetched.transaction?.message;
    if (!message) return respond({ error: 'deposit transaction missing' }, 409);
    let decoded;
    try {
      decoded = decodeCoreTransfer(message);
    } catch {
      return respond({ error: 'confirmed transaction is not a Core TransferV1' }, 409);
    }
    const sponsor = Deno.env.get('SOLANA_SPONSOR_PUBKEY') ?? escrow;
    if (decoded.asset !== String(card.mint_address) || decoded.authority !== body.wallet || decoded.newOwner !== escrow) {
      return respond({ error: 'confirmed transfer does not match the card, owner, and escrow' }, 409);
    }
    if (decoded.feePayer !== body.wallet && decoded.feePayer !== sponsor) return respond({ error: 'fee payer must be the owner or the configured sponsor' }, 409);
  }

  const { data: accepted, error } = await supabase.rpc('accept_play', {
    p_receipt: body.receiptId,
    p_game_id: body.gameId,
    p_card_id: body.cardId,
    p_wallet: body.wallet,
    p_round: body.round ?? 0,
    p_kind: body.kind ?? card.kind,
    p_tx_sig: txSig ?? null,
  });
  if (error) return respond({ error: error.message }, 409);
  return respond({ ok: true, receipt: body.receiptId, result: accepted });
});
