#!/usr/bin/env bash
# The MarketPASS native delivery release and its rollbacks, on a scratch database built to production's state (the chain
# through 20261211105600 without 20261211104000). Seventeen stages: thirteen prerequisites, evidence, reads, the
# owner-run sandbox file and the runtime role. Checks a catalog fingerprint at every stage, forward and back. Needs a
# PostgreSQL 16 or 17 server reachable with the libpq environment, as a superuser. Optional argument 16 or 17 asserts the
# server major version. Creates and drops databases named alx_rb_<pid>* and the two mp_native_delivery_ roles (roles
# belong to the whole server, so it refuses to start where one exists); never reads a hosted connection string.
# ALX_KEEP_FP=<dir> keeps the fingerprint files.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
unset DATABASE_URL SUPABASE_DB_URL PGSERVICE PGSERVICEFILE
WANT="${1:-}"
case "$WANT" in ""|16|17) ;; *) echo "Use 16 or 17" >&2; exit 2;; esac
M=supabase/migrations
X=supabase/tests/marketpass_artwork_exchange
T=supabase/tests/marketpass_native_delivery
FPSQL=supabase/tests/marketpass_release_rollbacks/fingerprint.sql
DB="alx_rb_$$"
TMP="$(mktemp -d)"
LOG="$TMP/log"
psql_admin(){ psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"; }
q(){ local d="$1"; shift; psql -X -q -v ON_ERROR_STOP=1 -d "$d" "$@"; }
cleanup(){
 for d in $(psql_admin -At -c "SELECT datname FROM pg_database WHERE datname='$DB' OR datname LIKE '${DB}\_%'" 2>/dev/null); do
  psql_admin -c "DROP DATABASE IF EXISTS \"$d\" WITH (FORCE)" >/dev/null 2>&1 || true
 done
 if [ -n "${OWNS_ROLES:-}" ]; then for r in mp_native_delivery_login mp_native_delivery_runtime; do psql_admin -c "DROP ROLE IF EXISTS $r" >/dev/null 2>&1 || true; done; fi
 rm -rf "$TMP"
}
trap cleanup EXIT
die(){ echo "ERROR $*" >&2; exit 1; }
clone(){ psql_admin -c "DROP DATABASE IF EXISTS \"$2\" WITH (FORCE)" >/dev/null 2>&1; psql_admin -c "CREATE DATABASE \"$2\" TEMPLATE \"$1\"" >/dev/null; }
fp(){ q "$1" -f "$FPSQL" > "$2" 2>"$LOG" || { cat "$LOG"; die "fingerprint of $1"; }; }
same(){ # database expected-file label
 fp "$1" "$TMP/now"
 cmp -s "$2" "$TMP/now" || { diff "$2" "$TMP/now" | grep '^[<>]' | head -20 || true; die "$3: catalog differs (< expected, > found)"; }
}
run(){ q "$1" -f "$2" >/dev/null 2>"$LOG" || { cat "$LOG"; die "$3"; }; }
refuses(){ # database file message label
 if q "$1" -f "$2" >/dev/null 2>"$LOG"; then die "$4: ran instead of refusing"; fi
 grep -qF "$3" "$LOG" || { cat "$LOG"; die "$4: refused for another reason, wanted '$3'"; }
}

[ "$(psql_admin -At -c "SELECT count(*) FROM pg_roles WHERE rolname LIKE 'mp\_native\_delivery\_%'")" = 0 ] || die "this server already has a native delivery role; use a scratch server"
OWNS_ROLES=1

FILES=()
while read -r sha path; do
 [ "$(sha256sum "$path" | cut -d' ' -f1)" = "$sha" ] || die "$path is not the manifest's bytes"
 FILES+=("$path")
done <<'MANIFEST'
ec74beb4f46ab04b96b4ef09cf887e80ad4326158cb5a4f02a3b78b7983cbb57 supabase/migrations/20261214100000_marketpass_generation_jobs_disabled.sql
882ccb3fca1185ac9ea69ce198295213e5ec3bc17ac6b9ad29627dae8c6efe9a supabase/migrations/20261214110000_marketpass_generation_lifecycle.sql
449e907d51882862a884170f7b360ad87ccd6ae8d743e3e639ce7d5ba703da77 supabase/migrations/20261215100000_marketpass_consolidated_authority.sql
9c827a25e866caaa2079e2e3e3b134013bc0f9f7dfbe25918f4b9c8437cf696d supabase/proposed/20261215180000_marketpass_artwork_library.sql
e8ba5221493e708010d233c19ff0acc659244d1387de9050919c666c022be663 supabase/proposed/20261215185000_marketpass_provider_reconciliation.sql
98651dd03d606009cb559db0e0aada1936e5d893fa8a2ec4db8fb9ad9d6ce5d6 supabase/proposed/20261215200000_marketpass_camera_design_authority.sql
9a022d580e924baeada648914ab5c7bb806457b2f08ae2408057bec2537bc7f0 supabase/proposed/20261215220000_marketpass_photographic_design_authority.sql
4877fb6d317fb95c70e847a09783756c60eb36a4f00829d21bd71eb33d8b8eea supabase/proposed/20261215225000_marketpass_approval_policy.sql
e87d91d25e1ca6c62050ee68c4c095d23a759b67e00954c32db92337ff15d482 supabase/proposed/20261215230000_marketpass_destination_activation.sql
22782cc93b537db343dc36ebcd2a0b3473693f79c4bcd9b78aa7756b937cd21b supabase/proposed/20261215240000_marketpass_plate_production_authority.sql
17484d89bf1d7760249c30f760fcf28d134ee46dbef68dad018d939b9e6206de supabase/proposed/20261216260000_marketpass_review_separation.sql
2ca888e3c3015af8aca3265a1a50469a8b7ed61d441f4cb5706a1abf1068dfc4 supabase/proposed/20261216270000_marketpass_reviewer_provisioning.sql
697d23137d220ffbaa8478f3915306563628b5130e41c11c824ac695541491f7 supabase/proposed/20261217100000_marketpass_generation_policy_hardening.sql
36621bc046e23ba9d359abb7790cb80b7939b3da8e57e0d876c89c4055975737 supabase/proposed/20270101110000_marketpass_native_delivery_evidence.sql
66c52e1363533c95fbd71f09ba5de890a30edf2861d4123040ef4c6be82b9f9e supabase/proposed/20270101120000_marketpass_native_delivery_reads.sql
ce04c51f6b569c134125823d2c7b0af96d3c0c84d5f914ff39b6b0f6fcd1286a supabase/proposed/20270101120000_marketpass_native_delivery.sandbox.sql
0a9240de5fac44e6b050778057ece67677435e5ee02a860c2009b2f80de9ded0 supabase/proposed/20270102110000_marketpass_native_delivery_runtime_role.sql
MANIFEST
N=${#FILES[@]}
[ "$N" = 17 ] || die "expected 17 files"
rollback_of(){ local f="${FILES[$1-1]}"; f="supabase/proposed/$(basename "$f" .sql).rollback.sql"; [ -f "$f" ] || die "no rollback file $f"; echo "$f"; }
S16=16 # the owner-run sandbox file: it only takes rights away and has no rollback file
stamp(){ basename "${FILES[$1-1]}" | cut -d. -f1 | cut -d_ -f1; }
echo "ok  seventeen release files match their SHA-256"

MAJOR=$(psql_admin -At -c "show server_version_num" | cut -c1-2)
case "$MAJOR" in 16|17) ;; *) die "PostgreSQL 16 or 17 only, found $MAJOR";; esac
[ -z "$WANT" ] || [ "$WANT" = "$MAJOR" ] || die "server major version is $MAJOR, wanted $WANT"

