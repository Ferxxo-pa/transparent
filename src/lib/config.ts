// ============================================================
// Environment Configuration
// Keys loaded from .env file (never commit .env to git)
// ============================================================

/** Solana network — set VITE_SOLANA_NETWORK=mainnet-beta for production */
export const SOLANA_NETWORK = (import.meta.env.VITE_SOLANA_NETWORK || 'devnet') as 'devnet' | 'mainnet-beta';

/** RPC endpoint for Solana */
export const SOLANA_RPC = import.meta.env.VITE_SOLANA_RPC || (
  SOLANA_NETWORK === 'mainnet-beta'
    ? 'https://api.mainnet-beta.solana.com'
    : 'https://api.devnet.solana.com'
);

/** MagicBlock Ephemeral Rollups — Magic Router endpoint
 *  Routes game transactions through Ephemeral Rollups for faster confirmations.
 *  Falls back to standard Solana RPC if unavailable. */
export const MAGICBLOCK_ROUTER = import.meta.env.VITE_MAGICBLOCK_ROUTER || (
  SOLANA_NETWORK === 'mainnet-beta'
    ? 'https://mainnet-router.magicblock.app'
    : 'https://devnet-router.magicblock.app'
);
export const MAGICBLOCK_WS = import.meta.env.VITE_MAGICBLOCK_WS || (
  SOLANA_NETWORK === 'mainnet-beta'
    ? 'wss://mainnet-router.magicblock.app'
    : 'wss://devnet-router.magicblock.app'
);

/** Anchor escrow program ID (deployed on devnet) */
export const PROGRAM_ID = '2zPLNqsyqXNxaMkzWUMh1ZcbJBR3Jr2bTky1FFaZVuF9';

/** Supabase project URL */
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';

/** Supabase anon (public) key */
export const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

/** Privy app ID */
export const PRIVY_APP_ID = import.meta.env.VITE_PRIVY_APP_ID || '';

/** Trustless escrow mode — PDA-based pot management instead of host-held funds */
export const USE_ESCROW = import.meta.env.VITE_USE_ESCROW === 'true';

/** Settlement authority pubkey (base58, public info). Baked into each game at
 *  creation so the settle-game Edge Function can trigger on-chain distribution
 *  with its own devnet keypair. Empty = host-only distribution. */
export const SETTLEMENT_AUTHORITY = import.meta.env.VITE_SETTLEMENT_AUTHORITY || '';

/** Base URL for Supabase Edge Functions (derived from the project URL). */
export const SUPABASE_FUNCTIONS_URL = SUPABASE_URL ? `${SUPABASE_URL}/functions/v1` : '';

/** SOL buy-ins. Off unless explicitly enabled, and still devnet-only. Free play is the default. */
export const SOL_STAKES_ENABLED = import.meta.env.VITE_SOL_STAKES_ENABLED === 'true';

export function solStakesAllowed(): boolean {
  return SOL_STAKES_ENABLED && SOLANA_NETWORK === 'devnet';
}

/** Public site origin used when a card opens Start a room. */
export const APP_ORIGIN = import.meta.env.VITE_APP_ORIGIN || 'https://transparent-five.vercel.app';

/** Route protected game-phase updates + settlement through Edge Functions.
 *  Requires the escrow-hardening RLS migration applied AND the advance-phase /
 *  settle-game functions deployed — otherwise phase updates will fail. */
export const USE_EDGE_GAME_AUTH = import.meta.env.VITE_USE_EDGE_GAME_AUTH === 'true';

/** Devnet Core escrow for power-up plays. Off unless the chain flag is set. */
export const POWERUP_CHAIN_ENABLED = import.meta.env.VITE_POWERUP_CHAIN_ENABLED === 'true';
