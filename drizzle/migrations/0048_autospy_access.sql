-- AutoSpy access foundation: paid entitlements per rooftop + OEM, the release
-- switch, the billing event ledger and an append-only audit.
--
-- Deny by default. None of these tables has a policy for anon or
-- authenticated: the browser never reads them. The autospy edge function
-- verifies the caller, then reads them with the service role and returns only
-- booleans (see src/lib/autospy/access.ts). A dealer without a live paid row
-- gets nothing, and no role, platform admin included, stands in for one.
--
-- Billing is single-writer: AutoCurb's billing webhook calls
-- autospy_apply_billing_event. Nothing here charges, and the global release
-- switch starts OFF. Idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS public.autospy_entitlements (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  rooftop_id           text NOT NULL CHECK (length(rooftop_id) BETWEEN 1 AND 200),
  oem                  text NOT NULL CHECK (oem = upper(oem) AND length(oem) BETWEEN 2 AND 40),
  plan                 text NOT NULL CHECK (plan IN ('autospy', 'autospy_premium')),
  status               text NOT NULL CHECK (status IN ('active', 'pending_payment', 'past_due', 'canceled', 'expired', 'revoked')),
  paid_through         timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  source               text NOT NULL CHECK (source IN ('billing', 'operator_pilot')),
  billing_ref          text,
  version              bigint NOT NULL DEFAULT 1,
  last_event_at        timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, rooftop_id, oem)
);
ALTER TABLE public.autospy_entitlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_entitlements FROM anon, authenticated;

-- scope is 'global' or 'tenant:<uuid>'. Global must be on AND no tenant row may
-- be off. These rows only ever restrict; they cannot grant.
CREATE TABLE IF NOT EXISTS public.autospy_release_controls (
  scope      text PRIMARY KEY CHECK (scope = 'global' OR scope ~ '^tenant:[0-9a-f-]{36}$'),
  enabled    boolean NOT NULL DEFAULT false,
  reason     text,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.autospy_release_controls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_release_controls FROM anon, authenticated;
INSERT INTO public.autospy_release_controls (scope, enabled, reason)
VALUES ('global', false, 'AutoSpy ships switched off')
ON CONFLICT (scope) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.autospy_billing_events (
  provider_event_id text PRIMARY KEY,
  tenant_id         uuid NOT NULL,
  rooftop_id        text NOT NULL,
  oem               text NOT NULL,
  event_created_at  timestamptz NOT NULL,
  payload_sha256    text NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  outcome           text NOT NULL,
  received_at       timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.autospy_billing_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_billing_events FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.autospy_audit (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid,
  rooftop_id  text,
  actor_id    uuid,
  actor_kind  text NOT NULL CHECK (actor_kind IN ('staff', 'operator', 'billing', 'system')),
  action      text NOT NULL,
  subject     text,
  before      jsonb,
  after       jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.autospy_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_audit FROM anon, authenticated;
CREATE INDEX IF NOT EXISTS autospy_audit_scope_idx ON public.autospy_audit (tenant_id, rooftop_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.autospy_audit_append_only()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'autospy_audit is append-only';
END;
$$;
DROP TRIGGER IF EXISTS autospy_audit_no_change ON public.autospy_audit;
CREATE TRIGGER autospy_audit_no_change BEFORE UPDATE OR DELETE ON public.autospy_audit
  FOR EACH ROW EXECUTE FUNCTION public.autospy_audit_append_only();

-- Applies one verified billing event. Duplicate event ids are ignored; an event
-- older than the last one applied to the same entitlement is recorded and
-- ignored, so out-of-order webhook delivery cannot roll a status back.
CREATE OR REPLACE FUNCTION public.autospy_apply_billing_event(
  p_event_id         text,
  p_tenant_id        uuid,
  p_rooftop_id       text,
  p_oem              text,
  p_plan             text,
  p_status           text,
  p_paid_through     timestamptz,
  p_cancel_at_end    boolean,
  p_billing_ref      text,
  p_event_created_at timestamptz,
  p_payload_sha256   text
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_oem      text := upper(trim(p_oem));
  v_existing public.autospy_entitlements%ROWTYPE;
  v_outcome  text;
BEGIN
  IF p_event_id IS NULL OR p_tenant_id IS NULL OR p_rooftop_id IS NULL OR v_oem = '' OR p_event_created_at IS NULL THEN
    RAISE EXCEPTION 'autospy_apply_billing_event: missing required field';
  END IF;

  INSERT INTO public.autospy_billing_events (provider_event_id, tenant_id, rooftop_id, oem, event_created_at, payload_sha256, outcome)
  VALUES (p_event_id, p_tenant_id, p_rooftop_id, v_oem, p_event_created_at, p_payload_sha256, 'pending')
  ON CONFLICT (provider_event_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN 'duplicate';
  END IF;

  SELECT * INTO v_existing FROM public.autospy_entitlements
   WHERE tenant_id = p_tenant_id AND rooftop_id = p_rooftop_id AND oem = v_oem
   FOR UPDATE;

  IF FOUND AND v_existing.last_event_at IS NOT NULL AND v_existing.last_event_at > p_event_created_at THEN
    v_outcome := 'stale_ignored';
  ELSIF FOUND THEN
    UPDATE public.autospy_entitlements
       SET plan = p_plan, status = p_status, paid_through = p_paid_through,
           cancel_at_period_end = coalesce(p_cancel_at_end, false), billing_ref = p_billing_ref,
           source = 'billing', version = version + 1, last_event_at = p_event_created_at, updated_at = now()
     WHERE id = v_existing.id;
    v_outcome := 'applied';
  ELSE
    INSERT INTO public.autospy_entitlements (tenant_id, rooftop_id, oem, plan, status, paid_through, cancel_at_period_end, source, billing_ref, last_event_at)
    VALUES (p_tenant_id, p_rooftop_id, v_oem, p_plan, p_status, p_paid_through, coalesce(p_cancel_at_end, false), 'billing', p_billing_ref, p_event_created_at);
    v_outcome := 'applied';
  END IF;

  UPDATE public.autospy_billing_events SET outcome = v_outcome WHERE provider_event_id = p_event_id;
  INSERT INTO public.autospy_audit (tenant_id, rooftop_id, actor_kind, action, subject, before, after)
  VALUES (p_tenant_id, p_rooftop_id, 'billing', 'billing_event_' || v_outcome, v_oem,
          CASE WHEN v_existing.id IS NULL THEN NULL ELSE jsonb_build_object('status', v_existing.status, 'plan', v_existing.plan, 'paid_through', v_existing.paid_through) END,
          jsonb_build_object('status', p_status, 'plan', p_plan, 'paid_through', p_paid_through, 'event', p_event_id));
  RETURN v_outcome;
END;
$$;
REVOKE ALL ON FUNCTION public.autospy_apply_billing_event(text, uuid, text, text, text, text, timestamptz, boolean, text, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_apply_billing_event(text, uuid, text, text, text, text, timestamptz, boolean, text, timestamptz, text) TO service_role;

NOTIFY pgrst, 'reload schema';