psql_admin -c "CREATE DATABASE \"$DB\""
q "$DB" -f supabase/tests/marketpass_snapshot/00_stub.sql >/dev/null 2>&1
q "$DB" -f supabase/tests/marketpass_media_integration/00_prelude.sql >/dev/null
q "$DB" -f "$X/00_entitlements_stub.sql" >/dev/null
{ echo "CREATE TABLE IF NOT EXISTS auth.users(id uuid PRIMARY KEY);"; for t in vehicle_source_records vehicle_facts vehicle_fact_conflicts; do sed -n "/^CREATE TABLE IF NOT EXISTS public.$t (/,/^);/p" "$M/20260727120000_vehicle_truth_layer.sql"; done; } | q "$DB" >/dev/null
CHAIN="$( (cd "$M" && ls 20261210*_marketpass_*.sql; ls 20261211*_marketpass_*.sql | awk '$0 >= "20261211100000" && $0 < "20261211110000"' | grep -v '^20261211104000') )"
for f in $CHAIN; do run "$DB" "$M/$f" "applying $f"; done
SHAPE=$(q "$DB" -At -c "SELECT (SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p') AND relname LIKE 'mp\\_%' AND relname NOT LIKE 'mp\\_test\\_%')||' tables, '||(SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'mp\\_%')||' functions'")
[ "$SHAPE" = "45 tables, 141 functions" ] || die "this is not the shape production has: $SHAPE"
fp "$DB" "$TMP/F0"
echo "ok  production's state built from $(echo "$CHAIN" | grep -c .) migrations, fingerprint F0 has $(wc -l < "$TMP/F0") lines"

