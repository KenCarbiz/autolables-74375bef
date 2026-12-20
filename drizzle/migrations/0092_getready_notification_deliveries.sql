-- PROPOSED, not applied. Per-recipient tracking for Get Ready work orders.
--
-- notify-getready emailed each department's work order to up to three
-- addresses in one message and recorded one audit_log row per department with
-- a recipient count. A manager could not tell which vendor or which address
-- was never reached, and a retry after a partial send emailed everyone again.
--
--   * getready_notification_deliveries: one row per work order, department
--     and recipient, per attempt. The recipient is identified by a stable key
--     (sha256 of the normalized address) and a masked hint; the address itself
--     is not stored.
--   * getready_delivery_claim: claims a recipient before the send. At most one
--     row per work order, department and recipient may be sending or sent, so
--     a replay or a concurrent call never sends twice. A failed row does not
--     block a retry. A claim left sending for 15 minutes is marked abandoned.
--   * getready_delivery_finish: records sent or failed, once.
--   * Rows are read by the store's accepted members; only the service role
--     writes, through the two functions.
-- Idempotent. Rollback: 20261220120000_getready_notification_deliveries.rollback.sql.

CREATE TABLE IF NOT EXISTS public.getready_notification_deliveries (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL,
  vin                 text NOT NULL,
  vehicle_instance_id uuid,
  work_order_id       uuid NOT NULL,
  attempt_id          uuid NOT NULL,
  dept                text NOT NULL CHECK (dept IN ('detail', 'service', 'vendor')),
  recipient_key       text NOT NULL CHECK (recipient_key ~ '^email:[0-9a-f]{64}$'),
  recipient_ref       uuid,
  recipient_label     text CHECK (length(recipient_label) <= 120),
  recipient_hint      text NOT NULL,
  status              text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
  provider_status     integer,
  error               text CHECK (length(error) <= 300),
  created_by          uuid,
  claimed_at          timestamptz NOT NULL DEFAULT now(),
  finished_at         timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS getready_deliveries_one_live
  ON public.getready_notification_deliveries (work_order_id, dept, recipient_key)
  WHERE status IN ('sending', 'sent');
CREATE INDEX IF NOT EXISTS getready_deliveries_vehicle
  ON public.getready_notification_deliveries (tenant_id, vin, claimed_at DESC);
CREATE INDEX IF NOT EXISTS getready_deliveries_attempt
  ON public.getready_notification_deliveries (attempt_id);

ALTER TABLE public.getready_notification_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.getready_notification_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.getready_notification_deliveries TO authenticated;
GRANT ALL ON public.getready_notification_deliveries TO service_role;

DROP POLICY IF EXISTS "getready_deliveries_tenant_read" ON public.getready_notification_deliveries;
CREATE POLICY "getready_deliveries_tenant_read"
  ON public.getready_notification_deliveries FOR SELECT
  TO authenticated
  USING (
    tenant_id IN (
      SELECT tenant_id FROM public.tenant_members
      WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL
    )
  );

CREATE OR REPLACE FUNCTION public.getready_delivery_transition_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'getready_delivery: delivery records cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status <> 'sending' OR NEW.status NOT IN ('sent', 'failed')
     OR (to_jsonb(NEW) - ARRAY['status', 'provider_status', 'error', 'finished_at'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'provider_status', 'error', 'finished_at']) THEN
    RAISE EXCEPTION 'getready_delivery: only a sending record can be finished, once' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_getready_delivery_transition ON public.getready_notification_deliveries;
CREATE TRIGGER trg_getready_delivery_transition
  BEFORE UPDATE OR DELETE ON public.getready_notification_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.getready_delivery_transition_guard();

CREATE OR REPLACE FUNCTION public.getready_delivery_claim(
  p_tenant_id uuid, p_vin text, p_work_order_id uuid, p_attempt_id uuid, p_dept text,
  p_email text, p_recipient_ref uuid DEFAULT NULL, p_recipient_label text DEFAULT NULL, p_created_by uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_vin      text := upper(btrim(coalesce(p_vin, '')));
  v_email    text := lower(btrim(coalesce(p_email, '')));
  v_key      text;
  v_hint     text;
  v_instance uuid;
  v_id       uuid;
  v_status   text;
BEGIN
  IF p_tenant_id IS NULL OR v_vin = '' OR p_work_order_id IS NULL OR p_attempt_id IS NULL THEN
    RAISE EXCEPTION 'invalid_arguments';
  END IF;
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'invalid_recipient'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.dept_signoff_tokens t
                  WHERE t.id = p_work_order_id AND t.tenant_id = p_tenant_id
                    AND upper(btrim(t.vin)) = v_vin AND t.purpose = 'get_ready') THEN
    RAISE EXCEPTION 'unknown_work_order';
  END IF;

  v_key  := 'email:' || encode(sha256(convert_to(v_email, 'UTF8')), 'hex');
  v_hint := left(split_part(v_email, '@', 1), 1) || '***@' || split_part(v_email, '@', 2);

  -- Serialize claims for one recipient so the abandoned sweep and the insert see one state.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_work_order_id::text || '|' || p_dept || '|' || v_key, 0));

  UPDATE public.getready_notification_deliveries
     SET status = 'failed', error = 'abandoned: no outcome recorded within 15 minutes', finished_at = now()
   WHERE work_order_id = p_work_order_id AND dept = p_dept AND recipient_key = v_key
     AND status = 'sending' AND claimed_at < now() - interval '15 minutes';

  SELECT status INTO v_status FROM public.getready_notification_deliveries
   WHERE work_order_id = p_work_order_id AND dept = p_dept AND recipient_key = v_key
     AND status IN ('sending', 'sent')
   LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('claimed', false, 'state', CASE v_status WHEN 'sent' THEN 'already_sent' ELSE 'in_flight' END,
      'recipient_key', v_key, 'recipient_hint', v_hint);
  END IF;

  IF to_regprocedure('public.active_vehicle_instance(uuid,text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.active_vehicle_instance($1, $2)' INTO v_instance USING p_tenant_id, v_vin;
  END IF;

  INSERT INTO public.getready_notification_deliveries
    (tenant_id, vin, vehicle_instance_id, work_order_id, attempt_id, dept, recipient_key, recipient_ref,
     recipient_label, recipient_hint, created_by)
  VALUES (p_tenant_id, v_vin, v_instance, p_work_order_id, p_attempt_id, p_dept, v_key, p_recipient_ref,
          left(nullif(btrim(coalesce(p_recipient_label, '')), ''), 120), v_hint, p_created_by)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('claimed', true, 'state', 'claimed', 'delivery_id', v_id,
    'recipient_key', v_key, 'recipient_hint', v_hint);
END $$;

CREATE OR REPLACE FUNCTION public.getready_delivery_finish(
  p_delivery_id uuid, p_sent boolean, p_provider_status integer DEFAULT NULL, p_error text DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.getready_notification_deliveries
     SET status = CASE WHEN p_sent THEN 'sent' ELSE 'failed' END,
         provider_status = p_provider_status,
         error = CASE WHEN p_sent THEN NULL ELSE left(coalesce(nullif(btrim(p_error), ''), 'send failed'), 300) END,
         finished_at = now()
   WHERE id = p_delivery_id AND status = 'sending';
  RETURN FOUND;
END $$;

REVOKE ALL ON FUNCTION public.getready_delivery_transition_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.getready_delivery_claim(uuid, text, uuid, uuid, text, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.getready_delivery_finish(uuid, boolean, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.getready_delivery_claim(uuid, text, uuid, uuid, text, text, uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.getready_delivery_finish(uuid, boolean, integer, text) TO service_role;
