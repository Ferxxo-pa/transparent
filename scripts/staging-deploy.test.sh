#!/usr/bin/env bash
# Simulated CLI coverage for staging-deploy.sh. Does not talk to Supabase.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORKDIR="$(mktemp -d)"
SERVER_PID=""
cleanup() {
  if [[ -n "$SERVER_PID" ]]; then
    kill "$SERVER_PID" >/dev/null 2>&1 || true
  fi
  rm -rf "$WORKDIR"
}
trap cleanup EXIT
mkdir -p "$WORKDIR/bin"
cat > "$WORKDIR/bin/supabase" <<EOF
#!/usr/bin/env bash
exec bash "$ROOT/scripts/staging-deploy-sim.sh" "\$@"
EOF
chmod +x "$WORKDIR/bin/supabase"

fail() { echo "staging-deploy test failed: $*" >&2; exit 1; }

cli_380() {
  if command -v supabase >/dev/null && supabase --version 2>/dev/null | grep -q '3.8.0'; then
    supabase "$@"
    return
  fi
  npx --yes supabase@3.8.0 "$@"
}

# CLI 3.8.0 rejects the old health check. Staging must not call it.
invoke_out="$(cli_380 functions invoke runtime-config --project-ref sim-ref 2>&1 || true)"
echo "$invoke_out" | grep -q 'Unknown subcommand' || fail "CLI 3.8.0 did not reject functions invoke: $invoke_out"
echo "$invoke_out" | grep -q 'invoke' || fail "CLI 3.8.0 rejection did not mention invoke: $invoke_out"
grep -Eq '^[^#]*supabase functions invoke' "$ROOT/scripts/staging-deploy.sh" && fail "staging-deploy.sh still calls functions invoke"

base_env() {
  export PATH="$WORKDIR/bin:$PATH"
  export SUPABASE_PROJECT_REF=sim-ref
  export SUPABASE_ANON_KEY=sim-anon-key
  export SOLANA_NETWORK=devnet
  export POWERUP_CHAIN_ENABLED=false
  export PRIVY_APP_ID=privy-app
  export PRIVY_APP_SECRET=privy-secret
  export SOLANA_RPC=https://api.devnet.solana.com
  export NTAG424_SDM_META_KEY=00112233445566778899aabbccddeeff
  export NTAG424_MASTER_KEY_1=ffeeddccbbaa99887766554433221100
  export ALLOWED_ORIGINS=https://preview.example
  unset POWERUP_LOCAL_FIXTURE SOLANA_DEVNET_PAYER_SECRET POWERUP_COLLECTION SOLANA_SPONSOR_PUBKEY STAGING_SIM_HEALTH_LEAK STAGING_SIM_HEALTH_NETWORK || true
}

start_health() {
  local store="$1"
  if [[ -n "$SERVER_PID" ]]; then
    kill "$SERVER_PID" >/dev/null 2>&1 || true
    SERVER_PID=""
  fi
  local port_file="$WORKDIR/health.port"
  STAGING_SIM_STORE="$store" SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY" \
    python3 "$ROOT/scripts/staging-runtime-config-sim.py" > "$port_file" 2>/dev/null &
  SERVER_PID=$!
  for _ in $(seq 1 50); do
    if [[ -s "$port_file" ]]; then
      break
    fi
    sleep 0.05
  done
  [[ -s "$port_file" ]] || fail "runtime-config simulator did not start"
  export STAGING_RUNTIME_CONFIG_URL="http://127.0.0.1:$(cat "$port_file")/functions/v1/runtime-config"
}

run_deploy() {
  local store="$1"
  local log="$2"
  start_health "$store"
  STAGING_SIM_STORE="$store" STAGING_SIM_LOG="$log" bash "$ROOT/scripts/staging-deploy.sh"
}

deploy_count() {
  grep -c '^deployed ' "$1" || true
}

# 1. Leftover remote payer must fail before any function deploy.
base_env
STORE="$WORKDIR/leftover"
LOG="$WORKDIR/leftover.log"
mkdir -p "$STORE"
printf '%s' 'leftover-payer' > "$STORE/SOLANA_DEVNET_PAYER_SECRET"
: > "$LOG"
if STAGING_SIM_UNSET_NOOP=1 run_deploy "$STORE" "$LOG"; then
  fail "leftover remote payer was accepted"
fi
[[ "$(deploy_count "$LOG")" == "0" ]] || fail "leftover payer deployed $(deploy_count "$LOG") functions"

