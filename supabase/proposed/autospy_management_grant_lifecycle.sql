-- Owner-only, offline grant-lifecycle proposal. NOT a production migration.
-- Apply after autospy_accountability_authority.sql. No application grants,
-- release activation, automatic employee provisioning, or legacy-grant backfill.
-- Each command is intended to run in its own short database transaction.
BEGIN;

ALTER TABLE public.tenant_members ADD COLUMN IF NOT EXISTS
  autospy_authority_generation uuid NOT NULL DEFAULT pg_catalog.gen_random_uuid();
ALTER TABLE public.autospy_accountability_grants
  ADD COLUMN IF NOT EXISTS membership_generation uuid,
  ADD COLUMN IF NOT EXISTS membership_history_position bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lifecycle_revision bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lifecycle_command_id uuid;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
  WHERE conrelid='public.autospy_accountability_grants'::regclass
   AND conname='autospy_grant_lifecycle_shape') THEN
  ALTER TABLE public.autospy_accountability_grants ADD CONSTRAINT autospy_grant_lifecycle_shape CHECK (
   membership_history_position>=0 AND lifecycle_revision>=0 AND
   ((lifecycle_revision=0 AND membership_generation IS NULL AND lifecycle_command_id IS NULL)
    OR (lifecycle_revision>0 AND lifecycle_command_id IS NOT NULL)));
 END IF;
END $$;

-- No live-member foreign key: deletion/reinsertion must retain the invalidation
-- record. Sequence ordering, not wall-clock ordering, prevents restoration of a
-- previous grant after a duplicate membership is inserted and removed.
CREATE TABLE IF NOT EXISTS public.autospy_membership_generation_history (
 sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 member_id uuid NOT NULL,
 operation text NOT NULL CHECK(operation IN ('insert','update','delete')),
 before_tenant_id uuid,
 before_user_id uuid,
 after_tenant_id uuid,
 after_user_id uuid,
 before_membership jsonb,
 after_membership jsonb,
 actor_id uuid,
 database_actor text NOT NULL,
 reason text NOT NULL CHECK(length(reason)>0),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(occurred_at))
);
CREATE INDEX IF NOT EXISTS autospy_membership_history_before_principal
 ON public.autospy_membership_generation_history(before_tenant_id,before_user_id,sequence);
CREATE INDEX IF NOT EXISTS autospy_membership_history_after_principal
 ON public.autospy_membership_generation_history(after_tenant_id,after_user_id,sequence);

CREATE TABLE IF NOT EXISTS public.autospy_management_grant_history (
 command_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 user_id uuid NOT NULL,
 action text NOT NULL,
 revision bigint NOT NULL CHECK(revision>0),
 operation text NOT NULL CHECK(operation IN ('provision','revoke')),
 actor_id uuid NOT NULL,
 actor_member_id uuid NOT NULL,
 actor_membership_generation uuid NOT NULL,
 database_actor text NOT NULL,
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 1000),
 request jsonb NOT NULL CHECK(jsonb_typeof(request)='object'),
 prior_grant jsonb,
 result_grant jsonb NOT NULL CHECK(jsonb_typeof(result_grant)='object'),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(occurred_at)),
 UNIQUE(tenant_id,store_id,user_id,action,revision)
);

ALTER TABLE public.autospy_membership_generation_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_management_grant_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_membership_generation_history,public.autospy_management_grant_history,
 public.autospy_accountability_grants FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.autospy_membership_generation_history_sequence_seq
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.autospy_management_history_immutable_candidate()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'AutoSpy management history is append-only';
END $$;
DROP TRIGGER IF EXISTS autospy_membership_history_no_change ON public.autospy_membership_generation_history;
CREATE TRIGGER autospy_membership_history_no_change BEFORE UPDATE OR DELETE
 ON public.autospy_membership_generation_history FOR EACH ROW
 EXECUTE FUNCTION public.autospy_management_history_immutable_candidate();
