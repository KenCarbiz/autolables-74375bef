#!/usr/bin/env bash
# Synthetic end-to-end commissioning rehearsal on a scratch database with mock providers only.
# Needs a PostgreSQL server reachable with the libpq environment, Node 22, Python 3 and sharp (ALX_SHARP_MODULE).
# Optional argument 16 or 17 asserts the server major version. Creates and drops one database named alx_reh_<pid>;
# never reads a hosted connection string; no provider, credential, network call or spend.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
unset DATABASE_URL SUPABASE_DB_URL PGSERVICE PGSERVICEFILE OPENAI_API_KEY OPENAI_ADMIN_KEY
WANT="${1:-}"
case "$WANT" in ""|16|17) ;; *) echo "Use 16 or 17" >&2; exit 2;; esac
DB="alx_reh_$$"
M=supabase/migrations
X=supabase/tests/marketpass_artwork_exchange
T=supabase/tests/marketpass_generation_policy
HARD=supabase/proposed/20261217100000_marketpass_generation_policy_hardening.sql
PROPOSED="supabase/proposed/20261215180000_marketpass_artwork_library.sql supabase/proposed/20261215185000_marketpass_provider_reconciliation.sql supabase/proposed/20261215200000_marketpass_camera_design_authority.sql supabase/proposed/20261215210000_marketpass_admin_generation_projection.sql supabase/proposed/20261215220000_marketpass_photographic_design_authority.sql supabase/proposed/20261215225000_marketpass_approval_policy.sql supabase/proposed/20261215230000_marketpass_destination_activation.sql supabase/proposed/20261215240000_marketpass_plate_production_authority.sql supabase/proposed/20261215250000_marketpass_charge_settlement.sql supabase/proposed/20261216260000_marketpass_review_separation.sql supabase/proposed/20261216270000_marketpass_reviewer_provisioning.sql"
LOG="$(mktemp)"
psql_admin(){ psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"; }
P=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
cleanup(){ psql_admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1 || true; rm -f "$LOG"; }
trap cleanup EXIT
MAJOR=$(psql_admin -At -c "show server_version_num" | cut -c1-2)
[ -z "$WANT" ] || [ "$WANT" = "$MAJOR" ] || { echo "ERROR server major version is $MAJOR, wanted $WANT" >&2; exit 1; }
psql_admin -c "CREATE DATABASE \"$DB\""
"${P[@]}" -f supabase/tests/marketpass_snapshot/00_stub.sql >/dev/null 2>&1
"${P[@]}" -f supabase/tests/marketpass_media_integration/00_prelude.sql >/dev/null
"${P[@]}" -f "$X/00_entitlements_stub.sql" >/dev/null
CHAIN="$(cd "$M" && ls 20261210*_marketpass_*.sql)
$(cd "$M" && ls 20261211*_marketpass_*.sql | awk '$0 >= "20261211100000" && $0 < "20261211110000"')
20261212213000_marketpass_binding_receipt.sql
20261214100000_marketpass_generation_jobs_disabled.sql
20261214110000_marketpass_generation_lifecycle.sql
20261215100000_marketpass_consolidated_authority.sql"
for f in $CHAIN; do "${P[@]}" -f "$M/$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
for f in $PROPOSED $HARD; do "${P[@]}" -f "$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
echo "ok  scratch chain and proposed hardening applied"
OUT=$("${P[@]}" 2>&1 <<SQL
CREATE FUNCTION pg_temp.ok(p_cond boolean,p_name text) RETURNS void LANGUAGE plpgsql AS \$\$
BEGIN IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',p_name; END IF; RAISE NOTICE 'ok  %',p_name; END \$\$;
CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS
 \$\$ SELECT set_config('request.jwt.claims',CASE WHEN p_user IS NULL THEN '' ELSE json_build_object('sub',p_user)::text END,true) \$\$;
BEGIN;
\ir $T/06_synthetic_commissioning_setup.sql
COMMIT;
SQL
) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR synthetic commissioning setup"; exit 1; }
echo "ok  synthetic commissioning setup: $(echo "$OUT" | grep -c 'NOTICE:  ok ') assertions"
export ALX_SHARP_MODULE="${ALX_SHARP_MODULE:-/tmp/alx-sharp/node_modules/sharp/dist/index.cjs}"
REPORT="$(mktemp)"
if ALX_DB="$DB" node scripts/marketpass-media/commissioning-rehearsal.mjs > "$REPORT"; then RC=0; else RC=$?; fi
cat "$REPORT"
python3 - "$REPORT" <<'PY'
import json, sys
r = json.load(open(sys.argv[1]))
need = ["real dispatch is locked", "owner authorization", "enqueue", "lease, mock dispatch and private completion", "independent engineering certification",
        "owner acceptance", "cost reconciliation", "delivery refuses a calibration-only output", "readiness report and the dry run keep real generation blocked"]
names = [s["step"] for s in r["steps"]]
assert len(names) == len(need) and all(any(n.startswith(k) or k in n for n in names) for k in need), names
assert r["all_steps_ok"] and r["real_dispatch_possible"] is False and r["synthetic"] is True
PY
[ "$RC" = 0 ] || { echo "ERROR commissioning rehearsal failed"; exit 1; }
[ "$("${P[@]}" -At -c "select mode from public.mp_generation_control")" = disabled ] || { echo "ERROR the database was left out of disabled mode"; exit 1; }
rm -f "$REPORT"
echo "marketpass commissioning rehearsal passed on $(psql_admin -At -c 'show server_version')"
