#!/usr/bin/env bash
# Increment E certification: runs every lifecycle SQL permission, isolation and
# idempotency suite against throwaway databases on a scratch PostgreSQL.
# Usage: PGHOST=/tmp/pgh PGPORT=55432 supabase/tests/lifecycle_certification.sh
set -uo pipefail
cd "$(dirname "$0")"
fail=0
run_files() {
  local name="$1"; shift
  local db="cert_${name}_$$"
  createdb "$db"
  local out
  out=$(psql -X -q -t -A -v ON_ERROR_STOP=1 -d "$db" "$@" 2>&1); local rc=$?
  dropdb --if-exists "$db"
  local pass; pass=$(grep -c "PASS" <<<"$out")
  if [ $rc -ne 0 ]; then fail=1; echo "FAIL $name"; grep -v "PASS\|does not exist, skipping\|^$\|^ok\$" <<<"$out" | head -5
  else echo "ok   $name: $pass PASS"; fi
}
run_files lot_label_base -f lot_label_replacement/00_stub.sql -f ../proposed/20261217000000_lot_label_replacement_tasks.sql -f lot_label_replacement/10_behaviour.sql
run_files lot_label_hardening -f lot_label_replacement/00_stub.sql -f ../proposed/20261217000000_lot_label_replacement_tasks.sql -f lot_label_replacement/20_capability_hardening.sql
run_files vehicle_handover -f vehicle_handover/00_stub.sql -f vehicle_handover/10_behaviour.sql
run_files lifecycle_marker_guard -f lifecycle_marker_guard/00_stub.sql -f lifecycle_marker_guard/10_behaviour.sql
run_files install_proof_review -f install_proof_review/00_stub.sql -f install_proof_review/10_behaviour.sql
out=$(bash harte_isolation_rollout/run.sh 2>&1); rc=$?
n=$(grep -c "^ok  " <<<"$out")
if [ $rc -ne 0 ] || [ "$n" -ne 6 ]; then fail=1; echo "FAIL harte_isolation_rollout"; grep "FAILED" <<<"$out" | head -5
else echo "ok   harte_isolation_rollout: $n PASS"; fi
exit $fail
