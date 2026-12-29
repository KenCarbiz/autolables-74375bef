-- Proposed only. Empty, independent Customer Room composition approval registry.
-- Not a delivery grant or an artwork/byte authority. No seed approvals or activation.
BEGIN;
CREATE TABLE IF NOT EXISTS public.mp_cr_native_composition_review (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 composition_code text NOT NULL CHECK (composition_code ~ '^CR-[0-9]{2}$'),
 profile text NOT NULL,
 scene text NOT NULL CHECK (scene IN ('daylight','dusk')),
 width integer NOT NULL,
 height integer NOT NULL,
 composition_sha text NOT NULL CHECK (composition_sha ~ '^[a-f0-9]{64}$'),
 review_evidence_sha text NOT NULL CHECK (review_evidence_sha ~ '^[a-f0-9]{64}$'),
 submitted_by uuid NOT NULL,
 submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 submission_reason text NOT NULL CHECK (length(btrim(submission_reason)) BETWEEN 3 AND 256),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','revoked')),
 reviewed_by uuid,
 reviewed_at timestamptz,
 review_reason text,
 revoked_by uuid,
 revoked_at timestamptz,
 revoke_reason text,
 UNIQUE(composition_code,profile,scene,composition_sha),
 CHECK ((profile,width,height) IN (('cr-desktop-wide',1920,382),('cr-desktop',1536,382),('cr-tablet',1536,486),('cr-mobile',780,576),('cr-showroom',3440,1440))),
 CHECK ((status='pending')=(reviewed_by IS NULL) AND (reviewed_by IS NULL)=(reviewed_at IS NULL) AND (reviewed_by IS NULL)=(review_reason IS NULL)),
 CHECK (reviewed_by IS NULL OR (reviewed_by<>submitted_by AND length(btrim(review_reason)) BETWEEN 3 AND 256)),
 CHECK ((status='revoked')=(revoked_by IS NOT NULL) AND (revoked_by IS NULL)=(revoked_at IS NULL) AND (revoked_by IS NULL)=(revoke_reason IS NULL)),
 CHECK (revoke_reason IS NULL OR length(btrim(revoke_reason)) BETWEEN 3 AND 256)
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_cr_one_approved_native_slot ON public.mp_cr_native_composition_review(composition_code,profile,scene) WHERE status='approved';
ALTER TABLE public.mp_cr_native_composition_review ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_cr_native_composition_review FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.mp_cr_native_composition_review TO service_role;
CREATE OR REPLACE FUNCTION public.mp_cr_native_review_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $guard$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'native review history cannot be deleted' USING ERRCODE='42501'; END IF;
 IF OLD.status='pending' AND NEW.status IN ('approved','rejected')
  AND (to_jsonb(OLD)-'status'-'reviewed_by'-'reviewed_at'-'review_reason')=(to_jsonb(NEW)-'status'-'reviewed_by'-'reviewed_at'-'review_reason') THEN RETURN NEW; END IF;
 IF OLD.status='approved' AND NEW.status='revoked'
  AND (to_jsonb(OLD)-'status'-'revoked_by'-'revoked_at'-'revoke_reason')=(to_jsonb(NEW)-'status'-'revoked_by'-'revoked_at'-'revoke_reason') THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'native review evidence is immutable' USING ERRCODE='42501';
END $guard$;
REVOKE ALL ON FUNCTION public.mp_cr_native_review_guard() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS mp_cr_native_review_guard ON public.mp_cr_native_composition_review;
CREATE TRIGGER mp_cr_native_review_guard BEFORE UPDATE OR DELETE ON public.mp_cr_native_composition_review FOR EACH ROW EXECUTE FUNCTION public.mp_cr_native_review_guard();
DROP TRIGGER IF EXISTS mp_cr_native_review_no_truncate ON public.mp_cr_native_composition_review;
CREATE TRIGGER mp_cr_native_review_no_truncate BEFORE TRUNCATE ON public.mp_cr_native_composition_review FOR EACH STATEMENT EXECUTE FUNCTION public.mp_cr_native_review_guard();
CREATE OR REPLACE FUNCTION public.mp_cr_native_submit(p_code text,p_profile text,p_scene text,p_width integer,p_height integer,p_sha text,p_evidence text,p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $submit$
DECLARE actor uuid:=public.mp_admin_require_super(); rid uuid;
BEGIN
 IF public.mp_generation_digest_excluded(p_sha) OR public.mp_generation_digest_excluded(p_evidence) THEN
  RAISE EXCEPTION 'excluded native evidence' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.mp_cr_native_composition_review(composition_code,profile,scene,width,height,composition_sha,review_evidence_sha,submitted_by,submission_reason)
 VALUES(p_code,p_profile,p_scene,p_width,p_height,p_sha,p_evidence,actor,btrim(p_reason)) RETURNING id INTO rid;
 RETURN rid;
END $submit$;
CREATE OR REPLACE FUNCTION public.mp_cr_native_decide(p_id uuid,p_decision text,p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $decide$
DECLARE actor uuid:=public.mp_admin_require_super(); r public.mp_cr_native_composition_review%ROWTYPE;
BEGIN
 SELECT * INTO r FROM public.mp_cr_native_composition_review WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_decision IN ('approved','rejected') AND r.status='pending' THEN
  IF actor=r.submitted_by THEN RAISE EXCEPTION 'independent review required' USING ERRCODE='42501'; END IF;
  IF p_decision='approved' AND (public.mp_generation_digest_excluded(r.composition_sha) OR public.mp_generation_digest_excluded(r.review_evidence_sha)) THEN
   RAISE EXCEPTION 'excluded native evidence' USING ERRCODE='22023';
  END IF;
  UPDATE public.mp_cr_native_composition_review SET status=p_decision,reviewed_by=actor,reviewed_at=clock_timestamp(),review_reason=btrim(p_reason) WHERE id=p_id;
  RETURN true;
 ELSIF p_decision='revoked' AND r.status='approved' THEN
  UPDATE public.mp_cr_native_composition_review SET status='revoked',revoked_by=actor,revoked_at=clock_timestamp(),revoke_reason=btrim(p_reason) WHERE id=p_id;
  RETURN true;
 END IF;
 RETURN false;
END $decide$;
-- Read only the exact approved composition and the independent rooftop grant.
-- Does not prove vehicle custody, billing, actual byte provenance or publication.
CREATE OR REPLACE FUNCTION public.mp_cr_native_review_current(p_tenant uuid,p_store uuid,p_code text,p_profile text,p_scene text,p_sha text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $read$
 SELECT jsonb_build_object('family','customer-room-signature','reviewId',r.id,'compositionSha',r.composition_sha,
 'profile',r.profile,'scene',r.scene,'width',r.width,'height',r.height,'reviewEvidenceSha',r.review_evidence_sha,
 'publicationAuthorized',false,'bytesAuthorized',false)
 FROM public.mp_cr_native_composition_review r
 WHERE r.composition_code=p_code AND r.profile=p_profile AND r.scene=p_scene AND r.composition_sha=p_sha
 AND r.status='approved'
 AND public.mp_customer_room_granted(p_tenant,p_store)
 AND NOT public.mp_generation_digest_excluded(r.composition_sha)
 AND NOT public.mp_generation_digest_excluded(r.review_evidence_sha)
 AND EXISTS(SELECT 1 FROM public.mp_customer_room_settings s WHERE s.tenant_id=p_tenant AND s.store_id=p_store AND s.imagery='artwork' AND s.composition=p_code)
$read$;
REVOKE ALL ON FUNCTION public.mp_cr_native_submit(text,text,text,integer,integer,text,text,text),public.mp_cr_native_decide(uuid,text,text),public.mp_cr_native_review_current(uuid,uuid,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mp_cr_native_submit(text,text,text,integer,integer,text,text,text),public.mp_cr_native_decide(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mp_cr_native_review_current(uuid,uuid,text,text,text,text) TO service_role;
COMMIT;
