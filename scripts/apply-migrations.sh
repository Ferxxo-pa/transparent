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
# New Supabase projects do not auto-grant Data API access. Mirror that here.
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;"
psql "$DB_URL" -v ON_ERROR_STOP=1 -c "alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;"
for file in supabase/migrations/*.sql
do
  case "$file" in
    supabase/migrations/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]_*.sql) ;;
    *) echo "migration is missing a 14-digit timestamp: $file" >&2; exit 1 ;;
  esac
done
for file in $(ls supabase/migrations/*.sql | sort)
do
  echo "applying $file"
  psql "$DB_URL" -v ON_ERROR_STOP=1 -f "$file"
done
echo "clean install ok"