# Forward. Each stage is kept as a template database, and each earlier rollback must refuse once the next is applied.
clone "$DB" "${DB}_s0"
for k in $(seq 1 $N); do
 run "$DB" "${FILES[$k-1]}" "applying ${FILES[$k-1]}"
 fp "$DB" "$TMP/F$k"
 if cmp -s "$TMP/F$((k-1))" "$TMP/F$k"; then die "stage $k changed nothing"; fi
 echo "ok  F$k after $(basename "${FILES[$k-1]}" .sql): $(wc -l < "$TMP/F$k") lines, $(comm -13 <(sort "$TMP/F$((k-1))") <(sort "$TMP/F$k") | wc -l) new or changed"
 if [ "$k" -gt 1 ] && [ "$k" -le 15 ]; then
  refuses "$DB" "$(rollback_of $((k-1)))" "roll back $(stamp $k) first" "rollback $(stamp $((k-1))) under $(stamp $k)"
  same "$DB" "$TMP/F$k" "refused rollback $(stamp $((k-1)))"
 fi
 # No copy of the last stage: a second database holding the role's grants would stop its rollback dropping the role.
 [ "$k" -eq "$N" ] || clone "$DB" "${DB}_s$k"
done
echo "ok  fourteen rollbacks each refused while the next migration was applied, changing nothing"
for k in $(seq 1 13); do refuses "$DB" "$(rollback_of $k)" "roll back $(stamp 17) first" "rollback $(stamp $k) with all applied"; done
same "$DB" "$TMP/F$N" "refused rollbacks with all applied"
echo "ok  with all seventeen applied, the thirteen prerequisite rollbacks refused and named $(stamp 17)"
clone "${DB}_s16" "${DB}_r"
run "${DB}_r" "$(rollback_of 15)" "reads rollback"
for k in $(seq 1 13); do refuses "${DB}_r" "$(rollback_of $k)" "roll back $(stamp 14) first" "rollback $(stamp $k) with evidence applied"; done
echo "ok  with evidence applied and reads rolled back, the thirteen refused and named $(stamp 14)"

# The sandbox file has no rollback, so the stages it touched come back without the read role's rights and nothing else.
# A REVOKE also writes out a sequence's built-in owner rights (NULL becomes owner only): the same privileges, spelled out.
unsandboxed(){ sed -E 's/sandbox_exec=[a-zA-Z*]+\/[a-z_0-9]+,?//; s/,$//; /^relation S /s/acl=([a-z_0-9]+)=rwU\/\1$/acl=default/' "$1"; }
sandbox_only(){ # database expected-file label
 fp "$1" "$TMP/now"
 if ! cmp -s <(unsandboxed "$2") <(unsandboxed "$TMP/now"); then diff <(unsandboxed "$2") <(unsandboxed "$TMP/now") | grep '^[<>]' | head -20 || true; die "$3: differs in more than the sandbox role's rights"; fi
}
back(){ # label
 local k want
 for k in $(seq $N -1 1); do
  want=$((k-1))
  if [ "$k" = $S16 ]; then echo "--  $1 $(stamp $k) sandbox file: no rollback file, nothing run"; continue; fi
  run "$DB" "$(rollback_of $k)" "rollback $(stamp $k)"
  run "$DB" "$(rollback_of $k)" "second run of rollback $(stamp $k)"
  case "$k" in
   17) same "$DB" "$TMP/F16" "rollback $(stamp $k)";;
   15|14)
     if [ "$k" = 14 ]; then same "$DB" "$TMP/F$want" "rollback $(stamp $k)"; else
      sandbox_only "$DB" "$TMP/F$want" "rollback $(stamp $k)"
      echo "--  $1 rollback $(stamp $k): differs from F$want only by the sandbox role's rights, $(diff "$TMP/F$want" "$TMP/now" | grep -c '^<' || true) lines"
      [ "$1" = second ] || { diff "$TMP/F$want" "$TMP/now" | grep '^[<>]' > "$TMP/sandbox-diff" || true; cut -c1-220 "$TMP/sandbox-diff"; }
      continue
     fi;;
   *) same "$DB" "$TMP/F$want" "rollback $(stamp $k)";;
  esac
  echo "ok  $1 rollback $(stamp $k): equals F$([ "$k" = 17 ] && echo 16 || echo $want), and again after a second run"
 done
}
back first
for k in $(seq $N -1 1); do [ "$k" = $S16 ] && continue; run "$DB" "$(rollback_of $k)" "rollback $(stamp $k) on F0"; same "$DB" "$TMP/F0" "rollback $(stamp $k) on F0"; done
echo "ok  every rollback run again on F0 left F0 unchanged"
for k in $(seq 1 $N); do run "$DB" "${FILES[$k-1]}" "re-applying $(stamp $k)"; same "$DB" "$TMP/F$k" "re-applying $(stamp $k)"; done
echo "ok  all seventeen re-applied, every stage equal to its first fingerprint"