DROP TRIGGER IF EXISTS autospy_membership_history_no_truncate ON public.autospy_membership_generation_history;
CREATE TRIGGER autospy_membership_history_no_truncate BEFORE TRUNCATE
 ON public.autospy_membership_generation_history FOR EACH STATEMENT
 EXECUTE FUNCTION public.autospy_management_history_immutable_candidate();
DROP TRIGGER IF EXISTS autospy_grant_history_no_change ON public.autospy_management_grant_history;
CREATE TRIGGER autospy_grant_history_no_change BEFORE UPDATE OR DELETE
 ON public.autospy_management_grant_history FOR EACH ROW
 EXECUTE FUNCTION public.autospy_management_history_immutable_candidate();
DROP TRIGGER IF EXISTS autospy_grant_history_no_truncate ON public.autospy_management_grant_history;
CREATE TRIGGER autospy_grant_history_no_truncate BEFORE TRUNCATE
 ON public.autospy_management_grant_history FOR EACH STATEMENT
 EXECUTE FUNCTION public.autospy_management_history_immutable_candidate();

-- Existing membership writers retain their own authorization checks. This
-- trigger adds invalidation and its audit in the SAME membership transaction.
-- A supplied generation is ignored on INSERT and cannot be restored on UPDATE.
CREATE OR REPLACE FUNCTION public.autospy_membership_generation_candidate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE v_before jsonb; v_after jsonb; v_reason text;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.id,NEW.tenant_id,NEW.user_id,NEW.role,NEW.accepted_at)
   IS NOT DISTINCT FROM ROW(OLD.id,OLD.tenant_id,OLD.user_id,OLD.role,OLD.accepted_at) THEN
   NEW.autospy_authority_generation:=OLD.autospy_authority_generation;
   RETURN NEW;
  END IF;
 END IF;
 IF TG_OP<>'INSERT' THEN
  v_before:=jsonb_build_object('id',OLD.id,'tenantId',OLD.tenant_id,'userId',OLD.user_id,
   'role',OLD.role,'acceptedAt',OLD.accepted_at,'generation',OLD.autospy_authority_generation);
 END IF;
 IF TG_OP<>'DELETE' THEN
  NEW.autospy_authority_generation:=gen_random_uuid();
  v_after:=jsonb_build_object('id',NEW.id,'tenantId',NEW.tenant_id,'userId',NEW.user_id,
   'role',NEW.role,'acceptedAt',NEW.accepted_at,'generation',NEW.autospy_authority_generation);
 END IF;
 v_reason:=CASE TG_OP WHEN 'INSERT' THEN 'membership created'
  WHEN 'DELETE' THEN 'membership deleted' ELSE 'membership authority fields changed' END;
 INSERT INTO public.autospy_membership_generation_history(
  member_id,operation,before_tenant_id,before_user_id,after_tenant_id,after_user_id,
  before_membership,after_membership,actor_id,database_actor,reason)
 VALUES(CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END,lower(TG_OP),
  CASE WHEN TG_OP<>'INSERT' THEN OLD.tenant_id END,CASE WHEN TG_OP<>'INSERT' THEN OLD.user_id END,
  CASE WHEN TG_OP<>'DELETE' THEN NEW.tenant_id END,CASE WHEN TG_OP<>'DELETE' THEN NEW.user_id END,
  v_before,v_after,auth.uid(),session_user::text,v_reason);
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS autospy_membership_generation ON public.tenant_members;
CREATE TRIGGER autospy_membership_generation BEFORE INSERT OR UPDATE OR DELETE ON public.tenant_members
 FOR EACH ROW EXECUTE FUNCTION public.autospy_membership_generation_candidate();

