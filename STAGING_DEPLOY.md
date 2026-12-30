# Isolated devnet staging

Do not deploy until the new Supabase project ref is provided. This is not production.

1. Create a new Supabase project. Do not reuse production.
2. Apply every file in `scripts/apply-migrations.sh`, in order, against that project. Do not set `TRANSPARENT_ALLOW_LOCAL_AUTH_STUB` on the hosted database.
3. Deploy these Edge Functions: `advance-phase`, `settle-game`, `card-room`, `claim-card`, `powerup-escrow`, `powerup-settle`, `powerup-chain`, `credits-balance`, `generate-questions`.
4. Set secrets: `PRIVY_APP_ID`, `SOLANA_NETWORK=devnet`, `SOLANA_RPC`, `SOLANA_DEVNET_PAYER_SECRET`, `SOLANA_SPONSOR_PUBKEY`, `POWERUP_COLLECTION`, `POWERUP_CHAIN_ENABLED=true`, `NTAG424_SDM_META_KEY`, `NTAG424_MASTER_KEY_1`, `ALLOWED_ORIGINS`.
5. Create the devnet Core collection and record `POWERUP_COLLECTION`.
6. Schedule `select public.recover_abandoned_matches()` every minute, and invoke `powerup-settle` on the same schedule.
7. Point a Vercel preview at the new project URL and anon key. Set `VITE_USE_EDGE_GAME_AUTH=true` and `VITE_SOLANA_NETWORK=devnet`.
8. Run `FOUNDER_MANIFEST=... FOUNDER_CUSTODY=... node scripts/verify-founder-assets.mjs` before any physical handoff.

`scripts/staging-deploy.sh` prints these steps and exits until `SUPABASE_PROJECT_REF` is set. It does not deploy.
