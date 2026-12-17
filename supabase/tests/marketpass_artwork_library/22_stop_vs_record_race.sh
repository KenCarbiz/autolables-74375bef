#!/usr/bin/env bash
# A deactivation and a first provider-request record race: the stop waits for
# a record already in flight to commit, and nothing can be recorded after it.
set -euo pipefail
DB="$1"
P=(psql -X -q -At -v ON_ERROR_STOP=1 -d "$DB")
K='mpg:72000000-0000-4000-8000-0000000000a2'
ADMIN='22000000-0000-4000-8000-00000000000a'
"${P[@]}" -c "INSERT INTO public.mp_test_global_admins(id) VALUES ('$ADMIN') ON CONFLICT DO NOTHING" >/dev/null
"${P[@]}" -c "INSERT INTO public.mp_generation_jobs(id,authorization_id,idempotency_key,identity_sha,spec,oem,period_start,provider,model,price_revision,estimate_cents,reserved_cents,state,lease_token,lease_until,worker_id,dispatch_key)
 SELECT '72000000-0000-4000-8000-0000000000a2',authorization_id,'fixture-job-0002',repeat('d2',32),spec,oem,period_start,provider,model,price_revision,40,40,'dispatched',gen_random_uuid(),clock_timestamp()+interval '1 hour','fixture-worker','$K'
 FROM public.mp_generation_jobs WHERE id='72000000-0000-4000-8000-0000000000a1'" >/dev/null
BODY=$("${P[@]}" -c "SELECT jsonb_build_object('oem','infiniti','configurationSha',repeat('a1',32),'compositionSha',m.composition_sha,'backgroundSha',repeat('b3',32),
 'cameraFingerprint',public.mp_composition_camera_fingerprint('ri-signature-straight'),'deviceProfile','inventory-oem-classic-3x2','width',1920,'height',1280,
 'provider','test-provider','model','test-model','modelRevision','r1','seed',7,'output',jsonb_build_object('format','webp','lossless',true,'width',1920,'height',1280),'maxChargeCents',40)
 FROM public.mp_generation_composition_matrix m WHERE m.composition_code='RI-03' AND m.device_profile='inventory-oem-classic-3x2'")
A=$(mktemp); B=$(mktemp)
( printf "BEGIN;\nSELECT public.mp_generation_record_provider_request('%s','%s','r1','%s');\nSELECT pg_sleep(1.5);\nCOMMIT;\n" "$K" "$(printf '5c%.0s' {1..32})" "$BODY" | psql -X -q -At -d "$DB" >"$A" 2>&1 ) &
sleep 0.5
T0=$(date +%s%N)
( printf "BEGIN;\nSELECT set_config('request.jwt.claims','{\"sub\":\"%s\"}',true);\nSELECT public.mp_admin_deactivate_destination('inventory','race stop')->>'status';\nCOMMIT;\n" "$ADMIN" | psql -X -q -At -d "$DB" >"$B" 2>&1 ) &
wait
T1=$(date +%s%N)
grep -q '^recorded$' "$A" || { echo "ERROR the in-flight record did not commit"; cat "$A"; exit 1; }
grep -q '^approved$' "$B" || { echo "ERROR the stop did not complete"; cat "$B"; exit 1; }
[ $(( (T1 - T0) / 1000000 )) -ge 800 ] || { echo "ERROR the stop did not wait for the in-flight record"; exit 1; }
"${P[@]}" -c "SELECT public.mp_generation_destination_active('inventory')" | grep -q '^f$' || { echo "ERROR inventory still active"; exit 1; }
# An enqueue holding the authorization and budget rows cannot hold up or deadlock the stop.
( printf "BEGIN;\nSELECT 1 FROM public.mp_generation_authorizations FOR UPDATE;\nSELECT 1 FROM public.mp_generation_budget FOR UPDATE;\nSELECT pg_sleep(2);\nCOMMIT;\n" | psql -X -q -At -d "$DB" >"$A" 2>&1 ) &
sleep 0.5
T0=$(date +%s%N)
printf "BEGIN;\nSELECT set_config('request.jwt.claims','{\"sub\":\"%s\"}',true);\nSELECT public.mp_admin_deactivate_destination('inventory','stop under load')->>'status';\nCOMMIT;\n" "$ADMIN" | psql -X -q -At -d "$DB" >"$B" 2>&1
T1=$(date +%s%N)
wait
grep -q '^approved$' "$B" || { echo "ERROR the stop failed under a held authorization"; cat "$B"; exit 1; }
[ $(( (T1 - T0) / 1000000 )) -lt 1000 ] || { echo "ERROR the stop waited on authorization or budget rows"; exit 1; }
rm -f "$A" "$B"
echo "ok  stop races: the stop waits for an in-flight record and never waits on authorization or budget rows"
