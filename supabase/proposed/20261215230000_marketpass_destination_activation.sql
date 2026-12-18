-- PROPOSED ONLY: scratch certification, never a hosted migration until Ken
-- authorizes it. Applies after 20261215220000_marketpass_photographic_design_authority.
--
-- Per-destination generation activation. Activating Inventory never activates
-- MarketPASS, and Customer Room can never be activated here at all.
--  * A destination is active only when its latest activation record says so;
--    there is no default-on and no shared switch between destinations.
--  * Activation is requested by one Super Admin and approved by another.
--  * Inventory activation is refused while mp_inventory_generation_readiness()
--    reports any blocker; MarketPASS activation is refused outright in this
--    build (its photographic approval and calibration are outstanding).
--  * Admissibility is re-read at every lease, at dispatch and at review, and
--    now includes the destination: when a destination is deactivated its
--    queued jobs are cancelled at once (reservations released), a leased job
--    is cancelled before any spend, an in-flight (dispatched) job only
--    reconciles the charge already incurred, and its output cannot be
--    approved while the destination is inactive.
--  * Every new generation job must name an active destination. This sits
--    under the global control, which in this build still has no live mode, so
--    nothing here can start real generation on its own.
BEGIN;

CREATE TABLE IF NOT EXISTS public.mp_generation_destination_activations (
 id bigserial PRIMARY KEY,
 destination text NOT NULL CHECK (destination IN ('inventory','marketpass')),
 active boolean NOT NULL,
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 256),
 requested_by uuid NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','superseded')),
 decided_by uuid, decided_at timestamptz,
 readiness jsonb,
 approval_mode text CHECK (approval_mode IN ('single-owner','two-admin')),
 CHECK ((status='pending')=(decided_by IS NULL)),
 CONSTRAINT mp_dest_activation_independent_or_owner CHECK (status<>'approved' OR NOT active OR decided_by<>requested_by OR approval_mode='single-owner'),
 CONSTRAINT mp_dest_activation_marketpass_never_active CHECK (destination<>'marketpass' OR status<>'approved' OR NOT active)
);
-- MarketPASS can never be approved active in this build, not even by the table owner.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.mp_generation_destination_activations'::regclass AND conname='mp_dest_activation_marketpass_never_active') THEN
  ALTER TABLE public.mp_generation_destination_activations ADD CONSTRAINT mp_dest_activation_marketpass_never_active CHECK (destination<>'marketpass' OR status<>'approved' OR NOT active);
 END IF;
END $$;
ALTER TABLE public.mp_generation_destination_activations ADD COLUMN IF NOT EXISTS approval_mode text CHECK (approval_mode IN ('single-owner','two-admin'));
DO $$ DECLARE c text; BEGIN
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='public.mp_generation_destination_activations'::regclass AND contype='c'
   AND conname<>'mp_dest_activation_independent_or_owner' AND pg_get_constraintdef(oid) LIKE '%decided_by <> requested_by%' LOOP
  EXECUTE format('ALTER TABLE public.mp_generation_destination_activations DROP CONSTRAINT %I',c);
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.mp_generation_destination_activations'::regclass AND conname='mp_dest_activation_independent_or_owner') THEN
  ALTER TABLE public.mp_generation_destination_activations ADD CONSTRAINT mp_dest_activation_independent_or_owner
   CHECK (status<>'approved' OR NOT active OR decided_by<>requested_by OR approval_mode='single-owner');
 END IF;
END $$;
DROP TRIGGER IF EXISTS mp_dest_activation_single_owner ON public.mp_generation_destination_activations;
CREATE TRIGGER mp_dest_activation_single_owner BEFORE INSERT OR UPDATE ON public.mp_generation_destination_activations
 FOR EACH ROW EXECUTE FUNCTION public.mp_single_owner_decision_guard();
