-- PROPOSED rollback for 20261214100000_marketpass_generation_jobs_disabled.sql (supabase/migrations/20261214100000_marketpass_generation_jobs_disabled.sql).
-- Kept in supabase/proposed so that no tool applies it automatically. Apply by hand, only after the rollbacks of every later
-- migration. The whole file is one DO statement, so it runs in one transaction: a refusal or an error changes nothing.
-- Running it again, or on a database where the migration before it is absent, does nothing.
-- Rule:
--   refuses while a later migration is applied, and once any row is recorded in mp_generation_authorizations,
--   mp_generation_budget, mp_generation_events, mp_generation_jobs, mp_generation_owners, mp_generation_price_book,
--   and once mp_generation_control or mp_generation_chain_head differs from what the migration seeded.
DO $rb$
DECLARE found boolean; r text; t text;
BEGIN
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
 IF to_regclass('public.mp_generation_outputs') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261214110000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_authorizations') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_authorizations IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_authorizations)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_authorizations; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_budget') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_budget IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_budget)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_budget; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_events') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_events IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_events)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_events; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_jobs') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_jobs IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_jobs)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_jobs; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_owners') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_owners IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_owners)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_owners; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_price_book') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_price_book IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_price_book)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_price_book; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_control') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_control IN ACCESS EXCLUSIVE MODE;
  EXECUTE $q$SELECT count(*)=1 AND md5(string_agg(x,'|' ORDER BY x))='ad9fd59f58c6596bcf68e28e9ec964ce' FROM (SELECT (SELECT jsonb_object_agg(key,value) FROM jsonb_each(to_jsonb(s)) WHERE key !~ '_at$')::text AS x FROM public.mp_generation_control s) q$q$ INTO found;
  IF found IS NOT TRUE THEN RAISE EXCEPTION 'mp_generation_control no longer holds the seeded rows; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_chain_head') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_chain_head IN ACCESS EXCLUSIVE MODE;
  EXECUTE $q$SELECT count(*)=1 AND md5(string_agg(x,'|' ORDER BY x))='d615a3744858e3927a90805db3dbbe94' FROM (SELECT (SELECT jsonb_object_agg(key,value) FROM jsonb_each(to_jsonb(s)) WHERE key !~ '_at$')::text AS x FROM public.mp_generation_chain_head s) q$q$ INTO found;
  IF found IS NOT TRUE THEN RAISE EXCEPTION 'mp_generation_chain_head no longer holds the seeded rows; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;

 DROP TABLE IF EXISTS public.mp_generation_authorizations,
   public.mp_generation_budget,
   public.mp_generation_chain_head,
   public.mp_generation_control,
   public.mp_generation_events,
   public.mp_generation_jobs,
   public.mp_generation_owners,
   public.mp_generation_price_book;
 DROP FUNCTION IF EXISTS public.mp_generation_audit(uuid,uuid,text,text,jsonb);
 DROP FUNCTION IF EXISTS public.mp_generation_audit_verify();
 DROP FUNCTION IF EXISTS public.mp_generation_authorize(text[],integer,integer,bigint,timestamp with time zone,text);
 DROP FUNCTION IF EXISTS public.mp_generation_cancel(uuid,text);
 DROP FUNCTION IF EXISTS public.mp_generation_claim(text,integer);
 DROP FUNCTION IF EXISTS public.mp_generation_complete(uuid,uuid,text,integer,text);
 DROP FUNCTION IF EXISTS public.mp_generation_enqueue(uuid,text,jsonb);
 DROP FUNCTION IF EXISTS public.mp_generation_estimate(jsonb);
 DROP FUNCTION IF EXISTS public.mp_generation_event_hash(text,bigint,uuid,uuid,text,text,jsonb);
 DROP FUNCTION IF EXISTS public.mp_generation_fail(uuid,uuid,text,boolean);
 DROP FUNCTION IF EXISTS public.mp_generation_mark_dispatched(uuid,uuid);
 DROP FUNCTION IF EXISTS public.mp_generation_reject_mutation();
 DROP FUNCTION IF EXISTS public.mp_generation_release(uuid,text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_require_enabled();
 DROP FUNCTION IF EXISTS public.mp_generation_require_owner();
 DROP FUNCTION IF EXISTS public.mp_generation_revoke(uuid,bigint,text);
 DROP FUNCTION IF EXISTS public.mp_generation_spec_valid(jsonb);
END
$rb$;
