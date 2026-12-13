-- Proposed OEM runtime certification, NOT a production migration or grant.
-- Install BEFORE autospy_live_inventory_bridge.sql, autospy_live_dashboard_lease.sql,
-- autospy_morning_reports_v2.sql, autospy_morning_inbox_v2.sql and
-- autospy_v2_nightly_control.sql, which call autospy_v2_oem_runtime_candidate.
--
-- Chevrolet keeps its original certified path: its contract/decoder are the
-- ones its environment already pins, and the bridge still checks the license
-- and the factory cache for that exact decoder revision. Every other runtime
-- OEM is unavailable until the database owner records an explicit,
-- unexpired, unrevoked certification for exactly that OEM, licensed contract
-- and decoder revision, backed by a reviewed evidence manifest of real
-- matching and deliberately mismatching vehicles. Chevrolet certification can
-- never admit INFINITI evidence: the row is keyed by OEM.
BEGIN;
CREATE TABLE IF NOT EXISTS public.autospy_v2_oem_runtime_certification_candidate(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 oem text NOT NULL CHECK(oem IN ('INFINITI')),
 contract_ref text NOT NULL CHECK(contract_ref=trim(contract_ref) AND length(contract_ref) BETWEEN 1 AND 300),
 decoder_revision text NOT NULL CHECK(decoder_revision=trim(decoder_revision) AND length(decoder_revision) BETWEEN 1 AND 300),
 -- SHA-256 of the reviewed manifest: VINs, licensed archived responses,
 -- independent build/window-sticker references and expected outcomes. The
 -- hash binds the record to that manifest; it does not itself prove accuracy.
 evidence_manifest_sha256 text NOT NULL CHECK(evidence_manifest_sha256 ~ '^[0-9a-f]{64}$'),
 expected_match_vins integer NOT NULL CHECK(expected_match_vins>=3),
 expected_mismatch_vins integer NOT NULL CHECK(expected_mismatch_vins>=1),
 certified_by uuid NOT NULL,
 certified_at timestamptz NOT NULL CHECK(isfinite(certified_at)),
 expires_at timestamptz NOT NULL CHECK(isfinite(expires_at) AND expires_at>certified_at
  AND expires_at<=certified_at+interval '180 days'),
 revoked_at timestamptz CHECK(revoked_at IS NULL OR (isfinite(revoked_at) AND revoked_at>=certified_at)),
 revoked_by uuid,
 revoke_reason text CHECK(revoke_reason IS NULL OR length(trim(revoke_reason)) BETWEEN 3 AND 1000),
 CHECK((revoked_at IS NULL)=(revoked_by IS NULL) AND (revoked_at IS NULL)=(revoke_reason IS NULL))
);
-- At most one live certification per OEM. A replacement is a new row after
-- the previous one is revoked, so history is never rewritten.
CREATE UNIQUE INDEX IF NOT EXISTS autospy_v2_oem_runtime_certification_live
 ON public.autospy_v2_oem_runtime_certification_candidate(oem) WHERE revoked_at IS NULL;
ALTER TABLE public.autospy_v2_oem_runtime_certification_candidate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_v2_oem_runtime_certification_candidate FROM PUBLIC,anon,authenticated,service_role;

-- Append-only except a single revocation. Expiry is never extended in place.
CREATE OR REPLACE FUNCTION public.autospy_v2_oem_runtime_certification_guard_candidate()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' OR TG_OP='TRUNCATE' THEN RAISE EXCEPTION 'oem runtime certification history is immutable'; END IF;
 IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL
 OR (to_jsonb(NEW)-'revoked_at'-'revoked_by'-'revoke_reason') IS DISTINCT FROM (to_jsonb(OLD)-'revoked_at'-'revoked_by'-'revoke_reason')
 THEN RAISE EXCEPTION 'oem runtime certification can only be revoked once'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS oem_runtime_certification_update ON public.autospy_v2_oem_runtime_certification_candidate;
CREATE TRIGGER oem_runtime_certification_update BEFORE UPDATE OR DELETE
 ON public.autospy_v2_oem_runtime_certification_candidate FOR EACH ROW
 EXECUTE FUNCTION public.autospy_v2_oem_runtime_certification_guard_candidate();
DROP TRIGGER IF EXISTS oem_runtime_certification_truncate ON public.autospy_v2_oem_runtime_certification_candidate;
CREATE TRIGGER oem_runtime_certification_truncate BEFORE TRUNCATE
 ON public.autospy_v2_oem_runtime_certification_candidate FOR EACH STATEMENT
 EXECUTE FUNCTION public.autospy_v2_oem_runtime_certification_guard_candidate();

-- Current runtime basis for one OEM, contract and decoder, or NULL. A NULL
-- decoder asks only about collection under the licensed contract (nightly
-- collection does not decode); every read path passes its decoder revision.
CREATE OR REPLACE FUNCTION public.autospy_v2_oem_runtime_candidate(p_oem text,p_contract text,p_decoder text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT CASE
  WHEN p_oem IS NULL OR coalesce(trim(p_contract),'')='' OR (p_decoder IS NOT NULL AND trim(p_decoder)='') THEN NULL
  WHEN p_oem='CHEVROLET' THEN jsonb_build_object('oem','CHEVROLET','basis','original_chevrolet_path','until','infinity')
  ELSE (SELECT jsonb_build_object('oem',c.oem,'basis','certified','certificationId',c.id,
    'decoder',c.decoder_revision,'until',c.expires_at)
   FROM public.autospy_v2_oem_runtime_certification_candidate c
   WHERE c.oem=p_oem AND c.contract_ref=p_contract AND (p_decoder IS NULL OR c.decoder_revision=p_decoder)
    AND c.revoked_at IS NULL AND c.certified_at<=statement_timestamp() AND c.expires_at>statement_timestamp())
 END
$$;
REVOKE ALL ON FUNCTION public.autospy_v2_oem_runtime_candidate(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.autospy_v2_oem_runtime_certification_guard_candidate() FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON public.autospy_v2_oem_runtime_certification_candidate FROM sandbox_exec';
  EXECUTE 'REVOKE ALL ON FUNCTION public.autospy_v2_oem_runtime_candidate(text,text,text) FROM sandbox_exec';
 END IF;
END $$;
COMMIT;