-- Earlier scratch shape: one check forbade any self-decision. Deactivation is
-- the safe direction, so one Super Admin may now stop a destination alone.
DO $$ DECLARE c text; BEGIN
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='public.mp_generation_destination_activations'::regclass AND contype='c'
   AND pg_get_constraintdef(oid) LIKE '%decided_by <> requested_by%' AND pg_get_constraintdef(oid) NOT LIKE '%active%' LOOP
  EXECUTE format('ALTER TABLE public.mp_generation_destination_activations DROP CONSTRAINT %I',c);
 END LOOP;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS mp_dest_activation_one_pending ON public.mp_generation_destination_activations(destination) WHERE status='pending';
ALTER TABLE public.mp_generation_destination_activations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_generation_destination_activations FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON public.mp_generation_destination_activations FROM anon'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'REVOKE ALL ON public.mp_generation_destination_activations FROM authenticated'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE 'REVOKE ALL ON public.mp_generation_destination_activations FROM service_role'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN EXECUTE 'REVOKE ALL ON public.mp_generation_destination_activations FROM sandbox_exec'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mp_dest_activation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'pending' OR NEW.decided_by IS NOT NULL THEN RAISE EXCEPTION 'an activation starts as a request' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP<>'UPDATE' OR OLD.status<>'pending' OR NEW.status NOT IN ('approved','rejected','superseded')
    OR (to_jsonb(NEW)-'status'-'decided_by'-'decided_at'-'readiness'-'approval_mode') IS DISTINCT FROM (to_jsonb(OLD)-'status'-'decided_by'-'decided_at'-'readiness'-'approval_mode') THEN
  RAISE EXCEPTION 'activation records are immutable once decided' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_dest_activation_guard ON public.mp_generation_destination_activations;
CREATE TRIGGER mp_dest_activation_guard BEFORE INSERT OR UPDATE OR DELETE ON public.mp_generation_destination_activations
 FOR EACH ROW EXECUTE FUNCTION public.mp_dest_activation_guard();
DROP TRIGGER IF EXISTS mp_dest_activation_no_truncate ON public.mp_generation_destination_activations;
CREATE TRIGGER mp_dest_activation_no_truncate BEFORE TRUNCATE ON public.mp_generation_destination_activations
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_photo_evidence_immutable();

