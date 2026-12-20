#!/usr/bin/env bash
# Two real sessions against the database left by 20_custody_binding.sql.
#   1. Two producers open different episodes for the same row at once: one wins.
#   2. A sale commits while a publish is in flight: the car is never served.
# And against the fixtures of 50_invalidation.sql:
#   3. A price change commits while a publish of the old revision waits: refused.
#   4. A publish is in flight when the price changes: the change waits, then unpoints it.
#   5. Two workers claim at once: no request is handed to both.
set -euo pipefail
DB="$1"
P="psql -v ON_ERROR_STOP=1 -q -t -A -d $DB"
TA=a0000000-0000-4000-8000-000000000001; A1=a2000000-0000-4000-8000-000000000001
INV=a3000000-0000-4000-8000-000000000003; VIN=5N1AL1F83VC332076
# Fixture: the row's car gets a fresh in-stock instance with no store recorded.
$P -c "UPDATE public.vehicle_instances SET status='disposed', custody_state='delivered' WHERE id='a4000000-0000-4000-8000-000000000003'" \
   -c "INSERT INTO public.vehicle_instances (id, tenant_id, vin) VALUES ('a4000000-0000-4000-8000-0000000000c1','$TA','$VIN')" >/dev/null
VI=a4000000-0000-4000-8000-0000000000c1
OUT1=$(mktemp); OUT2=$(mktemp)
$P -c "BEGIN; SELECT coalesce(public.mp_open_stay('$TA','$A1','$INV','$VI','race-1')::text,'null'); SELECT pg_sleep(1.5); COMMIT;" >"$OUT1" &
sleep 0.4
$P -c "SELECT coalesce(public.mp_open_stay('$TA','$A1','$INV','$VI','race-2')::text,'null')" >"$OUT2"
wait
R1=$(grep -E '^[0-9a-f-]{36}$|^null$' "$OUT1" | head -1); R2=$(grep -E '^[0-9a-f-]{36}$|^null$' "$OUT2" | head -1)
if [ "$R1" != null ] && [ "$R2" = null ]; then echo "ok  concurrent opens: first wins, second refused after the lock"; else echo "FAILED concurrent opens: $R1 / $R2" >&2; exit 1; fi
S=$R1
$P -c "SELECT public.mp_advance_snapshot('$TA','$A1','$S',1,'s1','p1','m1')" >/dev/null
BODY="{\"contractVersion\":\"marketpass-shared-1.0.1\",\"scope\":{\"tenantId\":\"$TA\",\"storeId\":\"$A1\",\"instanceId\":\"$VI\",\"vin\":\"$VIN\"},\"vehicle\":{\"vin\":\"$VIN\"},\"media\":{\"hero\":null}}"
$P -c "BEGIN; SELECT public.mp_publish_snapshot('$TA','$A1','$S',1,'s1','p1','m1','$BODY'::jsonb, clock_timestamp()+interval '5 minutes'); SELECT pg_sleep(1.5); COMMIT;" >"$OUT1" &
sleep 0.4
$P -c "SET ROLE service_role; SELECT public.vehicle_history_record_milestone('$VI','sold',clock_timestamp(),NULL,'integration',NULL,NULL)" >"$OUT2"
wait
N=$($P -c "SET ROLE service_role; SELECT count(*) FROM public.mp_read_current_snapshot('$TA','$A1','$VIN')" | tail -1)
PUB=$($P -c "SELECT count(*) FROM public.mp_snapshot_content WHERE stay_id='$S'")
if [ "$PUB" = 1 ] && [ "$N" = 0 ]; then echo "ok  sale committed during a publish: snapshot written but never served"; else echo "FAILED publish/sale race: content=$PUB served=$N" >&2; exit 1; fi
TC=c0000000-0000-4000-8000-000000000001; C1=c2000000-0000-4000-8000-000000000001; RC=ec000000-0000-4000-8000-000000000001
INV2=c3000000-0000-4000-8000-000000000002; VIN2=1HGCM82633A004353; VI2=c4000000-0000-4000-8000-000000000002
S2=$($P -c "SELECT id FROM public.mp_inventory_stays WHERE inventory_id='$INV2' AND closed_at IS NULL")
served() { $P -c "SET ROLE service_role; SELECT count(*) FROM public.mp_read_rooftop_snapshot('$RC','$VIN2')" | tail -1; }
body2() { echo "{\"contractVersion\":\"marketpass-shared-1.0.1\",\"scope\":{\"tenantId\":\"$TC\",\"storeId\":\"$C1\",\"instanceId\":\"$VI2\",\"vin\":\"$VIN2\"},\"vehicle\":{\"vin\":\"$VIN2\"},\"media\":{\"hero\":null},\"tag\":\"$1\"}"; }
advance() { REV=$(( $($P -c "SELECT revision FROM public.mp_snapshot_state WHERE stay_id='$S2'") + 1 )); $P -c "SELECT public.mp_advance_snapshot('$TC','$C1','$S2',$REV,'$1','$1','none')" >/dev/null; }
publish_sql() { echo "SELECT coalesce(public.mp_publish_snapshot('$TC','$C1','$S2',$REV,'$1','$1','none','$(body2 "$1")'::jsonb, clock_timestamp()+interval '5 minutes'),'null')"; }
# 3. The price change holds the inventory row; the publisher queues behind it and finds the revision gone.
advance r3
$P -c "BEGIN; UPDATE public.store_inventory SET feed_price = 31111 WHERE id='$INV2'; SELECT pg_sleep(1.5); COMMIT;" >"$OUT1" &
sleep 0.4
R=$($P -c "$(publish_sql r3)" | tail -1)
wait
if [ "$R" = null ] && [ "$(served)" = 0 ]; then echo "ok  price change committed while a publish waited: old revision refused, nothing served"; else echo "FAILED change/publish race: publish=$R served=$(served)" >&2; exit 1; fi
# 4. The publisher holds the row; the price change waits, then unpoints what was just published. No deadlock.
advance r4
$P -c "BEGIN; $(publish_sql r4); SELECT pg_sleep(1.5); COMMIT;" >"$OUT1" &
sleep 0.4
$P -c "UPDATE public.store_inventory SET feed_price = 32222 WHERE id='$INV2'" >"$OUT2" 2>&1 || { echo "FAILED price change during publish errored: $(cat "$OUT2")" >&2; exit 1; }
wait
PUBD=$(grep -cE '^[a-f0-9]{64}$' "$OUT1" || true)
Q=$($P -c "SELECT count(*) FROM public.mp_snapshot_outbox WHERE stay_id='$S2' AND reason='inventory'")
if [ "$PUBD" = 1 ] && [ "$(served)" = 0 ] && [ "$Q" = 1 ]; then echo "ok  price change during a publish: waits, then unpoints it and queues a refresh"; else echo "FAILED publish/change race: published=$PUBD served=$(served) queued=$Q" >&2; exit 1; fi
# 5. Two workers.
$P -c "UPDATE public.mp_snapshot_outbox SET claim_token=NULL, claimed_until=NULL, next_attempt_at=clock_timestamp()" >/dev/null
DUE=$($P -c "SELECT count(*) FROM public.mp_snapshot_outbox")
$P -c "BEGIN; SET LOCAL ROLE service_role; SELECT 'row:' || stay_id FROM public.mp_claim_snapshot_work(100, 60); SELECT pg_sleep(1.5); COMMIT;" >"$OUT1" &
sleep 0.4
$P -c "SET ROLE service_role; SELECT 'row:' || stay_id FROM public.mp_claim_snapshot_work(100, 60)" >"$OUT2"
wait
A=$(grep -c '^row:' "$OUT1" || true); B=$(grep -c '^row:' "$OUT2" || true); BOTH=$(cat "$OUT1" "$OUT2" | grep '^row:' | sort | uniq -d | wc -l)
if [ "$DUE" -ge 1 ] && [ "$A" = "$DUE" ] && [ "$B" = 0 ] && [ "$BOTH" = 0 ]; then echo "ok  two workers claiming at once: $DUE requests, none handed out twice"; else echo "FAILED concurrent claims: due=$DUE first=$A second=$B both=$BOTH" >&2; exit 1; fi
rm -f "$OUT1" "$OUT2"
