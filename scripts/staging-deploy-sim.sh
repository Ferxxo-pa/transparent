#!/usr/bin/env bash
# Simulated supabase CLI for staging-deploy checks. Not used in production.
set -euo pipefail
STORE="${STAGING_SIM_STORE:?}"
LOG="${STAGING_SIM_LOG:?}"
mkdir -p "$STORE"
cmd="${1:-}"
shift || true
echo "$cmd $*" >> "$LOG"

digest_of() {
  printf '%s' "$1" | sha256sum | awk '{print $1}'
}

case "$cmd" in
  link|db)
    exit 0
    ;;
  secrets)
    action="${1:-}"
    shift || true
    case "$action" in
      set)
        while [[ $# -gt 0 ]]; do
          case "$1" in
            --project-ref) shift 2 ;;
            *=*)
              name="${1%%=*}"
              value="${1#*=}"
              printf '%s' "$value" > "$STORE/$name"
              shift
              ;;
            *) shift ;;
          esac
        done
        ;;
      unset)
        while [[ $# -gt 0 ]]; do
          case "$1" in
            --project-ref) shift 2 ;;
            *)
              if [[ "${STAGING_SIM_UNSET_NOOP:-}" == "1" ]]; then
                :
              else
                rm -f "$STORE/$1"
              fi
              shift
              ;;
          esac
        done
        ;;
      list)
        echo "NAME | DIGEST"
        echo "-----|-------"
        for file in "$STORE"/*; do
          [[ -f "$file" ]] || continue
          name="$(basename "$file")"
          value="$(cat "$file")"
          if [[ "${STAGING_SIM_SHOW_VALUES:-}" == "1" ]]; then
            echo "$name | $value"
          else
            echo "$name | $(digest_of "$value")"
          fi
        done
        ;;
      *)
        echo "unknown secrets action" >&2
        exit 1
        ;;
    esac
    ;;
  functions)
    action="${1:-}"
    shift || true
    case "$action" in
      deploy)
        echo "deployed ${1:-}" >> "$LOG"
        ;;
      invoke)
        python3 - <<'PY'
import json, os
store = os.environ["STAGING_SIM_STORE"]
def read(name):
    path = os.path.join(store, name)
    if not os.path.exists(path):
        return ""
    return open(path, encoding="utf-8").read()
print(json.dumps({
    "ok": True,
    "network": read("SOLANA_NETWORK"),
    "chainEnabled": read("POWERUP_CHAIN_ENABLED") == "true",
    "fixtureEnabled": read("POWERUP_LOCAL_FIXTURE") == "true",
    "payerConfigured": bool(read("SOLANA_DEVNET_PAYER_SECRET")),
    "collectionConfigured": bool(read("POWERUP_COLLECTION")),
    "sponsorConfigured": bool(read("SOLANA_SPONSOR_PUBKEY")),
    "privyConfigured": bool(read("PRIVY_APP_ID") and read("PRIVY_APP_SECRET")),
    "rpcConfigured": bool(read("SOLANA_RPC")),
    "ntagConfigured": bool(read("NTAG424_SDM_META_KEY") and read("NTAG424_MASTER_KEY_1")),
    "originsConfigured": bool(read("ALLOWED_ORIGINS")),
}))
PY
        ;;
      *)
        echo "unknown functions action" >&2
        exit 1
        ;;
    esac
    ;;
  *)
    echo "unknown command $cmd" >&2
    exit 1
    ;;
esac
