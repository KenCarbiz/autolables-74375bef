#!/usr/bin/env bash
# Two real PostgreSQL sessions: a provider dispatch intent against a platform
# shutdown, in both orders. Disposable database only.
set -euo pipefail
DB="${1:?database}"
case "$DB" in mpi_*) ;; *) echo "refusing database $DB" >&2; exit 2;; esac
export PGOPTIONS="-c statement_timeout=30000 -c lock_timeout=20000 -c idle_in_transaction_session_timeout=30000"
P=(psql -X -qAt -v ON_ERROR_STOP=1 -d "$DB")
sql(){ "${P[@]}" "$@"; }
TMP=$(mktemp -d); HOLDER= CONTENDER=
cleanup(){
 exec 3>&- 2>/dev/null || true
 for p in $HOLDER $CONTENDER; do kill "$p" 2>/dev/null || true; wait "$p" 2>/dev/null || true; done
 rm -rf "$TMP"
}
trap cleanup EXIT
assert(){ [[ "$1" = "$2" ]] || { echo "FAILED $3: expected '$2' got '$1'" >&2; exit 1; }; echo "ok  $3"; }
PLAT=30
fixture(){
 PLAT=$((PLAT+1))
 IFS='|' read -r T S STAY < <(sql -F '|' -c "SELECT tenant,store,stay FROM mpi_test.make_scope('used',$PLAT)")
 JOB=$(sql -c "SELECT mpi_test.reserve('$T','$S','$STAY','a')")
 LEASE=$(sql -c "SELECT public.mp_claim_media_job('$T','$S','$JOB',300)")
 [[ "$JOB" =~ ^[0-9a-f-]{36}$ && "$LEASE" =~ ^[0-9a-f-]{36}$ ]] || { echo "FAILED fixture for $1" >&2; exit 1; }
}
dispatch(){ echo "SELECT 'result:'||public.mp_stage_media_dispatch('$T','$S','$JOB','$LEASE','synthetic-no-network','$1-$$-$JOB')::text;"; }
shutdown(){ echo "SET LOCAL request.jwt.claims = '{\"sub\":\"66000000-0000-4000-8000-000000000001\"}'; SELECT 'result:'||(public.mp_set_platform_media_controls_candidate($PLAT,'{\"enabled\":false,\"preparation\":false,\"paid_generation\":false,\"delivery\":false}'::jsonb,'integration race shutdown') IS NOT NULL)::text;"; }
await_true(){
 for i in $(seq 1 200); do [[ "$(sql -c "$1")" = t ]] && return; sleep 0.05; done
 echo "FAILED did not observe $2" >&2; cat "$TMP"/*.out >&2 || true; exit 1
}
race(){
 local first="$1" second="$2" label="$3"
 rm -f "$TMP/fifo"; mkfifo "$TMP/fifo"; : > "$TMP/holder.out"; : > "$TMP/contender.out"
 PGAPPNAME=mpi_holder "${P[@]}" < "$TMP/fifo" > "$TMP/holder.out" 2>&1 & HOLDER=$!
 exec 3>"$TMP/fifo"
 printf '%s\n' 'BEGIN;' "$first" "SELECT 'holder_ready';" >&3
 await_true "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='mpi_holder' AND state='idle in transaction' AND query LIKE '%holder_ready%')" "$label holder transaction"
 PGAPPNAME=mpi_contender "${P[@]}" -c "BEGIN; $second COMMIT;" > "$TMP/contender.out" 2>&1 3>&- & CONTENDER=$!
 await_true "SELECT EXISTS(SELECT 1 FROM pg_stat_activity c JOIN pg_stat_activity h ON h.pid=ANY(pg_blocking_pids(c.pid)) WHERE c.application_name='mpi_contender' AND h.application_name='mpi_holder')" "$label contender blocked by the holder"
 printf '%s\n' 'COMMIT;' >&3; exec 3>&-
 wait "$HOLDER" || { cat "$TMP/holder.out" >&2; exit 1; }; HOLDER=
 wait "$CONTENDER" || { cat "$TMP/contender.out" >&2; exit 1; }; CONTENDER=
 R1=$(sed -n 's/^result://p' "$TMP/holder.out"); R2=$(sed -n 's/^result://p' "$TMP/contender.out")
 echo "ok  $label: the second session was observed blocked on the first"
}
state(){ sql -c "SELECT coalesce(dispatch_key,'none')||'|'||(SELECT reserved_cents FROM public.mp_media_budgets WHERE tenant_id='$T')||'|'||(SELECT enabled::text FROM public.mp_media_platform_control WHERE singleton) FROM public.mp_media_jobs WHERE id='$JOB'"; }

fixture control
assert "$(sql -c "$(dispatch control-key)" | sed -n 's/^result://p')" true "control: with no shutdown the dispatch intent is accepted"
assert "$(state)" "control-key-$$-$JOB|100|true" "control: intent written, reservation held"

fixture shutdown-first
race "$(shutdown)" "$(dispatch must-not-stage)" "dispatch against an uncommitted shutdown"
assert "$R1" true "the shutdown committed"
assert "$R2" false "the waiting dispatch is refused once the shutdown commits"
assert "$(state)" "none|100|false" "no provider intent was written, the reservation is untouched, platform is off"

fixture dispatch-first
race "$(dispatch staged-first)" "$(shutdown)" "shutdown against an uncommitted dispatch"
assert "$R1" true "the dispatch intent committed first"
assert "$R2" true "the shutdown waited for it and then committed"
assert "$(state)" "staged-first-$$-$JOB|100|false" "the staged intent is kept and the charge is not released"
echo "2 dispatch and shutdown orderings passed with real sessions; no provider or network call."
