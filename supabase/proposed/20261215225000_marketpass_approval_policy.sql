-- PROPOSED ONLY: scratch certification, never a hosted migration until Ken
-- authorizes it. Applies after 20261215220000_marketpass_photographic_design_authority
-- and before 20261215230000 / 20261215240000, which use it.
--
-- Approval policy for business decisions (destination activation, background
-- plate production). Technical certification is not a business decision and is
-- never covered by it: certification always needs a certifier other than the
-- author (mp_require_certifier plus the author checks in each certify call).
--
--  * single-owner: the designated platform owner, and only that account,
--    authorizes business decisions alone. Each authorization is an explicit,
--    recorded owner action; no other Super Admin can approve anything.
--  * two-admin: every business decision needs a requester and a different
--    Super Admin (the enterprise option).
--  * With no designated owner the policy is two-admin, whatever is recorded.
--  * The owner is designated out of band (service role or database owner),
--    never by an RPC a signed-in user can call. Designations and policy
--    changes are append-only. Tightening to two-admin is the owner's alone;
--    loosening back to single-owner needs a second Super Admin.
BEGIN;

CREATE TABLE IF NOT EXISTS public.mp_platform_owner_designations (
 id bigserial PRIMARY KEY,
 user_id uuid NOT NULL,
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 256),
 designated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 designated_by text NOT NULL DEFAULT current_user
);
CREATE TABLE IF NOT EXISTS public.mp_approval_policy_changes (
 id bigserial PRIMARY KEY,
 mode text NOT NULL CHECK (mode IN ('single-owner','two-admin')),
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 256),
 requested_by uuid NOT NULL, requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 status text NOT NULL CHECK (status IN ('pending','effective','rejected')),
 decided_by uuid, decided_at timestamptz,
 CHECK ((status='pending')=(decided_by IS NULL))
);
DO $$ DECLARE t text; r text; BEGIN
 FOREACH t IN ARRAY ARRAY['mp_platform_owner_designations','mp_approval_policy_changes'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON public.%I FROM %I',t,r); END IF;
  END LOOP;
 END LOOP;
END $$;
DROP TRIGGER IF EXISTS mp_platform_owner_immutable ON public.mp_platform_owner_designations;
CREATE TRIGGER mp_platform_owner_immutable BEFORE UPDATE OR DELETE ON public.mp_platform_owner_designations
 FOR EACH ROW EXECUTE FUNCTION public.mp_photo_evidence_immutable();
DROP TRIGGER IF EXISTS mp_platform_owner_no_truncate ON public.mp_platform_owner_designations;
CREATE TRIGGER mp_platform_owner_no_truncate BEFORE TRUNCATE ON public.mp_platform_owner_designations
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_photo_evidence_immutable();

CREATE OR REPLACE FUNCTION public.mp_policy_change_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='INSERT' THEN RETURN NEW; END IF;
 IF TG_OP<>'UPDATE' OR OLD.status<>'pending' OR NEW.status NOT IN ('effective','rejected')
    OR (to_jsonb(NEW)-'status'-'decided_by'-'decided_at') IS DISTINCT FROM (to_jsonb(OLD)-'status'-'decided_by'-'decided_at') THEN
  RAISE EXCEPTION 'approval policy changes are append-only' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_policy_change_guard ON public.mp_approval_policy_changes;
CREATE TRIGGER mp_policy_change_guard BEFORE INSERT OR UPDATE OR DELETE ON public.mp_approval_policy_changes
 FOR EACH ROW EXECUTE FUNCTION public.mp_policy_change_guard();
DROP TRIGGER IF EXISTS mp_policy_change_no_truncate ON public.mp_approval_policy_changes;
CREATE TRIGGER mp_policy_change_no_truncate BEFORE TRUNCATE ON public.mp_approval_policy_changes
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_photo_evidence_immutable();

-- The designated owner: the latest designation, and only while that account
-- still holds the Super Admin role.
CREATE OR REPLACE FUNCTION public.mp_platform_owner() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT d.user_id FROM (SELECT user_id FROM public.mp_platform_owner_designations ORDER BY id DESC LIMIT 1) d
 WHERE public.has_role(d.user_id,'admin'::public.app_role) IS TRUE $$;

CREATE OR REPLACE FUNCTION public.mp_approval_mode() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN public.mp_platform_owner() IS NULL THEN 'two-admin'
  ELSE coalesce((SELECT mode FROM public.mp_approval_policy_changes WHERE status='effective' ORDER BY id DESC LIMIT 1),'single-owner') END $$;

-- Out-of-band designation (deployment): service role or database owner only.
CREATE OR REPLACE FUNCTION public.mp_platform_designate_owner(p_user uuid,p_reason text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v bigint;
BEGIN
 IF (SELECT auth.uid()) IS NOT NULL THEN RAISE EXCEPTION 'the platform owner is designated out of band, not by a signed-in user' USING ERRCODE='42501'; END IF;
 IF p_user IS NULL OR public.has_role(p_user,'admin'::public.app_role) IS NOT TRUE THEN
  RAISE EXCEPTION 'the platform owner must hold the Super Admin role' USING ERRCODE='22023'; END IF;
 INSERT INTO public.mp_platform_owner_designations(user_id,reason) VALUES (p_user,btrim(p_reason)) RETURNING id INTO v;
 RETURN v;
END $$;

-- The one check every business approval calls. Returns the mode it approved
-- under, or raises.
CREATE OR REPLACE FUNCTION public.mp_business_approval(p_requested_by uuid,p_actor uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE m text:=public.mp_approval_mode();
BEGIN
 IF m='single-owner' THEN
  IF p_actor IS DISTINCT FROM public.mp_platform_owner() THEN
   RAISE EXCEPTION 'under the single-owner policy only the platform owner authorizes this' USING ERRCODE='42501'; END IF;
  RETURN m;
 END IF;
 IF p_actor=p_requested_by THEN RAISE EXCEPTION 'must be approved by a different Super Admin' USING ERRCODE='42501'; END IF;
 RETURN m;
END $$;

-- A row decided under the single-owner policy was decided by the owner.
CREATE OR REPLACE FUNCTION public.mp_single_owner_decision_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.approval_mode='single-owner' AND NEW.decided_by IS NOT NULL AND NEW.decided_by IS DISTINCT FROM public.mp_platform_owner() THEN
  RAISE EXCEPTION 'a single-owner decision must be the platform owner''s' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.mp_owner_set_approval_policy(p_mode text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); cur text; v bigint;
BEGIN
 IF p_mode NOT IN ('single-owner','two-admin') THEN RAISE EXCEPTION 'invalid policy' USING ERRCODE='22023'; END IF;
 IF public.mp_platform_owner() IS NULL THEN RAISE EXCEPTION 'no platform owner is designated' USING ERRCODE='55000'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-approval-policy',0));
 cur:=public.mp_approval_mode();
 IF p_mode=cur THEN RETURN jsonb_build_object('mode',cur,'status','unchanged'); END IF;
 IF p_mode='two-admin' THEN
  IF v_actor IS DISTINCT FROM public.mp_platform_owner() THEN RAISE EXCEPTION 'only the platform owner changes the policy' USING ERRCODE='42501'; END IF;
  INSERT INTO public.mp_approval_policy_changes(mode,reason,requested_by,status,decided_by,decided_at)
   VALUES ('two-admin',btrim(p_reason),v_actor,'effective',v_actor,clock_timestamp()) RETURNING id INTO v;
  RETURN jsonb_build_object('id',v,'mode','two-admin','status','effective');
 END IF;
 -- Loosening needs a second Super Admin.
 INSERT INTO public.mp_approval_policy_changes(mode,reason,requested_by,status) VALUES ('single-owner',btrim(p_reason),v_actor,'pending') RETURNING id INTO v;
 RETURN jsonb_build_object('id',v,'mode','single-owner','status','pending');
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_decide_policy_change(p_id bigint,p_decision text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); c public.mp_approval_policy_changes%ROWTYPE;
BEGIN
 IF p_decision NOT IN ('effective','rejected') THEN RAISE EXCEPTION 'decision must be effective or rejected' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-approval-policy',0));
 SELECT * INTO c FROM public.mp_approval_policy_changes WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR c.status<>'pending' THEN RAISE EXCEPTION 'no pending policy change' USING ERRCODE='55000'; END IF;
 IF p_decision='effective' AND v_actor=c.requested_by THEN RAISE EXCEPTION 'a policy loosening needs a different Super Admin' USING ERRCODE='42501'; END IF;
 UPDATE public.mp_approval_policy_changes SET status=p_decision,decided_by=v_actor,decided_at=clock_timestamp() WHERE id=p_id;
 RETURN p_decision;
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_approval_policy() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.mp_admin_require_super();
 RETURN jsonb_build_object('mode',public.mp_approval_mode(),'ownerDesignated',public.mp_platform_owner() IS NOT NULL,
  'callerIsOwner',(SELECT auth.uid()) IS NOT DISTINCT FROM public.mp_platform_owner(),
  'technicalCertification','always by a certifier other than the author (registered reviewer or Super Admin)');
END $$;

-- Camera calibration evidence is technical certification: an independent
-- certifier (registered reviewer or Super Admin) who neither edited the
-- geometry nor submitted the evidence.
CREATE OR REPLACE FUNCTION public.mp_admin_review_camera_evidence(p_profile text,p_expected bigint,p_geometry_fingerprint text,p_decision text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_require_certifier(); v_reason text:=public.mp_admin_check_reason(p_reason);
 k public.mp_composition_camera_profiles%ROWTYPE; e public.mp_composition_camera_evidence%ROWTYPE; n public.mp_composition_camera_evidence%ROWTYPE;
BEGIN
 IF p_profile IS NULL OR p_expected IS NULL OR p_decision IS NULL OR p_decision NOT IN ('approved','rejected') THEN
  RAISE EXCEPTION 'invalid camera evidence decision' USING ERRCODE='22023';
 END IF;
 SELECT * INTO k FROM public.mp_composition_camera_profiles WHERE id=p_profile FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown camera profile' USING ERRCODE='22023'; END IF;
 IF k.revision<>p_expected THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
 SELECT * INTO e FROM public.mp_composition_camera_evidence WHERE camera_profile=p_profile AND revision=k.revision FOR UPDATE;
 IF NOT FOUND OR e.status<>'pending' THEN RAISE EXCEPTION 'no pending evidence for revision % of %',k.revision,p_profile USING ERRCODE='55000'; END IF;
 IF e.geometry_fingerprint IS DISTINCT FROM p_geometry_fingerprint
  OR e.geometry_fingerprint IS DISTINCT FROM public.mp_composition_camera_geometry_fingerprint(p_profile) THEN
  RAISE EXCEPTION 'stale camera fingerprint' USING ERRCODE='40001';
 END IF;
 IF v_actor=e.editor_id OR v_actor=e.submitted_by OR v_actor IS NOT DISTINCT FROM k.updated_by THEN
  RAISE EXCEPTION 'camera evidence must be reviewed by a certifier who neither edited the geometry nor submitted the evidence' USING ERRCODE='42501';
 END IF;
 UPDATE public.mp_composition_camera_evidence SET status=p_decision,reviewed_by=v_actor,reviewed_at=clock_timestamp()
  WHERE camera_profile=p_profile AND revision=k.revision RETURNING * INTO n;
 INSERT INTO public.mp_composition_admin_audit(subject_kind,subject,revision,actor_id,reason,before_state,after_state)
 VALUES('camera-profile',p_profile,k.revision,v_actor,v_reason,jsonb_build_object('evidence',to_jsonb(e)),jsonb_build_object('evidence',to_jsonb(n)));
 RETURN jsonb_build_object('status',p_decision,'revision',k.revision::text,
  'calibrationFingerprint',public.mp_composition_camera_fingerprint(p_profile));
END $$;

DO $$ DECLARE f text; r text; BEGIN
 FOREACH f IN ARRAY ARRAY['public.mp_platform_owner()','public.mp_approval_mode()','public.mp_platform_designate_owner(uuid,text)',
  'public.mp_business_approval(uuid,uuid)','public.mp_single_owner_decision_guard()','public.mp_policy_change_guard()',
  'public.mp_owner_set_approval_policy(text,text)','public.mp_admin_decide_policy_change(bigint,text)','public.mp_admin_approval_policy()'] LOOP
  EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM '||r; END IF;
  END LOOP;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_owner_set_approval_policy(text,text) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_decide_policy_change(bigint,text) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_approval_policy() TO authenticated';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_platform_designate_owner(uuid,text) TO service_role';
 END IF;
END $$;
COMMIT;
