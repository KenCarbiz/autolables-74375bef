#!/usr/bin/env bash
# Two real sessions against the database left by 20_custody_binding.sql.
#   1. Two producers open different episodes for the same row at once: one wins.
#   2. A sale commits while a publish is in flight: the car is never served.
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
rm -f "$OUT1" "$OUT2"
