#!/usr/bin/env bash
# MarketPASS generation policy hardening (proposed migration): seven-day authorization,
# used/CPO source policy and transitive historical lineage. Scratch database only.
# Needs a PostgreSQL server reachable with the libpq environment. Optional
# argument 16 or 17 asserts the server major version. Creates and drops one
# database named alx_pol_<pid>; never reads a hosted connection string.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
unset DATABASE_URL SUPABASE_DB_URL PGSERVICE PGSERVICEFILE
WANT="${1:-}"
case "$WANT" in ""|16|17) ;; *) echo "Use 16 or 17" >&2; exit 2;; esac
DB="alx_pol_$$"
M=supabase/migrations
X=supabase/tests/marketpass_artwork_exchange
T=supabase/tests/marketpass_generation_policy
HARD=supabase/proposed/20261217100000_marketpass_generation_policy_hardening.sql
PROPOSED="supabase/proposed/20261215180000_marketpass_artwork_library.sql supabase/proposed/20261215185000_marketpass_provider_reconciliation.sql supabase/proposed/20261215200000_marketpass_camera_design_authority.sql supabase/proposed/20261215210000_marketpass_admin_generation_projection.sql supabase/proposed/20261215220000_marketpass_photographic_design_authority.sql supabase/proposed/20261215225000_marketpass_approval_policy.sql supabase/proposed/20261215230000_marketpass_destination_activation.sql supabase/proposed/20261215240000_marketpass_plate_production_authority.sql supabase/proposed/20261215250000_marketpass_charge_settlement.sql supabase/proposed/20261216260000_marketpass_review_separation.sql supabase/proposed/20261216270000_marketpass_reviewer_provisioning.sql"
LOG="$(mktemp)"
psql_admin(){ psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"; }
P=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
cleanup(){ psql_admin -c "DROP DATABASE IF EXISTS \"${DB}_pre\" WITH (FORCE)" >/dev/null 2>&1 || true; psql_admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1 || true; rm -f "$LOG"; }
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
echo "ok  $(echo "$CHAIN" | grep -c .) prerequisite migrations applied in order"
# On the migrations alone (without the declared proposed prerequisites) the hardening must refuse to apply.
psql_admin -c "CREATE DATABASE \"${DB}_pre\" TEMPLATE \"$DB\"" >/dev/null
if psql -X -q -v ON_ERROR_STOP=1 -d "${DB}_pre" -f "$HARD" >/dev/null 2>"$LOG"; then psql_admin -c "DROP DATABASE \"${DB}_pre\"" >/dev/null; echo "ERROR hardening applied without its declared prerequisites"; exit 1; fi
grep -q "requires 20261215225000, 20261215230000, 20261216260000 and 20261216270000" "$LOG" || { cat "$LOG"; psql_admin -c "DROP DATABASE \"${DB}_pre\"" >/dev/null; echo "ERROR wrong refusal"; exit 1; }
psql_admin -c "DROP DATABASE \"${DB}_pre\"" >/dev/null
echo "ok  hardening refuses to apply without 20261215225000, 20261215230000, 20261216260000 and 20261216270000"
for f in $PROPOSED; do "${P[@]}" -f "$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
# A thirty-day authorization that exists before the hardening is applied must come out frozen (apply-time freeze).
"${P[@]}" -c "SET session_replication_role=replica; INSERT INTO public.mp_generation_owners(user_id) VALUES('70000000-0000-4000-8000-0000000000f1') ON CONFLICT DO NOTHING;
 INSERT INTO public.mp_generation_authorizations(id,owner_id,oems,max_jobs,max_job_cents,max_total_cents,expires_at,reason,status)
 VALUES('70000000-0000-4000-8000-0000000000f2','70000000-0000-4000-8000-0000000000f1',ARRAY['infiniti'],1,10,10,clock_timestamp()+interval '29 days','pre-existing thirty day authorization','active');" >/dev/null
[ "$("${P[@]}" -At -c "SELECT status FROM public.mp_generation_authorizations WHERE id='70000000-0000-4000-8000-0000000000f2'")" = active ] || { echo "ERROR seed authorization not active"; exit 1; }
for round in 1 2 3; do "${P[@]}" -f "$HARD" >/dev/null 2>"$LOG" || { echo "ERROR applying $HARD (round $round)"; cat "$LOG"; exit 1; }; done
echo "ok  hardening applied and replayed"
[ "$("${P[@]}" -At -c "SELECT status FROM public.mp_generation_authorizations WHERE id='70000000-0000-4000-8000-0000000000f2'")" = frozen ] || { echo "ERROR the apply-time freeze left a thirty-day authorization active"; exit 1; }
"${P[@]}" -c "SET session_replication_role=replica; DELETE FROM public.mp_generation_authorizations WHERE id='70000000-0000-4000-8000-0000000000f2'; DELETE FROM public.mp_generation_owners WHERE user_id='70000000-0000-4000-8000-0000000000f1'" >/dev/null
echo "ok  applying the hardening froze a pre-existing thirty-day authorization"
OUT=$("${P[@]}" -f "$T/10_policy.sql" 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR 10_policy.sql failed"; exit 1; }
echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR 10_policy.sql"; exit 1; }
N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
[ "$N" -gt 0 ] || { echo "ERROR 10_policy.sql made no assertions"; exit 1; }
echo "ok  10_policy.sql: $N assertions"
OUT=$("${P[@]}" -f "$T/20_positive_path.sql" 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; echo "ERROR 20_positive_path.sql failed"; exit 1; }
echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; echo "ERROR 20_positive_path.sql"; exit 1; }
N=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
[ "$N" -ge 23 ] || { echo "ERROR 20_positive_path.sql made $N assertions, expected at least 23"; exit 1; }
echo "ok  20_positive_path.sql (enqueue, lease, dispatch, private completion with registered slot lineage): $N assertions"
echo "marketpass generation policy hardening passed on $(psql_admin -At -c 'show server_version')"
