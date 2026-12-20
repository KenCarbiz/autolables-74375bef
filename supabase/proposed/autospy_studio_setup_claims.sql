-- Proposed: verified setup claim for Demo Studio setup requests. NOT a
-- production migration. Backend contract for the parent Studio lane, which
-- owns the request intake (autospy_studio_onboarding.sql) and its queue; this
-- file only reads that table.
--
-- A setup request proves nothing about who sent it: holding a private demo
-- token, or typing a dealer's email or domain, does not establish ownership.
-- This contract moves a request forward only by a platform administrator
-- acting under their own signed-in identity (auth.uid(), never a parameter):
--
--   verification_pending (request) -> verified -> assigned
--                                   \-> rejected
--
-- verify   records how the person and the dealership were confirmed. Email or
--          domain matching is not an accepted method.
-- assign   links the verified claim to an existing tenant and one of its
--          stores. A new account is created only through the existing
--          admin_create_tenant flow first; this never creates a tenant,
--          membership, entitlement, feed or message. The contact still has to
--          be invited through the existing People flow (invite_tenant_member).
-- reject   closes the claim with a reason.
--
-- Every command carries a command id: replaying the same command returns the
-- same result, reusing it with different arguments is refused. Every accepted
-- command appends one event with the acting administrator. Claim rows keep
-- their own copy of the request linkage because requests are purged after
-- their 30-day retention.
-- Dependencies: autospy_studio_onboarding.sql (proposed), has_role, auth.uid(),
-- public.tenants, public.dealer_stores.

