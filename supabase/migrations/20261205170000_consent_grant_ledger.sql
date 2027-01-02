-- Compliance V2.0 slice 2: consent grant ledger (contract 07 v0.1).
-- Idempotent. Not applied by merge; see CLAUDE.md. Apply BEFORE deploying the
-- consent-capture function and the send-sms change that reads this ledger.
--
-- 1. consent_events: append-only grant / withdrawal evidence, one row per
--    channel+purpose. Written only by the consent-capture function (service role).
--    legal_sender_id is the tenant id as text; rooftop_id is the store id.
-- 2. consent_capture_nonces: single-use, short-lived nonces the function issues
--    against a listing before it records a customer grant. Service role only.

CREATE TABLE IF NOT EXISTS public.consent_events (
  event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schema_version text NOT NULL DEFAULT '0.1',
  event_type text NOT NULL CHECK (event_type IN ('grant', 'withdrawal', 'expiration', 'correction')),
  product text NOT NULL DEFAULT 'autolabels' CHECK (product = 'autolabels'),
  legal_sender_id text NOT NULL,
  rooftop_id text,
  customer_ref uuid,
  phone text CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{6,14}$'),
  email text,
  channel text NOT NULL CHECK (channel IN ('sms', 'voice', 'email')),
  purpose text CHECK (purpose IS NULL OR purpose IN (
    'inquiry', 'requested_valuation', 'active_acquisition', 'appointment',
    'documents', 'marketing', 'reengagement', 'voice_ai')),
  scope_ref text,
  disclosure_id text,
  disclosure_version text,
  disclosure_text_hash text,
  disclosure_verified boolean NOT NULL DEFAULT false,
  disclosure_dealer_name text,
  selection jsonb NOT NULL DEFAULT '[]'::jsonb,
  method text NOT NULL CHECK (method IN (
    'web_checkbox_signed', 'web_submit_signed', 'portal_preference',
    'verbal_recorded_by_employee', 'crm_import', 'inbound_reply', 'keyword')),
  intent_ref text,
  form_source text,
  form_revision text,
  actor_user_id uuid,
  ip_address text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (phone IS NOT NULL OR email IS NOT NULL),
  CHECK (event_type <> 'grant' OR purpose IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS consent_events_phone_idx
  ON public.consent_events (phone, legal_sender_id, channel, created_at DESC) WHERE phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS consent_events_email_idx
  ON public.consent_events (email, legal_sender_id, channel, created_at DESC) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS consent_events_sender_idx
  ON public.consent_events (legal_sender_id, created_at DESC);

-- Append-only. A data-rights purge may redact a row only inside a transaction
-- that sets consent.redaction = 'on' (no such RPC exists yet).
CREATE OR REPLACE FUNCTION public.consent_events_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_setting('consent.redaction', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  RAISE EXCEPTION 'consent_events is append-only';
END;
$$;

DROP TRIGGER IF EXISTS consent_events_append_only_trg ON public.consent_events;
CREATE TRIGGER consent_events_append_only_trg
  BEFORE UPDATE OR DELETE ON public.consent_events
  FOR EACH ROW EXECUTE FUNCTION public.consent_events_append_only();

ALTER TABLE public.consent_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.consent_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.consent_events TO authenticated;
GRANT SELECT, INSERT ON public.consent_events TO service_role;

DROP POLICY IF EXISTS "Tenant members read consent events" ON public.consent_events;
CREATE POLICY "Tenant members read consent events"
  ON public.consent_events FOR SELECT
  TO authenticated
  USING (
    legal_sender_id IN (
      SELECT tenant_id::text FROM public.tenant_members
      WHERE user_id = (SELECT auth.uid())
    )
  );

CREATE TABLE IF NOT EXISTS public.consent_capture_nonces (
  nonce_hash text PRIMARY KEY,
  scope_ref text NOT NULL,
  surface text NOT NULL,
  ip_hash text,
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '15 minutes',
  used_at timestamptz
);
CREATE INDEX IF NOT EXISTS consent_capture_nonces_expires_idx
  ON public.consent_capture_nonces (expires_at);
CREATE INDEX IF NOT EXISTS consent_capture_nonces_ip_idx
  ON public.consent_capture_nonces (ip_hash, issued_at DESC);

ALTER TABLE public.consent_capture_nonces ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.consent_capture_nonces FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.consent_capture_nonces TO service_role;

NOTIFY pgrst, 'reload schema';
