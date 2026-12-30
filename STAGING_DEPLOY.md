# Isolated devnet staging

Do not deploy until the new Supabase project ref is provided. This is not production.

1. Create a new Supabase project. Do not reuse production.
2. Apply the timestamped files in `supabase/migrations` with `supabase db push`. The first file is the baseline schema. Do not run `supabase/schema.sql` separately, and do not set `TRANSPARENT_ALLOW_LOCAL_AUTH_STUB` on the hosted database.
3. Deploy these Edge Functions with `verify_jwt = true` in `supabase/config.toml`: `advance-phase`, `settle-game`, `card-room`, `claim-card`, `powerup-escrow`, `powerup-settle`, `powerup-chain`, `credits-balance`, `generate-questions`, `runtime-config`. Browser calls send the anon JWT and `x-privy-token`. `runtime-config` reports effective flags and never returns secret values.
4. Set secrets: `PRIVY_APP_ID`, `PRIVY_APP_SECRET`, `SOLANA_NETWORK=devnet`, `SOLANA_RPC`, `NTAG424_SDM_META_KEY`, `NTAG424_MASTER_KEY_1`, `ALLOWED_ORIGINS`. First hosted step is the database plus 3 disposable Privy players. Leave `POWERUP_CHAIN_ENABLED=false` and leave `SOLANA_DEVNET_PAYER_SECRET` unset until stranded-deposit recovery and chain retry verification pass. Then set `SOLANA_DEVNET_PAYER_SECRET`, `SOLANA_SPONSOR_PUBKEY`, `POWERUP_COLLECTION`, and `POWERUP_CHAIN_ENABLED=true`. `PRIVY_APP_SECRET` lets the shared wallet resolver read the login's Solana linked account. Do not set `POWERUP_LOCAL_FIXTURE` on the hosted project.
5. Create the devnet Core collection and record `POWERUP_COLLECTION`.
6. Store the project URL and service role key in Vault as `supabase_url` and `service_role_key`. Confirm the cron jobs exist: `recover-abandoned-matches`, `recover-abandoned-deposits`, and `settle-abandoned-matches`. A scheduled settle records `scheduler_runs.last_success_at` only when settlement finishes. A client-triggered settle does not write that row.
7. Point a Vercel preview at the new project URL and anon key. Set `VITE_USE_EDGE_GAME_AUTH=true`, `VITE_SOLANA_NETWORK=devnet`, `VITE_USE_ESCROW=false`, and `VITE_POWERUP_CHAIN_ENABLED=false`.
8. Run `FOUNDER_MANIFEST=... FOUNDER_CUSTODY=... node scripts/verify-founder-assets.mjs` before any physical handoff.

`scripts/staging-deploy.sh` links the project, runs `supabase db push`, provisions the hosted secrets, verifies remote names and values, and only then deploys the functions. It rejects `POWERUP_LOCAL_FIXTURE` in both modes. Transfers-disabled deploys require the payer to be absent. Enabled deploys require the payer, collection, and sponsor. After deploy it curls `runtime-config` with `SUPABASE_ANON_KEY` and checks the effective flags. Supabase CLI 3.8.0 has no `functions invoke` command, so the script does not call it. Hosted writes pass `--yes`. Do not run it until that ref is provided.
