#!/usr/bin/env bash
set -euo pipefail
DB_URL="${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:5432/transparent}"
psql "$DB_URL" -v ON_ERROR_STOP=1 <<'SQL'
insert into public.games (id, room_code, room_name, host_wallet, status, match_id)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '333-333', 'settle', 'host', 'gameover', 'cccccccc-cccc-cccc-cccc-cccccccccccc')
on conflict (id) do nothing;
insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, games_played, tables_played, uses, game_key, chain_status, mint_address)
values ('reverse-1', '9001', 'reverse', 'alice', 'test', 0, 0, 0, false, 'minted', 'mint-reverse-1')
on conflict (id) do update set uses = 0, owner_wallet = 'alice', games_played = 0, tables_played = 0;
delete from public.powerup_history where card_id = 'reverse-1';
delete from public.powerup_draws where card_id = 'reverse-1';
SQL
claim() {
  psql "$DB_URL" -At -c "select lease_owner from public.claim_draw('cccccccc-cccc-cccc-cccc-cccccccccccc', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'reverse-1', 'seed', 'devon', '$1');"
}
a=$(claim worker-a) &
b=$(claim worker-b) &
c=$(claim worker-c) &
wait
winner=$(psql "$DB_URL" -At -c "select lease_owner from public.powerup_draws where card_id = 'reverse-1';")
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "select public.finalize_transfer('cccccccc-cccc-cccc-cccc-cccccccccccc', 'reverse-1', 'devon', 'sig-1');"
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "select public.finalize_transfer('cccccccc-cccc-cccc-cccc-cccccccccccc', 'reverse-1', 'devon', 'sig-1');"
psql "$DB_URL" -At -c "select uses, (select count(*) from public.powerup_history where card_id = 'reverse-1'), (select transfer_sig from public.powerup_draws where card_id = 'reverse-1') from public.powerup_cards where id = 'reverse-1';" | grep -qx '1|1|sig-1'
test -n "$winner"
echo "one transfer, one use, one signature, one history row"
