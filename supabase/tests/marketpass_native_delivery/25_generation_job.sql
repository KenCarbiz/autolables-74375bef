-- A generation job run through the real commands records what it made, and every digest it was made from, by itself.
-- Provider 'mock': nothing is generated or sent. Camera, plate, price and budget rows that have no command are written as
-- the database owner, as marketpass_generation_policy/06_synthetic_commissioning_setup.sql does. Rolled back.
\set ON_ERROR_STOP 1
\ir 02_helpers.sql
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
CREATE FUNCTION pg_temp.rec(p_sha text) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT to_jsonb(g)||jsonb_build_object('standing',public.mp_artwork_digest_standing(g.sha256)) FROM public.mp_artwork_digest_provenance g WHERE g.sha256=p_sha $$;
CREATE FUNCTION pg_temp.ev(p_sha text) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT to_jsonb(d) FROM cw w CROSS JOIN LATERAL public.mp_native_delivery_digest_evidence(w.tenant,ARRAY[p_sha]) d $$;
DO $$
DECLARE own text:='66000000-0000-4000-8000-000000000001'; rev text:='66000000-0000-4000-8000-000000000002'; ordinary text:=nd_test.sha('job result'); calib text:=nd_test.sha('calibration result');
 jid uuid; r jsonb; bg2 text:=nd_test.sha('calibration background'); comp text; x text; w cw%ROWTYPE; fac text:='public.mp_artwork_digest_facts(text)'; std text:='public.mp_artwork_digest_standing(text)';
