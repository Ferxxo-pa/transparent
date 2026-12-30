#!/usr/bin/env bash
set -euo pipefail
if [[ -z "${SUPABASE_PROJECT_REF:-}" ]]; then
  echo "SUPABASE_PROJECT_REF is not set. Staging deploy is prepared but not run."
  echo "See STAGING_DEPLOY.md."
  exit 2
fi
echo "Refusing to deploy from this script until the staging checklist is run by hand."
echo "Project ref: ${SUPABASE_PROJECT_REF}"
exit 2
