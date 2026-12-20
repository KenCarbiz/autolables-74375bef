#!/usr/bin/env bash
# SYNTHETIC ONLY. Use after the existing AutoSpy/accountability foundations in
# disposable PG16/17 autospy_test. Creates fake services; no real scheduling,
# provider transport, Vault access, credentials or application grants.
set -euo pipefail
cd "$(dirname "$0")/.."
autospy_nightly_database="${TEST_DB:-autospy_test}"
if [[ "$autospy_nightly_database" != autospy_test ]]; then
  echo 'Refusing nightly synthetic checks outside autospy_test' >&2
  exit 2
fi
psql -X -v ON_ERROR_STOP=1 -d "$autospy_nightly_database" \
  -f supabase/tests/autospy_nightly/00_synthetic_services.sql \
  -f supabase/proposed/autospy_oem_runtime_certification.sql \
  -f supabase/proposed/autospy_v2_nightly_control.sql \
  -f supabase/proposed/autospy_v2_nightly_control.sql \
  -f supabase/tests/autospy_nightly/05_fixture_helpers.sql \
  -f supabase/tests/autospy_nightly/10_controls.sql \
  -f supabase/tests/autospy_nightly/20_responses.sql \
  -f supabase/tests/autospy_nightly/99_remove_synthetic_services.sql
