-- Messaging suppression ledger (Compliance V2.0 slice 1).
--
-- Append-only record of SMS opt-out events and email suppressions, shaped to
-- the shared consent data contract (section C) so the three AutoCurb products
-- can mirror one another. Nothing here deletes or rewrites history: a `start`
-- clears only a `stop`, and only when it is newer by the provider's message time.
--
-- Apply manually (see CLAUDE.md, migrations are not auto-applied). Deploy this
-- BEFORE the send-sms / send-email functions that call the suppression gate:
-- the gate fails closed when these tables are unreachable.

CREATE TABLE IF NOT EXISTS public.sms_opt_out_events (
  id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  phone                TEXT NOT NULL CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),
  event                TEXT NOT NULL CHECK (event IN ('stop', 'start', 'carrier_refused', 'rep_reported', 'wrong_number')),
  keyword              TEXT,
  message_id           TEXT,
  reported_by          TEXT,
  tenant_id            UUID,
  source_product       TEXT NOT NULL DEFAULT 'autolabels',
  provider_received_at TIMESTAMPTZ,
  recorded_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sms_opt_out_events_phone_recorded
  ON public.sms_opt_out_events (phone, recorded_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_sms_opt_out_events_tenant
  ON public.sms_opt_out_events (tenant_id, recorded_at DESC)
  WHERE tenant_id IS NOT NULL;

-- A redelivered provider webhook must not write a second event. Scoped to the
-- phone so one identifier shared by two numbers cannot reject the second STOP.
-- tenant_id is a plain uuid with no foreign key: ON DELETE SET NULL would issue
-- an UPDATE, which the append-only trigger rejects, so a tenant could not be
-- deleted once it had ledger rows.
DROP INDEX IF EXISTS public.uq_sms_opt_out_events_message_event;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sms_opt_out_events_message_phone_event
  ON public.sms_opt_out_events (message_id, phone, event)
  WHERE message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.email_suppressions (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email       TEXT NOT NULL CHECK (email = lower(email) AND email ~ '^[^@\s]+@[^@\s]+$'),
  tenant_id   UUID,
  reason      TEXT NOT NULL CHECK (reason IN ('unsubscribe', 'complaint', 'bounce', 'rep_reported')),
  source      TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_suppressions_email
  ON public.email_suppressions (email);

CREATE INDEX IF NOT EXISTS idx_email_suppressions_tenant
  ON public.email_suppressions (tenant_id, recorded_at DESC)
  WHERE tenant_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.messaging_ledger_block_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; % is not permitted', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

DROP TRIGGER IF EXISTS trg_sms_opt_out_events_append_only ON public.sms_opt_out_events;
CREATE TRIGGER trg_sms_opt_out_events_append_only
  BEFORE UPDATE OR DELETE ON public.sms_opt_out_events
  FOR EACH ROW EXECUTE FUNCTION public.messaging_ledger_block_mutation();

DROP TRIGGER IF EXISTS trg_sms_opt_out_events_no_truncate ON public.sms_opt_out_events;
CREATE TRIGGER trg_sms_opt_out_events_no_truncate
  BEFORE TRUNCATE ON public.sms_opt_out_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.messaging_ledger_block_mutation();

DROP TRIGGER IF EXISTS trg_email_suppressions_append_only ON public.email_suppressions;
CREATE TRIGGER trg_email_suppressions_append_only
  BEFORE UPDATE OR DELETE ON public.email_suppressions
  FOR EACH ROW EXECUTE FUNCTION public.messaging_ledger_block_mutation();

DROP TRIGGER IF EXISTS trg_email_suppressions_no_truncate ON public.email_suppressions;
CREATE TRIGGER trg_email_suppressions_no_truncate
  BEFORE TRUNCATE ON public.email_suppressions
  FOR EACH STATEMENT EXECUTE FUNCTION public.messaging_ledger_block_mutation();

ALTER TABLE public.sms_opt_out_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_suppressions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.sms_opt_out_events FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.email_suppressions FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON public.sms_opt_out_events TO authenticated;
GRANT SELECT ON public.email_suppressions TO authenticated;
GRANT SELECT, INSERT ON public.sms_opt_out_events TO service_role;
GRANT SELECT, INSERT ON public.email_suppressions TO service_role;

DROP POLICY IF EXISTS "Tenant members read sms opt-out events" ON public.sms_opt_out_events;
CREATE POLICY "Tenant members read sms opt-out events"
  ON public.sms_opt_out_events FOR SELECT
  TO authenticated
  USING (
    tenant_id IN (
      SELECT tenant_id FROM public.tenant_members
      WHERE user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "Tenant members read email suppressions" ON public.email_suppressions;
CREATE POLICY "Tenant members read email suppressions"
  ON public.email_suppressions FOR SELECT
  TO authenticated
  USING (
    tenant_id IN (
      SELECT tenant_id FROM public.tenant_members
      WHERE user_id = (SELECT auth.uid())
    )
  );

-- True when the phone has a wrong_number / rep_reported / carrier_refused event,
-- or a stop not cleared by a strictly newer start, or the email has any
-- suppression row. Identity-based, so it applies to every
-- tenant: an opt-out given to one dealer is honoured by all sends.
CREATE OR REPLACE FUNCTION public.messaging_suppressed(p_phone TEXT, p_email TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_digits TEXT;
  v_phone  TEXT;
  v_stop   TIMESTAMPTZ;
  v_start  TIMESTAMPTZ;
BEGIN
  IF p_phone IS NOT NULL AND btrim(p_phone) <> '' THEN
    v_digits := regexp_replace(p_phone, '\D', '', 'g');
    IF length(v_digits) = 10 THEN
      v_phone := '+1' || v_digits;
    ELSE
      v_phone := '+' || v_digits;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.sms_opt_out_events e
       WHERE e.phone = v_phone
         AND e.event IN ('wrong_number', 'rep_reported', 'carrier_refused')
    ) THEN
      RETURN TRUE;
    END IF;

    SELECT max(COALESCE(e.provider_received_at, e.recorded_at)) INTO v_stop
      FROM public.sms_opt_out_events e
     WHERE e.phone = v_phone AND e.event = 'stop';
    SELECT max(COALESCE(e.provider_received_at, e.recorded_at)) INTO v_start
      FROM public.sms_opt_out_events e
     WHERE e.phone = v_phone AND e.event = 'start';

    IF v_stop IS NOT NULL AND (v_start IS NULL OR v_start <= v_stop) THEN
      RETURN TRUE;
    END IF;
  END IF;

  IF p_email IS NOT NULL AND btrim(p_email) <> '' THEN
    IF EXISTS (
      SELECT 1 FROM public.email_suppressions s WHERE s.email = lower(btrim(p_email))
    ) THEN
      RETURN TRUE;
    END IF;
  END IF;

  RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.messaging_suppressed(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.messaging_suppressed(TEXT, TEXT) TO service_role;

-- Re-engagement reminders go only to the signer email recorded on the
-- addendum, and at most once per addendum. The previous version fell back to
-- the latest lead email for the same VIN (possibly a different person) and
-- repeated every 72 hours for 14 days.
CREATE OR REPLACE FUNCTION public.find_abandoned_signings(
  _min_hours_since_open  INTEGER DEFAULT 24,
  _min_hours_since_retry INTEGER DEFAULT 72,
  _limit                 INTEGER DEFAULT 100
) RETURNS TABLE (
  addendum_id   UUID,
  signing_token UUID,
  tenant_id     UUID,
  store_id      UUID,
  vehicle_ymm   TEXT,
  vehicle_vin   TEXT,
  dealer_name   TEXT,
  customer_email TEXT,
  opened_at     TIMESTAMPTZ
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH opens AS (
    SELECT entity_id::uuid AS addendum_id, min(created_at) AS opened_at
    FROM public.audit_log
    WHERE action = 'signing_link_opened'
      AND created_at < now() - make_interval(hours => _min_hours_since_open)
      AND created_at > now() - INTERVAL '14 days'
    GROUP BY entity_id
  ),
  signed AS (
    SELECT DISTINCT entity_id::uuid AS addendum_id
    FROM public.audit_log
    WHERE action = 'addendum_signed'
      AND created_at > now() - INTERVAL '14 days'
  ),
  reengaged AS (
    SELECT DISTINCT entity_id::uuid AS addendum_id
    FROM public.audit_log
    WHERE action = 'signing_link_reengaged'
  )
  SELECT
    a.id AS addendum_id,
    a.signing_token,
    a.tenant_id,
    NULL::uuid AS store_id,
    a.vehicle_ymm,
    a.vehicle_vin,
    a.dealer_snapshot ->> 'name' AS dealer_name,
    COALESCE(
      NULLIF((SELECT s.signer_email FROM public.addendum_signings s
        WHERE s.addendum_id = a.id AND s.signer_type = 'customer'
        ORDER BY s.signed_at DESC NULLS LAST LIMIT 1), ''),
      NULLIF(a.customer_email, '')
    ) AS customer_email,
    o.opened_at
  FROM public.addendums a
  JOIN opens o ON o.addendum_id = a.id
  LEFT JOIN signed s ON s.addendum_id = a.id
  LEFT JOIN reengaged r ON r.addendum_id = a.id
  WHERE s.addendum_id IS NULL
    AND r.addendum_id IS NULL
    AND a.signing_token IS NOT NULL
    AND a.status <> 'signed'
  ORDER BY o.opened_at ASC
  LIMIT GREATEST(_limit, 0);
$$;

NOTIFY pgrst, 'reload schema';
