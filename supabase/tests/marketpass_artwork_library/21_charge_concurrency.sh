#!/usr/bin/env bash
# Two sessions race to record different charges for one dispatch: exactly one
# wins and the other fails closed after waiting on the first.
set -euo pipefail
DB="$1"
P=(psql -X -q -At -v ON_ERROR_STOP=1 -d "$DB")
K='mpg:72000000-0000-4000-8000-0000000000a1'
BODY=$("${P[@]}" -c "SELECT jsonb_build_object('oem','infiniti','configurationSha',repeat('a1',32),'compositionSha',m.composition_sha,'backgroundSha',repeat('b3',32),
 'cameraFingerprint',public.mp_composition_camera_fingerprint('ri-signature-straight'),'deviceProfile','inventory-oem-classic-3x2','width',1920,'height',1280,
 'provider','test-provider','model','test-model','modelRevision','r1','seed',7,'output',jsonb_build_object('format','webp','lossless',true,'width',1920,'height',1280),'maxChargeCents',40)
 FROM public.mp_generation_composition_matrix m WHERE m.composition_code='RI-03' AND m.device_profile='inventory-oem-classic-3x2'")
"${P[@]}" -c "SELECT public.mp_generation_record_provider_request('$K','$(printf '5a%.0s' {1..32})','r1','$BODY')" >/dev/null
A=$(mktemp); B=$(mktemp)
( printf "BEGIN;\nSELECT public.mp_generation_claim_provider_charge('%s','ch_race_a',30);\nSELECT pg_sleep(1.5);\nCOMMIT;\n" "$K" | psql -X -q -At -d "$DB" >"$A" 2>&1 ) &
sleep 0.5
( printf "SELECT public.mp_generation_claim_provider_charge('%s','ch_race_b',30);\n" "$K" | psql -X -q -At -d "$DB" >"$B" 2>&1 ) &
wait
grep -q '^recorded$' "$A" || { echo "ERROR first claim did not record"; cat "$A"; exit 1; }
grep -q 'duplicate charge for one dispatch' "$B" || { echo "ERROR concurrent second claim was not refused"; cat "$B"; exit 1; }
[ "$("${P[@]}" -c "SELECT count(*)||':'||max(charge_id) FROM public.mp_generation_provider_charges WHERE dispatch_key='$K'")" = "1:ch_race_a" ] || { echo "ERROR charge ledger wrong"; exit 1; }
rm -f "$A" "$B"
echo "ok  concurrent charge race: one charge recorded, the other refused"
