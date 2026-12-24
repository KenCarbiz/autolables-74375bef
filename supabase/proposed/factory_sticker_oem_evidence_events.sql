-- Development proposal only. NOT a production migration.
-- An OEM informational copy is not an original Monroney label.
-- A trusted intake worker must independently hash the original private bytes,
-- obtain authorized review, and validate the transcription before any insert.
-- This table is an append-only review receipt, NOT a document uploader.
BEGIN;
CREATE TABLE public.factory_sticker_oem_evidence_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  vehicle_id uuid NOT NULL,
  store_id uuid NOT NULL,
  vin text NOT NULL CHECK (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  revision integer NOT NULL CHECK (revision > 0),
  decision text NOT NULL CHECK (decision IN ('approved','revoked')),
  reviewer_id uuid NOT NULL REFERENCES auth.users(id),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 1000),
  source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  -- Opaque key in a private evidence bucket, never a public URL.
  source_key text NOT NULL CHECK (length(source_key) BETWEEN 1 AND 1024 AND source_key !~ '://'),
  transcription jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, vehicle_id, store_id, vin, revision),
  CHECK ((decision = 'approved' AND transcription IS NOT NULL
          AND jsonb_typeof(transcription) = 'object'
          AND transcription->>'vin' IS NOT DISTINCT FROM vin
          AND transcription->>'source_sha256' IS NOT DISTINCT FROM source_sha256)
         OR (decision = 'revoked' AND transcription IS NULL))
);
ALTER TABLE public.factory_sticker_oem_evidence_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.factory_sticker_oem_evidence_events FROM PUBLIC, anon, authenticated, service_role;
-- No client policies. The service role may read but cannot insert/update/delete.
GRANT SELECT ON public.factory_sticker_oem_evidence_events TO service_role;

CREATE FUNCTION public.guard_factory_sticker_oem_evidence_event()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE prior public.factory_sticker_oem_evidence_events%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'OEM evidence events are append-only';
  END IF;
  -- Lock the actual listing while validating scope. No group/tenant fallback.
  PERFORM 1 FROM public.vehicle_listings v
    JOIN public.dealer_stores s ON s.id = NEW.store_id AND s.tenant_id = NEW.tenant_id
    WHERE v.id = NEW.vehicle_id AND v.tenant_id = NEW.tenant_id
      AND upper(btrim(v.vin)) = NEW.vin
      AND coalesce(nullif(v.owning_store_id::text,''),nullif(v.store_id::text,'')) = NEW.store_id::text
      AND v.status IS DISTINCT FROM 'archived' AND s.status = 'active'
    FOR SHARE OF v,s;
  IF NOT FOUND THEN RAISE EXCEPTION 'OEM evidence listing scope mismatch'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text || ':' || NEW.vehicle_id::text, 0));
  SELECT * INTO prior FROM public.factory_sticker_oem_evidence_events
    WHERE tenant_id=NEW.tenant_id AND vehicle_id=NEW.vehicle_id AND store_id=NEW.store_id AND vin=NEW.vin
    ORDER BY revision DESC LIMIT 1;
  IF NEW.revision <> coalesce(prior.revision,0)+1 THEN RAISE EXCEPTION 'stale OEM evidence revision'; END IF;
  IF NEW.decision='revoked' AND (prior.id IS NULL OR prior.decision<>'approved'
     OR prior.source_sha256<>NEW.source_sha256 OR prior.source_key<>NEW.source_key) THEN
    RAISE EXCEPTION 'revocation must identify latest approved source';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_factory_sticker_oem_evidence_event() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_factory_sticker_oem_evidence_event
BEFORE INSERT OR UPDATE OR DELETE ON public.factory_sticker_oem_evidence_events
FOR EACH ROW EXECUTE FUNCTION public.guard_factory_sticker_oem_evidence_event();
COMMIT;
-- Reader contract (not yet wired): resolve the current active listing, canonical
-- physical store and exact VIN; select latest revision only for that exact scope.
-- Revoked or missing evidence must not supply OEM facts. Never fall back to the
-- untrusted mc_attributes.oem_label_copy field. Do not expose source_key publicly.
-- The source blob, reviewer's authority and private-bucket policy still require
-- independent verification. No uploader, writer RPC or hosted changes here.
