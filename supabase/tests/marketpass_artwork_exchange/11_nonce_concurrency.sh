#!/usr/bin/env bash
# Two-session and many-session behaviour of the nonce claim. Argument: database name.
# Real parallel psql sessions; nothing is mocked.
set -euo pipefail
DB="$1"
case "$DB" in alx_*) ;; *) echo "refusing database $DB" >&2; exit 2;; esac
unset DATABASE_URL SUPABASE_DB_URL
Q=(psql -X -q -At -v ON_ERROR_STOP=1 -d "$DB")
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
EXP='floor(extract(epoch FROM clock_timestamp())*1000)::bigint+30000'
claim(){ echo "SELECT public.mp_claim_artwork_exchange_nonce('autofilm-server','$1',$EXP);"; }
fail(){ echo "FAILED: $1"; exit 1; }

N=$(cat /proc/sys/kernel/random/uuid)
for i in $(seq 1 16); do
  ( { echo "SET ROLE service_role;"; claim "$N"; } | "${Q[@]}" > "$OUT/p$i" ) &
done
wait
T=$(cat "$OUT"/p* | grep -c '^t$' || true); F=$(cat "$OUT"/p* | grep -c '^f$' || true)
[ "$T" = 1 ] && [ "$F" = 15 ] || fail "16 parallel claims of one nonce gave $T true and $F false"
echo "NOTICE:  ok  16 parallel sessions claiming one nonce: exactly 1 true, 15 false"
[ "$("${Q[@]}" -c "SELECT count(*) FROM public.mp_artwork_exchange_nonces WHERE nonce='$N'")" = 1 ] || fail "nonce row count"
echo "NOTICE:  ok  the store holds exactly one row for it"

# 16 sessions, 16 distinct nonces: all true.
for i in $(seq 1 16); do
  ( { echo "SET ROLE service_role;"; claim "$(cat /proc/sys/kernel/random/uuid)"; } | "${Q[@]}" > "$OUT/d$i" ) &
done
wait
[ "$(cat "$OUT"/d* | grep -c '^t$' || true)" = 16 ] || fail "16 distinct nonces were not all accepted"
echo "NOTICE:  ok  16 parallel sessions with distinct nonces: all true"

blocked_session(){ # $1 nonce, $2 outfile: session B, named so it can be observed
  ( { echo "SET ROLE service_role;"; claim "$1"; } | PGAPPNAME=alx_claim_b "${Q[@]}" > "$2" ) &
}
wait_blocked(){
  for _ in $(seq 1 100); do
    n=$("${Q[@]}" -c "SELECT count(*) FROM pg_stat_activity WHERE application_name='alx_claim_b' AND wait_event_type='Lock' AND cardinality(pg_blocking_pids(pid))>0")
    [ "$n" = 1 ] && return 0; sleep 0.05
  done; return 1
}
for mode in COMMIT ROLLBACK; do
  N=$(cat /proc/sys/kernel/random/uuid)
  ( { echo "BEGIN;"; claim "$N"; echo "SELECT pg_sleep(1.5);"; echo "$mode;"; } | "${Q[@]}" > "$OUT/a_$mode" ) &
  APID=$!
  for _ in $(seq 1 100); do [ -s "$OUT/a_$mode" ] && break; sleep 0.05; done
  [ "$(cat "$OUT/a_$mode")" = t ] || fail "session A did not claim first ($mode)"
  blocked_session "$N" "$OUT/b_$mode"
  wait_blocked || fail "session B was not seen waiting on session A ($mode)"
  echo "NOTICE:  ok  a claim inside an open transaction makes a second session wait (pg_blocking_pids, wait_event_type=Lock) [$mode]"
  [ ! -s "$OUT/b_$mode" ] || fail "session B answered before A finished ($mode)"
  wait
  if [ "$mode" = COMMIT ]; then
    [ "$(cat "$OUT/b_$mode")" = f ] || fail "after commit the waiting session must get false, got $(cat "$OUT/b_$mode")"
    echo "NOTICE:  ok  after A commits, B gets false"
  else
    [ "$(cat "$OUT/b_$mode")" = t ] || fail "after rollback the waiting session must get true, got $(cat "$OUT/b_$mode")"
    echo "NOTICE:  ok  after A rolls back, B gets true"
  fi
done
echo "NOTICE:  ok  nonce concurrency checks finished"
