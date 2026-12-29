-- PROPOSED ONLY: scratch certification, never a hosted migration until Ken
-- authorizes it. Applies after 20261215230000_marketpass_destination_activation.
--
-- Background plates have their own authorization, separate from vehicle
-- generation, so plates can be produced and approved while every generation
-- destination (Inventory included) stays inactive.
--  * A plate production authorization is requested by one Super Admin and
--    approved by another. It names the provider, model and revision, the exact
--    master specifications (id -> SHA-256) it may produce, the OEMs, a plate
--    count and per-plate and total cost ceilings, and an expiry.
--  * Nothing here dispatches anything or touches mp_generation_jobs or the
--    destination activations. Production happens under the authorization and
--    is then recorded: every plate's provenance (produced under an
--    authorization, or supplied with licence evidence) is written once and
--    counted against the authorization's ceilings.
--  * An Inventory plate cannot be recorded in mp_generation_oem_backgrounds
--    without that provenance, and approval still needs a different reviewer
--    with storage readback (existing path).
BEGIN;

CREATE TABLE IF NOT EXISTS public.mp_plate_production_authorizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 oems text[] NOT NULL CHECK (cardinality(oems) BETWEEN 1 AND 4 AND oems <@ ARRAY['infiniti','nissan','hyundai','volkswagen']),
 provider text NOT NULL CHECK (provider ~ '^[A-Za-z0-9 ._-]{2,64}$'),
 model text NOT NULL CHECK (model ~ '^[A-Za-z0-9 .\[\]_-]{2,64}$'),
 model_revision text NOT NULL CHECK (model_revision ~ '^[A-Za-z0-9._-]{1,64}$'),
 master_specs jsonb NOT NULL,
 max_plates integer NOT NULL CHECK (max_plates BETWEEN 1 AND 16),
 max_plate_cents integer NOT NULL CHECK (max_plate_cents BETWEEN 1 AND 500),
 max_total_cents integer NOT NULL CHECK (max_total_cents BETWEEN 1 AND 10000),
 expires_at timestamptz NOT NULL,
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 256),
 requested_by uuid NOT NULL, requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','revoked')),
 decided_by uuid, decided_at timestamptz,
 used_plates integer NOT NULL DEFAULT 0 CHECK (used_plates>=0),
 spent_cents integer NOT NULL DEFAULT 0 CHECK (spent_cents>=0),
 CHECK (used_plates<=max_plates AND spent_cents<=max_total_cents),
 CHECK (max_plate_cents<=max_total_cents),
 approval_mode text CHECK (approval_mode IN ('single-owner','two-admin')),
 CONSTRAINT mp_plate_authorization_independent_or_owner CHECK (status NOT IN ('approved','revoked') OR decided_by<>requested_by OR approval_mode='single-owner'),
 CHECK ((status='pending')=(decided_by IS NULL))
);
ALTER TABLE public.mp_plate_production_authorizations ADD COLUMN IF NOT EXISTS approval_mode text CHECK (approval_mode IN ('single-owner','two-admin'));
DO $$ DECLARE c text; BEGIN
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='public.mp_plate_production_authorizations'::regclass AND contype='c'
   AND conname<>'mp_plate_authorization_independent_or_owner' AND pg_get_constraintdef(oid) LIKE '%decided_by <> requested_by%' LOOP
  EXECUTE format('ALTER TABLE public.mp_plate_production_authorizations DROP CONSTRAINT %I',c);
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.mp_plate_production_authorizations'::regclass AND conname='mp_plate_authorization_independent_or_owner') THEN
  ALTER TABLE public.mp_plate_production_authorizations ADD CONSTRAINT mp_plate_authorization_independent_or_owner
   CHECK (status NOT IN ('approved','revoked') OR decided_by<>requested_by OR approval_mode='single-owner');
 END IF;
END $$;
DROP TRIGGER IF EXISTS mp_plate_authorization_single_owner ON public.mp_plate_production_authorizations;
CREATE TRIGGER mp_plate_authorization_single_owner BEFORE INSERT OR UPDATE ON public.mp_plate_production_authorizations
 FOR EACH ROW EXECUTE FUNCTION public.mp_single_owner_decision_guard();

