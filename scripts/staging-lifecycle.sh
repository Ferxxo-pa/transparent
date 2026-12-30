#!/usr/bin/env bash
set -euo pipefail
if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "DATABASE_URL is required. This script does not deploy."
  exit 2
fi
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "select card_id, count(*) from public.powerup_history where event = 'transfer' group by card_id having count(*) <> 1;"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "select count(*) from public.powerup_cards where edition = 'founder';"
echo "lifecycle database checks finished"
