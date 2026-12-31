#!/usr/bin/env bash
set -euo pipefail
# Five concurrent create_waiting_game calls for one host must leave three rooms.
DB_URL="${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:5432/transparent}"
HOST='Round21RaceHost1111111111111111'
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "delete from public.games where host_wallet = '$HOST';"
for i in 1 2 3 4 5; do
  psql "$DB_URL" -v ON_ERROR_STOP=0 -c "select public.create_waiting_game('$HOST', jsonb_build_object('room_code', 'race-$i', 'room_name', 'Race', 'question_mode', 'classic'));" >/tmp/round21-race-$i.log 2>&1 &
done
wait
count="$(psql "$DB_URL" -v ON_ERROR_STOP=1 -tAc "select count(*) from public.games where host_wallet = '$HOST' and status = 'waiting'")"
if [[ "$count" != "3" ]]; then
  echo "concurrent creates left $count waiting rooms" >&2
  exit 1
fi
echo "concurrent waiting-room cap ok"
