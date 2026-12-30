# Staging secrets checklist

Names only. Do not paste values into chat, commits, or this file. Transfers stay disabled for the first 3-player staging playtest.

## Edge Function secrets the functions read

From `Deno.env.get` in `supabase/functions`:

- `ALLOWED_ORIGINS`
- `CARD_KEY_DEV`
- `CARD_SIGNING_SECRET`
- `ESCROW_PROGRAM_ID`
- `FOUNDER_CUSTODY`
- `FOUNDER_CUSTODY_SECRET`
- `GROQ_API_KEY`
- `NTAG424_MASTER_KEY_1`
- `NTAG424_SDM_META_KEY`
- `OPENAI_API_KEY`
- `PORT`
- `POWERUP_CHAIN_ENABLED`
- `POWERUP_COLLECTION`
- `POWERUP_LOCAL_FIXTURE`
- `PRIVY_APP_ID`
- `PRIVY_APP_SECRET`
- `SETTLEMENT_SECRET_KEY`
- `SOLANA_DEVNET_PAYER_SECRET`
- `SOLANA_NETWORK`
- `SOLANA_RPC`
- `SOLANA_SPONSOR_PUBKEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `SUPABASE_URL`

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided by the hosted Edge runtime. Do not set them by hand unless the platform requires it.

## Required for a transfers-disabled 3-player playtest

- `PRIVY_APP_ID`
- `PRIVY_APP_SECRET`
- `SOLANA_NETWORK` set to `devnet`
- `SOLANA_RPC`
- `ALLOWED_ORIGINS`
- `NTAG424_SDM_META_KEY`
- `NTAG424_MASTER_KEY_1`
- `POWERUP_CHAIN_ENABLED` set to `false`

Browser flags for that playtest: `VITE_USE_EDGE_GAME_AUTH=true`, `VITE_SOLANA_NETWORK=devnet`, `VITE_USE_ESCROW=false`, `VITE_POWERUP_CHAIN_ENABLED=false`.

`CARD_SIGNING_SECRET` is required only if the playtest uses signed `/c/` card links. `CARD_KEY_DEV` must stay unset on staging.

## Must stay unset

- `SOLANA_DEVNET_PAYER_SECRET`
- `POWERUP_LOCAL_FIXTURE`

Also leave `FOUNDER_CUSTODY_SECRET`, `POWERUP_COLLECTION`, and `SOLANA_SPONSOR_PUBKEY` unset while transfers are disabled. `SETTLEMENT_SECRET_KEY` and `ESCROW_PROGRAM_ID` are for the separate SOL escrow path, not this playtest. `GROQ_API_KEY` and `OPENAI_API_KEY` are optional and only used by `generate-questions`.

## Vault names the cron jobs read

Hosted cron SQL reads these Vault secret names:

- `supabase_url`
- `service_role_key`

```sql
select name from vault.secrets where name in ('supabase_url', 'service_role_key');
```

```sql
select decrypted_secret from vault.decrypted_secrets where name = 'supabase_url';
select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key';
```

The recover and settle cron jobs concatenate `supabase_url` with `/functions/v1/powerup-escrow` or `/functions/v1/powerup-settle` and send `service_role_key` as the bearer token. Confirm the jobs exist:

```sql
select jobname, schedule from cron.job
where jobname in ('recover-abandoned-matches', 'recover-abandoned-deposits', 'settle-abandoned-matches');
```

## Register staging test cards

A fresh deploy leaves `public.cards` empty, so a real NFC tap is rejected as unknown. Do not run this from the agent. An operator registers disposable test cards with the service role after the NTAG keys are set.

Each row needs a unique `id`, `serial`, `role`, `card_type = 'ntag424'`, and a 14-character uppercase `uid_hex` from the physical test tag. `last_counter` starts at 0. `status` starts at `unclaimed`.

```sql
insert into public.cards (id, serial, role, card_type, uid_hex, last_counter, status)
values
  ('staging-host-1', 'S0001', 'host', 'ntag424', '04AAAAAAAAAAA1', 0, 'unclaimed'),
  ('staging-player-1', 'S0002', 'player', 'ntag424', '04AAAAAAAAAAA2', 0, 'unclaimed'),
  ('staging-player-2', 'S0003', 'player', 'ntag424', '04AAAAAAAAAAA3', 0, 'unclaimed');
```

Replace the example UIDs with the real 7-byte UIDs of the disposable test tags before any tap. Do not reuse founder-box UIDs. Founder power-up rows are separate from `public.cards` and are not created by this insert. `provision_founder_powerups()` stays service-role only and seeds placeholder founder rows; do not run it for this playtest.
