-- Provider reconciliation evidence (proposed 20261215185000). Scratch; rolls back.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.ok(p boolean,p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p IS TRUE THEN RAISE NOTICE 'ok %',p_name; ELSE RAISE NOTICE 'FAILED %',p_name; END IF; END $$;
CREATE FUNCTION pg_temp.raises(p_sql text,p_state text,p_text text DEFAULT '') RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RAISE NOTICE 'expected % but the statement succeeded: %',p_state,left(p_sql,200); RETURN false;
EXCEPTION WHEN others THEN
 IF NOT (SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%') THEN RAISE NOTICE 'expected % %, got % %',p_state,p_text,SQLSTATE,SQLERRM; END IF;
 RETURN SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%'; END $$;
-- The body the adapter would send for the fixture job.
CREATE FUNCTION pg_temp.body(p_patch jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('oem','infiniti','configurationSha',repeat('a1',32),'compositionSha',m.composition_sha,'backgroundSha',repeat('b3',32),
  'cameraFingerprint',public.mp_composition_camera_fingerprint('ri-signature-straight'),'deviceProfile','inventory-oem-classic-3x2','width',1920,'height',1280,
  'provider','test-provider','model','test-model','modelRevision','r1','seed',7,
  'output',jsonb_build_object('format','webp','lossless',true,'width',1920,'height',1280),'maxChargeCents',40)||p_patch
 FROM public.mp_generation_composition_matrix m WHERE m.composition_code='RI-03' AND m.device_profile='inventory-oem-classic-3x2' $$;
CREATE FUNCTION pg_temp.rec(p_key text,p_sha text,p_body jsonb,p_rev text DEFAULT 'r1') RETURNS text LANGUAGE sql AS $$
 SELECT format('SELECT public.mp_generation_record_provider_request(%L,%L,%L,%L)',p_key,p_sha,p_rev,p_body) $$;
DO $$
DECLARE k text:='mpg:72000000-0000-4000-8000-0000000000a1'; s text:=repeat('5a',32); r jsonb;
BEGIN
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.rec('mpg:00000000-0000-4000-8000-000000000000',s,pg_temp.body()),'55000','no dispatched job'),'a request needs a dispatched job');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.rec(k,'not-a-digest',pg_temp.body()),'22023','invalid'),'a request digest must be a digest');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.rec(k,s,pg_temp.body('{"provider":"other"}')),'42501','provider'),'the provider must be the job''s');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.rec(k,s,pg_temp.body('{"model":"other"}')),'42501','model'),'the model must be the job''s');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.rec(k,s,pg_temp.body(),'r2'),'42501','model revision'),'the model revision must match the body');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.rec(k,s,pg_temp.body('{"oem":"nissan"}')),'42501','oem'),'the OEM must be the job''s');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.rec(k,s,pg_temp.body('{"width":1280}')),'42501','native geometry'),'the native geometry must be the job''s');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.rec(k,s,pg_temp.body('{"output":{"format":"webp","lossless":true,"width":1280,"height":1280}}')),'42501','output geometry'),'the output canvas must be native');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.rec(k,s,pg_temp.body(jsonb_build_object('configurationSha',repeat('a2',32)))),'42501','configuration'),'the exact configuration is required');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.rec(k,s,pg_temp.body(jsonb_build_object('compositionSha',repeat('01',32)))),'42501','composition'),'the composition identity is required');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.rec(k,s,pg_temp.body(jsonb_build_object('backgroundSha',repeat('b1',32)))),'42501','background'),'the slot background is required');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.rec(k,s,pg_temp.body(jsonb_build_object('cameraFingerprint',repeat('0f',32)))),'42501','camera calibration'),'the current camera fingerprint is required');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.rec(k,s,pg_temp.body('{"maxChargeCents":41}')),'42501','charge ceiling'),'the ceiling cannot exceed the reservation');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.rec(k,s,pg_temp.body('{"maxChargeCents":"40"}')),'42501','charge ceiling'),'the ceiling must be a number');
 PERFORM pg_temp.ok(public.mp_generation_record_provider_request(k,s,'r1',pg_temp.body())='recorded','the exact request is recorded');
 PERFORM pg_temp.ok(public.mp_generation_record_provider_request(k,s,'r1',pg_temp.body())='same','recording the same request again is idempotent');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.rec(k,repeat('5b',32),pg_temp.body()),'23505','conflicting request record'),'a different digest for the same dispatch fails closed');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.rec(k,s,pg_temp.body('{"seed":8}')),'23505','conflicting request record'),'a different body under the same digest fails closed');
 r:=public.mp_generation_provider_request(k);
 PERFORM pg_temp.ok(r->>'requestSha'=s AND r->'body'=pg_temp.body() AND r->>'modelRevision'='r1' AND r->'charge'='null'::jsonb,'the stored original is returned for reconciliation');
 PERFORM pg_temp.ok(public.mp_generation_provider_request('mpg:unknown-dispatch-000') IS NULL,'an unknown dispatch has no record');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_claim_provider_charge(%L,''ch_1'',30)','mpg:unknown-dispatch-000'),'55000','no recorded request'),'no charge without a recorded request');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_claim_provider_charge(%L,''ch_1'',41)',k),'42501','ceiling'),'no charge above the recorded ceiling');
 UPDATE public.mp_generation_jobs SET state='leased' WHERE dispatch_key=k;
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_claim_provider_charge(%L,''ch_1'',30)',k),'55000','not awaiting a provider charge'),'no charge while the job is not dispatched');
 UPDATE public.mp_generation_jobs SET state='dispatched' WHERE dispatch_key=k;
 PERFORM pg_temp.ok(public.mp_generation_claim_provider_charge(k,'ch_1',30)='recorded','the first charge is recorded');
 PERFORM pg_temp.ok(public.mp_generation_claim_provider_charge(k,'ch_1',30)='same','the same charge again is idempotent');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_claim_provider_charge(%L,''ch_2'',30)',k),'23505','duplicate charge'),'a second charge for one dispatch fails closed');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_claim_provider_charge(%L,''ch_1'',31)',k),'23505','duplicate charge'),'the same charge with another amount fails closed');
 UPDATE public.mp_generation_jobs SET state='failed',reserved_cents=0,lease_token=NULL,lease_until=NULL WHERE dispatch_key=k;
 PERFORM pg_temp.ok(public.mp_generation_claim_provider_charge(k,'ch_1',30)='same','a replay of the recorded charge is answered after the job has ended');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_claim_provider_charge(%L,''ch_9'',30)',k),'23505','duplicate charge'),'a different charge after the job has ended still fails closed');
 UPDATE public.mp_generation_jobs SET state='dispatched',reserved_cents=40,lease_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '1 hour' WHERE dispatch_key=k;
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_generation_provider_requests SET max_charge_cents=400 WHERE dispatch_key=%L',k),'42501','append-only')
  AND pg_temp.raises('DELETE FROM public.mp_generation_provider_charges','42501','append-only')
  AND pg_temp.raises('TRUNCATE public.mp_generation_provider_charges CASCADE','42501',''),'reconciliation evidence is append-only');
 PERFORM pg_temp.ok(NOT has_function_privilege('authenticated','public.mp_generation_claim_provider_charge(text,text,integer)','EXECUTE')
  AND NOT has_table_privilege('authenticated','public.mp_generation_provider_requests','SELECT')
  AND has_function_privilege('service_role','public.mp_generation_record_provider_request(text,text,text,jsonb)','EXECUTE'),'only the service role reaches reconciliation evidence');
END $$;
ROLLBACK;
