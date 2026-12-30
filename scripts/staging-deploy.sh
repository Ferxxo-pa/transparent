#!/usr/bin/env bash
# Applies migrations and deploys Edge Functions to SUPABASE_PROJECT_REF.
# Does not run unless that ref is set. This script is not invoked by CI.
set -euo pipefail
if [[ -z "${SUPABASE_PROJECT_REF:-}" ]]; then
  echo "SUPABASE_PROJECT_REF is not set. See STAGING_DEPLOY.md."
  exit 2
fi
if [[ "${SOLANA_NETWORK:-devnet}" != "devnet" ]]; then
  echo "staging deploy is devnet only"
  exit 2
fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if ! command -v supabase >/dev/null; then
  echo "supabase CLI is required"
  exit 2
fi
CHAIN="${POWERUP_CHAIN_ENABLED:-false}"
if [[ "$CHAIN" != "true" && "$CHAIN" != "false" ]]; then
  echo "POWERUP_CHAIN_ENABLED must be true or false"
  exit 2
fi
if [[ "$CHAIN" == "true" && -z "${SOLANA_DEVNET_PAYER_SECRET:-}" ]]; then
  echo "SOLANA_DEVNET_PAYER_SECRET is required when POWERUP_CHAIN_ENABLED=true"
  exit 2
fi
supabase link --project-ref "$SUPABASE_PROJECT_REF"
supabase db push --linked --include-all
for fn in advance-phase settle-game card-room claim-card powerup-escrow powerup-settle powerup-chain credits-balance generate-questions; do
  supabase functions deploy "$fn" --project-ref "$SUPABASE_PROJECT_REF"
done
echo "Migrations applied and functions deployed to ${SUPABASE_PROJECT_REF}."
if [[ "$CHAIN" == "true" ]]; then
  echo "NFT transfers are enabled. Set POWERUP_CHAIN_ENABLED=true and the payer secret on the project."
else
  echo "NFT transfers stay disabled. Leave POWERUP_CHAIN_ENABLED=false and do not set SOLANA_DEVNET_PAYER_SECRET."
fi
echo "Set remaining secrets next. See STAGING_DEPLOY.md."
