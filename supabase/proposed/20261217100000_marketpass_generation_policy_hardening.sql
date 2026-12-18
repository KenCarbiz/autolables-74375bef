-- PROPOSED, never applied to a hosted database. Ports two safeguards that the
-- superseded duplicate queue (#196) carried into the authoritative queue (#197)
-- and makes historical-artwork exclusion transitive.
--   1. An owner spending authorization may last at most seven days.
--   2. Used and CPO vehicles keep the dealer's actual photograph; only new
--      vehicles are admissible for factory artwork generation.
--   3. A digest derived, directly or through any chain of parents, from an
--      excluded or historical digest is itself excluded.
-- Requires 20261214100000, 20261214110000 and 20261215100000.

-- 1. Seven-day authorization window.
CREATE OR REPLACE FUNCTION public.mp_generation_authorize(
 p_oems text[],p_max_jobs integer,p_max_job_cents integer,p_max_total_cents bigint,p_expires timestamptz,p_reason text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; v uuid;
BEGIN
 PERFORM public.mp_generation_require_running();
 v_owner:=public.mp_generation_require_owner();
 IF p_expires IS NULL OR p_expires<=clock_timestamp() OR p_expires>clock_timestamp()+interval '7 days' THEN
  RAISE EXCEPTION 'authorization expiry must be within 7 days' USING ERRCODE='22023';
 END IF;
 IF p_max_job_cents>(SELECT platform_job_cap_cents FROM public.mp_generation_control WHERE singleton) THEN
  RAISE EXCEPTION 'per-job limit exceeds the platform cap' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.mp_generation_authorizations(owner_id,oems,max_jobs,max_job_cents,max_total_cents,expires_at,reason)
  VALUES(v_owner,p_oems,p_max_jobs,p_max_job_cents,p_max_total_cents,p_expires,trim(p_reason)) RETURNING id INTO v;
 PERFORM public.mp_generation_audit(NULL,v,'authorize',v_owner::text,jsonb_build_object('oems',p_oems,'maxJobs',p_max_jobs,
  'maxJobCents',p_max_job_cents,'maxTotalCents',p_max_total_cents,'expiresAt',p_expires,'reason',trim(p_reason)));
 RETURN v;
END $$;

-- 2. Vehicle condition. The key is optional; when present it must be new, used
-- or cpo, and only new is admissible. Admission is re-run at lease and dispatch.
CREATE OR REPLACE FUNCTION public.mp_generation_spec_valid(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_typeof(p)='object'
  AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p) k WHERE k<>'vehicleCondition')=ARRAY['backgroundVersion','compositionCode','configurationSha','destination','deviceProfile','height','manifestRevision','oem','width']
  AND (NOT p ? 'vehicleCondition' OR coalesce(p->>'vehicleCondition' IN ('new','used','cpo'),false))
  AND p->>'oem' IN ('infiniti','nissan','hyundai','volkswagen')
  AND p->>'destination' IN ('inventory','marketpass')
  AND p->>'backgroundVersion' ~ '^[a-z0-9-]{1,64}$' AND p->>'compositionCode' ~ '^[A-Za-z0-9._-]{1,64}$'
  AND p->>'deviceProfile' ~ '^(inventory-oem-(classic|signature)-(3x2|4x3|square)|mp-ref02-(desktop|desktop-hidpi|tablet|mobile|ultrawide))$'
  AND (p->>'destination'='inventory')=(p->>'deviceProfile' LIKE 'inventory-%')
  AND p->>'configurationSha' ~ '^[a-f0-9]{64}$' AND p->>'manifestRevision' ~ '^[A-Za-z0-9._-]{1,64}$'
  AND jsonb_typeof(p->'width')='number' AND jsonb_typeof(p->'height')='number'
  AND (p->>'width') ~ '^[1-9][0-9]{0,4}$' AND (p->>'height') ~ '^[1-9][0-9]{0,4}$' $$;

DO $$ BEGIN
 IF to_regprocedure('public.mp_generation_spec_admissible_base(jsonb)') IS NULL THEN
  ALTER FUNCTION public.mp_generation_spec_admissible(jsonb) RENAME TO mp_generation_spec_admissible_base;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.mp_generation_spec_admissible(p_spec jsonb) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(p_spec)='object' AND p_spec ? 'vehicleCondition' AND p_spec->>'vehicleCondition' IN ('used','cpo') THEN
  RETURN 'used-or-cpo-keeps-actual-photograph';
 END IF;
 RETURN public.mp_generation_spec_admissible_base(p_spec);
END $$;

-- 3. Transitive lineage exclusion. Edges are append-only.
CREATE TABLE IF NOT EXISTS public.mp_generation_lineage_edges (
 child_sha text NOT NULL CHECK (child_sha ~ '^[a-f0-9]{64}$'),
 parent_sha text NOT NULL CHECK (parent_sha ~ '^[a-f0-9]{64}$'),
 recorded_by uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (child_sha,parent_sha),
 CHECK (child_sha<>parent_sha)
);
CREATE INDEX IF NOT EXISTS mp_generation_lineage_edges_child ON public.mp_generation_lineage_edges(child_sha);
ALTER TABLE public.mp_generation_lineage_edges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_generation_lineage_edges FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON public.mp_generation_lineage_edges FROM anon'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'REVOKE ALL ON public.mp_generation_lineage_edges FROM authenticated'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE 'REVOKE ALL ON public.mp_generation_lineage_edges FROM service_role'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_lineage_edges_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'lineage edges are append-only' USING ERRCODE='55000'; END $$;
DROP TRIGGER IF EXISTS mp_generation_lineage_edges_no_change ON public.mp_generation_lineage_edges;
CREATE TRIGGER mp_generation_lineage_edges_no_change BEFORE UPDATE OR DELETE ON public.mp_generation_lineage_edges
 FOR EACH ROW EXECUTE FUNCTION public.mp_generation_lineage_edges_immutable();
DROP TRIGGER IF EXISTS mp_generation_lineage_edges_no_truncate ON public.mp_generation_lineage_edges;
CREATE TRIGGER mp_generation_lineage_edges_no_truncate BEFORE TRUNCATE ON public.mp_generation_lineage_edges
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_generation_lineage_edges_immutable();

CREATE OR REPLACE FUNCTION public.mp_generation_record_lineage(p_child text,p_parent text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid;
BEGIN
 v_owner:=public.mp_generation_require_owner();
 INSERT INTO public.mp_generation_lineage_edges(child_sha,parent_sha,recorded_by) VALUES(p_child,p_parent,v_owner) ON CONFLICT DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_digest_excluded_direct(p_sha text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_sha IS NULL OR EXISTS(SELECT 1 FROM public.mp_generation_excluded_digests d WHERE d.sha256=p_sha)
  OR EXISTS(SELECT 1 FROM public.mp_historical_artwork_digests h WHERE h.sha256=p_sha) $$;

-- UNION on the digest alone terminates on cycles.
CREATE OR REPLACE FUNCTION public.mp_generation_digest_excluded(p_sha text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_sha IS NULL OR EXISTS(
  WITH RECURSIVE walk(sha) AS (
   SELECT p_sha
   UNION
   SELECT e.parent_sha FROM walk w JOIN public.mp_generation_lineage_edges e ON e.child_sha=w.sha)
  SELECT 1 FROM walk x WHERE public.mp_generation_digest_excluded_direct(x.sha)) $$;

REVOKE ALL ON FUNCTION public.mp_generation_spec_valid(jsonb),public.mp_generation_spec_admissible(jsonb),public.mp_generation_spec_admissible_base(jsonb),
 public.mp_generation_digest_excluded(text),public.mp_generation_digest_excluded_direct(text),public.mp_generation_record_lineage(text,text),
 public.mp_generation_lineage_edges_immutable(),public.mp_generation_authorize(text[],integer,integer,bigint,timestamptz,text) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_spec_admissible(jsonb),public.mp_generation_spec_admissible_base(jsonb),public.mp_generation_digest_excluded(text),public.mp_generation_digest_excluded_direct(text),public.mp_generation_record_lineage(text,text) FROM anon'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_spec_admissible(jsonb),public.mp_generation_spec_admissible_base(jsonb),public.mp_generation_digest_excluded(text),public.mp_generation_digest_excluded_direct(text) FROM authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_generation_record_lineage(text,text),public.mp_generation_authorize(text[],integer,integer,bigint,timestamptz,text) TO authenticated'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_spec_admissible(jsonb),public.mp_generation_spec_admissible_base(jsonb),public.mp_generation_digest_excluded(text),public.mp_generation_digest_excluded_direct(text),public.mp_generation_record_lineage(text,text) FROM service_role'; END IF;
END $$;
