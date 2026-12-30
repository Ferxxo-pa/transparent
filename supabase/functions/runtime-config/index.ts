// Safe hosted config probe. Reports effective flags and never returns secret values.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { jsonResponse, corsHeadersForRequest } from '../_shared/gameAuth.ts';

function present(name: string): boolean {
  return Boolean((Deno.env.get(name) ?? '').trim());
}

serve(async (req) => {
  const cors = corsHeadersForRequest(req);
  const respond = (body: unknown, status = 200) => jsonResponse(body, status, cors);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'GET' && req.method !== 'POST') return respond({ error: 'method not allowed' }, 405);

  const network = Deno.env.get('SOLANA_NETWORK') ?? '';
  const chainEnabled = Deno.env.get('POWERUP_CHAIN_ENABLED') === 'true';
  return respond({
    ok: true,
    network,
    chainEnabled,
    fixtureEnabled: Deno.env.get('POWERUP_LOCAL_FIXTURE') === 'true',
    payerConfigured: present('SOLANA_DEVNET_PAYER_SECRET'),
    collectionConfigured: present('POWERUP_COLLECTION'),
    sponsorConfigured: present('SOLANA_SPONSOR_PUBKEY'),
    privyConfigured: present('PRIVY_APP_ID') && present('PRIVY_APP_SECRET'),
    rpcConfigured: present('SOLANA_RPC'),
    ntagConfigured: present('NTAG424_SDM_META_KEY') && present('NTAG424_MASTER_KEY_1'),
    originsConfigured: present('ALLOWED_ORIGINS'),
  });
});
