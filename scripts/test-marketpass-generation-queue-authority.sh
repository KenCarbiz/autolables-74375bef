#!/usr/bin/env bash
# Single generation queue: applies every marketpass generation migration on a
# scratch database and asserts one queue schema (mp_generation_*), no mp_gen_*
# queue from the unmerged engine branch, and exactly one artwork-generation table that leases work.
# Prints the catalog as JSON. Optional argument 16 or 17 asserts the server major.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
unset DATABASE_URL SUPABASE_DB_URL PGSERVICE PGSERVICEFILE
WANT="${1:-}"
case "$WANT" in ""|16|17) ;; *) echo "Use 16 or 17" >&2; exit 2;; esac
DB="alx_queue_$$"
M=supabase/migrations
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
"${P[@]}" -f supabase/tests/marketpass_artwork_exchange/00_entitlements_stub.sql >/dev/null
CHAIN="$(cd "$M" && ls 20261210*_marketpass_*.sql)
$(cd "$M" && ls 20261211*_marketpass_*.sql | awk '$0 >= "20261211100000" && $0 < "20261211110000"')
20261212213000_marketpass_binding_receipt.sql
20261214100000_marketpass_generation_jobs_disabled.sql
20261214110000_marketpass_generation_lifecycle.sql
20261215100000_marketpass_consolidated_authority.sql"
for f in $CHAIN; do "${P[@]}" -f "$M/$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
# A rollback lives beside the migration it undoes and sorts between two forward files, so applying it
# here would remove what the next forward file builds on. Rollbacks are proven by
# scripts/test-marketpass-release-rollbacks.sh; this chain is forward files only.
for f in supabase/proposed/2026121[56]*_marketpass_*.sql; do case "$f" in *.rollback.sql) continue ;; esac; "${P[@]}" -f "$f" >/dev/null 2>"$LOG" || { echo "ERROR applying $f"; cat "$LOG"; exit 1; }; done
Q() { "${P[@]}" -At -c "$1"; }
[ "$(Q "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and c.relname ~ '^mp_gen_[a-z]' and c.relname !~ '^mp_generation_'")" = 0 ] || { echo "ERROR a second queue table set (mp_gen_*) exists"; exit 1; }
[ "$(Q "select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname ~ '^mp_gen_[a-z]' and p.proname !~ '^mp_generation_'")" = 0 ] || { echo "ERROR a second queue function set (mp_gen_*) exists"; exit 1; }
# Every public table, whatever its name, that carries a lease column; the allow-list is explicit.
# mp_media_jobs is the older per-vehicle media-processing job table (20261210115500); it is not an artwork generation queue.
LEASING="$(Q "select coalesce(string_agg(distinct table_name, ',' order by table_name), '') from information_schema.columns where table_schema='public' and column_name in ('lease_token','lease_until','lease_owner','lease_expires_at','locked_until','locked_by')")"
ALLOWED_LEASING="mp_generation_jobs,mp_media_jobs"
[ "$LEASING" = "$ALLOWED_LEASING" ] || { echo "ERROR leasing tables: $LEASING (allowed: $ALLOWED_LEASING)"; exit 1; }
for fn in mp_generation_enqueue mp_generation_claim mp_generation_mark_dispatched mp_generation_complete mp_generation_complete_private mp_generation_fail mp_generation_cancel; do
  [ "$(Q "select count(*) from pg_proc where pronamespace='public'::regnamespace and proname='$fn'")" -ge 1 ] || { echo "ERROR missing $fn"; exit 1; }
done
"${P[@]}" -At -c "select json_build_object('server', current_setting('server_version'),
 'generation_tables', (select json_agg(c.relname order by c.relname) from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','p') and c.relname like 'mp\\_generation\\_%'),
 'generation_functions', (select json_agg(distinct p.proname order by p.proname) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'mp\\_generation\\_%'),
 'tables_that_lease_work', (select json_agg(distinct table_name order by table_name) from information_schema.columns where table_schema='public' and column_name in ('lease_token','lease_until','lease_owner','lease_expires_at','locked_until','locked_by')),
 'mp_gen_underscore_tables', (select count(*) from pg_class c where c.relnamespace='public'::regnamespace and c.relname ~ '^mp_gen_[a-z]' and c.relname !~ '^mp_generation_'),
 'mp_gen_underscore_functions', (select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname ~ '^mp_gen_[a-z]' and p.proname !~ '^mp_generation_'),
 'job_columns', (select json_agg(column_name order by ordinal_position) from information_schema.columns where table_schema='public' and table_name='mp_generation_jobs'))"
echo "single generation queue confirmed on $(psql_admin -At -c 'show server_version')" >&2
