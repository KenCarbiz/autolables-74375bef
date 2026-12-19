#!/usr/bin/env bash
# Runs the PROPOSED install proof review fix against throwaway databases on a
# scratch PostgreSQL, on the hosted table shape (generated is_verified, real
# evidence-integrity guard). Usage: PGHOST=/tmp/pgh PGPORT=55432 supabase/tests/install_proof_review_fix/run.sh
# Hosted runs Postgres 17. On an older scratch server, ALTER COLUMN ... SET
# EXPRESSION does not exist, so the copy used here swaps it for DROP + ADD of
# the same generated column; on 17 the files run unchanged.
set -euo pipefail
cd "$(dirname "$0")"
TMP=$(mktemp -d)
DBS=()
cleanup() { for d in "${DBS[@]}"; do dropdb --if-exists "$d"; done; rm -rf "$TMP"; }
trap cleanup EXIT
ver=$(psql -X -t -A -d postgres -c "SHOW server_version_num")
shim() {
  if [ "$ver" -ge 170000 ]; then cp "$1" "$2"; return; fi
  perl -0pe 's/ALTER TABLE public\.install_proofs ALTER COLUMN is_verified SET EXPRESSION AS \((.*?)\);/ALTER TABLE public.install_proofs DROP COLUMN is_verified;\nALTER TABLE public.install_proofs ADD COLUMN is_verified boolean GENERATED ALWAYS AS ($1) STORED;/s' "$1" > "$2"
  grep -q "DROP COLUMN is_verified" "$2"
}
shim ../../proposed/20261219000000_install_proof_review_fix.sql "$TMP/fix.sql"
shim ../../proposed/20261219000000_install_proof_review_fix.rollback.sql "$TMP/rollback.sql"
cp 00_stub.sql 05_helpers.sql 10_behaviour.sql 20_rollback.sql "$TMP/"
cp ../../proposed/20261217130000_install_proof_review.sql "$TMP/c.sql"
run() {
  local db="ipfix_$1_$$"; DBS+=("$db"); createdb "$db"
  (cd "$TMP" && psql -X -q -t -A -v ON_ERROR_STOP=1 -d "$db" \
     -f 00_stub.sql -f "$EVIDENCE" -f "$EVIDENCE_GEN" -f 05_helpers.sql -f "$2") 2>&1 | sed "s/^psql:[^ ]* NOTICE:  //" | grep -v "^$" | grep -v "^ *$"
}
EVIDENCE="$(cd ../.. && pwd)/migrations/20261206230000_evidence_integrity.sql"
EVIDENCE_GEN="$(cd ../.. && pwd)/migrations/20261207040000_evidence_guard_generated_columns.sql"
echo "server_version_num $ver"
run b 10_behaviour.sql
if out=$(cd "$TMP" && psql -X -q -v ON_ERROR_STOP=1 -d "${DBS[0]}" -f rollback.sql 2>&1); then
  echo "FAIL F11 rollback ran while proofs are pending or rejected"; exit 1
elif grep -q "rollback refused" <<<"$out"; then echo "PASS F11 rollback refuses while proofs are pending or rejected"
else echo "FAIL F11 unexpected rollback error: $out"; exit 1; fi
run r 20_rollback.sql