# The suite's own SQL assertions against the production-path database, in a copy that is dropped before the role is.
[ -d "$T" ] || die "$T is absent"
clone "$DB" "${DB}_a"
# The assertions include the sister-rooftop isolation, which is its own independent migration (the reads script proves
# it applies and rolls back in either order relative to native delivery). It is applied to this copy only.
SCOPE=supabase/proposed/20270102120000_marketpass_store_scope
run "${DB}_a" "$SCOPE.sql" "applying the store scope migration"
run "${DB}_a" "$SCOPE.sandbox.sql" "the store scope owner-run sandbox file"
run "${DB}_a" "$T/05_fixture.sql" "05_fixture.sql"
TOTAL=0
for t in 10_reads 20_records 25_generation_job 30_privileges 40_admin_readiness; do
 OUT=$(q "${DB}_a" -f "$T/$t.sql" 2>&1) || { echo "$OUT" | sed 's/^psql:[^ ]* //'; die "$t.sql failed"; }
 echo "$OUT" | grep -q 'FAILED' && { echo "$OUT"; die "$t.sql"; }
 C=$(echo "$OUT" | grep -c 'NOTICE:  ok ' || true)
 [ "$C" -gt 0 ] || die "$t.sql made no assertions"
 TOTAL=$((TOTAL+C)); echo "ok  $t.sql: $C assertions"
done
echo "ok  $TOTAL native delivery SQL assertions on the production-path database"
# The reads rollback refuses while the runtime role still holds its grants in this database, and changes nothing.
fp "${DB}_a" "$TMP/A0"
refuses "${DB}_a" "$(rollback_of 15)" "roll back 20270102110000 first" "reads rollback under the runtime role"
same "${DB}_a" "$TMP/A0" "refused reads rollback"
echo "ok  the reads rollback refused while the runtime role held its grants, changing nothing"
# Roles belong to the whole server and the first database still uses them, so in this copy the role migration is
# undone by dropping what the two roles hold here, which is what its rollback does before it drops the roles.
q "${DB}_a" -c "DROP OWNED BY mp_native_delivery_runtime; DROP OWNED BY mp_native_delivery_login" >/dev/null
run "${DB}_a" "$(rollback_of 15)" "reads rollback after the assertions"
fp "${DB}_a" "$TMP/A"
refuses "${DB}_a" "$(rollback_of 14)" "rollback refused" "evidence rollback with suite records"
same "${DB}_a" "$TMP/A" "evidence rollback with suite records"
echo "ok  after the suite wrote records, the evidence rollback refused and changed nothing"
psql_admin -c "DROP DATABASE \"${DB}_a\" WITH (FORCE)" >/dev/null
psql_admin -c "DROP DATABASE \"${DB}_r\" WITH (FORCE)" >/dev/null
back second

# Every table and column a rollback protects: one synthetic row in a throwaway copy, constraints and triggers removed
# from that table only so that any row can be written, then the rollback must refuse and change nothing.
cat > "$TMP/helpers.sql" <<'SQL'
CREATE OR REPLACE FUNCTION pg_temp.strip(t regclass) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c record; BEGIN
 EXECUTE format('ALTER TABLE %s DISABLE TRIGGER USER',t);
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid=t AND contype IN ('c','f') LOOP EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I',t,c.conname); END LOOP;
 SET session_replication_role=replica;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.synthetic_row(t regclass) RETURNS void LANGUAGE plpgsql AS $$
