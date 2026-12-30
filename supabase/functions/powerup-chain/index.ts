// Devnet-only Metaplex Core mint/transfer for power-up cards.
// Behind POWERUP_CHAIN_ENABLED=true. Mainnet is refused.
// If the payer secret or collection is missing, the function reports stubbed
// and the database row stays the source of truth.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { jsonResponse, corsHeadersForRequest } from '../_shared/gameAuth.ts';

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
  if (!enabled || !payer || !collection) {
    return respond({
      ok: true,
      stubbed: true,
      network: 'devnet',
      reason: 'POWERUP_CHAIN_ENABLED, SOLANA_DEVNET_PAYER_SECRET, or POWERUP_COLLECTION is not set',
    });
  }

  // Sponsored mint/transfer is intentionally not executed until the payer,
  // collection, and Privy wallet address are all present in this environment.
  // Week 1 keeps the database model authoritative and this path flagged.
  return respond({
    ok: true,
    stubbed: true,
    network: 'devnet',
    reason: 'devnet mint and transfer are flagged on, but the Metaplex Core signer is not wired in this build',
  });
});