CREATE OR REPLACE FUNCTION public.autospy_management_action_role_candidate(p_action text,p_role text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT COALESCE(CASE
  WHEN p_action IN ('read_management','approve','reject','assign','cancel')
   THEN p_role IN ('owner','admin','general_manager','gsm','manager','sales_manager')
  WHEN p_action='report_implementation'
   THEN p_role IN ('inventory_manager','sales_manager','gsm','manager')
  WHEN p_action IN ('submit','read_assigned')
   THEN p_role IN ('owner','admin','general_manager','gsm','manager','sales_manager','inventory_manager','salesperson')
  ELSE false END,false)
$$;

-- Even an accidental direct grant-table write cannot replay a historical
-- enabled row: the immutable command must extend the exact prior projection.
-- Unbound legacy INSERTs remain representable, but can never authorize a read.
CREATE OR REPLACE FUNCTION public.autospy_management_grant_projection_candidate()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE v_event public.autospy_management_grant_history%ROWTYPE;
BEGIN
 IF TG_OP IN ('DELETE','TRUNCATE') THEN RAISE EXCEPTION 'AutoSpy grants require recorded revocation'; END IF;
 IF TG_OP='INSERT' AND NEW.lifecycle_revision=0 AND NEW.lifecycle_command_id IS NULL
  AND NEW.membership_generation IS NULL AND NEW.membership_history_position=0 THEN RETURN NEW; END IF;
 SELECT * INTO v_event FROM public.autospy_management_grant_history WHERE command_id=NEW.lifecycle_command_id;
 IF NOT FOUND OR v_event.result_grant IS DISTINCT FROM to_jsonb(NEW)
  OR ROW(v_event.tenant_id,v_event.store_id,v_event.user_id,v_event.action,v_event.revision)
   IS DISTINCT FROM ROW(NEW.tenant_id,NEW.store_id,NEW.user_id,NEW.action,NEW.lifecycle_revision)
  OR (TG_OP='INSERT' AND (v_event.prior_grant IS NOT NULL OR NEW.lifecycle_revision<>1))
  OR (TG_OP='UPDATE' AND (v_event.prior_grant IS DISTINCT FROM to_jsonb(OLD)
    OR NEW.lifecycle_revision<>OLD.lifecycle_revision+1
    OR ROW(NEW.tenant_id,NEW.store_id,NEW.user_id,NEW.action)
      IS DISTINCT FROM ROW(OLD.tenant_id,OLD.store_id,OLD.user_id,OLD.action)))
  OR (v_event.operation='provision' AND (NOT NEW.enabled OR NEW.membership_generation IS NULL))
  OR (v_event.operation='revoke' AND NEW.enabled) THEN
  RAISE EXCEPTION 'AutoSpy grant projection requires matching immutable history';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS autospy_grant_projection ON public.autospy_accountability_grants;
CREATE TRIGGER autospy_grant_projection BEFORE INSERT OR UPDATE OR DELETE ON public.autospy_accountability_grants
 FOR EACH ROW EXECUTE FUNCTION public.autospy_management_grant_projection_candidate();
DROP TRIGGER IF EXISTS autospy_grant_projection_no_truncate ON public.autospy_accountability_grants;
CREATE TRIGGER autospy_grant_projection_no_truncate BEFORE TRUNCATE ON public.autospy_accountability_grants
 FOR EACH STATEMENT EXECUTE FUNCTION public.autospy_management_grant_projection_candidate();

-- This private helper is an additional ceiling for DB-owner commands, not an
-- application permission. The actor is always auth.uid(), never a body field.
CREATE OR REPLACE FUNCTION public.autospy_management_actor_candidate(p_tenant uuid)
RETURNS public.tenant_members LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE v_actor public.tenant_members%ROWTYPE; v_user uuid:=auth.uid();
BEGIN
 SELECT * INTO v_actor FROM public.tenant_members WHERE tenant_id=p_tenant AND user_id=v_user;
 IF v_user IS NULL OR NOT FOUND
  OR (SELECT count(*) FROM public.tenant_members WHERE tenant_id=p_tenant AND user_id=v_user)<>1
  OR v_actor.accepted_at IS NULL OR NOT isfinite(v_actor.accepted_at)
  OR v_actor.accepted_at>clock_timestamp()
  OR v_actor.role IS NULL OR lower(trim(v_actor.role)) NOT IN ('owner','admin','general_manager') THEN
  RAISE EXCEPTION 'AutoSpy management actor is not a unique accepted tenant administrator';
 END IF;
 RETURN v_actor;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_management_grant_provision_candidate(
 p_tenant uuid,p_store uuid,p_oem text,p_member uuid,p_action text,p_expires timestamptz,
 p_expected_revision bigint,p_command uuid,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE
 v_actor public.tenant_members%ROWTYPE; v_member public.tenant_members%ROWTYPE;
 v_store public.dealer_stores%ROWTYPE; v_entitlement public.autospy_entitlements%ROWTYPE;
 v_previous public.autospy_accountability_grants%ROWTYPE; v_next public.autospy_accountability_grants%ROWTYPE;
 v_event public.autospy_management_grant_history%ROWTYPE; v_exists boolean; v_request jsonb; v_stamp timestamptz;
BEGIN
 IF p_tenant IS NULL OR p_store IS NULL OR p_member IS NULL OR p_command IS NULL
  OR p_oem IS NULL OR p_oem<>upper(trim(p_oem)) OR length(p_oem) NOT BETWEEN 2 AND 40
  OR p_action IS NULL OR p_action NOT IN ('submit','read_assigned','read_management','approve','reject','assign','cancel','report_implementation')
  OR p_expires IS NULL OR NOT isfinite(p_expires) OR p_expected_revision IS NULL OR p_expected_revision<0
  OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 3 AND 1000 THEN
  RAISE EXCEPTION 'AutoSpy grant provision has invalid inputs';
 END IF;
 -- SHARE excludes member UPDATE/DELETE and duplicate INSERT phantoms until
 -- commit. These rare owner commands deliberately trade throughput for an
 -- auditable grant snapshot; they perform no network or provider work.
 LOCK TABLE public.tenant_members IN SHARE MODE;
 LOCK TABLE public.autospy_release_controls IN SHARE MODE;
 v_actor:=public.autospy_management_actor_candidate(p_tenant);
 v_request:=jsonb_build_object('tenant',p_tenant,'store',p_store,'oem',p_oem,'member',p_member,
  'action',p_action,'expires',p_expires,'expectedRevision',p_expected_revision,'reason',trim(p_reason));
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy:grant-command:'||p_command::text,0));
 SELECT * INTO v_event FROM public.autospy_management_grant_history WHERE command_id=p_command;
 IF FOUND THEN
  IF v_event.operation<>'provision' OR v_event.actor_id<>v_actor.user_id OR v_event.request IS DISTINCT FROM v_request THEN
   RAISE EXCEPTION 'AutoSpy grant command id conflicts with its recorded request';
  END IF;
  RETURN jsonb_build_object('commandId',p_command,'recordedRevision',v_event.revision,'recordedOperation',v_event.operation,'replayed',true);
 END IF;
 SELECT * INTO v_member FROM public.tenant_members WHERE id=p_member AND tenant_id=p_tenant;
 IF NOT FOUND OR v_member.user_id IS NULL OR v_member.accepted_at IS NULL OR NOT isfinite(v_member.accepted_at)
  OR v_member.accepted_at>clock_timestamp()
  OR (SELECT count(*) FROM public.tenant_members WHERE tenant_id=p_tenant AND user_id=v_member.user_id)<>1
  OR NOT public.autospy_management_action_role_candidate(p_action,lower(trim(v_member.role))) THEN
  RAISE EXCEPTION 'AutoSpy grant target is not a unique accepted eligible member';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy:grant-scope:'||p_tenant::text||':'||p_store::text||':'||v_member.user_id::text||':'||p_action,0));
 SELECT * INTO v_store FROM public.dealer_stores WHERE id=p_store AND tenant_id=p_tenant FOR SHARE;
 IF NOT FOUND OR v_store.status IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'AutoSpy grant requires an active physical store'; END IF;
 SELECT * INTO v_entitlement FROM public.autospy_entitlements
  WHERE tenant_id=p_tenant AND rooftop_id=p_store::text AND oem=p_oem FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AutoSpy grant requires current paid access, release and expiry'; END IF;
 SELECT * INTO v_previous FROM public.autospy_accountability_grants
  WHERE tenant_id=p_tenant AND store_id=p_store AND user_id=v_member.user_id AND action=p_action FOR UPDATE;
 v_exists:=FOUND;
 -- A separate owner transaction can hold the grant row without taking this
 -- command's advisory lock. Check time only after that final wait completes.
 v_stamp:=clock_timestamp();
 IF v_entitlement.paid_through IS NULL OR v_entitlement.paid_through<=v_stamp
  OR NOT (v_entitlement.status='active' OR (v_entitlement.status='canceled' AND v_entitlement.cancel_at_period_end))
  OR NOT EXISTS(SELECT 1 FROM public.autospy_release_controls WHERE scope='global' AND enabled)
  OR EXISTS(SELECT 1 FROM public.autospy_release_controls WHERE scope='tenant:'||p_tenant::text AND NOT enabled)
  OR p_expires<=v_stamp THEN RAISE EXCEPTION 'AutoSpy grant requires current paid access, release and expiry'; END IF;
 IF COALESCE(v_previous.lifecycle_revision,0)<>p_expected_revision THEN
  RAISE EXCEPTION 'AutoSpy grant revision is stale';
 END IF;
 v_next.tenant_id:=p_tenant; v_next.store_id:=p_store; v_next.member_id:=v_member.id; v_next.user_id:=v_member.user_id;
 v_next.member_accepted_at:=v_member.accepted_at; v_next.member_role:=lower(trim(v_member.role)); v_next.action:=p_action;
 v_next.enabled:=true; v_next.granted_by:=v_actor.user_id; v_next.granted_at:=v_stamp; v_next.expires_at:=p_expires;
 v_next.membership_generation:=v_member.autospy_authority_generation;
 SELECT COALESCE(max(sequence),0) INTO v_next.membership_history_position FROM public.autospy_membership_generation_history;
 v_next.lifecycle_revision:=p_expected_revision+1; v_next.lifecycle_command_id:=p_command;
 INSERT INTO public.autospy_management_grant_history(command_id,tenant_id,store_id,user_id,action,revision,operation,
  actor_id,actor_member_id,actor_membership_generation,database_actor,reason,request,prior_grant,result_grant)
 VALUES(p_command,p_tenant,p_store,v_member.user_id,p_action,v_next.lifecycle_revision,'provision',
  v_actor.user_id,v_actor.id,v_actor.autospy_authority_generation,session_user::text,trim(p_reason),v_request,
  CASE WHEN v_exists THEN to_jsonb(v_previous) END,to_jsonb(v_next));
 IF v_exists THEN
  UPDATE public.autospy_accountability_grants SET
   member_id=v_next.member_id,member_accepted_at=v_next.member_accepted_at,member_role=v_next.member_role,
   enabled=v_next.enabled,granted_by=v_next.granted_by,granted_at=v_next.granted_at,expires_at=v_next.expires_at,
   membership_generation=v_next.membership_generation,membership_history_position=v_next.membership_history_position,
   lifecycle_revision=v_next.lifecycle_revision,lifecycle_command_id=v_next.lifecycle_command_id
  WHERE tenant_id=p_tenant AND store_id=p_store AND user_id=v_member.user_id AND action=p_action;
 ELSE
  INSERT INTO public.autospy_accountability_grants SELECT (v_next).*;
 END IF;
 RETURN jsonb_build_object('commandId',p_command,'recordedRevision',v_next.lifecycle_revision,'recordedOperation','provision','replayed',false);
END $$;

-- Revocation needs the actor and canonical tenant/store binding, but never a
-- live paid period, enabled release, active target or surviving membership.
CREATE OR REPLACE FUNCTION public.autospy_management_grant_revoke_candidate(
 p_tenant uuid,p_store uuid,p_user uuid,p_action text,p_expected_revision bigint,p_command uuid,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE v_actor public.tenant_members%ROWTYPE; v_previous public.autospy_accountability_grants%ROWTYPE;
 v_next public.autospy_accountability_grants%ROWTYPE; v_event public.autospy_management_grant_history%ROWTYPE; v_request jsonb;
BEGIN
 IF p_tenant IS NULL OR p_store IS NULL OR p_user IS NULL OR p_command IS NULL
  OR p_action IS NULL OR p_action NOT IN ('submit','read_assigned','read_management','approve','reject','assign','cancel','report_implementation')
  OR p_expected_revision IS NULL OR p_expected_revision<0 OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 3 AND 1000 THEN
  RAISE EXCEPTION 'AutoSpy grant revocation has invalid inputs';
 END IF;
 LOCK TABLE public.tenant_members IN SHARE MODE;
 v_actor:=public.autospy_management_actor_candidate(p_tenant);
 v_request:=jsonb_build_object('tenant',p_tenant,'store',p_store,'user',p_user,'action',p_action,
  'expectedRevision',p_expected_revision,'reason',trim(p_reason));
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy:grant-command:'||p_command::text,0));
 SELECT * INTO v_event FROM public.autospy_management_grant_history WHERE command_id=p_command;
 IF FOUND THEN
  IF v_event.operation<>'revoke' OR v_event.actor_id<>v_actor.user_id OR v_event.request IS DISTINCT FROM v_request THEN
   RAISE EXCEPTION 'AutoSpy grant command id conflicts with its recorded request';
  END IF;
  RETURN jsonb_build_object('commandId',p_command,'recordedRevision',v_event.revision,'recordedOperation',v_event.operation,'replayed',true);
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy:grant-scope:'||p_tenant::text||':'||p_store::text||':'||p_user::text||':'||p_action,0));
 PERFORM 1 FROM public.dealer_stores WHERE id=p_store AND tenant_id=p_tenant FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AutoSpy grant revocation has a foreign physical store'; END IF;
 SELECT * INTO v_previous FROM public.autospy_accountability_grants
  WHERE tenant_id=p_tenant AND store_id=p_store AND user_id=p_user AND action=p_action FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AutoSpy grant is missing'; END IF;
 IF v_previous.lifecycle_revision<>p_expected_revision THEN RAISE EXCEPTION 'AutoSpy grant revision is stale'; END IF;
 v_next:=v_previous; v_next.enabled:=false; v_next.lifecycle_revision:=p_expected_revision+1; v_next.lifecycle_command_id:=p_command;
 INSERT INTO public.autospy_management_grant_history(command_id,tenant_id,store_id,user_id,action,revision,operation,
  actor_id,actor_member_id,actor_membership_generation,database_actor,reason,request,prior_grant,result_grant)
 VALUES(p_command,p_tenant,p_store,p_user,p_action,v_next.lifecycle_revision,'revoke',v_actor.user_id,v_actor.id,
  v_actor.autospy_authority_generation,session_user::text,trim(p_reason),v_request,to_jsonb(v_previous),to_jsonb(v_next));
 UPDATE public.autospy_accountability_grants SET enabled=false,lifecycle_revision=v_next.lifecycle_revision,lifecycle_command_id=p_command
  WHERE tenant_id=p_tenant AND store_id=p_store AND user_id=p_user AND action=p_action;
 RETURN jsonb_build_object('commandId',p_command,'recordedRevision',v_next.lifecycle_revision,'recordedOperation','revoke','replayed',false);
END $$;

-- Replacement keeps all original tenant, physical-rooftop, paid OEM, role and
-- release ceilings. Legacy unbound grants fail closed until an explicit command.
CREATE OR REPLACE FUNCTION public.autospy_accountability_authorized_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_action text
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
 SELECT COALESCE(
  p_user IS NOT NULL AND p_tenant IS NOT NULL AND p_store IS NOT NULL
  AND p_oem IS NOT NULL AND p_oem=upper(trim(p_oem)) AND length(p_oem) BETWEEN 2 AND 40
  AND p_action IN ('submit','read_assigned','read_management','approve','reject','assign','cancel','report_implementation')
  AND EXISTS (
   SELECT 1 FROM public.autospy_accountability_grants g
   JOIN public.tenant_members m ON m.id=g.member_id AND m.tenant_id=g.tenant_id AND m.user_id=g.user_id
    AND m.accepted_at=g.member_accepted_at AND lower(trim(m.role))=g.member_role
    AND m.autospy_authority_generation=g.membership_generation
   JOIN public.autospy_management_grant_history h ON h.command_id=g.lifecycle_command_id
    AND h.operation='provision' AND h.revision=g.lifecycle_revision AND h.result_grant=to_jsonb(g)
    AND h.tenant_id=g.tenant_id AND h.store_id=g.store_id AND h.user_id=g.user_id AND h.action=g.action
   JOIN public.dealer_stores s ON s.id=g.store_id AND s.tenant_id=g.tenant_id AND s.status='active'
   JOIN public.autospy_entitlements e ON e.tenant_id=g.tenant_id AND e.rooftop_id=g.store_id::text AND e.oem=p_oem
   WHERE g.tenant_id=p_tenant AND g.store_id=p_store AND g.user_id=p_user AND g.action=p_action AND g.enabled
    AND g.lifecycle_revision>0 AND g.membership_generation IS NOT NULL
    AND m.accepted_at<=statement_timestamp() AND g.granted_at<=statement_timestamp() AND g.expires_at>statement_timestamp()
    AND (SELECT count(*) FROM public.tenant_members x WHERE x.tenant_id=p_tenant AND x.user_id=p_user)=1
    AND NOT EXISTS(SELECT 1 FROM public.autospy_membership_generation_history x
     WHERE x.sequence>g.membership_history_position AND
      ((x.before_tenant_id=p_tenant AND x.before_user_id=p_user) OR (x.after_tenant_id=p_tenant AND x.after_user_id=p_user)))
    AND e.paid_through>statement_timestamp() AND (e.status='active' OR (e.status='canceled' AND e.cancel_at_period_end))
    AND public.autospy_management_action_role_candidate(p_action,g.member_role)
  )
  AND EXISTS(SELECT 1 FROM public.autospy_release_controls c WHERE c.scope='global' AND c.enabled)
  AND NOT EXISTS(SELECT 1 FROM public.autospy_release_controls c WHERE c.scope='tenant:'||p_tenant::text AND NOT c.enabled)
 ,false)
$$;

REVOKE ALL ON FUNCTION public.autospy_management_history_immutable_candidate(),
 public.autospy_membership_generation_candidate(),public.autospy_management_action_role_candidate(text,text),
 public.autospy_management_grant_projection_candidate(),public.autospy_management_actor_candidate(uuid),
 public.autospy_management_grant_provision_candidate(uuid,uuid,text,uuid,text,timestamptz,bigint,uuid,text),
 public.autospy_management_grant_revoke_candidate(uuid,uuid,uuid,text,bigint,uuid,text),
 public.autospy_accountability_authorized_candidate(uuid,uuid,uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON public.autospy_membership_generation_history,public.autospy_management_grant_history,public.autospy_accountability_grants FROM sandbox_exec';
  EXECUTE 'REVOKE ALL ON SEQUENCE public.autospy_membership_generation_history_sequence_seq FROM sandbox_exec';
  EXECUTE 'REVOKE ALL ON FUNCTION public.autospy_management_history_immutable_candidate(),public.autospy_membership_generation_candidate(),public.autospy_management_action_role_candidate(text,text),public.autospy_management_grant_projection_candidate(),public.autospy_management_actor_candidate(uuid),public.autospy_management_grant_provision_candidate(uuid,uuid,text,uuid,text,timestamptz,bigint,uuid,text),public.autospy_management_grant_revoke_candidate(uuid,uuid,uuid,text,bigint,uuid,text),public.autospy_accountability_authorized_candidate(uuid,uuid,uuid,text,text) FROM sandbox_exec';
 END IF;
END $$;
COMMIT;
