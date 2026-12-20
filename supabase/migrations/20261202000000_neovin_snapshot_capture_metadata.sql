-- NeoVIN raw-capture metadata.
--
-- marketcheck-specs now archives every successful decode response the moment
-- it is parsed (supabase/functions/_shared/neovinCapture.ts) and writes the
-- three columns below with every row. APPLY THIS MIGRATION BEFORE DEPLOYING
-- THAT FUNCTION: until it is applied every capture insert fails, so every
-- decode reports capture_status "failed", opens a neovin_capture_failed
-- exception and holds its sticker for review.
--
-- RLS and grants are unchanged: neovin_snapshots stays service-role only.

ALTER TABLE public.neovin_snapshots
  ADD COLUMN IF NOT EXISTS request_tier    text,
  ADD COLUMN IF NOT EXISTS response_bytes  integer,
  ADD COLUMN IF NOT EXISTS capture_context jsonb;

ALTER TABLE public.neovin_snapshots
  DROP CONSTRAINT IF EXISTS neovin_snapshots_request_tier_check;
ALTER TABLE public.neovin_snapshots
  ADD CONSTRAINT neovin_snapshots_request_tier_check
  CHECK (request_tier IS NULL OR request_tier IN ('neovin_strict', 'neovin_include_generic', 'basic_decoder'));

COMMENT ON COLUMN public.neovin_snapshots.request_tier IS
  'Which request produced the response: neovin_strict, neovin_include_generic or basic_decoder. NULL on rows saved before verified capture; the recovery reads those as capture_status legacy_unknown.';
COMMENT ON COLUMN public.neovin_snapshots.response_bytes IS
  'Byte length of the response text the payload_hash is taken over. payload is JSONB, which keeps the JSON content but not the exact bytes or key order.';
COMMENT ON COLUMN public.neovin_snapshots.capture_context IS
  'Non-secret capture metadata (caller, attempt index, what the hash was taken over). Never credentials, headers or the raw URL.';

-- The recovery selects one tenant's responses for one VIN, newest first
-- (neovinRecovery.loadSnapshots). The foundation migration created this
-- index; restated so the selection's dependency is explicit.
CREATE INDEX IF NOT EXISTS idx_neovin_snapshots_tenant_vin
  ON public.neovin_snapshots (tenant_id, vin, fetched_at DESC);

-- Capture dedupes a response with no tenant by (vin, payload_hash) WHERE
-- tenant_id IS NULL, which ux_neovin_snapshots_dedupe cannot serve: its NULLs
-- are distinct. Not unique, because rows saved before this capture may
-- already repeat.
CREATE INDEX IF NOT EXISTS idx_neovin_snapshots_untenanted_hash
  ON public.neovin_snapshots (vin, payload_hash)
  WHERE tenant_id IS NULL;
