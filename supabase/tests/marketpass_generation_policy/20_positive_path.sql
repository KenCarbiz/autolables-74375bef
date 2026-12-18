-- Completion positive path under the proposed policy hardening (20261217100000), scratch database only.
-- 06_synthetic_commissioning_setup.sql provides the synthetic prerequisites and the RPC setup (platform owner, reviewer
-- provisioning, evidence review, calibration, slot); this file then runs a seven-day authorization, enqueue, lease,
-- dispatch, the job lineage read, the private completion with registered slot lineage, the lineage edges and the server
-- ancestry read. Rolled back; nothing is generated and no provider exists here (provider 'mock').
\set ON_ERROR_STOP 1
CREATE FUNCTION pg_temp.ok(p_cond boolean,p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',p_name; END IF; RAISE NOTICE 'ok  %',p_name; END $$;
CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS
 $$ SELECT set_config('request.jwt.claims',CASE WHEN p_user IS NULL THEN '' ELSE json_build_object('sub',p_user)::text END,true) $$;
CREATE FUNCTION pg_temp.raises(p_sql text,p_state text,p_text text DEFAULT '') RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RAISE NOTICE 'expected % but it succeeded: %',p_state,p_sql; RETURN false;
EXCEPTION WHEN others THEN
 IF NOT (SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%') THEN RAISE NOTICE 'expected % %, got % %',p_state,p_text,SQLSTATE,SQLERRM; END IF;
 RETURN SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%'; END $$;
BEGIN;
\ir 06_synthetic_commissioning_setup.sql
DO $$
DECLARE own uuid:='74000000-0000-4000-8000-000000000001'; rev uuid:='74000000-0000-4000-8000-000000000002'; gen text:='w-positive-generator';
 cfg text:=repeat('a1',32); src text:=repeat('d7',32); plate text:=repeat('b3',32);
 spec jsonb; au uuid; jid uuid; lt uuid; lin jsonb; res text; result text:=repeat('5e',32); comp text; o public.mp_generation_outputs;
BEGIN
 SELECT m.composition_sha INTO comp FROM public.mp_generation_composition_matrix m WHERE m.composition_code='RI-03' AND m.device_profile='inventory-oem-classic-3x2';
 spec:=jsonb_build_object('oem','infiniti','destination','inventory','backgroundVersion','angled','compositionCode','RI-03','deviceProfile','inventory-oem-classic-3x2',
  'width',1920,'height',1280,'configurationSha',cfg,'manifestRevision','2026-12-11-r2','vehicleCondition','new');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(spec)='ok','the new-vehicle spec is admissible through every layer under the hardening');
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['infiniti'],1,50,50,clock_timestamp()+interval '8 days','too long')$q$,'22023','7 days'),
  'an eight-day authorization is refused');
 au:=public.mp_generation_authorize(ARRAY['infiniti'],2,50,100,clock_timestamp()+interval '2 days','synthetic positive path');
 PERFORM pg_temp.ok((SELECT status FROM public.mp_generation_authorizations WHERE id=au)='active'
  AND EXISTS(SELECT 1 FROM public.mp_generation_authorization_approvals WHERE authorization_id=au AND approval_mode='single-owner' AND approved_by=own),
  'the platform owner''s two-day authorization is active with its single-owner approval record');
 SELECT e.job_id INTO jid FROM public.mp_generation_enqueue(au,'key-complete-0001',spec) e;
 PERFORM pg_temp.ok((SELECT state FROM public.mp_generation_jobs WHERE id=jid)='queued','enqueue');
 PERFORM pg_temp.act(NULL);
 SET LOCAL ROLE service_role;
 SELECT c.lease_token INTO lt FROM public.mp_generation_claim(gen,60) c WHERE c.job_id=jid;
 RESET ROLE;
 PERFORM pg_temp.ok(lt IS NOT NULL AND (SELECT state FROM public.mp_generation_jobs WHERE id=jid)='leased','lease (service role claim)');
 SET LOCAL ROLE service_role;
 lin:=public.mp_generation_job_lineage(jid,lt);
 PERFORM public.mp_generation_mark_dispatched(jid,lt);
 RESET ROLE;
 PERFORM pg_temp.ok((SELECT state FROM public.mp_generation_jobs WHERE id=jid)='dispatched','dispatch (mock provider only; nothing is sent)');
 PERFORM pg_temp.ok(lin=jsonb_build_object('configurationSha',cfg,'vehicleSourceSha',src,'compositionSha',comp,'backgroundSha',plate),
  'the job lineage read returns the registered slot lineage: configuration, its window sticker, the composition and the approved plate');
 SET LOCAL ROLE service_role;
 res:=public.mp_generation_complete_private(jid,lt,result,4,'mock-receipt-positive','mp-private/generation/'||result||'.webp',1000,1920,1280,lin);
 RESET ROLE;
 PERFORM pg_temp.ok(res='succeeded','private completion with the registered slot lineage succeeds');
 SELECT * INTO o FROM public.mp_generation_outputs WHERE job_id=jid;
 PERFORM pg_temp.ok(o.state='pending-review' AND o.private AND o.result_sha=result AND o.configuration_sha=cfg AND o.vehicle_source_sha=src
  AND o.composition_sha=comp AND o.background_sha=plate,'the output is private, pending review, and carries its full lineage');
 PERFORM pg_temp.ok((SELECT actual_cents FROM public.mp_generation_jobs WHERE id=jid)=4 AND (SELECT settled_cents FROM public.mp_generation_authorizations WHERE id=au)=4
  AND (SELECT reserved_cents FROM public.mp_generation_authorizations WHERE id=au)=0,'the spend is settled against the authorization');
 PERFORM pg_temp.ok((SELECT array_agg(parent_sha ORDER BY parent_sha) FROM public.mp_generation_lineage_edges WHERE child_sha=result)
   =(SELECT array_agg(x ORDER BY x) FROM unnest(ARRAY[cfg,src,comp,plate]) x),'completion records one lineage edge to each of the four lineage digests');
 SET LOCAL ROLE service_role;
 PERFORM pg_temp.ok((SELECT array_agg(parent_sha ORDER BY parent_sha) FROM public.mp_generation_lineage_ancestry(ARRAY[result]))
   =(SELECT array_agg(x ORDER BY x) FROM unnest(ARRAY[cfg,src,comp,plate]) x),'the service-role ancestry read returns the recorded parents');
 RESET ROLE;
 PERFORM pg_temp.ok(NOT public.mp_generation_digest_excluded(result),'a clean lineage leaves the output admissible');
 -- A second job whose completion names a plate other than its slot's is settled and registered rejected, never pending review.
 PERFORM pg_temp.act(own::text);
 SELECT e.job_id INTO jid FROM public.mp_generation_enqueue(au,'key-complete-0002',spec||jsonb_build_object('configurationSha',repeat('a2',32))) e;
 PERFORM pg_temp.act(NULL);
 SET LOCAL ROLE service_role;
 SELECT c.lease_token INTO lt FROM public.mp_generation_claim(gen,60) c WHERE c.job_id=jid;
 PERFORM public.mp_generation_mark_dispatched(jid,lt);
 res:=public.mp_generation_complete_private(jid,lt,repeat('5f',32),4,'mock-receipt-mismatch','mp-private/generation/'||repeat('5f',32)||'.webp',1000,1920,1280,
  lin||jsonb_build_object('configurationSha',repeat('a2',32),'vehicleSourceSha',repeat('d8',32),'backgroundSha',repeat('b4',32)));
 RESET ROLE;
 PERFORM pg_temp.ok(res='succeeded-rejected' AND (SELECT state='rejected' AND review_notes='lineage-mismatch' FROM public.mp_generation_outputs WHERE job_id=jid),
  'a completion whose lineage differs from its registered slot is settled and registered rejected ('||coalesce(res,'null')||' '||coalesce((SELECT state||':'||review_notes FROM public.mp_generation_outputs WHERE job_id=jid),'no output')||')');
 INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES(plate,'derivative','synthetic: plate excluded after completion');
 PERFORM pg_temp.ok(public.mp_generation_digest_excluded(result),'excluding the plate afterwards excludes the output through its edges');
 PERFORM pg_temp.ok((SELECT mode FROM public.mp_generation_control)='mock','the queue stays mock-only');
END $$;
ROLLBACK;
