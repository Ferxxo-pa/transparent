# Disposable devnet interruption drill

This runbook is for an isolated disposable devnet project only. Do not run it against production, a physical founder box, or any wallet that holds a real asset. This document does not deploy, enable transfers, or execute the drill.

Current repository config keeps NFT transfers disabled: `POWERUP_CHAIN_ENABLED=false` and `VITE_POWERUP_CHAIN_ENABLED=false`. Leave those flags unchanged until a later approved drill. The steps below are the written procedure for that later drill.

## Scope

Use three disposable Privy logins and one disposable devnet Core asset that is not part of the 75-card founder manifest. The physical 25-box gate stays closed.

Hosted recovery depends on these cron jobs, each scheduled every minute:

- `recover-abandoned-deposits` posts `{"action":"recover"}` to `powerup-escrow`.
- `settle-abandoned-matches` posts `{}` to `powerup-settle`.
- `recover-abandoned-matches` calls `recover_abandoned_matches()`.

A match is stale when `host_seen_at` is older than 90 seconds. Settlement refuses a live match whose host is still fresh. After every browser closes, wait at least two cron ticks after that 90-second window before judging recovery.

## Preconditions

1. Confirm the project ref is the disposable devnet project, not production.
2. Confirm `SOLANA_NETWORK=devnet` and `runtime-config` reports `chainEnabled` only for this drill window.
3. Confirm the three cron jobs exist and Vault has `supabase_url` and `service_role_key`.
4. Record the asset mint, escrow address, and the three player wallets.
5. Keep a second operator watching Explorer and the database. Do not close the observer session.

## Drill A: close every browser mid-deposit

1. Seat three disposable players and start one match.
2. The card owner starts a deposit and signs it.
3. Close every player browser after the receipt reaches `broadcast` or `confirmed`, and before `accept_play` records the play.
4. Do not reopen those browsers. Do not call settle or recover from a client.
5. Wait until `host_seen_at` is more than 90 seconds old, then wait for two further cron minutes.
6. Pass only if all of the following are true:
   - The receipt is reconciled.
   - `deposit_state` is `applied` and the play exists, or the deposit was returned to the stored depositor.
   - The chain owner is escrow if the play applied, or the depositor if the deposit returned.
   - No second deposit signature was created for the same receipt.
   - `recovery_error` is null.

## Drill B: close every browser mid-settlement

1. Finish a match in which the disposable asset was played and accepted.
2. Close every browser after the game is `gameover` and before the draw is `transferred` with `transfer_confirmed_at`.
3. Do not reopen those browsers. Do not press retry settlement.
4. Wait for two cron minutes.
5. Pass only if all of the following are true:
   - Exactly one draw exists for that match and card.
   - The draw has one recipient, one confirmed transfer signature, and one history row.
   - The database owner and the chain owner are that recipient.
   - `powerup_state.plays` still lists the played card.
   - `scheduler_runs` for `powerup-settle` has `last_success_at` set and `last_error` null.
   - A repeated cron tick does not create a second transfer or a second history row.

## Asset reconciliation

After both drills, reconcile every disposable asset used in the session:

1. List each mint, database owner, chain owner, open receipt, and confirmed draw.
2. An unclaimed asset must still be in founder custody.
3. An open or unsettled applied deposit must still be in escrow, and the database owner must be the stored depositor.
4. A settled asset must match the confirmed draw recipient in both the database and on chain, even though the receipt remains `applied`.
5. Any receipt with `recovery_error` set, any draw stuck in `drawn` with a signature, or any chain owner that matches none of those cases is a fail.

## Stop rules

Stop the drill and leave transfers disabled if recovery returns a non-2xx response, a signature is replaced without a proven failed or missing delivery, or any asset is left in escrow after a confirmed draw. Do not retry by signing a second deposit from a reopened browser. Record the receipt ids, signatures, and cron timestamps, then return `POWERUP_CHAIN_ENABLED` and `VITE_POWERUP_CHAIN_ENABLED` to `false`.