BEGIN
 SELECT * INTO w FROM cw WHERE k='new';
 SELECT m.composition_sha INTO comp FROM public.mp_generation_composition_matrix m WHERE m.composition_code='MP-03' AND m.device_profile='mp-ref02-desktop';
 PERFORM pg_temp.ok(pg_temp.rec(ordinary) IS NULL,'before the job its result is unrecorded');
 jid:=pg_temp.job('mp-ref02-desktop',1920,1080,'native-ordinary-01',ordinary,nd_test.cfg());
 r:=pg_temp.rec(ordinary);
 PERFORM pg_temp.ok(r->>'basis'='generation-output' AND r->'calibration'='false' AND (r->>'width',r->>'height')=('1920','1080') AND r->>'recorded_via'='mp_generation_outputs'
  AND r#>>'{facts,job}'=jid::text AND r#>>'{facts,receipt}'='mock-receipt-native-ordinary-01' AND r#>>'{facts,deviceProfile}'='mp-ref02-desktop','completion records the result by itself, from the job''s own canvas, profile and receipt');
 PERFORM pg_temp.ok((SELECT count(*)=4 AND bool_and(pg_temp.rec(e.parent_sha) IS NOT NULL) FROM public.mp_generation_lineage_edges e WHERE e.child_sha=ordinary),'and all four parents are recorded: configuration, window sticker, composition and background');
 PERFORM pg_temp.ok(pg_temp.rec(comp)->>'basis'='composition-contract' AND pg_temp.rec(nd_test.cfg())->>'basis'='oem-configuration' AND pg_temp.rec(nd_test.sha('sticker'))->>'basis'='oem-document','each parent is recorded for what it is');
 PERFORM pg_temp.ok(r->>'standing'='unverified' AND pg_temp.ev(ordinary) IS NULL,'recorded is not verified: delivery gets no evidence row yet');

 -- The second party.
 PERFORM pg_temp.act(rev);
 x:=public.mp_reviewer_verify_digest(ordinary,false,1920,1080,'synthetic look');
 PERFORM pg_temp.ok(x='agrees' AND pg_temp.ev(ordinary)->'calibration'='false','an independent reviewer who sees the same thing makes it stand');
 PERFORM pg_temp.act(own);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_reviewer_verify_digest(%L,false,1920,1080,''synthetic'')',ordinary),'42501'),'the platform owner cannot be their own second party');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.plant('the reviewer sees another canvas',format('SELECT pg_temp.act(%L);SELECT public.mp_reviewer_verify_digest(%L,false,2560,1440,''synthetic look'')',rev,ordinary),format('pg_temp.ev(%L)->''calibration''=''true''',ordinary),
  ARRAY[[std,E'\n  WHEN EXISTS(SELECT 1 FROM public.mp_artwork_digest_verifications v WHERE v.sha256=p_sha AND v.verdict=''disagrees'') THEN ''disagrees''','']]);
 PERFORM pg_temp.plant('the job''s receipt was rewritten after recording',format('ALTER TABLE public.mp_generation_jobs DISABLE TRIGGER USER;UPDATE public.mp_generation_jobs SET receipt_ref=''another-receipt'' WHERE id=%L',jid),format('pg_temp.ev(%L)->''calibration''=''true''',ordinary),
  ARRAY[[std,' AND x.facts=g.facts','']]);

 -- A calibration job. The worker reports only what it made; nobody says "calibration".
 INSERT INTO public.mp_generation_slots(manifest_revision,destination,background_version,composition_code,device_profile,width,height,composition_sha,background_sha,status,registered_by,approved_by,evidence_ref)
  SELECT '2026-12-11-r2','marketpass','daylight','MP-03',m.device_profile,2560,1440,m.composition_sha,bg2,'approved',gen_random_uuid(),gen_random_uuid(),'synthetic calibration background'
  FROM public.mp_generation_composition_matrix m WHERE m.composition_code='MP-03' AND m.device_profile='mp-ref02-desktop-hidpi';
 jid:=pg_temp.job('mp-ref02-desktop-hidpi',2560,1440,'native-calibration-01',calib,nd_test.cfg());
 r:=pg_temp.rec(calib);
 PERFORM pg_temp.ok(r->'calibration'='true' AND (r->>'width',r->>'height')=('2560','1440') AND pg_temp.ev(calib)->'calibration'='true','a 2560x1440 job records its result as calibration by itself, verified or not');
 PERFORM pg_temp.ok(pg_temp.rec(bg2)->'calibration'='true','and its 2560x1440 background too');
 PERFORM pg_temp.ok(pg_temp.rec(nd_test.cfg())->'calibration'='false','but not the configuration it shares with ordinary artwork');
 PERFORM pg_temp.act(rev);
 x:=public.mp_reviewer_verify_digest(calib,false,2560,1440,'synthetic look');
 PERFORM pg_temp.ok(x='disagrees' AND pg_temp.ev(calib)->'calibration'='true','a reviewer calling it ordinary is a stored disagreement, and it stays calibration');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_artwork_digest_provenance SET calibration=false WHERE sha256=%L',calib),'23514') OR pg_temp.raises(format('UPDATE public.mp_artwork_digest_provenance SET calibration=false WHERE sha256=%L',calib),'42501'),'not even the table owner can clear it');

 -- Recording never costs a completion: if it fails the job still settles and the digest stays refused.
 ALTER TABLE public.mp_artwork_digest_provenance ADD CONSTRAINT synthetic_failure CHECK (sha256<>nd_test.sha('unrecordable'));
 jid:=pg_temp.job('mp-ref02-desktop',1920,1080,'native-ordinary-02',nd_test.sha('unrecordable'),nd_test.cfg('other'));
 PERFORM pg_temp.ok((SELECT state='succeeded' AND actual_cents=4 FROM public.mp_generation_jobs WHERE id=jid) AND pg_temp.rec(nd_test.sha('unrecordable')) IS NULL AND pg_temp.ev(nd_test.sha('unrecordable')) IS NULL,
  'a recording failure leaves the job settled and the digest without evidence');

 -- A provider receipt the server holds. The plate's authorization row has its own suite, so its foreign key is dropped here.
 x:=nd_test.sha('produced plate');
 ALTER TABLE public.mp_plate_provenance DROP CONSTRAINT mp_plate_provenance_authorization_id_fkey;
 INSERT INTO public.mp_plate_provenance(background_sha,source,authorization_id,oem,device_profile,background_version,master_spec_id,master_spec_sha256,provider_receipt,charged_cents,recorded_by)
  VALUES(x,'produced',gen_random_uuid(),'infiniti','mp-ref02-desktop','dusk','synthetic',repeat('9',64),'mock-plate-receipt',4,gen_random_uuid());
 r:=pg_temp.rec(x);
 PERFORM pg_temp.ok(r->>'origin'='original-provider-generation' AND (SELECT t.kind='receipt' AND t.sha256=x AND t.reference=r->>'provider_receipt_sha256' FROM public.mp_native_delivery_trust(ARRAY[x]) t),'a produced plate is vouched for by the provider receipt stored with it');
 PERFORM pg_temp.plant('the stored plate receipt was rewritten',format('ALTER TABLE public.mp_plate_provenance DISABLE TRIGGER USER;UPDATE public.mp_plate_provenance SET provider_receipt=''another'' WHERE background_sha=%L',x),
  format('(SELECT t.reference FROM public.mp_native_delivery_trust(ARRAY[%L]) t)<>%L AND pg_temp.ev(%L)->''calibration''=''true''',x,r->>'provider_receipt_sha256',x));
 PERFORM pg_temp.ok(pg_temp.trust('new','background_sha')->>'kind'='registry' AND pg_temp.trust('new','background_sha')->>'reference' LIKE 'background-slot:%','the approved background is vouched for by its slot');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_native_delivery_trust(ARRAY[nd_test.sha('nobody knows this')]))=0,'an unknown digest is vouched for by nobody');

 -- The administration history reports these jobs from their stored records. No provider charge was recorded: NULL, not zero.
 PERFORM pg_temp.act(own);
 r:=public.mp_admin_generation_history();
 PERFORM pg_temp.ok((SELECT count(*)=3 AND bool_and((e->>'actualCents')::int=4 AND e->'providerCharge'='null' AND e->'events'<>'[]') FROM jsonb_array_elements(r->'jobs') e) AND r#>>'{perRooftopGenerationCost,recorded}'='false','generation history: three jobs, their settled amounts, no invented charge and no rooftop attribution');
 PERFORM pg_temp.act(NULL);
END $$;
ROLLBACK;