CREATE OR REPLACE FUNCTION public.mp_generation_destination_active(p_destination text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((SELECT active FROM public.mp_generation_destination_activations
                  WHERE destination=p_destination AND status='approved' ORDER BY id DESC LIMIT 1),false) $$;

-- Every Inventory-specific gate, each with the reason it is not met.
CREATE OR REPLACE FUNCTION public.mp_inventory_generation_readiness() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE b text[]:=ARRAY[]::text[]; c text; p text; o text;
BEGIN
 FOREACH c IN ARRAY ARRAY['RI-01','RI-02','RI-03','RI-04'] LOOP
  IF NOT (public.mp_composition_design_state(c)->>'eligible')::boolean THEN
   b:=b||(SELECT coalesce(array_agg(c||':'||x),ARRAY[]::text[]) FROM jsonb_array_elements_text(public.mp_composition_design_state(c)->'blockers') x); END IF;
 END LOOP;
 FOREACH p IN ARRAY ARRAY['ri-signature-straight','ri-sport-turned'] LOOP
  IF NOT EXISTS(SELECT 1 FROM public.mp_composition_camera_profiles WHERE id=p AND calibration='calibrated') THEN b:=b||('camera-not-calibrated:'||p); END IF;
  IF NOT EXISTS(SELECT 1 FROM public.mp_camera_design_targets WHERE camera_profile=p AND status='certified') THEN b:=b||('camera-targets-not-certified:'||p); END IF;
 END LOOP;
 FOREACH p IN ARRAY ARRAY['inventory-oem-signature-3x2','inventory-oem-signature-4x3'] LOOP
  IF NOT EXISTS(SELECT 1 FROM public.mp_photographic_design_revisions WHERE kind='native-profile' AND subject=p AND status='certified') THEN
   b:=b||('native-profile-not-certified:'||p); END IF;
 END LOOP;
 FOREACH o IN ARRAY ARRAY['infiniti','hyundai'] LOOP
  IF NOT EXISTS(SELECT 1 FROM public.mp_generation_oem_catalogs WHERE oem=o AND status='pinned') THEN b:=b||('oem-catalog-not-pinned:'||o); END IF;
  IF NOT EXISTS(SELECT 1 FROM public.mp_generation_oem_catalogs c JOIN public.mp_generation_evidence_reviews r ON r.subject_kind='catalog' AND r.subject=c.catalog_sha256
                WHERE c.oem=o AND c.status='pinned') THEN b:=b||('oem-catalog-not-reviewed:'||o); END IF;
  FOREACH p IN ARRAY ARRAY['straight-on','angled'] LOOP
   IF NOT EXISTS(SELECT 1 FROM public.mp_generation_oem_backgrounds WHERE oem=o AND background_version=p AND status='approved'
                 AND device_profile IN ('inventory-oem-signature-3x2','inventory-oem-signature-4x3')) THEN
    b:=b||('master-plate-not-approved:'||o||':'||p); END IF;
  END LOOP;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM public.mp_generation_price_book WHERE active) THEN b:=b||'no-active-price'::text; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.mp_generation_budget WHERE period_start=date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date AND NOT frozen) THEN
  b:=b||'no-open-budget-this-month'::text; END IF;
 IF to_regclass('public.mp_generation_unreconciled_dispatches') IS NOT NULL
    AND EXISTS(SELECT 1 FROM public.mp_generation_unreconciled_dispatches) THEN b:=b||'unreconciled-provider-requests'::text; END IF;
 -- A later migration that re-creates mp_generation_spec_admissible would drop
 -- the destination gate silently; activation stays impossible until it is back.
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.mp_generation_spec_admissible(jsonb)') AND prosrc LIKE '%mp_generation_destination_active%') THEN
  b:=b||'admissibility-destination-gate-missing'::text; END IF;
 IF (SELECT mode FROM public.mp_generation_control WHERE singleton) IS DISTINCT FROM 'live' THEN b:=b||'no-live-mode-in-this-build'::text; END IF;
 RETURN jsonb_build_object('destination','inventory','ready',cardinality(b)=0,'blockers',to_jsonb(b),'checkedAt',clock_timestamp());
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_request_destination_activation(p_destination text,p_active boolean,p_reason text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_id bigint;
BEGIN
 IF p_destination='customer-room' THEN RAISE EXCEPTION 'Customer Room cannot be activated for generation' USING ERRCODE='55000'; END IF;
 IF p_destination NOT IN ('inventory','marketpass') OR p_active IS NULL THEN RAISE EXCEPTION 'invalid activation request' USING ERRCODE='22023'; END IF;
 INSERT INTO public.mp_generation_destination_activations(destination,active,reason,requested_by) VALUES (p_destination,p_active,btrim(p_reason),v_actor) RETURNING id INTO v_id;
 RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_decide_destination_activation(p_id bigint,p_decision text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); r public.mp_generation_destination_activations%ROWTYPE; rd jsonb; n integer; m text;
BEGIN
 IF p_decision NOT IN ('approved','rejected') THEN RAISE EXCEPTION 'decision must be approved or rejected' USING ERRCODE='22023'; END IF;
 SELECT * INTO r FROM public.mp_generation_destination_activations WHERE id=p_id;
 IF FOUND THEN PERFORM pg_advisory_xact_lock(hashtextextended('mp-destination-activation:'||r.destination,0)); END IF;
 SELECT * INTO r FROM public.mp_generation_destination_activations WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR r.status<>'pending' THEN RAISE EXCEPTION 'no pending activation request' USING ERRCODE='55000'; END IF;
 IF p_decision='approved' THEN
  m:=public.mp_business_approval(r.requested_by,v_actor);
  IF m='single-owner' AND r.active THEN
   RAISE EXCEPTION 'under the single-owner policy activation is authorized with mp_owner_activate_destination and its confirmation' USING ERRCODE='55000'; END IF;
 END IF;
 IF p_decision='approved' AND r.active THEN
  IF r.destination='marketpass' THEN RAISE EXCEPTION 'MarketPASS generation cannot be activated in this build' USING ERRCODE='55000'; END IF;
  rd:=public.mp_inventory_generation_readiness();
  IF NOT (rd->>'ready')::boolean THEN RAISE EXCEPTION 'Inventory is not ready: %',rd->>'blockers' USING ERRCODE='55000'; END IF;
 END IF;
 UPDATE public.mp_generation_destination_activations SET status=p_decision,decided_by=v_actor,decided_at=clock_timestamp(),readiness=rd,approval_mode=m WHERE id=p_id;
 RETURN jsonb_build_object('id',p_id,'destination',r.destination,'active',r.active,'status',p_decision);
END $$;

-- Single-owner production activation: the platform owner's explicit, typed
-- authorization, refused unless readiness reports no blocker. MarketPASS and
-- Customer Room can never be activated.
CREATE OR REPLACE FUNCTION public.mp_owner_activate_destination(p_destination text,p_reason text,p_confirmation text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); rd jsonb; v_id bigint;
BEGIN
 IF p_destination IS DISTINCT FROM 'inventory' THEN RAISE EXCEPTION 'only Inventory generation can be activated in this build' USING ERRCODE='55000'; END IF;
 IF public.mp_approval_mode()<>'single-owner' OR v_actor IS DISTINCT FROM public.mp_platform_owner() THEN
  RAISE EXCEPTION 'owner activation is available only to the platform owner under the single-owner policy' USING ERRCODE='42501'; END IF;
 IF p_confirmation IS NULL OR p_confirmation !~ '^ACTIVATE INVENTORY GENERATION [a-f0-9]{12}$' THEN
  RAISE EXCEPTION 'type ACTIVATE INVENTORY GENERATION followed by the code from mp_owner_activation_challenge' USING ERRCODE='22023'; END IF;
 -- The code is single-use, issued to this owner within the last 10 minutes.
 UPDATE public.mp_owner_activation_challenges SET used_at=clock_timestamp()
  WHERE nonce=right(p_confirmation,12) AND owner_id=v_actor AND used_at IS NULL AND issued_at>clock_timestamp()-interval '10 minutes';
 IF NOT FOUND THEN RAISE EXCEPTION 'the activation code is unknown, used or expired; request a new one' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-destination-activation:inventory',0));
 rd:=public.mp_inventory_generation_readiness();
 IF NOT (rd->>'ready')::boolean THEN RAISE EXCEPTION 'Inventory is not ready: %',rd->>'blockers' USING ERRCODE='55000'; END IF;
 UPDATE public.mp_generation_destination_activations SET status='superseded',decided_by=v_actor,decided_at=clock_timestamp()
  WHERE destination='inventory' AND status='pending';
 INSERT INTO public.mp_generation_destination_activations(destination,active,reason,requested_by) VALUES ('inventory',true,btrim(p_reason),v_actor) RETURNING id INTO v_id;
 UPDATE public.mp_generation_destination_activations SET status='approved',decided_by=v_actor,decided_at=clock_timestamp(),readiness=rd,approval_mode='single-owner' WHERE id=v_id;
 RETURN jsonb_build_object('id',v_id,'destination','inventory','active',true,'status','approved','approvalMode','single-owner');
END $$;

-- Destination becomes part of admissibility. The previous body is kept under a
-- new name and wrapped, so every caller (claim, dispatch, review, enqueue)
-- sees the destination check without being rewritten.
DO $$ BEGIN
 IF to_regprocedure('public.mp_generation_spec_admissible_core(jsonb)') IS NULL THEN
  ALTER FUNCTION public.mp_generation_spec_admissible(jsonb) RENAME TO mp_generation_spec_admissible_core;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.mp_generation_spec_admissible(p_spec jsonb) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c text;
BEGIN
 IF NOT public.mp_generation_destination_active(p_spec->>'destination') THEN
  RETURN 'destination-not-active:'||coalesce(p_spec->>'destination','(none)'); END IF;
 c:=public.mp_generation_spec_admissible_core(p_spec);
 IF c<>'ok' THEN RETURN c; END IF;
 IF to_regprocedure('public.mp_generation_evidence_reviewed(jsonb)') IS NOT NULL AND NOT public.mp_generation_evidence_reviewed(p_spec) THEN
  RETURN 'configuration-evidence-not-independently-reviewed'; END IF;
 RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public.mp_generation_spec_admissible(jsonb),public.mp_generation_spec_admissible_core(jsonb) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_spec_admissible(jsonb),public.mp_generation_spec_admissible_core(jsonb) FROM anon'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_spec_admissible(jsonb),public.mp_generation_spec_admissible_core(jsonb) FROM authenticated'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_spec_admissible(jsonb),public.mp_generation_spec_admissible_core(jsonb) FROM service_role'; END IF;
END $$;

-- After a stop, queued work for that destination is cancelled and its
-- reservations released. The stop itself never drains: it only writes the
-- activation row under the destination lock, so it cannot deadlock with an
-- enqueue or a worker and cannot be rolled back by one. Leased and dispatched
-- jobs are left to the claim and dispatch checks, which never spend for an
-- inactive destination. A queued job that already recorded a provider request
-- (it may have been billed) is left for the reconcile path. Jobs another
-- session holds are skipped rather than waited for.
CREATE OR REPLACE FUNCTION public.mp_generation_drain_destination(p_destination text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c uuid; j uuid; n integer:=0;
BEGIN
 IF public.mp_generation_destination_active(p_destination) THEN RETURN 0; END IF;
 FOR c IN SELECT x.id FROM public.mp_generation_jobs x WHERE x.state='queued' AND x.spec->>'destination'=p_destination
   AND NOT EXISTS(SELECT 1 FROM public.mp_generation_provider_requests q WHERE q.dispatch_key=x.dispatch_key) ORDER BY x.created_at LOOP
  SELECT x.id INTO j FROM public.mp_generation_jobs x WHERE x.id=c AND x.state='queued' FOR UPDATE SKIP LOCKED;
  CONTINUE WHEN j IS NULL;
  PERFORM public.mp_generation_release(j,'cancelled','destination deactivated: '||p_destination);
  n:=n+1; j:=NULL;
 END LOOP;
 RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_drain_destination(p_destination text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super();
BEGIN
 IF p_destination NOT IN ('inventory','marketpass') THEN RAISE EXCEPTION 'invalid destination' USING ERRCODE='22023'; END IF;
 IF public.mp_generation_destination_active(p_destination) THEN RAISE EXCEPTION 'stop the destination before draining it' USING ERRCODE='55000'; END IF;
 RETURN jsonb_build_object('destination',p_destination,'queuedJobsCancelled',public.mp_generation_drain_destination(p_destination));
END $$;
REVOKE ALL ON FUNCTION public.mp_generation_drain_destination(text) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_drain_destination(text) FROM anon'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_drain_destination(text) FROM authenticated'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_drain_destination(text) FROM service_role'; END IF;
END $$;

-- The kill switch: one Super Admin stops a destination at once. Any pending
-- activation request for it is superseded. It touches only activation rows, so
-- it cannot lose a deadlock; draining is the separate call above.
CREATE OR REPLACE FUNCTION public.mp_admin_deactivate_destination(p_destination text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_id bigint;
BEGIN
 IF p_destination NOT IN ('inventory','marketpass') THEN RAISE EXCEPTION 'invalid destination' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-destination-activation:'||p_destination,0));
 UPDATE public.mp_generation_destination_activations SET status='superseded',decided_by=v_actor,decided_at=clock_timestamp()
  WHERE destination=p_destination AND status='pending';
 INSERT INTO public.mp_generation_destination_activations(destination,active,reason,requested_by) VALUES (p_destination,false,btrim(p_reason),v_actor) RETURNING id INTO v_id;
 UPDATE public.mp_generation_destination_activations SET status='approved',decided_by=v_actor,decided_at=clock_timestamp() WHERE id=v_id;
 RETURN jsonb_build_object('id',v_id,'destination',p_destination,'active',false,'status','approved');
END $$;

-- The first request record precedes the only provider send, so it is refused
-- for an inactive destination; replays of an existing record and charge claims
-- (spend already incurred) are unaffected.
CREATE OR REPLACE FUNCTION public.mp_generation_request_destination_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE d text;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'provider requests are recorded only under READ COMMITTED, so a stop is never hidden by an older snapshot' USING ERRCODE='25001'; END IF;
 SELECT spec->>'destination' INTO d FROM public.mp_generation_jobs WHERE id=NEW.job_id;
 -- Shared with every record, exclusive in a deactivation: a stop waits for
 -- records already in flight to commit, and a record waits for a stop.
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('mp-destination-activation:'||coalesce(d,'(none)'),0));
 IF NOT public.mp_generation_destination_active(d) THEN
  RAISE EXCEPTION 'generation destination % is not active; nothing may be sent',coalesce(d,'(none)') USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_generation_request_destination_gate ON public.mp_generation_provider_requests;
CREATE TRIGGER mp_generation_request_destination_gate BEFORE INSERT ON public.mp_generation_provider_requests
 FOR EACH ROW EXECUTE FUNCTION public.mp_generation_request_destination_gate();
REVOKE ALL ON FUNCTION public.mp_generation_request_destination_gate() FROM PUBLIC;

-- New jobs must name an active destination (Customer Room is never one).
CREATE OR REPLACE FUNCTION public.mp_generation_job_destination_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'generation jobs are created only under READ COMMITTED' USING ERRCODE='25001'; END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('mp-destination-activation:'||coalesce(NEW.spec->>'destination','(none)'),0));
 IF NOT public.mp_generation_destination_active(NEW.spec->>'destination') THEN
  RAISE EXCEPTION 'generation destination % is not active',coalesce(NEW.spec->>'destination','(none)') USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_generation_job_destination_gate ON public.mp_generation_jobs;
CREATE TRIGGER mp_generation_job_destination_gate BEFORE INSERT ON public.mp_generation_jobs
 FOR EACH ROW EXECUTE FUNCTION public.mp_generation_job_destination_gate();

DO $$ DECLARE f text; BEGIN
 FOREACH f IN ARRAY ARRAY['public.mp_generation_destination_active(text)','public.mp_inventory_generation_readiness()',
  'public.mp_admin_request_destination_activation(text,boolean,text)','public.mp_admin_decide_destination_activation(bigint,text)',
  'public.mp_admin_deactivate_destination(text,text)','public.mp_admin_drain_destination(text)','public.mp_owner_activate_destination(text,text,text)'] LOOP
  EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM PUBLIC';
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM anon'; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM sandbox_exec'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_request_destination_activation(text,boolean,text) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_decide_destination_activation(bigint,text) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_deactivate_destination(text,text) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_drain_destination(text) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_owner_activate_destination(text,text,text) TO authenticated';
  EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_destination_active(text),public.mp_inventory_generation_readiness() FROM authenticated';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_generation_destination_active(text) TO service_role';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_inventory_generation_readiness() TO service_role';
 END IF;
END $$;
-- Trigger functions are never called directly; remove every default grant.
DO $$ DECLARE f text; r text; BEGIN
 FOREACH f IN ARRAY ARRAY['public.mp_dest_activation_guard()','public.mp_generation_job_destination_gate()','public.mp_generation_request_destination_gate()',
  'public.mp_generation_provider_evidence_guard()'] LOOP
  IF to_regprocedure(f) IS NULL THEN CONTINUE; END IF;
  EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM '||r; END IF;
  END LOOP;
 END LOOP;
END $$;
COMMIT;
