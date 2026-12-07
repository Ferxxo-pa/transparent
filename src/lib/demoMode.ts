// Local demo switch. On when Supabase isn't configured, unless explicitly disabled
// with VITE_DEMO_MODE=off (that path expects a real Supabase project + Privy app).

export const DEMO_MODE =
  import.meta.env.VITE_DEMO_MODE === 'local' ||
  (import.meta.env.VITE_DEMO_MODE !== 'off' && !import.meta.env.VITE_SUPABASE_URL);

/** Play-money balance shown in the wallet chip. Nothing is on-chain. */
export const DEMO_BALANCE_SOL = 2.5;

/** Seeded open lobby. Joining it is free and the bot host starts once you ready up. */
export const DEMO_ROOM_CODE = '111-111';

// Stable ed25519 pubkeys derived from transparent-demo-v1:* seeds.
// Hardcoded so the browser bundle doesn't need a keypair at import time.
export const DEMO_HOST_BOT = {
  id: '8raNTWGLhs2P6MLsn8MDVfBFwHyaNHrY5nrvFVqnPgvv',
  name: 'friday host',
};

export const DEMO_BOTS = [
  { id: '7yXxJGKRzBTzRCjoersVG2bFtoggWcksLfSh1vtoW7cu', name: 'mira' },
  { id: 'FMEGZ5WVUgcb3Vo6ng7uHWKd1piedxLuc3r63fCYGW4c', name: 'leo' },
];

export function isDemoBot(wallet: string | null | undefined): boolean {
  if (!wallet) return false;
  return wallet === DEMO_HOST_BOT.id || DEMO_BOTS.some((b) => b.id === wallet);
}
