-- Reference for ChatGPT adoption; ChatGPT owns the OEM steering calibration authority.
-- This file is a reference contract only. It is kept outside supabase/proposed itself so it is never applied with the
-- proposed chain, never counts as adopted (generation_readiness_report.sql_steering_scoped ignores it) and never edits
-- 20261215220000_marketpass_photographic_design_authority.sql or its global Sport list (12, 15, 20, 22).
-- Contract: scripts/marketpass-media/out/chatgpt-handoff-contract-v1.json (oem_steering_calibration_authority).
-- Requires: 20261211105100 (mp_admin_require_super), 20261214100000 (mp_generation_owners),
-- 20261216270000 (mp_reviewer_grants, mp_reviewer_active_grant, mp_reviewer_still_independent).
-- Scratch-tested on PostgreSQL 16 and 17 by scripts/test-marketpass-chatgpt-reference-sql.sh.
DO $$ BEGIN
 IF to_regprocedure('public.mp_admin_require_super()') IS NULL OR to_regclass('public.mp_generation_owners') IS NULL
    OR to_regprocedure('public.mp_reviewer_active_grant(uuid,text)') IS NULL OR to_regprocedure('public.mp_reviewer_still_independent(uuid)') IS NULL THEN
  RAISE EXCEPTION 'requires 20261211105100, 20261214100000 and 20261216270000' USING ERRCODE='55000';
 END IF;
END $$;

