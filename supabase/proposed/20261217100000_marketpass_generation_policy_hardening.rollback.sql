-- PROPOSED rollback for 20261217100000_marketpass_generation_policy_hardening.sql (supabase/proposed/20261217100000_marketpass_generation_policy_hardening.sql).
-- Kept in supabase/proposed so that no tool applies it automatically. Apply by hand, only after the rollbacks of every later
-- migration. The whole file is one DO statement, so it runs in one transaction: a refusal or an error changes nothing.
-- Running it again, or on a database where the migration before it is absent, does nothing.
-- Rule:
--   refuses while a later migration is applied, and once any row is recorded in mp_generation_lineage_edges.
-- Restores the previous definitions, copied from:
--   supabase/migrations/20261214100000_marketpass_generation_jobs_disabled.sql
--     mp_generation_complete, mp_generation_spec_valid
--   supabase/migrations/20261214110000_marketpass_generation_lifecycle.sql
--     mp_generation_authorize, mp_generation_emergency_stop, mp_generation_slot_identity
--   supabase/migrations/20261215100000_marketpass_consolidated_authority.sql
--     mp_generation_digest_excluded
-- Renames back the functions the migration renamed (the earlier bodies are the renamed objects themselves).
-- Not undone: authorizations the migration froze (mp_generation_freeze_long_authorizations) stay frozen. The trigger and
-- function mp_generation_authorization_window(_guard) that it drops if present are not created by any migration before it.
DO $rb$
DECLARE found boolean; r text; t text;
BEGIN
 IF NOT (to_regclass('public.mp_reviewer_grants') IS NOT NULL) THEN RAISE NOTICE 'nothing to roll back'; RETURN; END IF;
 IF EXISTS(SELECT 1 FROM pg_shdepend d JOIN pg_roles g ON g.oid=d.refobjid WHERE d.refclassid='pg_authid'::regclass AND g.rolname='mp_native_delivery_runtime' AND d.dbid=(SELECT oid FROM pg_database WHERE datname=current_database())) THEN RAISE EXCEPTION 'roll back 20270102110000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_native_delivery_as_of()') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101120000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_artwork_configuration_documents') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101110000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_photo_design_subject_guard()') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261217110000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_lineage_edges') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_lineage_edges IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_lineage_edges)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_lineage_edges; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;

 DROP TRIGGER IF EXISTS mp_generation_authorization_window_freeze ON public.mp_generation_authorizations;
 IF to_regprocedure('public.mp_generation_spec_admissible_base(jsonb)') IS NOT NULL THEN
  DROP FUNCTION IF EXISTS public.mp_generation_spec_admissible(jsonb);
  ALTER FUNCTION public.mp_generation_spec_admissible_base(jsonb) RENAME TO mp_generation_spec_admissible;
 END IF;
 IF to_regprocedure('public.mp_generation_complete_private_base(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb)') IS NOT NULL THEN
  DROP FUNCTION IF EXISTS public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb);
  ALTER FUNCTION public.mp_generation_complete_private_base(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb) RENAME TO mp_generation_complete_private;
 END IF;
 IF to_regprocedure('public.mp_admin_release_generation_budget_base(uuid)') IS NOT NULL THEN
  DROP FUNCTION IF EXISTS public.mp_admin_release_generation_budget(uuid);
  ALTER FUNCTION public.mp_admin_release_generation_budget_base(uuid) RENAME TO mp_admin_release_generation_budget;
 END IF;
 DROP TABLE IF EXISTS public.mp_generation_lineage_edges;
 DROP FUNCTION IF EXISTS public.mp_generation_authorization_window_freeze();
 DROP FUNCTION IF EXISTS public.mp_generation_digest_excluded_direct(text);
 DROP FUNCTION IF EXISTS public.mp_generation_freeze_long_authorizations();
 DROP FUNCTION IF EXISTS public.mp_generation_lineage_ancestry(text[]);
 DROP FUNCTION IF EXISTS public.mp_generation_lineage_edges_immutable();
 DROP FUNCTION IF EXISTS public.mp_generation_record_lineage(text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_require_stopper();

CREATE OR REPLACE FUNCTION public.mp_generation_authorize(
 p_oems text[],p_max_jobs integer,p_max_job_cents integer,p_max_total_cents bigint,p_expires timestamptz,p_reason text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; v uuid;
BEGIN
 PERFORM public.mp_generation_require_running();
 v_owner:=public.mp_generation_require_owner();
 IF p_expires IS NULL OR p_expires<=clock_timestamp() OR p_expires>clock_timestamp()+interval '30 days' THEN
  RAISE EXCEPTION 'authorization expiry must be within 30 days' USING ERRCODE='22023';
 END IF;
 IF p_max_job_cents>(SELECT platform_job_cap_cents FROM public.mp_generation_control WHERE singleton) THEN
  RAISE EXCEPTION 'per-job limit exceeds the platform cap' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.mp_generation_authorizations(owner_id,oems,max_jobs,max_job_cents,max_total_cents,expires_at,reason)
  VALUES(v_owner,p_oems,p_max_jobs,p_max_job_cents,p_max_total_cents,p_expires,trim(p_reason)) RETURNING id INTO v;
 PERFORM public.mp_generation_audit(NULL,v,'authorize',v_owner::text,jsonb_build_object('oems',p_oems,'maxJobs',p_max_jobs,
  'maxJobCents',p_max_job_cents,'maxTotalCents',p_max_total_cents,'expiresAt',p_expires,'reason',trim(p_reason)));
 RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_complete(p_job uuid,p_lease uuid,p_result_sha text,p_actual_cents integer,p_receipt text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j public.mp_generation_jobs%ROWTYPE; over boolean;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 IF p_result_sha IS NULL OR p_result_sha !~ '^[a-f0-9]{64}$' OR p_actual_cents IS NULL OR p_actual_cents<0 OR p_receipt IS NULL OR length(p_receipt) NOT BETWEEN 1 AND 256 THEN
  RAISE EXCEPTION 'invalid completion' USING ERRCODE='22023';
 END IF;
 SELECT * INTO j FROM public.mp_generation_jobs WHERE id=p_job AND lease_token=p_lease AND state='dispatched' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 over:=p_actual_cents>j.reserved_cents;
 UPDATE public.mp_generation_authorizations SET reserved_cents=reserved_cents-j.reserved_cents,settled_cents=settled_cents+p_actual_cents,
  status=CASE WHEN over THEN 'frozen' ELSE status END,revision=revision+CASE WHEN over THEN 1 ELSE 0 END WHERE id=j.authorization_id;
 UPDATE public.mp_generation_budget SET reserved_cents=reserved_cents-j.reserved_cents,settled_cents=settled_cents+p_actual_cents,
  frozen=frozen OR over OR reserved_cents-j.reserved_cents+settled_cents+p_actual_cents>cap_cents WHERE period_start=j.period_start;
 UPDATE public.mp_generation_jobs SET state='succeeded',reserved_cents=0,actual_cents=p_actual_cents,result_sha=p_result_sha,receipt_ref=p_receipt,
  lease_token=NULL,lease_until=NULL WHERE id=p_job;
 PERFORM public.mp_generation_audit(j.id,j.authorization_id,CASE WHEN over THEN 'overage' ELSE 'succeed' END,j.worker_id,
  jsonb_build_object('resultSha',p_result_sha,'actualCents',p_actual_cents,'reservedCents',j.reserved_cents,'receipt',p_receipt));
 -- A generated result is a pending candidate only: review and approval stay separate.
 RETURN CASE WHEN over THEN 'succeeded-overage-frozen' ELSE 'succeeded' END;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_digest_excluded(p_sha text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_sha IS NULL OR EXISTS(SELECT 1 FROM public.mp_generation_excluded_digests d WHERE d.sha256=p_sha)
  OR EXISTS(SELECT 1 FROM public.mp_historical_artwork_digests h WHERE h.sha256=p_sha) $$;

CREATE OR REPLACE FUNCTION public.mp_generation_emergency_stop(p_reason text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid:=public.mp_generation_require_owner(); r bigint; n integer;
BEGIN
 IF p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 3 AND 256 THEN RAISE EXCEPTION 'stop reason required' USING ERRCODE='22023'; END IF;
 UPDATE public.mp_generation_control SET emergency_stop=true,stop_revision=stop_revision+1,stop_reason=trim(p_reason) WHERE singleton RETURNING stop_revision INTO r;
 UPDATE public.mp_generation_jobs SET state='queued',attempt=greatest(attempt-1,0),lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()
  WHERE state='leased';
 GET DIAGNOSTICS n=ROW_COUNT;
 PERFORM public.mp_generation_audit(NULL,NULL,'emergency-stop',v_owner::text,jsonb_build_object('reason',trim(p_reason),'revision',r,'requeued',n));
 RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_slot_identity(p_spec jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to('mp-generation-spec-v1|'||p_spec::text,'UTF8')),'hex') $$;

CREATE OR REPLACE FUNCTION public.mp_generation_spec_valid(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_typeof(p)='object'
  AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p) k)=ARRAY['backgroundVersion','compositionCode','configurationSha','destination','deviceProfile','height','manifestRevision','oem','width']
  AND p->>'oem' IN ('infiniti','nissan','hyundai','volkswagen')
  AND p->>'destination' IN ('inventory','marketpass')
  AND p->>'backgroundVersion' ~ '^[a-z0-9-]{1,64}$' AND p->>'compositionCode' ~ '^[A-Za-z0-9._-]{1,64}$'
  AND p->>'deviceProfile' ~ '^(inventory-oem-(classic|signature)-(3x2|4x3|square)|mp-ref02-(desktop|desktop-hidpi|tablet|mobile|ultrawide))$'
  AND (p->>'destination'='inventory')=(p->>'deviceProfile' LIKE 'inventory-%')
  AND p->>'configurationSha' ~ '^[a-f0-9]{64}$' AND p->>'manifestRevision' ~ '^[A-Za-z0-9._-]{1,64}$'
  AND jsonb_typeof(p->'width')='number' AND jsonb_typeof(p->'height')='number'
  AND (p->>'width') ~ '^[1-9][0-9]{0,4}$' AND (p->>'height') ~ '^[1-9][0-9]{0,4}$' $$;
 IF to_regprocedure('public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb)') IS NOT NULL THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb) FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON FUNCTION public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb) FROM %I',r); END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb) TO service_role'; END IF;
 END IF;
 IF to_regprocedure('public.mp_admin_release_generation_budget(uuid)') IS NOT NULL THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.mp_admin_release_generation_budget(uuid) FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON FUNCTION public.mp_admin_release_generation_budget(uuid) FROM %I',r); END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_release_generation_budget(uuid) TO authenticated'; END IF;
 END IF;
END
$rb$;
