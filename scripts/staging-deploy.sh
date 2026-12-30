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
if ! command -v curl >/dev/null; then
  echo "curl is required"
  exit 2
fi
CHAIN="${POWERUP_CHAIN_ENABLED:-false}"
if [[ "$CHAIN" != "true" && "$CHAIN" != "false" ]]; then
  echo "POWERUP_CHAIN_ENABLED must be true or false"
  exit 2
fi

need_local() {
  local name="$1"
  if [[ -z "${!name:-}" ]]; then
    echo "$name is required"
    exit 2
  fi
}

need_local PRIVY_APP_ID
need_local PRIVY_APP_SECRET
need_local SOLANA_RPC
need_local NTAG424_SDM_META_KEY
need_local NTAG424_MASTER_KEY_1
need_local ALLOWED_ORIGINS
need_local SUPABASE_ANON_KEY

if [[ -n "${POWERUP_LOCAL_FIXTURE:-}" ]]; then
  echo "POWERUP_LOCAL_FIXTURE must be unset on staging"
  exit 2
fi
if [[ "$CHAIN" == "false" && -n "${SOLANA_DEVNET_PAYER_SECRET:-}" ]]; then
  echo "SOLANA_DEVNET_PAYER_SECRET must be unset when POWERUP_CHAIN_ENABLED=false"
  exit 2
fi
if [[ "$CHAIN" == "true" ]]; then
  need_local SOLANA_DEVNET_PAYER_SECRET
  need_local POWERUP_COLLECTION
  need_local SOLANA_SPONSOR_PUBKEY
fi

digest_of() {
  printf '%s' "$1" | sha256sum | awk '{print $1}'
}

# Parse `supabase secrets list`. Real CLI prints NAME | DIGEST.
# The simulated CLI used in tests may print NAME | VALUE.
declare -A REMOTE_SECRET=()
parse_secrets() {
  REMOTE_SECRET=()
  local line name value
  while IFS= read -r line; do
    [[ "$line" =~ ^[[:space:]]*NAME ]] && continue
    [[ "$line" =~ ^[[:space:]]*-+ ]] && continue
    [[ -z "${line// }" ]] && continue
    if [[ "$line" == *"|"* ]]; then
      name="$(echo "$line" | awk -F'|' '{gsub(/^[[:space:]]+|[[:space:]]+$/, "", $1); print $1}')"
      value="$(echo "$line" | awk -F'|' '{gsub(/^[[:space:]]+|[[:space:]]+$/, "", $2); print $2}')"
    else
      name="$(echo "$line" | awk '{print $1}')"
      value="$(echo "$line" | awk '{print $2}')"
    fi
    [[ -z "$name" || "$name" == "NAME" ]] && continue
    REMOTE_SECRET["$name"]="$value"
  done <<< "$1"
}

secret_matches() {
  local name="$1"
  local expected="$2"
  local remote="${REMOTE_SECRET[$name]:-}"
  [[ -n "$remote" ]] || return 1
  if [[ "$remote" == "$expected" ]]; then
    return 0
  fi
  if [[ "$remote" =~ ^[0-9a-fA-F]{64}$ && "$remote" == "$(digest_of "$expected")" ]]; then
    return 0
  fi
  return 1
}

require_remote_value() {
  local name="$1"
  local expected="$2"
  if [[ -z "${REMOTE_SECRET[$name]+x}" ]]; then
    echo "$name was not set remotely"
    exit 1
  fi
  if [[ -z "${REMOTE_SECRET[$name]}" ]]; then
    echo "$name is present remotely but its value cannot be verified"
    exit 1
  fi
  if ! secret_matches "$name" "$expected"; then
    echo "$name has the wrong remote value"
    exit 1
  fi
}

require_remote_absent() {
  local name="$1"
  if [[ -n "${REMOTE_SECRET[$name]+x}" ]]; then
    echo "$name is present on staging"
    exit 1
  fi
}

verify_remote_secrets() {
  local listing
  listing="$(supabase secrets list --project-ref "$SUPABASE_PROJECT_REF")"
  parse_secrets "$listing"
  require_remote_value SOLANA_NETWORK devnet
  require_remote_value POWERUP_CHAIN_ENABLED "$CHAIN"
  require_remote_value PRIVY_APP_ID "$PRIVY_APP_ID"
  require_remote_value PRIVY_APP_SECRET "$PRIVY_APP_SECRET"
  require_remote_value SOLANA_RPC "$SOLANA_RPC"
  require_remote_value NTAG424_SDM_META_KEY "$NTAG424_SDM_META_KEY"
  require_remote_value NTAG424_MASTER_KEY_1 "$NTAG424_MASTER_KEY_1"
  require_remote_value ALLOWED_ORIGINS "$ALLOWED_ORIGINS"
  require_remote_absent POWERUP_LOCAL_FIXTURE
  if [[ "$CHAIN" == "false" ]]; then
    require_remote_absent SOLANA_DEVNET_PAYER_SECRET
  else
    require_remote_value SOLANA_DEVNET_PAYER_SECRET "$SOLANA_DEVNET_PAYER_SECRET"
    require_remote_value POWERUP_COLLECTION "$POWERUP_COLLECTION"
    require_remote_value SOLANA_SPONSOR_PUBKEY "$SOLANA_SPONSOR_PUBKEY"
  fi
}

