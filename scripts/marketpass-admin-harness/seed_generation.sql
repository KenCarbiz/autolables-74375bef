-- TEST ONLY, on the harness database. The set-up of 25_generation_job.sql, committed: one finished mock job and one queued one.
\set ON_ERROR_STOP 1
\ir ../../supabase/tests/marketpass_native_delivery/02_helpers.sql
BEGIN;
SELECT pg_temp.make('new','new');
UPDATE public.mp_generation_control SET mode='mock',emergency_stop=false,exclusion_manifest_sha=repeat('e0',32),exclusion_record_count=1,
 exclusion_set_sha=encode(sha256(convert_to(repeat('d1',32),'UTF8')),'hex'),exclusions_imported=true WHERE singleton;
INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES(repeat('d1',32),'historical','synthetic manifest') ON CONFLICT DO NOTHING;
INSERT INTO public.mp_generation_price_book(provider,model,revision,unit_cents,unit_pixels,active) VALUES('mock','mock-1','p1',4,4194304,true) ON CONFLICT DO NOTHING;
INSERT INTO public.mp_generation_budget(period_start,cap_cents) VALUES(date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date,100000) ON CONFLICT DO NOTHING;
-- The database refuses to activate MarketPASS generation at all. That lock is lifted inside this rolled-back transaction only,
-- because the calibration canvas exists for no other destination.
ALTER TABLE public.mp_generation_destination_activations DROP CONSTRAINT mp_dest_activation_marketpass_never_active;
INSERT INTO public.mp_generation_destination_activations(destination,active,reason,requested_by) VALUES('marketpass',true,'synthetic','66000000-0000-4000-8000-000000000001');
UPDATE public.mp_generation_destination_activations SET status='approved',decided_by='66000000-0000-4000-8000-000000000001',decided_at=clock_timestamp(),approval_mode='single-owner' WHERE destination='marketpass' AND status='pending';
DO $$
DECLARE own text:='66000000-0000-4000-8000-000000000001'; rev text:='66000000-0000-4000-8000-000000000003'; fp text:=public.mp_composition_camera_geometry_fingerprint('mp-locked-straight');
BEGIN
 PERFORM pg_temp.act(own);
 PERFORM public.mp_provision_reviewer(rev::uuid,'synthetic second reviewer',ARRAY['camera-calibration-certification','artwork-engineering-certification'],clock_timestamp()+interval '30 days');
 PERFORM public.mp_generation_record_calibration('mp-locked-straight',fp);
 PERFORM pg_temp.act(rev);
 PERFORM public.mp_generation_approve_calibration('mp-locked-straight');
 PERFORM pg_temp.act(NULL);
END $$;
-- Enqueue, claim, dispatch, complete: the whole path a worker takes.
CREATE FUNCTION pg_temp.job(p_profile text,p_w integer,p_h integer,p_key text,p_result text,p_cfg text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE own text:='66000000-0000-4000-8000-000000000001'; au uuid; jid uuid; lt uuid; lin jsonb; r text;
BEGIN
 PERFORM pg_temp.act(own);
 au:=public.mp_generation_authorize(ARRAY['infiniti'],1,50,50,clock_timestamp()+interval '1 day','synthetic');
 SELECT e.job_id INTO jid FROM public.mp_generation_enqueue(au,p_key,jsonb_build_object('oem','infiniti','destination','marketpass','backgroundVersion','daylight','compositionCode','MP-03','deviceProfile',p_profile,
  'width',p_w,'height',p_h,'configurationSha',p_cfg,'manifestRevision','2026-12-11-r2','vehicleCondition','new')) e;
 PERFORM pg_temp.act(NULL);
 SET LOCAL ROLE service_role;
 SELECT c.lease_token INTO lt FROM public.mp_generation_claim('w-native-generator',60) c WHERE c.job_id=jid;
 lin:=public.mp_generation_job_lineage(jid,lt);
 PERFORM public.mp_generation_mark_dispatched(jid,lt);
 r:=public.mp_generation_complete_private(jid,lt,p_result,4,'mock-receipt-'||p_key,'mp-private/generation/'||p_result||'.webp',1000,p_w,p_h,lin);
 RESET ROLE;
 IF r<>'succeeded' THEN RAISE EXCEPTION 'FAILED: job % ended %',p_key,r; END IF;
 RETURN jid;
END $$;
SELECT pg_temp.job('mp-ref02-desktop',1920,1080,'harness-finished-01',nd_test.sha('harness result'),nd_test.cfg());
SELECT pg_temp.act('66000000-0000-4000-8000-000000000001');
SELECT e.job_id FROM public.mp_generation_enqueue(public.mp_generation_authorize(ARRAY['infiniti'],1,50,50,clock_timestamp()+interval '1 day','synthetic queued run'),'harness-queued-01',
 jsonb_build_object('oem','infiniti','destination','marketpass','backgroundVersion','daylight','compositionCode','MP-03','deviceProfile','mp-ref02-desktop','width',1920,'height',1080,'configurationSha',nd_test.cfg('other'),'manifestRevision','2026-12-11-r2','vehicleCondition','new')) e;
SELECT pg_temp.act(NULL);
COMMIT;
