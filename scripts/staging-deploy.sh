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
if [[ "$CHAIN" == "false" && -n "${SOLANA_DEVNET_PAYER_SECRET:-}" ]]; then
  echo "SOLANA_DEVNET_PAYER_SECRET must be unset when POWERUP_CHAIN_ENABLED=false"
  exit 2
fi
if [[ "$CHAIN" == "false" && -n "${POWERUP_LOCAL_FIXTURE:-}" ]]; then
  echo "POWERUP_LOCAL_FIXTURE must be unset on staging"
  exit 2
fi
if [[ "$CHAIN" == "true" && -z "${SOLANA_DEVNET_PAYER_SECRET:-}" ]]; then
  echo "SOLANA_DEVNET_PAYER_SECRET is required when POWERUP_CHAIN_ENABLED=true"
  exit 2
fi
supabase link --project-ref "$SUPABASE_PROJECT_REF"
supabase db push --linked --include-all
supabase secrets set --project-ref "$SUPABASE_PROJECT_REF" \
  "SOLANA_NETWORK=devnet" \
  "POWERUP_CHAIN_ENABLED=${CHAIN}"
if [[ "$CHAIN" == "false" ]]; then
  supabase secrets unset --project-ref "$SUPABASE_PROJECT_REF" SOLANA_DEVNET_PAYER_SECRET POWERUP_LOCAL_FIXTURE || true
fi
for fn in advance-phase settle-game card-room claim-card powerup-escrow powerup-settle powerup-chain credits-balance generate-questions; do
  supabase functions deploy "$fn" --project-ref "$SUPABASE_PROJECT_REF"
done
remote_secrets="$(supabase secrets list --project-ref "$SUPABASE_PROJECT_REF")"
echo "$remote_secrets" | grep -q "POWERUP_CHAIN_ENABLED" || { echo "POWERUP_CHAIN_ENABLED was not set remotely"; exit 1; }
echo "$remote_secrets" | grep -q "SOLANA_NETWORK" || { echo "SOLANA_NETWORK was not set remotely"; exit 1; }
if [[ "$CHAIN" == "false" ]]; then
  if echo "$remote_secrets" | grep -q "SOLANA_DEVNET_PAYER_SECRET"; then
    echo "payer secret is present on a transfers-disabled deploy"
    exit 1
  fi
  if echo "$remote_secrets" | grep -q "POWERUP_LOCAL_FIXTURE"; then
    echo "local fixture secret is present on staging"
    exit 1
  fi
fi
echo "Migrations applied and functions deployed to ${SUPABASE_PROJECT_REF}."
echo "Hosted browser flags: VITE_SOLANA_NETWORK=devnet VITE_USE_EDGE_GAME_AUTH=true VITE_USE_ESCROW=false VITE_POWERUP_CHAIN_ENABLED=${CHAIN}."
if [[ "$CHAIN" == "true" ]]; then
  echo "NFT transfers are enabled."
else
  echo "NFT transfers stay disabled. Payer and fixture secrets are unset."
fi