supabase link --project-ref "$SUPABASE_PROJECT_REF" --yes
supabase db push --remote="$SUPABASE_PROJECT_REF" --include-all --yes

secret_args=(
  "SOLANA_NETWORK=devnet"
  "POWERUP_CHAIN_ENABLED=${CHAIN}"
  "PRIVY_APP_ID=${PRIVY_APP_ID}"
  "PRIVY_APP_SECRET=${PRIVY_APP_SECRET}"
  "SOLANA_RPC=${SOLANA_RPC}"
  "NTAG424_SDM_META_KEY=${NTAG424_SDM_META_KEY}"
  "NTAG424_MASTER_KEY_1=${NTAG424_MASTER_KEY_1}"
  "ALLOWED_ORIGINS=${ALLOWED_ORIGINS}"
)
if [[ "$CHAIN" == "true" ]]; then
  secret_args+=(
    "SOLANA_DEVNET_PAYER_SECRET=${SOLANA_DEVNET_PAYER_SECRET}"
    "POWERUP_COLLECTION=${POWERUP_COLLECTION}"
    "SOLANA_SPONSOR_PUBKEY=${SOLANA_SPONSOR_PUBKEY}"
  )
fi
supabase secrets set --project-ref "$SUPABASE_PROJECT_REF" --yes "${secret_args[@]}"
supabase secrets unset --project-ref "$SUPABASE_PROJECT_REF" --yes POWERUP_LOCAL_FIXTURE || true
if [[ "$CHAIN" == "false" ]]; then
  supabase secrets unset --project-ref "$SUPABASE_PROJECT_REF" --yes SOLANA_DEVNET_PAYER_SECRET || true
fi

# Every config check runs before any function deploy.
verify_remote_secrets

for fn in advance-phase settle-game card-room claim-card powerup-escrow powerup-settle powerup-chain credits-balance generate-questions runtime-config game-action; do
  supabase functions deploy "$fn" --project-ref "$SUPABASE_PROJECT_REF" --yes
done

# CLI 3.8.0 has no `functions invoke`. Probe the deployed config function over HTTP.
RUNTIME_CONFIG_URL="${STAGING_RUNTIME_CONFIG_URL:-https://${SUPABASE_PROJECT_REF}.supabase.co/functions/v1/runtime-config}"
health="$(curl -fsS "$RUNTIME_CONFIG_URL" \
  -H "Authorization: Bearer ${SUPABASE_ANON_KEY}" \
  -H "apikey: ${SUPABASE_ANON_KEY}" \
  -H "Accept: application/json")"
echo "$health" | grep -q '"network":"devnet"\|"network": "devnet"' || { echo "runtime config did not report devnet"; exit 1; }
if [[ "$CHAIN" == "true" ]]; then
  echo "$health" | grep -q '"chainEnabled":true\|"chainEnabled": true' || { echo "runtime config did not enable transfers"; exit 1; }
  echo "$health" | grep -q '"payerConfigured":true\|"payerConfigured": true' || { echo "runtime config is missing the payer"; exit 1; }
  echo "$health" | grep -q '"collectionConfigured":true\|"collectionConfigured": true' || { echo "runtime config is missing the collection"; exit 1; }
  echo "$health" | grep -q '"sponsorConfigured":true\|"sponsorConfigured": true' || { echo "runtime config is missing the sponsor"; exit 1; }
else
  echo "$health" | grep -q '"chainEnabled":false\|"chainEnabled": false' || { echo "runtime config did not keep transfers disabled"; exit 1; }
  echo "$health" | grep -q '"payerConfigured":false\|"payerConfigured": false' || { echo "runtime config still reports a payer"; exit 1; }
fi
echo "$health" | grep -q '"fixtureEnabled":false\|"fixtureEnabled": false' || { echo "runtime config still reports the local fixture"; exit 1; }
if echo "$health" | grep -Eq 'SOLANA_DEVNET_PAYER_SECRET|PRIVY_APP_SECRET|NTAG424_'; then
  echo "runtime config exposed a secret"
  exit 1
fi

echo "Migrations applied and functions deployed to ${SUPABASE_PROJECT_REF}."
echo "Hosted browser flags: VITE_SOLANA_NETWORK=devnet VITE_USE_EDGE_GAME_AUTH=true VITE_USE_ESCROW=false VITE_POWERUP_CHAIN_ENABLED=${CHAIN}."
if [[ "$CHAIN" == "true" ]]; then
  echo "NFT transfers are enabled."
else
  echo "NFT transfers stay disabled. Payer and fixture secrets are unset."
fi
