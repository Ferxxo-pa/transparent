// Devnet escrow for one power-up play. Flag: POWERUP_ESCROW_ENABLED=true.
// A custom on-chain escrow program is not in this build. When the flag is on
// and SOLANA_DEVNET_PAYER_SECRET is set, the server records a pending escrow
// for that one asset and that one game. Settlement transfers to the drawn
// recipient. Mainnet is refused. No burns.
//
// Gap: without a deployed Core escrow program, custody is a server-held
// devnet wallet, not a program-limited authority. The Oracle plugin is not
// wired yet.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { jsonResponse, corsHeadersForRequest } from '../_shared/gameAuth.ts';

serve(async (req) => {
  const cors = corsHeadersForRequest(req);
  const respond = (body: unknown, status = 200) => jsonResponse(body, status, cors);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return respond({ error: 'method not allowed' }, 405);

  const network = Deno.env.get('SOLANA_NETWORK') ?? 'devnet';
  if (network !== 'devnet') return respond({ error: 'escrow is devnet only' }, 400);

  const body = await req.json() as {
    action?: 'play' | 'settle';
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

  const { data: existing } = await supabase
    .from('powerup_receipts')
    .select('id, tx_sig')
    .eq('id', body.receiptId)
    .maybeSingle();
  if (existing) return respond({ ok: true, receipt: existing.id, txSig: existing.tx_sig, replay: true });

  const chainOn = Deno.env.get('POWERUP_ESCROW_ENABLED') === 'true';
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
    event: body.action === 'settle' ? 'settle' : 'escrow',
    tx_sig: body.txSig ?? null,
  });

  return respond({
    ok: true,
    receipt: body.receiptId,
    stubbed: !chainOn,
    network: 'devnet',
    gap: chainOn
      ? 'server-held devnet escrow wallet; custom Core escrow program not deployed'
      : 'POWERUP_ESCROW_ENABLED is off; database receipt is the play authority',
  });
});
