#!/usr/bin/env bash
set -euo pipefail
# Staging lifecycle assertions. Does not deploy.
# STAGE=before-replay checks the first transfer.
# STAGE=after-replay checks the second deposit and the resulting owner.

fail() { echo "lifecycle assertion failed: $*" >&2; exit 1; }

[[ -n "${DATABASE_URL:-}" ]] || fail "DATABASE_URL is required"
[[ -n "${MATCH_ID:-}" ]] || fail "MATCH_ID is required"
[[ -n "${CARD_ID:-}" ]] || fail "CARD_ID is required"
[[ -n "${SENDER:-}" ]] || fail "SENDER is required"
[[ -n "${RECIPIENT:-}" ]] || fail "RECIPIENT is required"
[[ -n "${STAGE:-}" ]] || fail "STAGE is required: before-replay or after-replay"
[[ -n "${SOLANA_RPC:-}" ]] || fail "SOLANA_RPC is required to compare chain ownership"

chain_owner_of() {
  node --input-type=module -e "
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults';
import { fetchAsset, mplCore } from '@metaplex-foundation/mpl-core';
const umi = createUmi(process.env.SOLANA_RPC).use(mplCore());
const asset = await fetchAsset(umi, process.argv[1]);
console.log(String(asset.owner));
" "$1"
}

mint=$(psql "$DATABASE_URL" -At -c "select mint_address from public.powerup_cards where id = '$CARD_ID';")
[[ -n "$mint" ]] || fail "card $CARD_ID has no mint"

if [[ "$STAGE" == "before-replay" ]]; then
  transfers=$(psql "$DATABASE_URL" -At -c "select count(*) from public.powerup_draws where match_id = '$MATCH_ID' and card_id = '$CARD_ID' and transfer_status = 'transferred' and recipient = '$RECIPIENT';")
  [[ "$transfers" == "1" ]] || fail "expected exactly 1 successful transfer for $CARD_ID in $MATCH_ID, got $transfers"
  history=$(psql "$DATABASE_URL" -At -c "select count(*) from public.powerup_history where match_id = '$MATCH_ID' and card_id = '$CARD_ID' and event = 'transfer' and from_wallet = '$SENDER' and to_wallet = '$RECIPIENT';")
  [[ "$history" == "1" ]] || fail "expected exactly 1 confirmed history row for $CARD_ID in $MATCH_ID, got $history"
  owner=$(psql "$DATABASE_URL" -At -c "select owner_wallet from public.powerup_cards where id = '$CARD_ID';")
  [[ "$owner" == "$RECIPIENT" ]] || fail "database owner is $owner, expected $RECIPIENT"
  chain_owner=$(chain_owner_of "$mint")
  DB_OWNER="$owner" CHAIN_OWNER="$chain_owner" RECIPIENT="$RECIPIENT" FOUNDER_CUSTODY="${FOUNDER_CUSTODY:-}" ESCROW="${ESCROW:-}" \
    node --input-type=module -e "
      import { ownerAgrees } from './scripts/ownership.mjs';
      const ok = ownerAgrees({
        dbOwner: process.env.DB_OWNER,
        chainOwner: process.env.CHAIN_OWNER,
        custody: process.env.FOUNDER_CUSTODY || '',
        escrow: process.env.ESCROW || '',
        openDeposit: false,
        settledRecipient: process.env.RECIPIENT,
      });
      if (!ok) process.exit(1);
    " || fail "shared ownership verifier rejected db=$owner chain=$chain_owner"
  [[ "$chain_owner" == "$RECIPIENT" ]] || fail "chain owner is $chain_owner, expected $RECIPIENT"
elif [[ "$STAGE" == "after-replay" ]]; then
  [[ -n "${NEXT_MATCH_ID:-}" ]] || fail "NEXT_MATCH_ID is required after replay"
  [[ -n "${ESCROW:-}${NEXT_RECIPIENT:-}" ]] || fail "ESCROW or NEXT_RECIPIENT is required after replay"
  replay=$(psql "$DATABASE_URL" -At -c "select count(*) from public.powerup_plays where match_id = '$NEXT_MATCH_ID' and card_id = '$CARD_ID' and player_wallet = '$RECIPIENT';")
  [[ "$replay" == "1" ]] || fail "recipient did not replay $CARD_ID in next match $NEXT_MATCH_ID"
  deposit=$(psql "$DATABASE_URL" -At -c "select count(*) from public.powerup_receipts where match_id = '$NEXT_MATCH_ID' and card_id = '$CARD_ID' and player_wallet = '$RECIPIENT' and accepted = true and deposit_state = 'applied';")
  [[ "$deposit" == "1" ]] || fail "second deposit was not confirmed for $CARD_ID"
  owner=$(psql "$DATABASE_URL" -At -c "select owner_wallet from public.powerup_cards where id = '$CARD_ID';")
  chain_owner=$(chain_owner_of "$mint")
  open_deposit=$(psql "$DATABASE_URL" -At -c "select count(*) from public.powerup_receipts where card_id = '$CARD_ID' and reconciled = false and deposit_state in ('broadcast','confirmed','return_pending');")
  DB_OWNER="$owner" CHAIN_OWNER="$chain_owner" FOUNDER_CUSTODY="${FOUNDER_CUSTODY:-}" ESCROW="${ESCROW:-}" OPEN_DEPOSIT="$open_deposit" NEXT_RECIPIENT="${NEXT_RECIPIENT:-}" \
    node --input-type=module -e "
      import { ownerAgrees } from './scripts/ownership.mjs';
      const openDeposit = process.env.OPEN_DEPOSIT !== '0';
      const ok = ownerAgrees({
        dbOwner: process.env.DB_OWNER,
        chainOwner: process.env.CHAIN_OWNER,
        custody: process.env.FOUNDER_CUSTODY || '',
        escrow: process.env.ESCROW || '',
        openDeposit: false,
        appliedDeposit: openDeposit,
        depositor: process.env.DB_OWNER,
        settledRecipient: openDeposit ? '' : (process.env.NEXT_RECIPIENT || process.env.DB_OWNER),
      });
      if (!ok) process.exit(1);
    " || fail "after replay, shared ownership verifier rejected db=$owner chain=$chain_owner"
else
  fail "STAGE must be before-replay or after-replay"
fi

FOUNDER_MANIFEST="${FOUNDER_MANIFEST:-}" FOUNDER_CUSTODY="${FOUNDER_CUSTODY:-}" node scripts/verify-founder-assets.mjs

echo "lifecycle assertions passed for $CARD_ID at $STAGE"
