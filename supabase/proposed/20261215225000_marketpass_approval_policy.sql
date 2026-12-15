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
--    never by an RPC a signed-in user can call; while a valid owner exists a
--    new designation also needs that owner's recorded consent. Designations
--    and policy changes are append-only.
--  * Every policy change is requested by the owner and confirmed by a
--    different Super Admin within 7 days, so a sole admin can never lock
--    himself into two-admin, and nobody but the owner can start a change.
--  * Generation budgets follow the same policy: under single-owner only the
--    platform owner creates them; under two-admin a new budget stays frozen
--    until a different Super Admin releases it.
--  * Technical inputs that feed generation (OEM catalogs, per-VIN
--    configuration evidence) need a certifier other than the person who
--    pinned or registered them before any job is admissible.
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
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'pending' OR NEW.decided_by IS NOT NULL THEN RAISE EXCEPTION 'a policy change starts as a request' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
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

CREATE TABLE IF NOT EXISTS public.mp_platform_owner_handovers (
 id bigserial PRIMARY KEY,
 from_user uuid NOT NULL, to_user uuid NOT NULL CHECK (to_user<>from_user),
 consented_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.mp_platform_owner_handovers ENABLE ROW LEVEL SECURITY;
DO $$ DECLARE r text; BEGIN
 REVOKE ALL ON public.mp_platform_owner_handovers FROM PUBLIC;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE 'REVOKE ALL ON public.mp_platform_owner_handovers FROM '||r; END IF;
 END LOOP;
END $$;
DROP TRIGGER IF EXISTS mp_platform_owner_handover_immutable ON public.mp_platform_owner_handovers;
CREATE TRIGGER mp_platform_owner_handover_immutable BEFORE UPDATE OR DELETE ON public.mp_platform_owner_handovers
 FOR EACH ROW EXECUTE FUNCTION public.mp_photo_evidence_immutable();

-- The current owner consents, in his own session, to hand ownership to a named Super Admin.
CREATE OR REPLACE FUNCTION public.mp_owner_consent_handover(p_to uuid) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v bigint;
BEGIN
 IF v_actor IS DISTINCT FROM public.mp_platform_owner() THEN RAISE EXCEPTION 'only the platform owner can consent to a handover' USING ERRCODE='42501'; END IF;
 IF p_to IS NULL OR public.has_role(p_to,'admin'::public.app_role) IS NOT TRUE THEN RAISE EXCEPTION 'the new owner must hold the Super Admin role' USING ERRCODE='22023'; END IF;
 INSERT INTO public.mp_platform_owner_handovers(from_user,to_user) VALUES (v_actor,p_to) RETURNING id INTO v;
 RETURN v;
END $$;

-- Out-of-band designation (deployment): service role or database owner only.
CREATE OR REPLACE FUNCTION public.mp_platform_designate_owner(p_user uuid,p_reason text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v bigint;
BEGIN
 IF (SELECT auth.uid()) IS NOT NULL THEN RAISE EXCEPTION 'the platform owner is designated out of band, not by a signed-in user' USING ERRCODE='42501'; END IF;
 IF p_user IS NULL OR public.has_role(p_user,'admin'::public.app_role) IS NOT TRUE THEN
  RAISE EXCEPTION 'the platform owner must hold the Super Admin role' USING ERRCODE='22023'; END IF;
 IF public.mp_platform_owner() IS NOT NULL AND public.mp_platform_owner()<>p_user AND NOT EXISTS(
    SELECT 1 FROM public.mp_platform_owner_handovers h WHERE h.from_user=public.mp_platform_owner() AND h.to_user=p_user
      AND h.consented_at>clock_timestamp()-interval '7 days'
      AND h.consented_at>(SELECT max(designated_at) FROM public.mp_platform_owner_designations)) THEN
  RAISE EXCEPTION 'the current platform owner has not consented to this handover' USING ERRCODE='42501'; END IF;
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
 -- Every approval that grants something names the policy it was made under.
 IF NEW.status='approved' AND NEW.approval_mode IS NULL
    AND (TG_TABLE_NAME='mp_plate_production_authorizations' OR (TG_TABLE_NAME='mp_generation_destination_activations' AND (to_jsonb(NEW)->>'active')::boolean)) THEN
  RAISE EXCEPTION 'an approval must record the policy it was made under' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.mp_owner_set_approval_policy(p_mode text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v bigint;
BEGIN
 IF p_mode NOT IN ('single-owner','two-admin') THEN RAISE EXCEPTION 'invalid policy' USING ERRCODE='22023'; END IF;
 IF public.mp_platform_owner() IS NULL THEN RAISE EXCEPTION 'no platform owner is designated' USING ERRCODE='55000'; END IF;
 IF v_actor IS DISTINCT FROM public.mp_platform_owner() THEN RAISE EXCEPTION 'only the platform owner requests a policy change' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-approval-policy',0));
 IF p_mode=public.mp_approval_mode() THEN RETURN jsonb_build_object('mode',p_mode,'status','unchanged'); END IF;
 UPDATE public.mp_approval_policy_changes SET status='rejected',decided_by=v_actor,decided_at=clock_timestamp() WHERE status='pending';
 -- A different Super Admin confirms, which also proves one exists: a sole
 -- admin can never move into a mode he cannot leave.
 INSERT INTO public.mp_approval_policy_changes(mode,reason,requested_by,status) VALUES (p_mode,btrim(p_reason),v_actor,'pending') RETURNING id INTO v;
 RETURN jsonb_build_object('id',v,'mode',p_mode,'status','pending');
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_decide_policy_change(p_id bigint,p_decision text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); c public.mp_approval_policy_changes%ROWTYPE;
BEGIN
 IF p_decision NOT IN ('effective','rejected') THEN RAISE EXCEPTION 'decision must be effective or rejected' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-approval-policy',0));
 SELECT * INTO c FROM public.mp_approval_policy_changes WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR c.status<>'pending' THEN RAISE EXCEPTION 'no pending policy change' USING ERRCODE='55000'; END IF;
 IF p_decision='effective' THEN
  IF v_actor=c.requested_by THEN RAISE EXCEPTION 'a policy change is confirmed by a different Super Admin' USING ERRCODE='42501'; END IF;
  IF c.requested_by IS DISTINCT FROM public.mp_platform_owner() OR c.requested_at<=clock_timestamp()-interval '7 days' THEN
   RAISE EXCEPTION 'the policy change request has lapsed' USING ERRCODE='55000'; END IF;
 END IF;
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

-- Generation budgets follow the approval policy.
CREATE TABLE IF NOT EXISTS public.mp_generation_authorization_approvals (
 authorization_id uuid PRIMARY KEY REFERENCES public.mp_generation_authorizations(id),
 approval_mode text NOT NULL CHECK (approval_mode IN ('single-owner','two-admin')),
 approved_by uuid NOT NULL, approved_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.mp_generation_authorization_approvals ENABLE ROW LEVEL SECURITY;
DO $$ DECLARE r text; BEGIN
 REVOKE ALL ON public.mp_generation_authorization_approvals FROM PUBLIC;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE 'REVOKE ALL ON public.mp_generation_authorization_approvals FROM '||r; END IF;
 END LOOP;
END $$;
DROP TRIGGER IF EXISTS mp_generation_authorization_approvals_immutable ON public.mp_generation_authorization_approvals;
CREATE TRIGGER mp_generation_authorization_approvals_immutable BEFORE UPDATE OR DELETE ON public.mp_generation_authorization_approvals
 FOR EACH ROW EXECUTE FUNCTION public.mp_photo_evidence_immutable();

CREATE OR REPLACE FUNCTION public.mp_generation_budget_policy_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE o uuid:=public.mp_platform_owner();
BEGIN
 IF o IS NOT NULL AND public.mp_approval_mode()='single-owner' THEN
  IF NEW.owner_id IS DISTINCT FROM o THEN RAISE EXCEPTION 'under the single-owner policy only the platform owner authorizes generation budgets' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 -- two-admin (including no designated owner): the budget is born frozen and is
 -- released by a different Super Admin.
 NEW.status:='frozen';
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_generation_budget_policy_gate ON public.mp_generation_authorizations;
CREATE TRIGGER mp_generation_budget_policy_gate BEFORE INSERT ON public.mp_generation_authorizations
 FOR EACH ROW EXECUTE FUNCTION public.mp_generation_budget_policy_gate();

CREATE OR REPLACE FUNCTION public.mp_generation_budget_approval_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF public.mp_platform_owner() IS NOT NULL AND public.mp_approval_mode()='single-owner' THEN
  INSERT INTO public.mp_generation_authorization_approvals(authorization_id,approval_mode,approved_by) VALUES (NEW.id,'single-owner',NEW.owner_id);
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_generation_budget_approval_record ON public.mp_generation_authorizations;
CREATE TRIGGER mp_generation_budget_approval_record AFTER INSERT ON public.mp_generation_authorizations
 FOR EACH ROW EXECUTE FUNCTION public.mp_generation_budget_approval_record();

CREATE OR REPLACE FUNCTION public.mp_admin_release_generation_budget(p_authorization uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); a public.mp_generation_authorizations%ROWTYPE;
BEGIN

 SELECT * INTO a FROM public.mp_generation_authorizations WHERE id=p_authorization FOR UPDATE;
 IF NOT FOUND OR a.status<>'frozen' OR a.reserved_cents<>0 OR a.settled_cents<>0
    OR EXISTS(SELECT 1 FROM public.mp_generation_authorization_approvals x WHERE x.authorization_id=a.id) THEN
  RAISE EXCEPTION 'no new budget awaiting release' USING ERRCODE='55000'; END IF;
 -- Under two-admin a different Super Admin releases it; if the policy has since
 -- returned to single-owner, the owner may release it as his own decision.
 IF public.mp_approval_mode()='single-owner' THEN
  IF v_actor IS DISTINCT FROM public.mp_platform_owner() THEN RAISE EXCEPTION 'under the single-owner policy only the platform owner releases a budget' USING ERRCODE='42501'; END IF;
 ELSIF v_actor=a.owner_id THEN RAISE EXCEPTION 'a budget is released by a different Super Admin' USING ERRCODE='42501'; END IF;
 INSERT INTO public.mp_generation_authorization_approvals(authorization_id,approval_mode,approved_by) VALUES (a.id,public.mp_approval_mode(),v_actor);
 UPDATE public.mp_generation_authorizations SET status='active',revision=revision+1 WHERE id=a.id;
 RETURN 'active';
END $$;

-- Independent review of the technical inputs that feed generation.
CREATE TABLE IF NOT EXISTS public.mp_generation_evidence_reviews (
 subject_kind text NOT NULL CHECK (subject_kind IN ('catalog','configuration')),
 subject text NOT NULL CHECK (subject ~ '^[a-f0-9]{64}$'),
 reviewed_by uuid NOT NULL, reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (subject_kind,subject)
);
ALTER TABLE public.mp_generation_evidence_reviews ENABLE ROW LEVEL SECURITY;
DO $$ DECLARE r text; BEGIN
 REVOKE ALL ON public.mp_generation_evidence_reviews FROM PUBLIC;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE 'REVOKE ALL ON public.mp_generation_evidence_reviews FROM '||r; END IF;
 END LOOP;
END $$;
DROP TRIGGER IF EXISTS mp_generation_evidence_reviews_immutable ON public.mp_generation_evidence_reviews;
CREATE TRIGGER mp_generation_evidence_reviews_immutable BEFORE UPDATE OR DELETE ON public.mp_generation_evidence_reviews
 FOR EACH ROW EXECUTE FUNCTION public.mp_photo_evidence_immutable();

CREATE OR REPLACE FUNCTION public.mp_review_generation_evidence(p_kind text,p_sha text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_require_certifier(); n integer; mine boolean;
BEGIN
 IF p_kind='catalog' THEN
  SELECT count(*)::int, bool_or(pinned_by=v_actor) INTO n, mine FROM public.mp_generation_oem_catalogs WHERE catalog_sha256=p_sha AND status='pinned';
 ELSIF p_kind='configuration' THEN
  SELECT count(*)::int, bool_or(registered_by=v_actor) INTO n, mine FROM public.mp_generation_configuration_evidence WHERE configuration_sha=p_sha;
 ELSE RAISE EXCEPTION 'unknown evidence kind' USING ERRCODE='22023'; END IF;
 IF n=0 THEN RAISE EXCEPTION 'nothing to review for that digest' USING ERRCODE='55000'; END IF;
 -- Every row carrying this digest counts: whoever pinned or registered any of them is excluded.
 IF mine THEN RAISE EXCEPTION 'evidence is reviewed by someone other than who pinned or registered it' USING ERRCODE='42501'; END IF;
 INSERT INTO public.mp_generation_evidence_reviews(subject_kind,subject,reviewed_by) VALUES (p_kind,p_sha,v_actor);
 RETURN 'reviewed';
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_evidence_reviewed(p_spec jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.mp_generation_configuration_evidence e
   JOIN public.mp_generation_evidence_reviews rc ON rc.subject_kind='configuration' AND rc.subject=e.configuration_sha
   JOIN public.mp_generation_evidence_reviews rk ON rk.subject_kind='catalog' AND rk.subject=e.catalog_sha256
   WHERE e.configuration_sha=p_spec->>'configurationSha' AND e.oem=p_spec->>'oem') $$;

-- What a reviewer has to review: pinned catalogs and registered configurations,
-- who entered them, and whether they are reviewed.
CREATE OR REPLACE FUNCTION public.mp_review_generation_evidence_queue() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.mp_require_certifier();
 RETURN jsonb_build_object(
  'catalogs',(SELECT coalesce(jsonb_agg(jsonb_build_object('oem',c.oem,'modelYear',c.model_year,'model',c.model,'catalogSha256',c.catalog_sha256,
     'sourceKind',c.source_kind,'evidenceRef',c.evidence_ref,'pinnedBy',c.pinned_by,'pinnedAt',c.pinned_at,
     'reviewedBy',r.reviewed_by,'reviewedAt',r.reviewed_at) ORDER BY c.oem,c.model_year,c.model),'[]'::jsonb)
   FROM public.mp_generation_oem_catalogs c LEFT JOIN public.mp_generation_evidence_reviews r ON r.subject_kind='catalog' AND r.subject=c.catalog_sha256 WHERE c.status='pinned'),
  'configurations',(SELECT coalesce(jsonb_agg(jsonb_build_object('configurationSha',e.configuration_sha,'oem',e.oem,'modelYear',e.model_year,'model',e.model,
     'catalogSha256',e.catalog_sha256,'sourceKind',e.source_kind,'sourceDocumentSha',e.source_document_sha,'registeredBy',e.registered_by,'registeredAt',e.registered_at,
     'reviewedBy',r.reviewed_by,'reviewedAt',r.reviewed_at) ORDER BY e.registered_at),'[]'::jsonb)
   FROM public.mp_generation_configuration_evidence e LEFT JOIN public.mp_generation_evidence_reviews r ON r.subject_kind='configuration' AND r.subject=e.configuration_sha));
END $$;

-- Owner activation is bound to a one-time challenge issued to the owner and
-- valid for 10 minutes, so a confirmation cannot be replayed or pre-written.
CREATE TABLE IF NOT EXISTS public.mp_owner_activation_challenges (
 nonce text PRIMARY KEY CHECK (nonce ~ '^[a-f0-9]{12}$'),
 owner_id uuid NOT NULL, destination text NOT NULL CHECK (destination='inventory'),
 issued_at timestamptz NOT NULL DEFAULT clock_timestamp(), used_at timestamptz
);
ALTER TABLE public.mp_owner_activation_challenges ENABLE ROW LEVEL SECURITY;
DO $$ DECLARE r text; BEGIN
 REVOKE ALL ON public.mp_owner_activation_challenges FROM PUBLIC;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE 'REVOKE ALL ON public.mp_owner_activation_challenges FROM '||r; END IF;
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION public.mp_owner_activation_challenge(p_destination text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v text:=left(md5(gen_random_uuid()::text||clock_timestamp()::text),12);
BEGIN
 IF p_destination IS DISTINCT FROM 'inventory' THEN RAISE EXCEPTION 'only Inventory generation can be activated in this build' USING ERRCODE='55000'; END IF;
 IF public.mp_approval_mode()<>'single-owner' OR v_actor IS DISTINCT FROM public.mp_platform_owner() THEN
  RAISE EXCEPTION 'owner activation is available only to the platform owner under the single-owner policy' USING ERRCODE='42501'; END IF;
 INSERT INTO public.mp_owner_activation_challenges(nonce,owner_id,destination) VALUES (v,v_actor,'inventory');
 RETURN jsonb_build_object('confirmation','ACTIVATE INVENTORY GENERATION '||v,'expiresAt',clock_timestamp()+interval '10 minutes',
  'readiness',public.mp_inventory_generation_readiness());
END $$;

-- Reviewers can read what they certify.
CREATE OR REPLACE FUNCTION public.mp_admin_camera_evidence() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_require_certifier();
BEGIN
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',k.id,'wheels',k.wheels,'revision',k.revision::text,'calibration',k.calibration,
   'geometryFingerprint',public.mp_composition_camera_geometry_fingerprint(k.id),
   'calibrationFingerprint',public.mp_composition_camera_fingerprint(k.id),
   'evidence',(SELECT jsonb_build_object('status',e.status,'evidenceRef',e.evidence_ref,'evidenceSha256',e.evidence_sha256,
      'editorId',e.editor_id,'submittedBy',e.submitted_by,'reviewedBy',e.reviewed_by,'reviewedAt',e.reviewed_at)
     FROM public.mp_composition_camera_evidence e WHERE e.camera_profile=k.id AND e.revision=k.revision),
   'missing',to_jsonb(array_remove(ARRAY[
     CASE WHEN k.calibration<>'calibrated' THEN 'measured-geometry' END,
     CASE WHEN NOT EXISTS(SELECT 1 FROM public.mp_composition_camera_evidence e WHERE e.camera_profile=k.id AND e.revision=k.revision) THEN 'evidence' END,
     CASE WHEN public.mp_composition_camera_fingerprint(k.id) IS NULL THEN 'independent-review' END],NULL))) ORDER BY k.id),'[]'::jsonb)
  FROM public.mp_composition_camera_profiles k);
END $$;

DO $$ DECLARE f text; r text; BEGIN
 FOREACH f IN ARRAY ARRAY['public.mp_generation_budget_policy_gate()','public.mp_generation_budget_approval_record()',
  'public.mp_admin_release_generation_budget(uuid)','public.mp_review_generation_evidence(text,text)','public.mp_generation_evidence_reviewed(jsonb)',
  'public.mp_owner_consent_handover(uuid)','public.mp_require_certifier()','public.mp_review_generation_evidence_queue()','public.mp_owner_activation_challenge(text)'] LOOP
  EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM '||r; END IF;
  END LOOP;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_release_generation_budget(uuid) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_review_generation_evidence(text,text) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_owner_consent_handover(uuid) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_review_generation_evidence_queue() TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_owner_activation_challenge(text) TO authenticated';
 END IF;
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
