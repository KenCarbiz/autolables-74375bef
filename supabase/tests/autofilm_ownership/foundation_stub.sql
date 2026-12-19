-- Scratch stand-in for the hosted vehicle history foundation. The two custody
-- functions (vehicle_history_next_state, vehicle_history_record_milestone) are
-- copied from pg_get_functiondef on AutoLabels Staging (Dec 7 2026) with three
-- parts cut: the integration_outbox loop, the post_delivery_unwind review insert
-- and the long comments (this harness never turns the outbound flag on and never
-- sends an unwind). Every guard on the paths exercised here is unchanged;
-- the tables carry only the columns and checks those functions touch.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
GRANT anon, authenticated, service_role TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

CREATE TABLE public.tenants (id uuid PRIMARY KEY);
CREATE TABLE public.tenant_members (tenant_id uuid, user_id uuid);
GRANT SELECT ON public.tenant_members TO authenticated;
CREATE TABLE public.vehicle_instances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  store_id uuid, vin text NOT NULL, listing_id uuid,
  custody_state text NOT NULL DEFAULT 'in_stock' CHECK (custody_state IN ('in_stock','sold','awaiting_delivery','delivered','transferred_out','archived')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disposed','cancelled')),
  disposed_at timestamptz, disposition text, opened_reason text NOT NULL DEFAULT 'initial',
  previous_instance_id uuid, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.vehicle_custody_milestones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seq bigserial, tenant_id uuid NOT NULL, instance_id uuid NOT NULL REFERENCES public.vehicle_instances(id),
  vin text NOT NULL, milestone text NOT NULL, from_state text NOT NULL, to_state text NOT NULL, occurred_at timestamptz NOT NULL,
  occurred_tz text, source text NOT NULL CHECK (source IN ('staff','dms','autocurb','feed_review','integration','backfill')),
  source_ref text, confirmed_by uuid, corrects_id uuid, reason text, causation_event_id uuid, idempotency_key text,
  source_revision bigint, created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vehicle_custody_milestones_terminal_check CHECK ((((milestone <> 'sale_voided'::text) OR ((from_state = ANY (ARRAY['sold'::text, 'awaiting_delivery'::text])) AND (to_state = 'in_stock'::text))) AND ((milestone <> ALL (ARRAY['delivery_corrected'::text, 'post_delivery_unwind'::text])) OR ((from_state = 'delivered'::text) AND (to_state = 'delivered'::text))) AND ((from_state <> ALL (ARRAY['delivered'::text, 'transferred_out'::text])) OR (to_state = from_state)))));