# 2. Correct names with wrong values must fail before deploy.
base_env
STORE="$WORKDIR/wrong"
LOG="$WORKDIR/wrong.log"
mkdir -p "$STORE"
: > "$LOG"
# Force the setter to write mainnet after local checks by wrapping set.
cat > "$WORKDIR/bin/supabase" <<EOF
#!/usr/bin/env bash
if [[ "\$1" == "secrets" && "\$2" == "set" ]]; then
  bash "$ROOT/scripts/staging-deploy-sim.sh" "\$@"
  printf '%s' 'mainnet' > "\$STAGING_SIM_STORE/SOLANA_NETWORK"
  exit 0
fi
exec bash "$ROOT/scripts/staging-deploy-sim.sh" "\$@"
EOF
chmod +x "$WORKDIR/bin/supabase"
if run_deploy "$STORE" "$LOG"; then
  fail "wrong remote SOLANA_NETWORK value was accepted"
fi
[[ "$(deploy_count "$LOG")" == "0" ]] || fail "wrong values deployed functions"
cat > "$WORKDIR/bin/supabase" <<EOF
#!/usr/bin/env bash
exec bash "$ROOT/scripts/staging-deploy-sim.sh" "\$@"
EOF
chmod +x "$WORKDIR/bin/supabase"

# 3. Enabled config missing payer and collection must fail before deploy.
base_env
export POWERUP_CHAIN_ENABLED=true
STORE="$WORKDIR/enabled-missing"
LOG="$WORKDIR/enabled-missing.log"
mkdir -p "$STORE"
: > "$LOG"
if run_deploy "$STORE" "$LOG"; then
  fail "enabled config missing payer and collection was accepted"
fi
[[ "$(deploy_count "$LOG")" == "0" ]] || fail "enabled missing secrets deployed functions"

# 4. Enabled config with the fixture secret must fail before deploy.
base_env
export POWERUP_CHAIN_ENABLED=true
export SOLANA_DEVNET_PAYER_SECRET='[1,2,3]'
export POWERUP_COLLECTION=collection-pubkey
export SOLANA_SPONSOR_PUBKEY=sponsor-pubkey
export POWERUP_LOCAL_FIXTURE=true
STORE="$WORKDIR/fixture"
LOG="$WORKDIR/fixture.log"
mkdir -p "$STORE"
: > "$LOG"
if run_deploy "$STORE" "$LOG"; then
  fail "enabled fixture secret was accepted"
fi
[[ "$(deploy_count "$LOG")" == "0" ]] || fail "fixture secret deployed functions"

# 5. Happy path keeps transfers disabled and deploys only after checks.
base_env
STORE="$WORKDIR/ok"
LOG="$WORKDIR/ok.log"
mkdir -p "$STORE"
: > "$LOG"
run_deploy "$STORE" "$LOG"
[[ "$(deploy_count "$LOG")" == "10" ]] || fail "expected 10 function deploys, got $(deploy_count "$LOG")"
python3 - <<PY
from pathlib import Path
log = Path("$LOG").read_text()
deploy_at = log.find("functions deploy")
list_at = log.find("secrets list")
assert list_at != -1 and deploy_at != -1 and list_at < deploy_at, log
assert "functions invoke" not in log, log
PY

# 6. A runtime-config response that is not devnet must fail after deploy.
base_env
STORE="$WORKDIR/health-network"
LOG="$WORKDIR/health-network.log"
mkdir -p "$STORE"
: > "$LOG"
export STAGING_SIM_HEALTH_NETWORK=mainnet
if run_deploy "$STORE" "$LOG"; then
  fail "mainnet runtime-config was accepted"
fi
[[ "$(deploy_count "$LOG")" == "10" ]] || fail "health network check ran before deploy"

# 7. A runtime-config response that leaks a secret name must fail.
base_env
STORE="$WORKDIR/health-leak"
LOG="$WORKDIR/health-leak.log"
mkdir -p "$STORE"
: > "$LOG"
export STAGING_SIM_HEALTH_LEAK=1
if run_deploy "$STORE" "$LOG" > "$WORKDIR/health-leak.out" 2>&1; then
  fail "runtime-config secret leak was accepted"
fi
grep -q 'runtime config exposed a secret' "$WORKDIR/health-leak.out" || fail "secret leak was not detected: $(cat "$WORKDIR/health-leak.out")"

echo "staging-deploy simulated CLI checks passed"