-- One row per (OEM, vehicle configuration, photographic profile, calibration revision). Values are a proposal until an
-- independent reviewer and then the owner approve them against pinned evidence; only an approved row is effective.
CREATE TABLE IF NOT EXISTS public.mp_oem_steering_calibration (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 oem text NOT NULL CHECK (oem ~ '^[a-z][a-z0-9-]{1,31}$'),
 vehicle_configuration_sha256 text NOT NULL CHECK (vehicle_configuration_sha256 ~ '^[0-9a-f]{64}$'),
 photographic_profile text NOT NULL CHECK (photographic_profile ~ '^[a-z][a-z0-9-]{2,63}$'),
 calibration_revision integer NOT NULL CHECK (calibration_revision BETWEEN 1 AND 100000),
 outer_wheel_deg numeric(5,2) NOT NULL CHECK (outer_wheel_deg >= 0 AND outer_wheel_deg <= 40),
 inner_wheel_deg numeric(5,2) NOT NULL CHECK (inner_wheel_deg >= outer_wheel_deg AND inner_wheel_deg <= 50),
 approved_evidence_sha256 text NOT NULL CHECK (approved_evidence_sha256 ~ '^[0-9a-f]{64}$'),
 design_target_deg numeric(5,2) CHECK (design_target_deg IS NULL OR (design_target_deg >= 0 AND design_target_deg <= 40)),
 proposed_by uuid NOT NULL,
 proposed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reviewer_id uuid, reviewer_grant_id uuid, reviewed_at timestamptz,
 owner_id uuid, owner_approved_at timestamptz,
 status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','reviewed','approved','superseded','revoked')),
 UNIQUE (oem, vehicle_configuration_sha256, photographic_profile, calibration_revision),
 CHECK ((status IN ('reviewed','approved','superseded') AND reviewer_id IS NOT NULL AND reviewed_at IS NOT NULL) OR status IN ('proposed','revoked')),
 CHECK ((status IN ('approved','superseded') AND owner_id IS NOT NULL AND owner_approved_at IS NOT NULL) OR status IN ('proposed','reviewed','revoked')),
 CHECK (reviewer_id IS NULL OR (reviewer_id <> proposed_by AND reviewer_id IS DISTINCT FROM owner_id)),
 CHECK (owner_id IS NULL OR owner_id <> proposed_by)
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_oem_steering_calibration_one_approved
 ON public.mp_oem_steering_calibration(oem, vehicle_configuration_sha256, photographic_profile) WHERE status='approved';
ALTER TABLE public.mp_oem_steering_calibration ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_oem_steering_calibration FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON public.mp_oem_steering_calibration FROM %I',r); END IF;
 END LOOP;
END $$;

-- Values and identities are write-once. Only the status may move forward, and only along the approval chain.
CREATE OR REPLACE FUNCTION public.mp_oem_steering_calibration_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'steering calibration rows are never deleted' USING ERRCODE='55000'; END IF;
 IF (NEW.oem, NEW.vehicle_configuration_sha256, NEW.photographic_profile, NEW.calibration_revision, NEW.outer_wheel_deg, NEW.inner_wheel_deg,
     NEW.approved_evidence_sha256, NEW.design_target_deg, NEW.proposed_by, NEW.proposed_at)
    IS DISTINCT FROM (OLD.oem, OLD.vehicle_configuration_sha256, OLD.photographic_profile, OLD.calibration_revision, OLD.outer_wheel_deg, OLD.inner_wheel_deg,
     OLD.approved_evidence_sha256, OLD.design_target_deg, OLD.proposed_by, OLD.proposed_at) THEN
  RAISE EXCEPTION 'steering calibration values are immutable; propose a new revision' USING ERRCODE='55000';
 END IF;
 IF OLD.reviewer_id IS NOT NULL AND (NEW.reviewer_id, NEW.reviewer_grant_id, NEW.reviewed_at) IS DISTINCT FROM (OLD.reviewer_id, OLD.reviewer_grant_id, OLD.reviewed_at) THEN
  RAISE EXCEPTION 'review is write-once' USING ERRCODE='55000';
 END IF;
 IF OLD.owner_id IS NOT NULL AND (NEW.owner_id, NEW.owner_approved_at) IS DISTINCT FROM (OLD.owner_id, OLD.owner_approved_at) THEN
  RAISE EXCEPTION 'owner approval is write-once' USING ERRCODE='55000';
 END IF;
 IF NOT ((OLD.status, NEW.status) IN (('proposed','proposed'),('proposed','reviewed'),('reviewed','approved'),('approved','superseded'),
                                     ('proposed','revoked'),('reviewed','revoked'),('approved','revoked'))
         OR OLD.status = NEW.status) THEN
  RAISE EXCEPTION 'status % cannot become %', OLD.status, NEW.status USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_oem_steering_calibration_guard ON public.mp_oem_steering_calibration;
CREATE TRIGGER mp_oem_steering_calibration_guard BEFORE UPDATE OR DELETE ON public.mp_oem_steering_calibration
 FOR EACH ROW EXECUTE FUNCTION public.mp_oem_steering_calibration_guard();

-- A Super Admin proposes measured values for one OEM, configuration, profile and revision against pinned evidence.
CREATE OR REPLACE FUNCTION public.mp_oem_steering_calibration_propose(p_oem text, p_configuration_sha256 text, p_profile text, p_revision integer,
 p_outer_deg numeric, p_inner_deg numeric, p_evidence_sha256 text, p_design_target_deg numeric DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid := public.mp_admin_require_super(); v uuid;
BEGIN
 IF EXISTS(SELECT 1 FROM public.mp_oem_steering_calibration c WHERE c.oem=p_oem AND c.vehicle_configuration_sha256=p_configuration_sha256
           AND c.photographic_profile=p_profile AND c.calibration_revision>=p_revision) THEN
  RAISE EXCEPTION 'calibration revision must increase' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.mp_oem_steering_calibration(oem, vehicle_configuration_sha256, photographic_profile, calibration_revision, outer_wheel_deg,
  inner_wheel_deg, approved_evidence_sha256, design_target_deg, proposed_by)
 VALUES (p_oem, p_configuration_sha256, p_profile, p_revision, p_outer_deg, p_inner_deg, p_evidence_sha256, p_design_target_deg, v_actor)
 RETURNING id INTO v;
 RETURN v;
END $$;

-- An independent reviewer with an active camera-calibration-certification grant reproduces the values from the evidence:
-- the outer and inner wheel angles the reviewer measured must equal the proposal exactly.
DROP FUNCTION IF EXISTS public.mp_oem_steering_calibration_review(uuid, text);
CREATE OR REPLACE FUNCTION public.mp_oem_steering_calibration_review(p_id uuid, p_outer_deg numeric, p_inner_deg numeric, p_evidence_sha256 text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid := (SELECT auth.uid()); g uuid; r public.mp_oem_steering_calibration;
BEGIN
 g := public.mp_reviewer_active_grant(v_actor, 'camera-calibration-certification');
 IF v_actor IS NULL OR g IS NULL OR NOT public.mp_reviewer_still_independent(v_actor) THEN
  RAISE EXCEPTION 'an independent reviewer with an active camera-calibration-certification grant is required' USING ERRCODE='42501';
 END IF;
 SELECT * INTO r FROM public.mp_oem_steering_calibration WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR r.status <> 'proposed' THEN RAISE EXCEPTION 'no proposed calibration' USING ERRCODE='22023'; END IF;
 IF r.proposed_by = v_actor THEN RAISE EXCEPTION 'the proposer cannot review' USING ERRCODE='42501'; END IF;
 IF p_evidence_sha256 IS DISTINCT FROM r.approved_evidence_sha256 THEN RAISE EXCEPTION 'evidence digest differs' USING ERRCODE='22023'; END IF;
 IF p_outer_deg IS DISTINCT FROM r.outer_wheel_deg OR p_inner_deg IS DISTINCT FROM r.inner_wheel_deg THEN
  RAISE EXCEPTION 'reproduced wheel angles differ from the proposal' USING ERRCODE='22023';
 END IF;
 UPDATE public.mp_oem_steering_calibration SET status='reviewed', reviewer_id=v_actor, reviewer_grant_id=g, reviewed_at=clock_timestamp() WHERE id=p_id;
 RETURN 'reviewed';
END $$;

-- The owner approves a reviewed row; the previous approved revision for the same scope is superseded, never overwritten.
CREATE OR REPLACE FUNCTION public.mp_oem_steering_calibration_approve(p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid := (SELECT auth.uid()); r public.mp_oem_steering_calibration;
BEGIN
 IF v_actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.mp_generation_owners o WHERE o.user_id=v_actor) THEN
  RAISE EXCEPTION 'owner authorization required' USING ERRCODE='42501';
 END IF;
 SELECT * INTO r FROM public.mp_oem_steering_calibration WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR r.status <> 'reviewed' THEN RAISE EXCEPTION 'no reviewed calibration' USING ERRCODE='22023'; END IF;
 IF v_actor IN (r.proposed_by, r.reviewer_id) THEN RAISE EXCEPTION 'proposer, reviewer and owner must be three accounts' USING ERRCODE='42501'; END IF;
 IF NOT public.mp_reviewer_still_independent(r.reviewer_id) OR public.mp_reviewer_active_grant(r.reviewer_id, 'camera-calibration-certification') IS DISTINCT FROM r.reviewer_grant_id THEN
  RAISE EXCEPTION 'the reviewer grant is no longer current' USING ERRCODE='42501';
 END IF;
 -- Never a rollback: a revision at or below one already approved (now or earlier) for this scope cannot be approved.
 IF EXISTS(SELECT 1 FROM public.mp_oem_steering_calibration c WHERE c.oem=r.oem AND c.vehicle_configuration_sha256=r.vehicle_configuration_sha256
           AND c.photographic_profile=r.photographic_profile AND c.status IN ('approved','superseded') AND c.calibration_revision>=r.calibration_revision) THEN
  RAISE EXCEPTION 'calibration revision must exceed every approved revision' USING ERRCODE='22023';
 END IF;
 UPDATE public.mp_oem_steering_calibration SET status='revoked'
  WHERE oem=r.oem AND vehicle_configuration_sha256=r.vehicle_configuration_sha256 AND photographic_profile=r.photographic_profile
    AND status IN ('proposed','reviewed') AND calibration_revision<r.calibration_revision;
 UPDATE public.mp_oem_steering_calibration SET status='superseded'
  WHERE oem=r.oem AND vehicle_configuration_sha256=r.vehicle_configuration_sha256 AND photographic_profile=r.photographic_profile AND status='approved';
 UPDATE public.mp_oem_steering_calibration SET status='approved', owner_id=v_actor, owner_approved_at=clock_timestamp() WHERE id=p_id;
 RETURN 'approved';
END $$;

-- The only read the generation path uses: the approved values for this exact scope, or nothing (fail closed). The reviewer
-- must still be independent with an active grant and the approver must still be an owner. A design target such as the
-- owner's 18 deg INFINITI Sport outer-wheel target is carried for comparison and never returned as a value; outer and inner
-- wheel angles are each measured and calibrated independently (an Ackermann-derived inner angle is a proposal only).
CREATE OR REPLACE FUNCTION public.mp_oem_steering_calibration_effective(p_oem text, p_configuration_sha256 text, p_profile text)
RETURNS TABLE(calibration_id uuid, calibration_revision integer, outer_wheel_deg numeric, inner_wheel_deg numeric, approved_evidence_sha256 text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT c.id, c.calibration_revision, c.outer_wheel_deg, c.inner_wheel_deg, c.approved_evidence_sha256
 FROM public.mp_oem_steering_calibration c
 WHERE c.oem=p_oem AND c.vehicle_configuration_sha256=p_configuration_sha256 AND c.photographic_profile=p_profile AND c.status='approved'
   AND public.mp_reviewer_still_independent(c.reviewer_id) IS TRUE
   AND EXISTS(SELECT 1 FROM public.mp_generation_owners o WHERE o.user_id=c.owner_id) $$;

DO $$
DECLARE f text; r text;
 fns text[] := ARRAY['public.mp_oem_steering_calibration_guard()',
  'public.mp_oem_steering_calibration_propose(text,text,text,integer,numeric,numeric,text,numeric)',
  'public.mp_oem_steering_calibration_review(uuid,numeric,numeric,text)', 'public.mp_oem_steering_calibration_approve(uuid)',
  'public.mp_oem_steering_calibration_effective(text,text,text)'];
BEGIN
 FOREACH f IN ARRAY fns LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r); END IF;
  END LOOP;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_oem_steering_calibration_propose(text,text,text,integer,numeric,numeric,text,numeric) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_oem_steering_calibration_review(uuid,numeric,numeric,text) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_oem_steering_calibration_approve(uuid) TO authenticated';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_oem_steering_calibration_effective(text,text,text) TO service_role';
 END IF;
END $$;
