#!/usr/bin/env bash
# Real concurrent sessions registering the same digests. Disposable database only.
set -euo pipefail
DB="${1:?database}"
case "$DB" in mpi_*) ;; *) echo "refusing database $DB" >&2; exit 2;; esac
P=(psql -X -q -At -d "$DB")
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
SESSIONS=8 DIGESTS=1500
T=$(python3 -c 'import uuid;print(uuid.uuid4())')
"${P[@]}" -v ON_ERROR_STOP=1 -c "INSERT INTO public.tenants(id) VALUES('$T')"
# Same digests in every session, so sessions collide on each one; autocommit,
# so every call is its own transaction.
python3 - "$TMP/race.sql" "$T" "$DIGESTS" <<'PY'
import sys
out,t,n=sys.argv[1],sys.argv[2],int(sys.argv[3])
with open(out,'w') as f:
    for i in range(n):
        f.write(f"SELECT 'r:'||coalesce(public.mp_register_verified_media_candidate('{t}',encode(sha256(convert_to('race'||{i},'UTF8')),'hex'),'image/webp',1000,1200,675)::text,'null');\n")
PY
for s in $(seq 1 $SESSIONS); do "${P[@]}" -f "$TMP/race.sql" > "$TMP/out.$s" 2> "$TMP/err.$s" || true & done
wait
ERRS=$(cat "$TMP"/err.* | grep -c 'ERROR' || true)
DUP=$(cat "$TMP"/err.* | grep -c 'unique constraint\|duplicate key' || true)
NULLS=$(cat "$TMP"/out.* | grep -c '^r:null$' || true)
ROWS=$("${P[@]}" -c "SELECT count(*) FROM public.mp_media_objects WHERE tenant_id='$T'")
DISTINCT=$("${P[@]}" -c "SELECT count(DISTINCT id) FROM public.mp_media_objects WHERE tenant_id='$T'")
fail(){ echo "FAILED registration race: $1" >&2; exit 1; }
[ "$ERRS" = 0 ] || fail "$ERRS errors ($DUP unique violations) across $SESSIONS sessions"
[ "$NULLS" = 0 ] || fail "$NULLS identical registrations were refused"
[ "$ROWS" = "$DIGESTS" ] || fail "expected $DIGESTS rows, found $ROWS"
IDS=$(cat "$TMP"/out.* | sort -u | wc -l)
[ "$IDS" = "$DIGESTS" ] || fail "sessions saw $IDS distinct ids for $DIGESTS digests"
echo "ok  $SESSIONS concurrent sessions registered $DIGESTS shared digests with 0 errors and one row each"
