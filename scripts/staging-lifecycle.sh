#!/usr/bin/env bash
set -euo pipefail
# Staging lifecycle assertions. Does not deploy.
# Requires an explicit match, card, sender, and expected recipient.

fail() { echo "lifecycle assertion failed: $*" >&2; exit 1; }

[[ -n "${DATABASE_URL:-}" ]] || fail "DATABASE_URL is required"
[[ -n "${MATCH_ID:-}" ]] || fail "MATCH_ID is required"
[[ -n "${CARD_ID:-}" ]] || fail "CARD_ID is required"
[[ -n "${SENDER:-}" ]] || fail "SENDER is required"
[[ -n "${RECIPIENT:-}" ]] || fail "RECIPIENT is required"
[[ -n "${NEXT_MATCH_ID:-}" ]] || fail "NEXT_MATCH_ID is required"

transfers=$(psql "$DATABASE_URL" -At -c "select count(*) from public.powerup_draws where match_id = '$MATCH_ID' and card_id = '$CARD_ID' and transfer_status = 'transferred' and recipient = '$RECIPIENT';")
[[ "$transfers" == "1" ]] || fail "expected exactly 1 successful transfer for $CARD_ID in $MATCH_ID, got $transfers"

history=$(psql "$DATABASE_URL" -At -c "select count(*) from public.powerup_history where match_id = '$MATCH_ID' and card_id = '$CARD_ID' and event = 'transfer' and from_wallet = '$SENDER' and to_wallet = '$RECIPIENT';")
[[ "$history" == "1" ]] || fail "expected exactly 1 confirmed history row for $CARD_ID in $MATCH_ID, got $history"

owner=$(psql "$DATABASE_URL" -At -c "select owner_wallet from public.powerup_cards where id = '$CARD_ID';")
[[ "$owner" == "$RECIPIENT" ]] || fail "database owner is $owner, expected $RECIPIENT"

mint=$(psql "$DATABASE_URL" -At -c "select mint_address from public.powerup_cards where id = '$CARD_ID';")
[[ -n "$mint" ]] || fail "card $CARD_ID has no mint"
[[ -n "${SOLANA_RPC:-}" ]] || fail "SOLANA_RPC is required to compare chain ownership"
chain_owner=$(node --input-type=module -e "
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults';
import { fetchAsset, mplCore } from '@metaplex-foundation/mpl-core';
const umi = createUmi(process.env.SOLANA_RPC).use(mplCore());
const asset = await fetchAsset(umi, process.argv[1]);
console.log(String(asset.owner));
" "$mint")
[[ "$chain_owner" == "$RECIPIENT" ]] || fail "chain owner is $chain_owner, expected $RECIPIENT"

replay=$(psql "$DATABASE_URL" -At -c "select count(*) from public.powerup_plays where match_id = '$NEXT_MATCH_ID' and card_id = '$CARD_ID' and player_wallet = '$RECIPIENT';")
[[ "$replay" == "1" ]] || fail "recipient did not replay $CARD_ID in next match $NEXT_MATCH_ID"

FOUNDER_MANIFEST="${FOUNDER_MANIFEST:-}" FOUNDER_CUSTODY="${FOUNDER_CUSTODY:-}" node scripts/verify-founder-assets.mjs

echo "lifecycle assertions passed for $CARD_ID"
