#!/usr/bin/env bash
# Runs the install proof review (20261217130000) and its readers follow-up
# (20261220100000) on throwaway databases on a scratch PostgreSQL. Guarded
# runs first apply the real evidence guard (drizzle 0042 and 20261207040000).
# Hosted is PostgreSQL 17; on 16 the SET EXPRESSION statement is swapped for a
# DROP and ADD of the generated column in a temporary copy.
# Usage: PGHOST=/tmp/pgh PGPORT=55432 supabase/tests/install_proof_review/run.sh
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/supabase/proposed" "$TMP/supabase/tests"
cp -r "$HERE" "$TMP/supabase/tests/install_proof_review"
V="$(psql -X -t -A -d postgres -c 'SHOW server_version_num')"
for f in "$ROOT"/supabase/proposed/20261217130000_install_proof_review*.sql "$ROOT"/supabase/proposed/20261220100000_install_proof_review_readers*.sql; do
  if [ "$V" -lt 170000 ]; then
    sed -E "s/ALTER TABLE public\.install_proofs ALTER COLUMN is_verified SET EXPRESSION AS \((.*)\);$/ALTER TABLE public.install_proofs DROP COLUMN is_verified, ADD COLUMN is_verified boolean GENERATED ALWAYS AS (\1) STORED;/" "$f"
  else
    cat "$f"
  fi > "$TMP/supabase/proposed/$(basename "$f")"
done
GUARD=(-f "$ROOT/drizzle/migrations/0042_evidence_integrity.sql" -f "$ROOT/supabase/migrations/20261207040000_evidence_guard_generated_columns.sql")
FAILED=0
run() {
  local mode=$1; shift
  local db="proofreview_$$_$RANDOM" g=0 args=(-f 00_stub.sql)
  if [ "$mode" = guarded ]; then g=1; args+=("${GUARD[@]}"); fi
  args+=(-f 01_helpers.sql); for f in "$@"; do args+=(-f "$f"); done
  createdb "$db"
  (cd "$TMP/supabase/tests/install_proof_review" && psql -X -q -t -A -v ON_ERROR_STOP=1 -v guarded=$g -d "$db" "${args[@]}" 2>&1) \
    | sed "s/^psql:[^ ]* NOTICE:  //; s/^NOTICE:  //" | grep -v -E '^$|^t$|skipping'
  local rc=${PIPESTATUS[0]}
  dropdb --if-exists "$db"
  echo "== $mode $*: rc=$rc"
  [ "$rc" -eq 0 ] || FAILED=1
}
run plain 10_behaviour.sql
run guarded 10_behaviour.sql 20_guarded.sql
run guarded 30_refuse_ledgered.sql
run plain 40_legacy_plain.sql
run plain 50_rollback_empty.sql
run guarded 50_rollback_empty.sql
run plain 60_readers.sql
run guarded 60_readers.sql
exit $FAILED
