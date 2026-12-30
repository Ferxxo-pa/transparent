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
import { buildCoreEscrowTransaction, CORE_PROGRAM, transactionMentions } from '../_shared/coreEscrow.ts';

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
  };
  if (!body.receiptId || !body.gameId || !body.cardId || !body.wallet) return respond({ error: 'receipt required' }, 400);
  if (!(req.headers.get('authorization') ?? '').startsWith('Bearer ')) return respond({ error: 'authorization required' }, 401);
  const privy = req.headers.get('x-privy-token') ?? '';
  if (!privy) return respond({ error: 'player login required' }, 401);

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  try {
    const verified = await verifyPrivyAccessToken(privy, Deno.env.get('PRIVY_APP_ID') ?? '');
    const { data: bound } = await supabase.from('privy_wallets').select('wallet').eq('user_id', verified.userId).eq('wallet', body.wallet).maybeSingle();
    if (!bound) {
      const { data: other } = await supabase.from('privy_wallets').select('wallet').eq('user_id', verified.userId).maybeSingle();
      if (other && other.wallet !== body.wallet) return respond({ error: 'this login is bound to another wallet' }, 403);
      await supabase.from('privy_wallets').upsert({ user_id: verified.userId, wallet: body.wallet });
    }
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
    if (!status || status.err) return respond({ error: 'transfer failed' }, 409);
    if (status.commitment !== 'confirmed' && status.commitment !== 'finalized') {
      return respond({ error: 'transfer not confirmed' }, 409);
    }
    const escrow = payer ? String(createUmi(rpc).eddsa.createKeypairFromSecretKey(payerBytes(payer)).publicKey) : '';
    const fetched = await umi.rpc.getTransaction(signature);
    if (!fetched || fetched.meta?.err) return respond({ error: 'deposit transaction missing' }, 409);
    const message = fetched.message ?? fetched.transaction?.message;
    const keys = (message?.accounts ?? []).map(String);
    const instructions = message?.instructions ?? [];
    const coreIx = instructions.find((ix: { programIndex?: number; programIdIndex?: number }) => keys[ix.programIndex ?? ix.programIdIndex ?? -1] === CORE_PROGRAM);
    if (!coreIx) return respond({ error: 'confirmed transaction has no Core transfer' }, 409);
    const accountIndexes: number[] = coreIx.accounts ?? coreIx.accountKeyIndexes ?? [];
    const ixAccounts = accountIndexes.map((index) => keys[index]);
    if (!ixAccounts.includes(String(card.mint_address)) || !ixAccounts.includes(body.wallet) || (escrow && !ixAccounts.includes(escrow))) {
      return respond({ error: 'confirmed transfer does not match the card, owner, and escrow' }, 409);
    }
    const sponsor = Deno.env.get('SOLANA_SPONSOR_PUBKEY') ?? escrow;
    if (keys[0] !== body.wallet && keys[0] !== sponsor) return respond({ error: 'fee payer must be the owner or the configured sponsor' }, 409);
    if (!ixAccounts.includes(body.wallet)) return respond({ error: 'the owner must authorize the transfer' }, 409);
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
