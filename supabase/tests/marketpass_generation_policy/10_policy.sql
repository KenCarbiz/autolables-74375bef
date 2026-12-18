-- Generation policy hardening (proposed 20261217100000). Scratch database only.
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
CREATE FUNCTION pg_temp.spec(p_extra jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('oem','infiniti','destination','marketpass','backgroundVersion','cinematic','compositionCode','MP-01',
  'deviceProfile','mp-ref02-ultrawide','width',3440,'height',1440,'configurationSha',repeat('c',64),'manifestRevision','2026-12-11-r2')||p_extra $$;
BEGIN;
DO $$
DECLARE own uuid:='70000000-0000-4000-8000-000000000001'; other uuid:='70000000-0000-4000-8000-000000000002';
 a uuid; d1 text:=repeat('a1',32); d2 text:=repeat('a2',32); d3 text:=repeat('a3',32); d4 text:=repeat('a4',32); free text:=repeat('b9',32);
 hist text:='004d223d3f38a6014ce1008d45d39e16754d012926a4782a20ab87820029bc06'; g text;
BEGIN
 UPDATE public.mp_generation_control SET mode='mock',exclusion_manifest_sha=repeat('e0',32),exclusion_record_count=1,
  exclusion_set_sha=encode(sha256(convert_to(repeat('d1',32),'UTF8')),'hex'),exclusions_imported=true WHERE singleton;
 INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES(repeat('d1',32),'historical','synthetic manifest');
 INSERT INTO public.mp_generation_owners(user_id) VALUES(own);
 PERFORM pg_temp.act(own::text);

 -- 1. Seven-day authorization window.
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['infiniti'],5,50,100,clock_timestamp()+interval '8 days','t')$q$,'22023','7 days')
  AND pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['infiniti'],5,50,100,clock_timestamp()+interval '30 days','t')$q$,'22023','7 days')
  AND pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['infiniti'],5,50,100,clock_timestamp()-interval '1 hour','t')$q$,'22023','7 days'),
  'an authorization longer than seven days, or already expired, is refused');
 a:=public.mp_generation_authorize(ARRAY['infiniti'],5,50,100,clock_timestamp()+interval '6 days 23 hours','seven day test');
 PERFORM pg_temp.ok(a IS NOT NULL,'an authorization within seven days is accepted');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['infiniti'],5,501,100,clock_timestamp()+interval '1 day','t')$q$,'22023','platform cap'),
  'the platform per-job cap still applies');
 PERFORM pg_temp.act(other::text);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['infiniti'],5,50,100,clock_timestamp()+interval '1 day','t')$q$,'42501','owner'),
  'a non-owner still cannot authorize');
 PERFORM pg_temp.act(own::text);

 -- 2. Used and CPO vehicles keep the dealer's actual photograph.
 PERFORM pg_temp.ok(public.mp_generation_spec_valid(pg_temp.spec()) AND public.mp_generation_spec_valid(pg_temp.spec('{"vehicleCondition":"new"}'))
  AND public.mp_generation_spec_valid(pg_temp.spec('{"vehicleCondition":"used"}')) AND public.mp_generation_spec_valid(pg_temp.spec('{"vehicleCondition":"cpo"}')),
  'a spec without a condition and with new, used or cpo is well formed');
 PERFORM pg_temp.ok(NOT public.mp_generation_spec_valid(pg_temp.spec('{"vehicleCondition":"demo"}'))
  AND NOT public.mp_generation_spec_valid(pg_temp.spec('{"vehicleCondition":null}'))
  AND NOT public.mp_generation_spec_valid(pg_temp.spec('{"sourceKind":"actual"}')),
  'an unknown condition value or another extra key is invalid');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.spec('{"vehicleCondition":"used"}'))='used-or-cpo-keeps-actual-photograph'
  AND public.mp_generation_spec_admissible(pg_temp.spec('{"vehicleCondition":"cpo"}'))='used-or-cpo-keeps-actual-photograph',
  'a used or CPO spec is never admissible');
 g:=public.mp_generation_spec_admissible(pg_temp.spec('{"vehicleCondition":"new"}'));
 PERFORM pg_temp.ok(g<>'used-or-cpo-keeps-actual-photograph' AND g=public.mp_generation_spec_admissible(pg_temp.spec()),
  'a new spec is judged by the unchanged admission checks, the same as a spec with no condition (' || g || ')');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible('{}'::jsonb)<>'ok' AND public.mp_generation_spec_admissible('[]'::jsonb)<>'ok',
  'malformed specs are still not admissible');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT * FROM public.mp_generation_enqueue(%L,'key-used-0001',%L::jsonb)$q$,a,pg_temp.spec('{"vehicleCondition":"used"}')::text),'22023')
  OR pg_temp.raises(format($q$SELECT * FROM public.mp_generation_enqueue(%L,'key-used-0001',%L::jsonb)$q$,a,pg_temp.spec('{"vehicleCondition":"used"}')::text),'42501')
  OR pg_temp.raises(format($q$SELECT * FROM public.mp_generation_enqueue(%L,'key-used-0001',%L::jsonb)$q$,a,pg_temp.spec('{"vehicleCondition":"used"}')::text),'55000'),
  'a used spec cannot be enqueued');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_generation_jobs)=0,'no job exists after the refused enqueue');

 -- 3. Transitive lineage.
 PERFORM pg_temp.ok(public.mp_generation_digest_excluded(repeat('d1',32)) AND public.mp_generation_digest_excluded(hist) AND public.mp_generation_digest_excluded(NULL)
  AND NOT public.mp_generation_digest_excluded(free),'direct exclusions still hold and an unrelated digest is not excluded');
 PERFORM public.mp_generation_record_lineage(d1,repeat('d1',32));
 PERFORM public.mp_generation_record_lineage(d2,d1);
 PERFORM public.mp_generation_record_lineage(d3,d2);
 PERFORM public.mp_generation_record_lineage(d4,hist);
 PERFORM pg_temp.ok(public.mp_generation_digest_excluded(d1) AND public.mp_generation_digest_excluded(d2) AND public.mp_generation_digest_excluded(d3),
  'a descendant of an excluded digest is excluded at every depth');
 PERFORM pg_temp.ok(public.mp_generation_digest_excluded(d4),'a derivative of a historical artwork digest is excluded');
 PERFORM pg_temp.ok(NOT public.mp_generation_digest_excluded(free),'an unrelated digest stays admissible');
 PERFORM public.mp_generation_record_lineage(free,d3);
 PERFORM pg_temp.ok(public.mp_generation_digest_excluded(free),'a digest becomes excluded when an ancestor edge is recorded');
 PERFORM public.mp_generation_record_lineage(repeat('c1',32),repeat('c2',32));
 PERFORM public.mp_generation_record_lineage(repeat('c2',32),repeat('c3',32));
 PERFORM public.mp_generation_record_lineage(repeat('c3',32),repeat('c1',32));
 PERFORM pg_temp.ok(NOT public.mp_generation_digest_excluded(repeat('c1',32)),'a lineage cycle terminates and is not excluded without an excluded ancestor');
 PERFORM public.mp_generation_record_lineage(repeat('c3',32),repeat('d1',32));
 PERFORM pg_temp.ok(public.mp_generation_digest_excluded(repeat('c1',32)),'a cycle that reaches an excluded digest is excluded');
 PERFORM pg_temp.ok(pg_temp.raises($q$UPDATE public.mp_generation_lineage_edges SET parent_sha=repeat('f',64)$q$,'55000','append-only')
  AND pg_temp.raises($q$DELETE FROM public.mp_generation_lineage_edges$q$,'55000','append-only')
  AND pg_temp.raises($q$TRUNCATE public.mp_generation_lineage_edges$q$,'55000','append-only'),'lineage edges are append-only');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_record_lineage('xyz',repeat('a',64))$q$,'23514')
  AND pg_temp.raises(format($q$SELECT public.mp_generation_record_lineage(%L,%L)$q$,d1,d1),'23514'),'malformed and self edges are refused');
 PERFORM pg_temp.act(other::text);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_generation_record_lineage(%L,%L)$q$,free,d1),'42501','owner'),'only an owner records lineage');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE to_regrole(r) IS NOT NULL
   AND (has_table_privilege(r,'public.mp_generation_lineage_edges','SELECT,INSERT,UPDATE,DELETE')
    OR has_function_privilege(r,'public.mp_generation_digest_excluded(text)','EXECUTE')
    OR has_function_privilege(r,'public.mp_generation_digest_excluded_direct(text)','EXECUTE')
    OR has_function_privilege(r,'public.mp_generation_spec_admissible_base(jsonb)','EXECUTE'))),
  'client roles cannot read the edge table or call the exclusion and base admission functions');
 -- 4. The wrapper keeps the earlier admission layers.
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.mp_generation_spec_admissible_base(jsonb)')
   AND prosrc LIKE '%mp_generation_destination_active%'),'the previous admission wrapper chain is retained beneath the policy check');
END $$;
ROLLBACK;
