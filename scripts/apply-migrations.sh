#!/usr/bin/env bash
set -euo pipefail
# Clean install of every ordered migration onto a fresh database.
DB_URL="${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:5432/transparent}"
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "do \$\$ begin create role anon nologin; exception when duplicate_object then null; end \$\$;"
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "do \$\$ begin create role authenticated nologin; exception when duplicate_object then null; end \$\$;"
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "do \$\$ begin create role service_role nologin; exception when duplicate_object then null; end \$\$;"
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "create schema if not exists auth; create or replace function auth.role() returns text language sql as \$\$ select 'service_role'::text \$\$;"
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "do \$\$ begin if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then create publication supabase_realtime; end if; end \$\$;"
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/schema.sql
for file in \
  supabase/migrations/20260701_escrow_hardening.sql \
  supabase/migrations/20260820_question_gen_rate.sql \
  supabase/migrations/20261015_cards_and_credits.sql \
  supabase/migrations/20261227_01_v1_game_design.sql \
  supabase/migrations/20261227_02_shared_round_state.sql \
  supabase/migrations/20261227_03_v2_scoring_sessions.sql \
  supabase/migrations/20261227_04_liar_mode.sql \
  supabase/migrations/20261227_05_ntag424_cards.sql \
  supabase/migrations/20261228_crack_the_glass.sql \
  supabase/migrations/20261230_week1_economy.sql \
  supabase/migrations/20261231_audit_round2.sql
do
  echo "applying $file"
  psql "$DB_URL" -v ON_ERROR_STOP=1 -f "$file"
done
echo "clean install ok"
