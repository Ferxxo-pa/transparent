#!/usr/bin/env bash
set -euo pipefail
DB_URL="${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:5432/transparent}"
psql "$DB_URL" -v ON_ERROR_STOP=1 <<'SQL'
insert into public.games (id, room_code, room_name, host_wallet, status, match_id)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '333-333', 'settle', 'host', 'gameover', 'cccccccc-cccc-cccc-cccc-cccccccccccc')
on conflict (id) do nothing;
SQL
claim() {
  psql "$DB_URL" -At -c "select recipient from public.claim_draw('cccccccc-cccc-cccc-cccc-cccccccccccc', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'reverse-1', 'seed-$1', '$1');"
}
a=$(claim alice) &
b=$(claim devon) &
c=$(claim maya) &
wait
psql "$DB_URL" -v ON_ERROR_STOP=1 -At -c "select count(*), count(distinct recipient) from public.powerup_draws where match_id = 'cccccccc-cccc-cccc-cccc-cccccccccccc' and card_id = 'reverse-1';" | grep -qx '1|1'
echo "one recipient"