DECLARE cols text; vals text; BEGIN
 PERFORM pg_temp.strip(t);
 SELECT string_agg(quote_ident(attname),',' ORDER BY attnum), string_agg(CASE
   WHEN format_type(atttypid,NULL)='uuid' THEN 'gen_random_uuid()'
   WHEN format_type(atttypid,NULL) IN ('text','character varying') THEN quote_literal('x')
   WHEN format_type(atttypid,NULL) IN ('integer','bigint','smallint','numeric') THEN '1'
   WHEN format_type(atttypid,NULL)='boolean' THEN 'false'
   WHEN format_type(atttypid,NULL) IN ('timestamp with time zone','date') THEN 'now()'
   WHEN format_type(atttypid,NULL) IN ('jsonb','json') THEN quote_literal('{}')
   WHEN format_type(atttypid,NULL) LIKE '%[]' THEN quote_literal('{}')
   ELSE 'NULL' END,',' ORDER BY attnum) INTO cols,vals
  FROM pg_attribute WHERE attrelid=t AND attnum>0 AND NOT attisdropped AND attnotnull AND NOT atthasdef AND attidentity='';
 IF cols IS NULL THEN EXECUTE format('INSERT INTO %s DEFAULT VALUES',t);
 ELSE EXECUTE format('INSERT INTO %s (%s) VALUES (%s)',t,cols,vals); END IF;
END $$;
SQL
guard(){ # stage label sql message
 clone "${DB}_s$1" "${DB}_g"
 { cat "$TMP/helpers.sql"; echo "$3"; } | q "${DB}_g" >/dev/null 2>"$LOG" || { cat "$LOG"; die "$2: could not write the synthetic row"; }
 fp "${DB}_g" "$TMP/G"
 refuses "${DB}_g" "$(rollback_of $1)" "$4" "$2"
 same "${DB}_g" "$TMP/G" "$2"
}
new_tables(){ comm -13 <(grep '^relation r ' "$TMP/F$(($1-1))" | cut -d' ' -f3 | sort) <(grep '^relation r ' "$TMP/F$1" | cut -d' ' -f3 | sort); }
G=0
for k in $(seq 1 13); do
 for t in $(new_tables $k); do
  case "$t" in
   mp_generation_control) guard $k "changed $t" "SELECT pg_temp.strip('public.$t'); UPDATE public.$t SET mode='mock';" "$t no longer holds the seeded rows";;
   mp_generation_chain_head) guard $k "changed $t" "SELECT pg_temp.strip('public.$t'); UPDATE public.$t SET seq=1;" "$t no longer holds the seeded rows";;
   mp_generation_native_profiles) guard $k "changed $t" "SELECT pg_temp.strip('public.$t'); UPDATE public.$t SET width=width+1;" "$t no longer holds the seeded rows";;
   mp_generation_composition_matrix) guard $k "changed $t" "SELECT pg_temp.strip('public.$t'); DELETE FROM public.$t WHERE ctid=(SELECT min(ctid) FROM public.$t);" "$t no longer holds the seeded rows";;
   *) guard $k "row in $t" "SELECT pg_temp.synthetic_row('public.$t');" "records exist in $t";;
  esac
  G=$((G+1))
 done
done
col(){ # stage table assignment [existing-row]
 local sql="SELECT pg_temp.synthetic_row('public.$2'); UPDATE public.$2 SET $3;"
 [ -z "${4:-}" ] || sql="SELECT pg_temp.strip('public.$2'); UPDATE public.$2 SET $3;"
 guard $1 "new column of $2" "$sql" "recorded values exist in new columns of $2"; G=$((G+1))
}
col 2 mp_generation_control "emergency_stop=true" existing
col 2 mp_generation_jobs "slot_identity='x'"
col 3 mp_generation_calibrations "source_revision=1"
col 3 mp_generation_slots "oem='infiniti'"
col 12 mp_artwork_engineering_certifications "grant_id=gen_random_uuid()"
col 12 mp_qc_control_versions "certified_grant_id=gen_random_uuid()"
for t in mp_artwork_configuration_documents mp_vehicle_decode_records mp_vehicle_photographs mp_marketpass_layout_policy mp_artwork_delivery_approvals mp_artwork_digest_verifications; do
 guard 14 "row in $t" "SELECT pg_temp.synthetic_row('public.$t');" "native delivery records exist in $t"; G=$((G+1))