CREATE TABLE IF NOT EXISTS public.autospy_studio_setup_claims_candidate (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL UNIQUE,
  demo_id text NOT NULL,
  prospect_dealer_id text NOT NULL,
  dealer_name text NOT NULL,
  contact_email text NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  state text NOT NULL CHECK (state IN ('verified', 'assigned', 'rejected')),
  verification_method text CHECK (verification_method IN ('callback_to_published_dealer_number', 'in_person_meeting', 'existing_tenant_owner_confirmation')),
  verification_evidence text CHECK (char_length(verification_evidence) BETWEEN 10 AND 1000),
  verified_by uuid,
  verified_at timestamptz,
  tenant_id uuid,
  store_id uuid,
  membership_state text CHECK (membership_state IN ('invite_required')),
  assigned_by uuid,
  assigned_at timestamptz,
  rejected_by uuid,
  rejected_at timestamptz,
  reject_reason text CHECK (char_length(reject_reason) BETWEEN 3 AND 500),
  CONSTRAINT autospy_studio_setup_claims_verified_ck CHECK (state = 'rejected' OR (verification_method IS NOT NULL AND verified_by IS NOT NULL AND verified_at IS NOT NULL)),
  CONSTRAINT autospy_studio_setup_claims_assigned_ck CHECK ((state = 'assigned') = (tenant_id IS NOT NULL AND store_id IS NOT NULL AND assigned_by IS NOT NULL AND assigned_at IS NOT NULL)),
  CONSTRAINT autospy_studio_setup_claims_rejected_ck CHECK ((state = 'rejected') = (rejected_by IS NOT NULL AND rejected_at IS NOT NULL AND reject_reason IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS autospy_studio_setup_claims_store_idx ON public.autospy_studio_setup_claims_candidate (store_id) WHERE state = 'assigned';

CREATE TABLE IF NOT EXISTS public.autospy_studio_setup_claim_events_candidate (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  claim_id uuid NOT NULL REFERENCES public.autospy_studio_setup_claims_candidate(id),
  command_id uuid NOT NULL UNIQUE,
  action text NOT NULL CHECK (action IN ('verify', 'assign', 'reject')),
  actor uuid NOT NULL,
  args jsonb NOT NULL,
  result jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE OR REPLACE FUNCTION public.autospy_studio_setup_claim_events_append_only()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'autospy_studio_setup_claim_events_candidate is append-only' USING ERRCODE = '55000';
END $$;
DROP TRIGGER IF EXISTS autospy_studio_setup_claim_events_append_only ON public.autospy_studio_setup_claim_events_candidate;
CREATE TRIGGER autospy_studio_setup_claim_events_append_only BEFORE UPDATE OR DELETE ON public.autospy_studio_setup_claim_events_candidate
  FOR EACH ROW EXECUTE FUNCTION public.autospy_studio_setup_claim_events_append_only();

ALTER TABLE public.autospy_studio_setup_claims_candidate ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_studio_setup_claim_events_candidate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_studio_setup_claims_candidate, public.autospy_studio_setup_claim_events_candidate FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.autospy_studio_setup_claim_view_candidate(p_claim uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('claimId', c.id, 'requestId', c.request_id, 'demoId', c.demo_id, 'prospectDealerId', c.prospect_dealer_id,
    'dealerName', c.dealer_name, 'state', c.state, 'version', c.version,
    'verification', CASE WHEN c.verified_at IS NULL THEN NULL ELSE jsonb_build_object('method', c.verification_method, 'by', c.verified_by, 'at', c.verified_at) END,
    'assignment', CASE WHEN c.state = 'assigned' THEN jsonb_build_object('tenantId', c.tenant_id, 'storeId', c.store_id,
      'membership', c.membership_state, 'by', c.assigned_by, 'at', c.assigned_at) ELSE NULL END,
    'rejection', CASE WHEN c.state = 'rejected' THEN jsonb_build_object('reason', c.reject_reason, 'by', c.rejected_by, 'at', c.rejected_at) ELSE NULL END)
  FROM public.autospy_studio_setup_claims_candidate c WHERE c.id = p_claim
$$;

-- Shared command handling: admin check on the caller's own identity, and
-- replay/conflict resolution by command id. Returns the stored result for a
-- replay, NULL when the command is new.
CREATE OR REPLACE FUNCTION public.autospy_studio_setup_command_candidate(p_command uuid, p_action text, p_args jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  e public.autospy_studio_setup_claim_events_candidate%ROWTYPE;
BEGIN
  IF actor IS NULL OR public.has_role(actor, 'admin') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  IF p_command IS NULL THEN RAISE EXCEPTION 'command_required' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('autospy:studio:setup-command:' || p_command::text, 0));
  SELECT * INTO e FROM public.autospy_studio_setup_claim_events_candidate WHERE command_id = p_command;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF e.action <> p_action OR e.args IS DISTINCT FROM p_args OR e.actor <> actor THEN
    RAISE EXCEPTION 'command_conflict' USING ERRCODE = '40001';
  END IF;
  RETURN e.result || jsonb_build_object('replayed', true);
END $$;

CREATE OR REPLACE FUNCTION public.autospy_studio_setup_verify_candidate(
  p_request uuid, p_command uuid, p_method text, p_evidence text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  args jsonb := jsonb_build_object('request', p_request, 'method', p_method, 'evidence', p_evidence);
  prior jsonb;
  r public.autospy_studio_onboarding_requests_candidate%ROWTYPE;
  claim uuid;
  result jsonb;
BEGIN
  prior := public.autospy_studio_setup_command_candidate(p_command, 'verify', args);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  IF p_method IS NULL OR p_method NOT IN ('callback_to_published_dealer_number', 'in_person_meeting', 'existing_tenant_owner_confirmation') THEN
    RAISE EXCEPTION 'invalid_verification_method' USING ERRCODE = '22023';
  END IF;
  IF p_evidence IS NULL OR char_length(btrim(p_evidence)) NOT BETWEEN 10 AND 1000 THEN RAISE EXCEPTION 'evidence_required' USING ERRCODE = '22023'; END IF;
  SELECT * INTO r FROM public.autospy_studio_onboarding_requests_candidate WHERE id = p_request FOR UPDATE;
  IF NOT FOUND OR r.retain_until <= clock_timestamp() THEN RAISE EXCEPTION 'request_not_found' USING ERRCODE = 'P0002'; END IF;
  IF EXISTS (SELECT 1 FROM public.autospy_studio_setup_claims_candidate WHERE request_id = p_request) THEN
    RAISE EXCEPTION 'already_claimed' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.autospy_studio_setup_claims_candidate (request_id, demo_id, prospect_dealer_id, dealer_name, contact_email, version, state,
      verification_method, verification_evidence, verified_by, verified_at)
    VALUES (r.id, r.demo_id, r.prospect_dealer_id, r.dealer_name, r.contact_email, 1, 'verified', p_method, btrim(p_evidence), auth.uid(), clock_timestamp())
    RETURNING id INTO claim;
  result := public.autospy_studio_setup_claim_view_candidate(claim);
  INSERT INTO public.autospy_studio_setup_claim_events_candidate (claim_id, command_id, action, actor, args, result)
    VALUES (claim, p_command, 'verify', auth.uid(), args, result);
  RETURN result || jsonb_build_object('replayed', false);
END $$;

CREATE OR REPLACE FUNCTION public.autospy_studio_setup_assign_candidate(
  p_claim uuid, p_command uuid, p_expected_version integer, p_tenant uuid, p_store uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  args jsonb := jsonb_build_object('claim', p_claim, 'version', p_expected_version, 'tenant', p_tenant, 'store', p_store);
  prior jsonb;
  c public.autospy_studio_setup_claims_candidate%ROWTYPE;
  result jsonb;
BEGIN
  prior := public.autospy_studio_setup_command_candidate(p_command, 'assign', args);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  SELECT * INTO c FROM public.autospy_studio_setup_claims_candidate WHERE id = p_claim FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'claim_not_found' USING ERRCODE = 'P0002'; END IF;
  IF c.version IS DISTINCT FROM p_expected_version THEN RAISE EXCEPTION 'version_conflict' USING ERRCODE = '40001'; END IF;
  IF c.state <> 'verified' THEN RAISE EXCEPTION 'claim_not_verified' USING ERRCODE = '55000'; END IF;
  IF p_tenant IS NULL OR p_store IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = p_tenant) THEN
    RAISE EXCEPTION 'tenant_not_found' USING ERRCODE = '22023';
  END IF;
  -- The store must be the tenant's own; a name or domain match is never used.
  PERFORM 1 FROM public.dealer_stores s WHERE s.id = p_store AND s.tenant_id = p_tenant FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'store_not_in_tenant' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('autospy:studio:setup-store:' || p_store::text, 0));
  IF EXISTS (SELECT 1 FROM public.autospy_studio_setup_claims_candidate o
             WHERE o.store_id = p_store AND o.state = 'assigned' AND o.prospect_dealer_id <> c.prospect_dealer_id) THEN
    RAISE EXCEPTION 'store_assigned_to_other_prospect' USING ERRCODE = '55000';
  END IF;
  UPDATE public.autospy_studio_setup_claims_candidate SET state = 'assigned', version = version + 1, tenant_id = p_tenant, store_id = p_store,
      membership_state = 'invite_required', assigned_by = auth.uid(), assigned_at = clock_timestamp()
    WHERE id = p_claim;
  result := public.autospy_studio_setup_claim_view_candidate(p_claim);
  INSERT INTO public.autospy_studio_setup_claim_events_candidate (claim_id, command_id, action, actor, args, result)
    VALUES (p_claim, p_command, 'assign', auth.uid(), args, result);
  RETURN result || jsonb_build_object('replayed', false);
END $$;

CREATE OR REPLACE FUNCTION public.autospy_studio_setup_reject_candidate(
  p_claim uuid, p_command uuid, p_expected_version integer, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  args jsonb := jsonb_build_object('claim', p_claim, 'version', p_expected_version, 'reason', p_reason);
  prior jsonb;
  c public.autospy_studio_setup_claims_candidate%ROWTYPE;
  result jsonb;
BEGIN
  prior := public.autospy_studio_setup_command_candidate(p_command, 'reject', args);
  IF prior IS NOT NULL THEN RETURN prior; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023'; END IF;
  SELECT * INTO c FROM public.autospy_studio_setup_claims_candidate WHERE id = p_claim FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'claim_not_found' USING ERRCODE = 'P0002'; END IF;
  IF c.version IS DISTINCT FROM p_expected_version THEN RAISE EXCEPTION 'version_conflict' USING ERRCODE = '40001'; END IF;
  -- An assigned claim is undone through the tenant's own membership tools, not here.
  IF c.state <> 'verified' THEN RAISE EXCEPTION 'claim_not_verified' USING ERRCODE = '55000'; END IF;
  UPDATE public.autospy_studio_setup_claims_candidate SET state = 'rejected', version = version + 1,
      rejected_by = auth.uid(), rejected_at = clock_timestamp(), reject_reason = btrim(p_reason)
    WHERE id = p_claim;
  result := public.autospy_studio_setup_claim_view_candidate(p_claim);
  INSERT INTO public.autospy_studio_setup_claim_events_candidate (claim_id, command_id, action, actor, args, result)
    VALUES (p_claim, p_command, 'reject', auth.uid(), args, result);
  RETURN result || jsonb_build_object('replayed', false);
END $$;

REVOKE ALL ON FUNCTION public.autospy_studio_setup_claim_events_append_only() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autospy_studio_setup_claim_view_candidate(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autospy_studio_setup_command_candidate(uuid, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autospy_studio_setup_verify_candidate(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autospy_studio_setup_assign_candidate(uuid, uuid, integer, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.autospy_studio_setup_reject_candidate(uuid, uuid, integer, text) FROM PUBLIC, anon, authenticated, service_role;
-- Human administrator commands: authenticated only, so a service-role caller
-- cannot supply an administrator's id. Installed disabled; this grant is the
-- reviewed activation step, separate from installing the tables.
-- GRANT EXECUTE ON FUNCTION public.autospy_studio_setup_verify_candidate(uuid, uuid, text, text) TO authenticated;
-- GRANT EXECUTE ON FUNCTION public.autospy_studio_setup_assign_candidate(uuid, uuid, integer, uuid, uuid) TO authenticated;
-- GRANT EXECUTE ON FUNCTION public.autospy_studio_setup_reject_candidate(uuid, uuid, integer, text) TO authenticated;
