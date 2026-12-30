#!/usr/bin/env bash
set -euo pipefail
DB_URL="${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:5432/transparent}"
psql "$DB_URL" -v ON_ERROR_STOP=1 <<'SQL'
insert into public.games (id, room_code, room_name, host_wallet, status, match_id)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '333-333', 'settle', 'host', 'gameover', 'cccccccc-cccc-cccc-cccc-cccccccccccc')
on conflict (id) do nothing;
insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, games_played, tables_played, uses, game_key, chain_status, mint_address)
values ('reverse-1', '9001', 'reverse', 'alice', 'test', 0, 0, 0, false, 'minted', 'mint-reverse-1')
on conflict (id) do update set uses = 0, owner_wallet = 'alice', games_played = 0, tables_played = 0, chain_status = 'minted';
delete from public.powerup_history where card_id = 'reverse-1';
delete from public.powerup_draws where card_id = 'reverse-1';
SQL
claim() {
  psql "$DB_URL" -At -c "select lease_owner from public.claim_draw('cccccccc-cccc-cccc-cccc-cccccccccccc', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'reverse-1', 'seed', 'maya', '$1');"
}
a=$(claim worker-a) &
b=$(claim worker-b) &
c=$(claim worker-c) &
wait
winner=$(psql "$DB_URL" -At -c "select lease_owner from public.powerup_draws where card_id = 'reverse-1';")
# A failed confirmation leaves no signature and must not finalize.
if psql "$DB_URL" -v ON_ERROR_STOP=1 -c "select public.finalize_transfer('cccccccc-cccc-cccc-cccc-cccccccccccc', 'reverse-1', 'maya', 'confirmed-123', '$winner');" >/tmp/finalize-fail.log 2>&1; then
  echo "finalize accepted an unpersisted signature"
  exit 1
fi
psql "$DB_URL" -At -c "select count(*) from public.powerup_history where card_id = 'reverse-1';" | grep -qx '0'
# SQL concurrency test only. This mocksig is written straight into Postgres.
# It is not a chain confirmation and does not exercise the settlement worker.
sig=$(node --input-type=module -e "console.log('mocksig' + Date.now())")
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "update public.powerup_draws set transfer_sig = '$sig' where card_id = 'reverse-1' and lease_owner = '$winner' and transfer_sig is null;"
if psql "$DB_URL" -v ON_ERROR_STOP=1 -c "select public.finalize_transfer('cccccccc-cccc-cccc-cccc-cccccccccccc', 'reverse-1', 'maya', '$sig', '$winner');" >/tmp/finalize-unconfirmed.log 2>&1; then
  echo "finalize accepted an unconfirmed signature"
  exit 1
fi
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "update public.powerup_draws set transfer_confirmed_at = now() where card_id = 'reverse-1' and lease_owner = '$winner';"
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "select public.finalize_transfer('cccccccc-cccc-cccc-cccc-cccccccccccc', 'reverse-1', 'maya', '$sig', '$winner');"
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "select public.finalize_transfer('cccccccc-cccc-cccc-cccc-cccccccccccc', 'reverse-1', 'maya', '$sig', '$winner');"
psql "$DB_URL" -At -c "select uses || '|' || (select count(*) from public.powerup_history where card_id = 'reverse-1') || '|' || (select transfer_sig from public.powerup_draws where card_id = 'reverse-1') || '|' || owner_wallet from public.powerup_cards where id = 'reverse-1';" | grep -qx "1|1|$sig|maya"
echo "SQL concurrency test only: one lease, one history row, failed confirmation wrote nothing"