done
echo "ok  $G recorded-evidence cases: each rollback refused and changed nothing"

# Plants: a rollback that forgets a trigger must be caught.
plant(){ clone "${DB}_s6" "${DB}_p"; sed "$1" "$(rollback_of 6)" > "$TMP/planted.sql"; if cmp -s "$TMP/planted.sql" "$(rollback_of 6)"; then die "plant changed nothing"; fi; }
plant '/DROP TRIGGER IF EXISTS mp_camera_geometry_lock /d'
refuses "${DB}_p" "$TMP/planted.sql" "cannot drop function mp_camera_geometry_lock()" "plant A"
same "${DB}_p" "$TMP/F6" "plant A"
echo "ok  plant A (trigger left in place): the rollback failed on its function and changed nothing"
plant '/DROP TRIGGER IF EXISTS mp_camera_geometry_lock /d; /DROP FUNCTION IF EXISTS public.mp_camera_geometry_lock()/d'
run "${DB}_p" "$TMP/planted.sql" "plant B"
fp "${DB}_p" "$TMP/now"
if cmp -s "$TMP/F5" "$TMP/now"; then die "plant B: the fingerprint did not notice a trigger left behind"; fi
grep -q '^trigger mp_composition_camera_profiles.mp_camera_geometry_lock ' <(comm -13 <(sort "$TMP/F5") <(sort "$TMP/now")) || die "plant B: wrong difference"
echo "ok  plant B (trigger and function left behind): fingerprint red on"
diff "$TMP/F5" "$TMP/now" | grep '^>' | cut -c1-200 || true

# The same rollbacks run by an owner who is not a superuser, as the hosted owner is (CREATEROLE and BYPASSRLS), in a copy
# of the stage after reads. Ownership moves, so only the objects are compared, not their privileges or the roles.
OWNER="alx_rb_owner_$$"
psql_admin -c "CREATE ROLE \"$OWNER\" NOLOGIN CREATEROLE BYPASSRLS"
clone "${DB}_s15" "${DB}_o"
psql_admin -c "ALTER DATABASE \"${DB}_o\" OWNER TO \"$OWNER\""
q "${DB}_o" >/dev/null <<SQL
DO \$\$ DECLARE o record; BEGIN
 FOR o IN SELECT CASE WHEN c.relkind='S' THEN 'SEQUENCE ' ELSE 'TABLE ' END||c.oid::regclass AS name FROM pg_class c WHERE c.relkind IN ('r','v','S') AND c.relnamespace IN ('public'::regnamespace,'auth'::regnamespace)
   AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype IN ('a','i')) LOOP EXECUTE 'ALTER '||o.name||' OWNER TO "$OWNER"'; END LOOP;
 FOR o IN SELECT p.oid::regprocedure AS name FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace,'auth'::regnamespace) AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e') LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO "$OWNER"',o.name); END LOOP;
END \$\$;
GRANT USAGE,CREATE ON SCHEMA auth TO "$OWNER";
GRANT CREATE ON SCHEMA public TO "$OWNER";
SQL
for k in $(seq 15 -1 1); do
 { echo "SET SESSION AUTHORIZATION \"$OWNER\";"; cat "$(rollback_of $k)"; } | q "${DB}_o" >/dev/null 2>"$LOG" || { cat "$LOG"; die "rollback $(stamp $k) as the hosted owner"; }
done
objects(){ grep -vE '^(role|role-setting|membership) ' "$1" | sed -E 's/ acl=[^ ]*$//'; }
fp "${DB}_o" "$TMP/now"
if ! cmp -s <(objects "$TMP/F0") <(objects "$TMP/now"); then diff <(objects "$TMP/F0") <(objects "$TMP/now") | grep '^[<>]' | head -20 || true; die "rollbacks as the hosted owner: objects differ from F0"; fi
psql_admin -c "DROP DATABASE \"${DB}_o\" WITH (FORCE)" >/dev/null
psql_admin -c "DROP ROLE \"$OWNER\""
echo "ok  the fifteen rollback files also ran as an owner who is not a superuser, back to F0's objects"

[ -z "${ALX_KEEP_FP:-}" ] || { mkdir -p "$ALX_KEEP_FP"; cp "$TMP"/F* "$ALX_KEEP_FP"/; }
echo "marketpass release rollbacks passed on $(psql_admin -At -c 'show server_version')"
