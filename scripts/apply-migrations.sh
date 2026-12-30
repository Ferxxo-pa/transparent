#!/usr/bin/env bash
set -euo pipefail
# Clean install of every ordered migration onto a fresh local database.
# The auth.role stub is local-only and must never run against hosted Supabase.
DB_URL="${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:5432/transparent}"
if [[ "${SUPABASE_URL:-}" == *"supabase.co"* || "$DB_URL" == *"supabase.co"* ]]; then
  echo "refusing to apply the local auth stub to hosted Supabase" >&2
  exit 2
fi
if [[ "${TRANSPARENT_ALLOW_LOCAL_AUTH_STUB:-}" != "1" ]]; then
  echo "set TRANSPARENT_ALLOW_LOCAL_AUTH_STUB=1 for a local fresh install" >&2
  exit 2
fi
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "do \$\$ begin create role anon nologin; exception when duplicate_object then null; end \$\$;"
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "do \$\$ begin create role authenticated nologin; exception when duplicate_object then null; end \$\$;"
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "do \$\$ begin create role service_role nologin; exception when duplicate_object then null; end \$\$;"
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "create schema if not exists auth; create or replace function auth.role() returns text language sql stable as \$\$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') \$\$;"
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "do \$\$ begin if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then create publication supabase_realtime; end if; end \$\$;"
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/schema.sql
for file in \
  supabase/migrations/20260701_escrow_hardening.sql \
  supabase/migrations/20260820_question_gen_rate.sql \
  supabase/migrations/20261015_cards_and_credits.sql \
  supabase/migrations/20261227010000_v1_game_design.sql \
  supabase/migrations/20261227020000_shared_round_state.sql \
  supabase/migrations/20261227030000_v2_scoring_sessions.sql \
  supabase/migrations/20261227040000_liar_mode.sql \
  supabase/migrations/20261227050000_ntag424_cards.sql \
  supabase/migrations/20261228_crack_the_glass.sql \
  supabase/migrations/20261230_week1_economy.sql \
  supabase/migrations/20261231_audit_round2.sql \
  supabase/migrations/20261231120000_audit_round3.sql \
  supabase/migrations/20261231180000_audit_round4.sql \
  supabase/migrations/20261231200000_audit_round5.sql
do
  echo "applying $file"
  psql "$DB_URL" -v ON_ERROR_STOP=1 -f "$file"
done
echo "clean install ok"
