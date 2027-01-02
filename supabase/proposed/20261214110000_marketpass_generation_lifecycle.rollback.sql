-- PROPOSED rollback for 20261214110000_marketpass_generation_lifecycle.sql (supabase/migrations/20261214110000_marketpass_generation_lifecycle.sql).
-- Kept in supabase/proposed so that no tool applies it automatically. Apply by hand, only after the rollbacks of every later
-- migration. The whole file is one DO statement, so it runs in one transaction: a refusal or an error changes nothing.
-- Running it again, or on a database where the migration before it is absent, does nothing.
-- Rule:
--   refuses while a later migration is applied, and once any row is recorded in mp_generation_calibrations,
--   mp_generation_configuration_evidence, mp_generation_excluded_digests, mp_generation_oem_catalogs,
--   mp_generation_oem_facades, mp_generation_outputs, mp_generation_reviewers, mp_generation_slots, and once
--   mp_generation_native_profiles or mp_generation_composition_matrix differs from what the migration seeded, and
--   once mp_generation_control holds a value in a column the migration added, and once mp_generation_jobs holds a
--   value in a column the migration added.
-- Restores the previous definitions, copied from:
--   supabase/migrations/20261214100000_marketpass_generation_jobs_disabled.sql
--     mp_generation_authorize, mp_generation_claim, mp_generation_enqueue, mp_generation_mark_dispatched
DO $rb$
DECLARE found boolean; r text; t text;
BEGIN
 IF NOT (to_regclass('public.mp_generation_control') IS NOT NULL) THEN RAISE NOTICE 'nothing to roll back'; RETURN; END IF;
 IF EXISTS(SELECT 1 FROM pg_shdepend d JOIN pg_roles g ON g.oid=d.refobjid WHERE d.refclassid='pg_authid'::regclass AND g.rolname='mp_native_delivery_runtime' AND d.dbid=(SELECT oid FROM pg_database WHERE datname=current_database())) THEN RAISE EXCEPTION 'roll back 20270102110000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_native_delivery_as_of()') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101120000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_artwork_configuration_documents') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101110000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_photo_design_subject_guard()') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261217110000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_lineage_edges') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261217100000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_reviewer_grants') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261216270000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_qc_control_versions') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261216260000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_charge_settlements') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215250000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_plate_provenance') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215240000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_destination_activations') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215230000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_platform_owner_designations') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215225000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_photographic_design_revisions') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215220000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_admin_generation_projection(text)') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215210000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_camera_design_targets') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215200000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_provider_requests') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215185000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_library_assets') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215180000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_customer_room_settings') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215100000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_calibrations') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_calibrations IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_calibrations)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_calibrations; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_configuration_evidence') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_configuration_evidence IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_configuration_evidence)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_configuration_evidence; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_excluded_digests') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_excluded_digests IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_excluded_digests)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_excluded_digests; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_oem_catalogs') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_oem_catalogs IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_oem_catalogs)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_oem_catalogs; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_oem_facades') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_oem_facades IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_oem_facades)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_oem_facades; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_outputs') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_outputs IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_outputs)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_outputs; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_reviewers') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_reviewers IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_reviewers)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_reviewers; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_slots') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_slots IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_slots)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_slots; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_native_profiles') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_native_profiles IN ACCESS EXCLUSIVE MODE;
  EXECUTE $q$SELECT count(*)=11 AND md5(string_agg(x,'|' ORDER BY x))='efe7dff11e24401b7d1f4c37cb6c72bc' FROM (SELECT (SELECT jsonb_object_agg(key,value) FROM jsonb_each(to_jsonb(s)) WHERE key !~ '_at$')::text AS x FROM public.mp_generation_native_profiles s) q$q$ INTO found;
  IF found IS NOT TRUE THEN RAISE EXCEPTION 'mp_generation_native_profiles no longer holds the seeded rows; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_composition_matrix') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_composition_matrix IN ACCESS EXCLUSIVE MODE;
  EXECUTE $q$SELECT count(*)=36 AND md5(string_agg(x,'|' ORDER BY x))='d2e310905e3e3c696c06a703b65b6b57' FROM (SELECT (SELECT jsonb_object_agg(key,value) FROM jsonb_each(to_jsonb(s)) WHERE key !~ '_at$')::text AS x FROM public.mp_generation_composition_matrix s) q$q$ INTO found;
  IF found IS NOT TRUE THEN RAISE EXCEPTION 'mp_generation_composition_matrix no longer holds the seeded rows; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.mp_generation_control') AND attname='emergency_stop' AND NOT attisdropped) THEN
  LOCK TABLE public.mp_generation_control IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_control WHERE emergency_stop OR stop_revision<>0 OR stop_reason IS NOT NULL OR exclusions_imported)' INTO found;
  IF found THEN RAISE EXCEPTION 'recorded values exist in new columns of mp_generation_control; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.mp_generation_jobs') AND attname='slot_identity' AND NOT attisdropped) THEN
  LOCK TABLE public.mp_generation_jobs IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_jobs WHERE slot_identity IS NOT NULL OR replaces_output IS NOT NULL)' INTO found;
  IF found THEN RAISE EXCEPTION 'recorded values exist in new columns of mp_generation_jobs; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;

 DROP FUNCTION IF EXISTS public.mp_generation_slot_for(jsonb);
 ALTER TABLE IF EXISTS public.mp_generation_control DROP COLUMN IF EXISTS emergency_stop, DROP COLUMN IF EXISTS exclusion_manifest_sha, DROP COLUMN IF EXISTS exclusion_record_count, DROP COLUMN IF EXISTS exclusion_set_sha, DROP COLUMN IF EXISTS exclusions_imported, DROP COLUMN IF EXISTS stop_reason, DROP COLUMN IF EXISTS stop_revision;
 ALTER TABLE IF EXISTS public.mp_generation_jobs DROP COLUMN IF EXISTS replaces_output, DROP COLUMN IF EXISTS slot_identity;
 DROP TABLE IF EXISTS public.mp_generation_calibrations,
   public.mp_generation_composition_matrix,
   public.mp_generation_configuration_evidence,
   public.mp_generation_excluded_digests,
   public.mp_generation_native_profiles,
   public.mp_generation_oem_catalogs,
   public.mp_generation_oem_facades,
   public.mp_generation_outputs,
   public.mp_generation_reviewers,
   public.mp_generation_slots;
 DROP FUNCTION IF EXISTS public.mp_generation_approve_calibration(text);
 DROP FUNCTION IF EXISTS public.mp_generation_approve_slot(uuid);
 DROP FUNCTION IF EXISTS public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb);
 DROP FUNCTION IF EXISTS public.mp_generation_digest_excluded(text);
 DROP FUNCTION IF EXISTS public.mp_generation_emergency_release(bigint,text);
 DROP FUNCTION IF EXISTS public.mp_generation_emergency_stop(text);
 DROP FUNCTION IF EXISTS public.mp_generation_enqueue_core(uuid,uuid,text,jsonb,text,uuid);
 DROP FUNCTION IF EXISTS public.mp_generation_enqueue_replacement(uuid,text,uuid,text);
 DROP FUNCTION IF EXISTS public.mp_generation_exclude_digests(text[],text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_import_exclusions(text,text[]);
 DROP FUNCTION IF EXISTS public.mp_generation_job_lineage(uuid,uuid);
 DROP FUNCTION IF EXISTS public.mp_generation_missing_slots(text,text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_missing_slots_core(text,text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_missing_slots_service(text,text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_pin_catalog(text,integer,text,text,text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_reconcile_storage(jsonb);
 DROP FUNCTION IF EXISTS public.mp_generation_record_calibration(text,text,numeric,numeric,numeric,numeric,text);
 DROP FUNCTION IF EXISTS public.mp_generation_record_oem_facade(text,text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_register_configuration(text,text,integer,text,text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_register_slot(text,text,text,text,text,integer,integer,text,text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_require_reviewer();
 DROP FUNCTION IF EXISTS public.mp_generation_require_running();
 DROP FUNCTION IF EXISTS public.mp_generation_required_lineage(jsonb);
 DROP FUNCTION IF EXISTS public.mp_generation_retire(uuid,text);
 DROP FUNCTION IF EXISTS public.mp_generation_review(uuid,text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_revoke_catalog(text,integer,text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_slot_identity(jsonb);
 DROP FUNCTION IF EXISTS public.mp_generation_spec_admissible(jsonb);
 DROP FUNCTION IF EXISTS public.mp_generation_withdraw_slot(uuid,text);

CREATE OR REPLACE FUNCTION public.mp_generation_authorize(
 p_oems text[],p_max_jobs integer,p_max_job_cents integer,p_max_total_cents bigint,p_expires timestamptz,p_reason text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; v uuid;
BEGIN
 PERFORM public.mp_generation_require_enabled();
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

CREATE OR REPLACE FUNCTION public.mp_generation_claim(p_worker text,p_lease_seconds integer)
RETURNS TABLE(job_id uuid,lease_token uuid,dispatch_key text,reconcile boolean,attempt integer,spec jsonb,provider text,model text,reserved_cents integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE j public.mp_generation_jobs%ROWTYPE; c public.mp_generation_control%ROWTYPE; a public.mp_generation_authorizations%ROWTYPE; t uuid:=gen_random_uuid(); rec boolean;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 IF p_worker IS NULL OR p_worker !~ '^[A-Za-z0-9._-]{1,64}$' OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 5 AND 900 THEN
  RAISE EXCEPTION 'invalid lease request' USING ERRCODE='22023';
 END IF;
 SELECT * INTO c FROM public.mp_generation_control WHERE singleton;
 LOOP
  SELECT * INTO j FROM public.mp_generation_jobs x
   WHERE (x.state='queued' AND x.next_attempt_at<=clock_timestamp()) OR (x.state IN ('leased','dispatched') AND x.lease_until<=clock_timestamp())
   ORDER BY x.next_attempt_at,x.created_at FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  rec:=j.state='dispatched';
  SELECT * INTO a FROM public.mp_generation_authorizations WHERE id=j.authorization_id;
  IF NOT rec AND (a.status<>'active' OR a.expires_at<=clock_timestamp()) THEN
   PERFORM public.mp_generation_release(j.id,'cancelled','authorization no longer active');
   CONTINUE;
  END IF;
  IF NOT rec AND j.attempt>=c.max_attempts THEN
   PERFORM public.mp_generation_release(j.id,'failed','attempts exhausted');
   CONTINUE;
  END IF;
  UPDATE public.mp_generation_jobs SET state=CASE WHEN rec THEN 'dispatched' ELSE 'leased' END,
   attempt=CASE WHEN rec THEN public.mp_generation_jobs.attempt ELSE public.mp_generation_jobs.attempt+1 END,
   lease_token=t,lease_until=clock_timestamp()+make_interval(secs=>p_lease_seconds),worker_id=p_worker
   WHERE id=j.id RETURNING * INTO j;
  PERFORM public.mp_generation_audit(j.id,j.authorization_id,CASE WHEN rec THEN 'reconcile-lease' ELSE 'lease' END,p_worker,
   jsonb_build_object('attempt',j.attempt,'leaseUntil',j.lease_until));
  RETURN QUERY SELECT j.id,t,j.dispatch_key,rec,j.attempt,j.spec,j.provider,j.model,j.reserved_cents;
  RETURN;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_enqueue(p_authorization uuid,p_idempotency_key text,p_spec jsonb)
RETURNS TABLE(job_id uuid,outcome text,estimate_cents integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE v_owner uuid; a public.mp_generation_authorizations%ROWTYPE; e record; v_identity text; x public.mp_generation_jobs%ROWTYPE;
 v_period date:=date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date; b public.mp_generation_budget%ROWTYPE; v uuid;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 IF NOT public.mp_generation_spec_valid(p_spec) THEN RAISE EXCEPTION 'invalid generation spec' USING ERRCODE='22023'; END IF;
 IF p_idempotency_key IS NULL OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$' THEN RAISE EXCEPTION 'invalid idempotency key' USING ERRCODE='22023'; END IF;
 v_identity:=encode(sha256(convert_to('mp-generation-spec-v1|'||p_spec::text,'UTF8')),'hex');
 SELECT * INTO a FROM public.mp_generation_authorizations WHERE id=p_authorization FOR UPDATE;
 IF NOT FOUND OR a.owner_id<>v_owner THEN RAISE EXCEPTION 'authorization not found for this owner' USING ERRCODE='42501'; END IF;
 -- Idempotent replay first: the same key on the same authorization returns the same job.
 SELECT * INTO x FROM public.mp_generation_jobs WHERE authorization_id=p_authorization AND idempotency_key=p_idempotency_key;
 IF FOUND THEN
  IF x.identity_sha<>v_identity THEN RAISE EXCEPTION 'idempotency key reused with a different spec' USING ERRCODE='23505'; END IF;
  RETURN QUERY SELECT x.id,'replayed'::text,x.estimate_cents; RETURN;
 END IF;
 IF a.status<>'active' OR a.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'authorization is not active' USING ERRCODE='42501'; END IF;
 IF NOT (p_spec->>'oem')=ANY(a.oems) THEN RAISE EXCEPTION 'OEM outside the authorization' USING ERRCODE='42501'; END IF;
 -- Duplicate prevention: one job per exact slot spec, across all authorizations.
 SELECT * INTO x FROM public.mp_generation_jobs WHERE identity_sha=v_identity;
 IF FOUND THEN RETURN QUERY SELECT x.id,'duplicate'::text,x.estimate_cents; RETURN; END IF;
 SELECT * INTO e FROM public.mp_generation_estimate(p_spec);
 IF e.estimate_cents IS NULL THEN RAISE EXCEPTION 'no active price book' USING ERRCODE='55000'; END IF;
 IF e.estimate_cents>a.max_job_cents OR e.estimate_cents>(SELECT platform_job_cap_cents FROM public.mp_generation_control WHERE singleton) THEN
  RAISE EXCEPTION 'estimate exceeds the per-job limit' USING ERRCODE='54000';
 END IF;
 IF a.used_jobs+1>a.max_jobs OR a.reserved_cents+a.settled_cents+e.estimate_cents>a.max_total_cents THEN
  RAISE EXCEPTION 'authorization spending limit reached' USING ERRCODE='54000';
 END IF;
 SELECT * INTO b FROM public.mp_generation_budget WHERE period_start=v_period FOR UPDATE;
 IF NOT FOUND OR b.frozen OR b.reserved_cents+b.settled_cents+e.estimate_cents>b.cap_cents THEN
  RAISE EXCEPTION 'monthly generation budget unavailable' USING ERRCODE='54000';
 END IF;
 UPDATE public.mp_generation_authorizations SET used_jobs=used_jobs+1,reserved_cents=reserved_cents+e.estimate_cents WHERE id=a.id;
 UPDATE public.mp_generation_budget SET reserved_cents=reserved_cents+e.estimate_cents WHERE period_start=v_period;
 INSERT INTO public.mp_generation_jobs(authorization_id,idempotency_key,identity_sha,spec,oem,period_start,provider,model,price_revision,estimate_cents,reserved_cents)
  VALUES(a.id,p_idempotency_key,v_identity,p_spec,p_spec->>'oem',v_period,e.provider,e.model,e.price_revision,e.estimate_cents,e.estimate_cents)
  RETURNING id INTO v;
 PERFORM public.mp_generation_audit(v,a.id,'enqueue',v_owner::text,jsonb_build_object('identity',v_identity,'estimateCents',e.estimate_cents,'units',e.units,'priceRevision',e.price_revision));
 RETURN QUERY SELECT v,'queued'::text,e.estimate_cents;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_mark_dispatched(p_job uuid,p_lease uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j public.mp_generation_jobs%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 SELECT * INTO j FROM public.mp_generation_jobs WHERE id=p_job AND lease_token=p_lease AND state='leased' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- Re-check the owner authorization at the last moment before any spend.
 IF NOT EXISTS(SELECT 1 FROM public.mp_generation_authorizations a WHERE a.id=j.authorization_id AND a.status='active' AND a.expires_at>clock_timestamp()) THEN
  PERFORM public.mp_generation_release(p_job,'cancelled','authorization no longer active at dispatch');
  RETURN NULL;
 END IF;
 UPDATE public.mp_generation_jobs SET state='dispatched',dispatch_key=coalesce(dispatch_key,'mpg:'||id::text)
  WHERE id=p_job AND lease_token=p_lease AND state='leased' AND lease_until>clock_timestamp() RETURNING * INTO j;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM public.mp_generation_audit(j.id,j.authorization_id,'dispatch',j.worker_id,jsonb_build_object('dispatchKey',j.dispatch_key,'attempt',j.attempt,'provider',j.provider));
 RETURN j.dispatch_key;
END $$;
 IF to_regprocedure('public.mp_generation_complete(uuid,uuid,text,integer,text)') IS NOT NULL THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_complete(uuid,uuid,text,integer,text) FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON FUNCTION public.mp_generation_complete(uuid,uuid,text,integer,text) FROM %I',r); END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_generation_complete(uuid,uuid,text,integer,text) TO service_role'; END IF;
 END IF;
END
$rb$;