CREATE TABLE IF NOT EXISTS public.mp_plate_provenance (
 background_sha text PRIMARY KEY CHECK (background_sha ~ '^[a-f0-9]{64}$'),
 source text NOT NULL CHECK (source IN ('produced','supplied')),
 authorization_id uuid REFERENCES public.mp_plate_production_authorizations(id),
 oem text NOT NULL, device_profile text NOT NULL, background_version text NOT NULL,
 master_spec_id text NOT NULL, master_spec_sha256 text NOT NULL CHECK (master_spec_sha256 ~ '^[a-f0-9]{64}$'),
 provider_receipt text, charged_cents integer CHECK (charged_cents BETWEEN 0 AND 500),
 licence_evidence_sha256 text CHECK (licence_evidence_sha256 IS NULL OR licence_evidence_sha256 ~ '^[a-f0-9]{64}$'),
 recorded_by uuid NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK (source<>'produced' OR (authorization_id IS NOT NULL AND provider_receipt IS NOT NULL AND charged_cents IS NOT NULL AND licence_evidence_sha256 IS NULL)),
 CHECK (source<>'supplied' OR (authorization_id IS NULL AND licence_evidence_sha256 IS NOT NULL AND charged_cents IS NULL))
);

DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['mp_plate_production_authorizations','mp_plate_provenance'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE format('REVOKE ALL ON public.%I FROM anon',t); END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE format('REVOKE ALL ON public.%I FROM authenticated',t); END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE format('REVOKE ALL ON public.%I FROM service_role',t); END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN EXECUTE format('REVOKE ALL ON public.%I FROM sandbox_exec',t); END IF;
 END LOOP;
END $$;

-- Authorizations: insert as pending; a pending row may be decided once; an
-- approved row may only be revoked or have its usage counters raised.
CREATE OR REPLACE FUNCTION public.mp_plate_authorization_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE fixed jsonb;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'pending' OR NEW.decided_by IS NOT NULL OR NEW.used_plates<>0 OR NEW.spent_cents<>0 THEN
   RAISE EXCEPTION 'a plate authorization starts as a request' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'plate authorizations are append-only' USING ERRCODE='42501'; END IF;
 fixed:=to_jsonb(OLD)-'status'-'decided_by'-'decided_at'-'used_plates'-'spent_cents'-'approval_mode';
 IF (to_jsonb(NEW)-'status'-'decided_by'-'decided_at'-'used_plates'-'spent_cents'-'approval_mode') IS DISTINCT FROM fixed THEN
  RAISE EXCEPTION 'plate authorization terms are immutable' USING ERRCODE='42501'; END IF;
 IF NEW.approval_mode IS DISTINCT FROM OLD.approval_mode AND OLD.status<>'pending' THEN RAISE EXCEPTION 'the approval mode of a decided authorization is fixed' USING ERRCODE='42501'; END IF;
 IF OLD.status='pending' AND NEW.status IN ('approved','rejected') AND NEW.used_plates=0 AND NEW.spent_cents=0 THEN RETURN NEW; END IF;
 IF OLD.status='approved' AND NEW.status='revoked' AND NEW.used_plates=OLD.used_plates AND NEW.spent_cents=OLD.spent_cents
    AND NEW.decided_by IS NOT DISTINCT FROM OLD.decided_by THEN RETURN NEW; END IF;
 IF OLD.status='approved' AND NEW.status='approved' AND NEW.decided_by IS NOT DISTINCT FROM OLD.decided_by
    AND NEW.used_plates=OLD.used_plates+1 AND NEW.spent_cents>=OLD.spent_cents THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'invalid plate authorization transition' USING ERRCODE='42501';
END $$;
DROP TRIGGER IF EXISTS mp_plate_authorization_guard ON public.mp_plate_production_authorizations;
CREATE TRIGGER mp_plate_authorization_guard BEFORE INSERT OR UPDATE OR DELETE ON public.mp_plate_production_authorizations
 FOR EACH ROW EXECUTE FUNCTION public.mp_plate_authorization_guard();
DROP TRIGGER IF EXISTS mp_plate_authorization_no_truncate ON public.mp_plate_production_authorizations;
CREATE TRIGGER mp_plate_authorization_no_truncate BEFORE TRUNCATE ON public.mp_plate_production_authorizations
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_photo_evidence_immutable();

DROP TRIGGER IF EXISTS mp_plate_provenance_immutable ON public.mp_plate_provenance;
CREATE TRIGGER mp_plate_provenance_immutable BEFORE UPDATE OR DELETE ON public.mp_plate_provenance
 FOR EACH ROW EXECUTE FUNCTION public.mp_photo_evidence_immutable();
DROP TRIGGER IF EXISTS mp_plate_provenance_no_truncate ON public.mp_plate_provenance;
CREATE TRIGGER mp_plate_provenance_no_truncate BEFORE TRUNCATE ON public.mp_plate_provenance
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_photo_evidence_immutable();

CREATE OR REPLACE FUNCTION public.mp_admin_request_plate_production(p_oems text[],p_provider text,p_model text,p_model_revision text,
 p_master_specs jsonb,p_max_plates integer,p_max_plate_cents integer,p_max_total_cents integer,p_expires_at timestamptz,p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v uuid; k text;
BEGIN
 IF jsonb_typeof(p_master_specs) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(p_master_specs)) NOT BETWEEN 1 AND 16 THEN
  RAISE EXCEPTION 'master specifications must map 1 to 16 spec ids to digests' USING ERRCODE='22023'; END IF;
 FOR k IN SELECT jsonb_object_keys(p_master_specs) LOOP
  IF k !~ '^(infiniti|nissan|hyundai|volkswagen)-inventory-(straight-on|angled)-inventory-oem-(signature|classic)-(3x2|4x3)$'
     OR jsonb_typeof(p_master_specs->k) IS DISTINCT FROM 'string' OR (p_master_specs->>k) !~ '^[a-f0-9]{64}$'
     OR NOT split_part(k,'-',1)=ANY(p_oems) THEN
   RAISE EXCEPTION 'invalid master specification %',k USING ERRCODE='22023'; END IF;
 END LOOP;
 IF p_expires_at IS NULL OR p_expires_at<=clock_timestamp() OR p_expires_at>clock_timestamp()+interval '45 days' THEN
  RAISE EXCEPTION 'expiry must be within 45 days' USING ERRCODE='22023'; END IF;
 IF p_max_plates>(SELECT count(*) FROM jsonb_object_keys(p_master_specs)) * 3 THEN
  RAISE EXCEPTION 'at most three attempts per master specification' USING ERRCODE='22023'; END IF;
 INSERT INTO public.mp_plate_production_authorizations(oems,provider,model,model_revision,master_specs,max_plates,max_plate_cents,max_total_cents,expires_at,reason,requested_by)
  VALUES (p_oems,btrim(p_provider),btrim(p_model),p_model_revision,p_master_specs,p_max_plates,p_max_plate_cents,p_max_total_cents,p_expires_at,btrim(p_reason),v_actor)
  RETURNING id INTO v;
 RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_decide_plate_production(p_id uuid,p_decision text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); a public.mp_plate_production_authorizations%ROWTYPE; m text;
BEGIN
 SELECT * INTO a FROM public.mp_plate_production_authorizations WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'no such plate authorization' USING ERRCODE='55000'; END IF;
 IF p_decision='revoked' THEN
  IF a.status<>'approved' THEN RAISE EXCEPTION 'only an approved authorization can be revoked' USING ERRCODE='55000'; END IF;
  UPDATE public.mp_plate_production_authorizations SET status='revoked' WHERE id=p_id;
  RETURN 'revoked';
 END IF;
 IF p_decision NOT IN ('approved','rejected') OR a.status<>'pending' THEN RAISE EXCEPTION 'no pending authorization to decide' USING ERRCODE='55000'; END IF;
 IF p_decision='approved' THEN m:=public.mp_business_approval(a.requested_by,v_actor); END IF;
 UPDATE public.mp_plate_production_authorizations SET status=p_decision,decided_by=v_actor,decided_at=clock_timestamp(),approval_mode=m WHERE id=p_id;
 RETURN p_decision;
END $$;

-- Record where a plate came from, once, before it can enter the background registry.
CREATE OR REPLACE FUNCTION public.mp_admin_record_plate_provenance(p_background_sha text,p_source text,p_authorization uuid,p_oem text,p_device_profile text,
 p_background_version text,p_master_spec_id text,p_master_spec_sha256 text,p_provider_receipt text,p_charged_cents integer,p_licence_evidence_sha256 text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); a public.mp_plate_production_authorizations%ROWTYPE; want text;
BEGIN
 want:=p_oem||'-inventory-'||p_background_version||'-'||p_device_profile;
 IF p_master_spec_id IS DISTINCT FROM want THEN RAISE EXCEPTION 'master specification % does not describe this plate (%)',p_master_spec_id,want USING ERRCODE='22023'; END IF;
 IF p_source='produced' THEN
  SELECT * INTO a FROM public.mp_plate_production_authorizations WHERE id=p_authorization FOR UPDATE;
  IF NOT FOUND OR a.status<>'approved' OR a.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'no approved, unexpired plate authorization' USING ERRCODE='42501'; END IF;
  IF NOT p_oem=ANY(a.oems) THEN RAISE EXCEPTION 'OEM outside the plate authorization' USING ERRCODE='42501'; END IF;
  IF (a.master_specs->>p_master_spec_id) IS DISTINCT FROM p_master_spec_sha256 THEN
   RAISE EXCEPTION 'the plate was not produced to a master specification this authorization names' USING ERRCODE='42501'; END IF;
  IF p_charged_cents IS NULL OR p_charged_cents<0 OR p_charged_cents>a.max_plate_cents THEN RAISE EXCEPTION 'plate charge exceeds the per-plate ceiling' USING ERRCODE='54000'; END IF;
  IF a.used_plates+1>a.max_plates OR a.spent_cents+p_charged_cents>a.max_total_cents THEN RAISE EXCEPTION 'plate authorization ceiling reached' USING ERRCODE='54000'; END IF;
  IF p_provider_receipt IS NULL OR length(btrim(p_provider_receipt)) NOT BETWEEN 4 AND 256 THEN RAISE EXCEPTION 'provider receipt required' USING ERRCODE='22023'; END IF;
  UPDATE public.mp_plate_production_authorizations SET used_plates=used_plates+1,spent_cents=spent_cents+p_charged_cents WHERE id=a.id;
  INSERT INTO public.mp_plate_provenance(background_sha,source,authorization_id,oem,device_profile,background_version,master_spec_id,master_spec_sha256,provider_receipt,charged_cents,recorded_by)
   VALUES (p_background_sha,'produced',a.id,p_oem,p_device_profile,p_background_version,p_master_spec_id,p_master_spec_sha256,btrim(p_provider_receipt),p_charged_cents,v_actor);
 ELSIF p_source='supplied' THEN
  IF p_authorization IS NOT NULL OR p_licence_evidence_sha256 IS NULL THEN RAISE EXCEPTION 'a supplied plate names its licence evidence and no authorization' USING ERRCODE='22023'; END IF;
  IF to_regprocedure('public.mp_approval_mode()') IS NOT NULL AND public.mp_approval_mode()='single-owner' AND v_actor IS DISTINCT FROM public.mp_platform_owner() THEN
   RAISE EXCEPTION 'under the single-owner policy only the platform owner records a supplied plate' USING ERRCODE='42501'; END IF;
  INSERT INTO public.mp_plate_provenance(background_sha,source,oem,device_profile,background_version,master_spec_id,master_spec_sha256,licence_evidence_sha256,recorded_by)
   VALUES (p_background_sha,'supplied',p_oem,p_device_profile,p_background_version,p_master_spec_id,p_master_spec_sha256,p_licence_evidence_sha256,v_actor);
 ELSE
  RAISE EXCEPTION 'source must be produced or supplied' USING ERRCODE='22023';
 END IF;
 RETURN p_source;
END $$;

-- An Inventory plate enters the background registry only with matching provenance.
CREATE OR REPLACE FUNCTION public.mp_inventory_plate_provenance_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF (SELECT destination FROM public.mp_generation_native_profiles WHERE device_profile=NEW.device_profile)='inventory'
    AND NOT EXISTS(SELECT 1 FROM public.mp_plate_provenance p WHERE p.background_sha=NEW.background_sha AND p.oem=NEW.oem
                   AND p.device_profile=NEW.device_profile AND p.background_version=NEW.background_version) THEN
  RAISE EXCEPTION 'Inventory plate % has no recorded provenance',NEW.background_sha USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_inventory_plate_provenance_gate ON public.mp_generation_oem_backgrounds;
CREATE TRIGGER mp_inventory_plate_provenance_gate BEFORE INSERT ON public.mp_generation_oem_backgrounds
 FOR EACH ROW EXECUTE FUNCTION public.mp_inventory_plate_provenance_gate();

-- A registered plate keeps its identity: only status and approval may change.
CREATE OR REPLACE FUNCTION public.mp_oem_background_identity_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF (NEW.oem,NEW.device_profile,NEW.facade_family,NEW.background_version,NEW.season,NEW.width,NEW.height,NEW.background_sha,NEW.evidence_ref,NEW.recorded_by,NEW.recorded_at)
    IS DISTINCT FROM (OLD.oem,OLD.device_profile,OLD.facade_family,OLD.background_version,OLD.season,OLD.width,OLD.height,OLD.background_sha,OLD.evidence_ref,OLD.recorded_by,OLD.recorded_at) THEN
  RAISE EXCEPTION 'a registered background plate keeps its identity' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_oem_background_identity_guard ON public.mp_generation_oem_backgrounds;
CREATE TRIGGER mp_oem_background_identity_guard BEFORE UPDATE ON public.mp_generation_oem_backgrounds
 FOR EACH ROW EXECUTE FUNCTION public.mp_oem_background_identity_guard();
-- The approver of a plate is independent of whoever recorded its provenance.
CREATE OR REPLACE FUNCTION public.mp_plate_approval_independence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.status='approved' AND OLD.status<>'approved' AND EXISTS(SELECT 1 FROM public.mp_plate_provenance p WHERE p.background_sha=NEW.background_sha AND p.recorded_by=NEW.approved_by) THEN
  RAISE EXCEPTION 'a plate is approved by someone other than who recorded its provenance' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_plate_approval_independence ON public.mp_generation_oem_backgrounds;
CREATE TRIGGER mp_plate_approval_independence BEFORE UPDATE ON public.mp_generation_oem_backgrounds
 FOR EACH ROW EXECUTE FUNCTION public.mp_plate_approval_independence();
-- One provider receipt pays for one plate.
CREATE UNIQUE INDEX IF NOT EXISTS mp_plate_provenance_receipt_once ON public.mp_plate_provenance(authorization_id,provider_receipt) WHERE source='produced';

DO $$ DECLARE f text; BEGIN
 FOREACH f IN ARRAY ARRAY['public.mp_admin_request_plate_production(text[],text,text,text,jsonb,integer,integer,integer,timestamptz,text)',
  'public.mp_admin_decide_plate_production(uuid,text)',
  'public.mp_admin_record_plate_provenance(text,text,uuid,text,text,text,text,text,text,integer,text)'] LOOP
  EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM PUBLIC';
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM anon'; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM service_role'; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM sandbox_exec'; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION '||f||' TO authenticated'; END IF;
 END LOOP;
 FOREACH f IN ARRAY ARRAY['public.mp_plate_authorization_guard()','public.mp_inventory_plate_provenance_gate()','public.mp_oem_background_identity_guard()','public.mp_plate_approval_independence()'] LOOP
  EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM PUBLIC';
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM anon'; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM authenticated'; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM service_role'; END IF;
 END LOOP;
END $$;
COMMIT;