CREATE UNIQUE INDEX ON public.vehicle_custody_milestones (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE FUNCTION public.vehicle_history_is_manager(p_tenant uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.vehicle_history_flag(p_tenant uuid, p_store uuid, p_key text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT p_key = 'lifecycle.emergency_hold' AND current_setting('test.hold', true) = 'on' $$;
CREATE FUNCTION public.vehicle_history_audit_write(p_tenant uuid, p_action text, p_entity_type text, p_entity_id text, p_reason text, p_before jsonb, p_after jsonb)
  RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;
CREATE OR REPLACE FUNCTION public.vehicle_history_is_service()
 RETURNS boolean LANGUAGE sql STABLE SET search_path TO '' AS $function$
  SELECT COALESCE(current_setting('role', true), '') = 'service_role'
      OR COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '') = 'service_role';
$function$;

CREATE OR REPLACE FUNCTION public.vehicle_history_next_state(p_from text, p_milestone text)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO '' AS $function$
  SELECT CASE
    WHEN p_from = 'in_stock'          AND p_milestone = 'sold'              THEN 'sold'
    WHEN p_from = 'in_stock'          AND p_milestone = 'transferred_out'   THEN 'transferred_out'
    WHEN p_from = 'in_stock'          AND p_milestone = 'archived'          THEN 'archived'
    WHEN p_from = 'sold'              AND p_milestone = 'awaiting_delivery' THEN 'awaiting_delivery'
    WHEN p_from IN ('sold','awaiting_delivery') AND p_milestone = 'delivered' THEN 'delivered'
    WHEN p_from IN ('sold','awaiting_delivery') AND p_milestone = 'sale_voided' THEN 'in_stock'
    WHEN p_from = 'delivered'         AND p_milestone = 'delivery_corrected' THEN 'delivered'
    WHEN p_from = 'delivered'         AND p_milestone = 'post_delivery_unwind' THEN 'delivered'
    WHEN p_from = 'archived'          AND p_milestone = 'restored'          THEN 'in_stock'
    ELSE NULL
  END;
$function$;

CREATE OR REPLACE FUNCTION public.vehicle_history_record_milestone(p_instance_id uuid, p_milestone text, p_occurred_at timestamp with time zone, p_occurred_tz text, p_source text, p_source_ref text, p_reason text, p_corrects_id uuid DEFAULT NULL::uuid, p_causation_event_id uuid DEFAULT NULL::uuid, p_idempotency_key text DEFAULT NULL::text, p_source_revision bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  i public.vehicle_instances%ROWTYPE;
  dup public.vehicle_custody_milestones%ROWTYPE;
  tgt public.vehicle_custody_milestones%ROWTYPE;
  v_actor uuid := (SELECT auth.uid());
  v_service boolean := public.vehicle_history_is_service();
  v_correction boolean := p_milestone IN ('sale_voided','delivery_corrected','post_delivery_unwind');
  v_next text;
  v_id uuid;
  v_event text;
  v_last_at timestamptz;
  c record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('vehicle_history.episode:' || p_instance_id::text, 0));
  SELECT * INTO i FROM public.vehicle_instances WHERE id = p_instance_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown_instance'; END IF;
  IF NOT (public.vehicle_history_is_manager(i.tenant_id) OR v_service) THEN
    RAISE EXCEPTION 'not_authorized';
  END IF;
  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO dup FROM public.vehicle_custody_milestones
     WHERE tenant_id = i.tenant_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF dup.instance_id = i.id AND dup.milestone = p_milestone AND dup.source = p_source
         AND dup.corrects_id IS NOT DISTINCT FROM p_corrects_id AND dup.source_ref IS NOT DISTINCT FROM p_source_ref
         AND dup.source_revision IS NOT DISTINCT FROM p_source_revision THEN
        RETURN jsonb_build_object('milestone_id', dup.id, 'custody_state', i.custody_state, 'duplicate', true);
      END IF;
      RAISE EXCEPTION 'idempotency_key_conflict';
    END IF;
  END IF;
  IF public.vehicle_history_flag(i.tenant_id, i.store_id, 'lifecycle.emergency_hold') THEN
    RAISE EXCEPTION 'emergency_hold';
  END IF;
  IF p_occurred_at IS NULL OR p_occurred_at > now() + interval '5 minutes' THEN RAISE EXCEPTION 'invalid_occurred_at'; END IF;
  IF p_source IS NULL THEN RAISE EXCEPTION 'source_required'; END IF;
  IF (v_correction OR p_milestone = 'restored') AND (p_reason IS NULL OR length(trim(p_reason)) < 5) THEN
    RAISE EXCEPTION 'reason_required';
  END IF;
  IF i.custody_state IN ('delivered','transferred_out') AND p_milestone NOT IN ('delivery_corrected','post_delivery_unwind') THEN
    RAISE EXCEPTION 'delivered_is_terminal: % episode accepts only corrections, got %', i.custody_state, p_milestone;
  END IF;
  IF v_correction THEN
    IF p_corrects_id IS NULL THEN RAISE EXCEPTION 'correction_reference_required'; END IF;
    IF v_actor IS NULL AND NOT (v_service AND p_causation_event_id IS NOT NULL) THEN
      RAISE EXCEPTION 'correction_actor_required';
    END IF;
    IF p_milestone = 'post_delivery_unwind' AND (v_actor IS NULL OR NOT public.vehicle_history_is_manager(i.tenant_id)) THEN
      RAISE EXCEPTION 'post_delivery_unwind_requires_manager';
    END IF;
    SELECT * INTO tgt FROM public.vehicle_custody_milestones m WHERE m.id = p_corrects_id AND m.instance_id = i.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'corrects_unknown_milestone'; END IF;
    IF EXISTS (SELECT 1 FROM public.vehicle_custody_milestones m WHERE m.corrects_id = tgt.id) THEN
      RAISE EXCEPTION 'already_corrected';
    END IF;
    IF p_milestone = 'sale_voided' THEN
      IF tgt.milestone <> 'sold' OR EXISTS (SELECT 1 FROM public.vehicle_custody_milestones m
          WHERE m.instance_id = i.id AND m.milestone = 'sold' AND m.seq > tgt.seq) THEN
        RAISE EXCEPTION 'sale_voided_must_correct_current_sale';
      END IF;
    ELSIF tgt.milestone NOT IN ('delivered','delivery_corrected') OR EXISTS (SELECT 1 FROM public.vehicle_custody_milestones m
          WHERE m.instance_id = i.id AND m.milestone IN ('delivered','delivery_corrected') AND m.seq > tgt.seq) THEN
      RAISE EXCEPTION 'correction_must_target_current_delivery';
    END IF;
  ELSIF p_corrects_id IS NOT NULL THEN
    RAISE EXCEPTION 'corrects_only_on_correction_milestones';
  END IF;
  IF p_source_revision IS NOT NULL THEN
    IF p_source_ref IS NULL THEN RAISE EXCEPTION 'source_ref_required_with_revision'; END IF;
    IF EXISTS (SELECT 1 FROM public.vehicle_custody_milestones m
                WHERE m.tenant_id = i.tenant_id AND m.source = p_source AND m.source_ref = p_source_ref
                  AND m.source_revision >= p_source_revision) THEN
      RAISE EXCEPTION 'stale_source_revision';
    END IF;
  END IF;
  IF NOT v_correction AND p_source IN ('dms','autocurb','integration') THEN
    SELECT max(m.occurred_at) INTO v_last_at FROM public.vehicle_custody_milestones m WHERE m.instance_id = i.id;
    IF v_last_at IS NOT NULL AND p_occurred_at < v_last_at THEN RAISE EXCEPTION 'stale_occurred_at'; END IF;
  END IF;
  v_next := public.vehicle_history_next_state(i.custody_state, p_milestone);
  IF v_next IS NULL THEN RAISE EXCEPTION 'invalid_transition: % -> %', i.custody_state, p_milestone; END IF;
  INSERT INTO public.vehicle_custody_milestones (tenant_id, instance_id, vin, milestone, from_state, to_state,
      occurred_at, occurred_tz, source, source_ref, confirmed_by, corrects_id, reason, causation_event_id,
      idempotency_key, source_revision)
  VALUES (i.tenant_id, i.id, i.vin, p_milestone, i.custody_state, v_next, p_occurred_at, p_occurred_tz,
      p_source, p_source_ref, v_actor, p_corrects_id, p_reason, p_causation_event_id,
      p_idempotency_key, p_source_revision)
  RETURNING id INTO v_id;
  PERFORM set_config('vehicle_history.custody_writer', 'on', true);
  UPDATE public.vehicle_instances SET
    custody_state = v_next,
    status = CASE WHEN v_next IN ('delivered','transferred_out') THEN 'disposed' ELSE 'active' END,
    disposed_at = CASE WHEN v_next IN ('delivered','transferred_out') THEN COALESCE(
      CASE WHEN p_milestone = 'delivery_corrected' THEN p_occurred_at END, disposed_at, p_occurred_at)
      WHEN v_next = 'in_stock' THEN NULL ELSE disposed_at END,
    disposition = CASE WHEN p_milestone = 'post_delivery_unwind' THEN 'return'
      WHEN v_next = 'delivered' THEN 'retail_sale' WHEN v_next = 'transferred_out' THEN 'transfer'
      WHEN v_next = 'in_stock' THEN NULL ELSE disposition END
  WHERE id = i.id;
  PERFORM set_config('vehicle_history.custody_writer', '', true);
  PERFORM public.vehicle_history_audit_write(i.tenant_id, 'custody.' || p_milestone, 'vehicle_instance', i.id::text, p_reason,
    jsonb_build_object('custody_state', i.custody_state),
    jsonb_build_object('custody_state', v_next, 'milestone_id', v_id));
  RETURN jsonb_build_object('milestone_id', v_id, 'custody_state', v_next);
END; $function$;
