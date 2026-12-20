-- PROPOSED, never applied to a hosted database. Ports two safeguards that the
-- superseded duplicate queue (#196) carried into the authoritative queue (#197)
-- and makes historical-artwork exclusion transitive.
--   1. An owner spending authorization may last at most seven days.
--   2. Used and CPO vehicles keep the dealer's actual photograph; only new
--      vehicles are admissible for factory artwork generation.
--   3. A digest derived, directly or through any chain of parents, from an
--      excluded or historical digest is itself excluded.
--   4. A completion is refused once the lease has expired (the #196 completion function).
--   5. A result whose actual cost exceeds its reservation is registered only as
--      a rejected output; the spend is still settled and the authorization and
--      budget freeze exactly as before, so no billed charge is lost.
--   6. Any authorized role (owner, or artwork reviewer with an active grant) may
--      engage the emergency stop, because stopping is fail-safe; releasing it stays owner-only.
--   7. Completion records result -> parent lineage edges for every lineage digest,
--      so transitive exclusion reaches outputs; the server reads ancestry from the edges.
--   8. vehicleCondition is required and must be new for admission, and it never
--      changes the slot identity.
--   9. Spending is refused at lease and dispatch for any authorization longer than
--      seven days, including authorizations created before this policy.
--  10. Every function this file creates or replaces has an explicit grant list:
--      nothing inherits PUBLIC or the platform's default function privileges.
-- Requires 20261214100000, 20261214110000, 20261215100000, and the proposed 20261215225000 (approval policy),
-- 20261215230000 (destination activation),
-- 20261216260000 (review separation) and 20261216270000 (reviewer provisioning, for mp_reviewer_grant_any_active);
-- applying without them is refused.
-- The artwork library suites 80-97 run on this file too (scripts/test-marketpass-artwork-library.sh with
-- MP_WITH_POLICY_HARDENING=1), so admission keeps the destination check ahead of the vehicle-condition check.

DO $$ BEGIN
 IF to_regprocedure('public.mp_reviewer_grant_any_active(uuid)') IS NULL OR to_regclass('public.mp_reviewer_grants') IS NULL
    OR (to_regprocedure('public.mp_admin_release_generation_budget(uuid)') IS NULL AND to_regprocedure('public.mp_admin_release_generation_budget_base(uuid)') IS NULL)
    OR to_regprocedure('public.mp_generation_destination_active(text)') IS NULL THEN
  RAISE EXCEPTION 'policy hardening requires 20261215225000, 20261215230000, 20261216260000 and 20261216270000 (approval policy, destination activation, mp_reviewer_grant_any_active)' USING ERRCODE='55000';
 END IF;
END $$;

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
DECLARE r text;
BEGIN
 -- An inactive destination is inadmissible before any other check (the 20261215230000 contract).
 IF NOT public.mp_generation_destination_active(p_spec->>'destination') THEN
  RETURN 'destination-not-active:'||coalesce(p_spec->>'destination','(none)'); END IF;
 IF jsonb_typeof(p_spec)='object' AND p_spec ? 'vehicleCondition' AND p_spec->>'vehicleCondition' IN ('used','cpo') THEN
  RETURN 'used-or-cpo-keeps-actual-photograph';
 END IF;
 -- The earlier admission layers answer next; an otherwise admissible spec without a condition could
 -- be a used vehicle, so it fails closed. The condition is declared by the spec producer (vehicle-job-binding.mjs sets
 -- new); delivery's condition branch stays the barrier for used and CPO photography.
 r:=public.mp_generation_spec_admissible_base(p_spec);
 IF r<>'ok' THEN RETURN r; END IF;
 IF p_spec->>'vehicleCondition' IS DISTINCT FROM 'new' THEN RETURN 'vehicle-condition-required'; END IF;
 RETURN r;
END $$;

-- The condition describes the vehicle being shown, not the slot: it never splits slot identity,
-- so the one-approved-output-per-slot index and the approved-output refusal still hold.
CREATE OR REPLACE FUNCTION public.mp_generation_slot_identity(p_spec jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to('mp-generation-spec-v1|'||(CASE WHEN jsonb_typeof(p_spec)='object' THEN p_spec-'vehicleCondition' ELSE p_spec END)::text,'UTF8')),'hex') $$;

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

-- 4. Expired-lease completion is refused. The reconcile path leases the job again with a new token.
CREATE OR REPLACE FUNCTION public.mp_generation_complete(p_job uuid,p_lease uuid,p_result_sha text,p_actual_cents integer,p_receipt text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j public.mp_generation_jobs%ROWTYPE; over boolean;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 IF p_result_sha IS NULL OR p_result_sha !~ '^[a-f0-9]{64}$' OR p_actual_cents IS NULL OR p_actual_cents<0 OR p_receipt IS NULL OR length(p_receipt) NOT BETWEEN 1 AND 256 THEN
  RAISE EXCEPTION 'invalid completion' USING ERRCODE='22023';
 END IF;
 SELECT * INTO j FROM public.mp_generation_jobs WHERE id=p_job AND lease_token=p_lease AND state='dispatched' AND lease_until>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 over:=p_actual_cents>j.reserved_cents;
 UPDATE public.mp_generation_authorizations SET reserved_cents=reserved_cents-j.reserved_cents,settled_cents=settled_cents+p_actual_cents,
  status=CASE WHEN over THEN 'frozen' ELSE status END,revision=revision+CASE WHEN over THEN 1 ELSE 0 END WHERE id=j.authorization_id;
 UPDATE public.mp_generation_budget SET reserved_cents=reserved_cents-j.reserved_cents,settled_cents=settled_cents+p_actual_cents,
  frozen=frozen OR over OR reserved_cents-j.reserved_cents+settled_cents+p_actual_cents>cap_cents WHERE period_start=j.period_start;
 UPDATE public.mp_generation_jobs SET state='succeeded',reserved_cents=0,actual_cents=p_actual_cents,result_sha=p_result_sha,receipt_ref=p_receipt,
  lease_token=NULL,lease_until=NULL WHERE id=p_job;
 PERFORM public.mp_generation_audit(j.id,j.authorization_id,CASE WHEN over THEN 'overage' ELSE 'succeed' END,j.worker_id,
  jsonb_build_object('resultSha',p_result_sha,'actualCents',p_actual_cents,'reservedCents',j.reserved_cents,'receipt',p_receipt));
 RETURN CASE WHEN over THEN 'succeeded-overage-frozen' ELSE 'succeeded' END;
END $$;
REVOKE ALL ON FUNCTION public.mp_generation_complete(uuid,uuid,text,integer,text) FROM PUBLIC;

-- 5. Reservation-bound output. The base function settles the spend; the wrapper then rejects an over-reservation output.
DO $$ BEGIN
 IF to_regprocedure('public.mp_generation_complete_private_base(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb)') IS NULL THEN
  ALTER FUNCTION public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb) RENAME TO mp_generation_complete_private_base;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.mp_generation_complete_private(p_job uuid,p_lease uuid,p_result_sha text,p_actual_cents integer,p_receipt text,
 p_storage_key text,p_byte_count bigint,p_width integer,p_height integer,p_lineage jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j public.mp_generation_jobs%ROWTYPE; r text; over boolean;
BEGIN
 SELECT * INTO j FROM public.mp_generation_jobs WHERE id=p_job AND lease_token=p_lease AND state='dispatched' AND lease_until>clock_timestamp();
 over:=FOUND AND p_actual_cents>j.reserved_cents;
 r:=public.mp_generation_complete_private_base(p_job,p_lease,p_result_sha,p_actual_cents,p_receipt,p_storage_key,p_byte_count,p_width,p_height,p_lineage);
 IF r IS NOT NULL AND r NOT LIKE 'lease%' AND p_result_sha ~ '^[a-f0-9]{64}$' AND jsonb_typeof(p_lineage)='object' THEN
  -- The output descends from every lineage digest; record it so exclusion of any ancestor reaches the output.
  INSERT INTO public.mp_generation_lineage_edges(child_sha,parent_sha,recorded_by)
   SELECT p_result_sha,v.value,a.owner_id FROM jsonb_each_text(p_lineage) v
    JOIN public.mp_generation_jobs jj ON jj.id=p_job JOIN public.mp_generation_authorizations a ON a.id=jj.authorization_id
   WHERE v.value ~ '^[a-f0-9]{64}$' AND v.value<>p_result_sha
   ON CONFLICT DO NOTHING;
  IF public.mp_generation_digest_excluded(p_result_sha) THEN
   UPDATE public.mp_generation_outputs SET state='rejected',
    review_notes=CASE WHEN review_notes LIKE '%lineage-excluded%' THEN review_notes ELSE coalesce(review_notes||'; ','')||'lineage-excluded' END
    WHERE job_id=p_job AND result_sha=p_result_sha AND state IN ('pending-review','rejected');
   IF FOUND AND r NOT LIKE '%-rejected' THEN r:=r||'-rejected'; END IF;
  END IF;
 END IF;
 IF r IS NOT NULL AND over THEN
  UPDATE public.mp_generation_outputs SET state='rejected',
   review_notes=CASE WHEN review_notes LIKE '%cost-exceeds-reservation%' THEN review_notes ELSE coalesce(review_notes||'; ','')||'cost-exceeds-reservation' END
   WHERE job_id=p_job AND result_sha=p_result_sha AND state IN ('pending-review','rejected');
  IF FOUND AND r NOT LIKE '%-rejected' THEN r:=r||'-rejected'; END IF;
 END IF;
 RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb),
 public.mp_generation_complete_private_base(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_complete_private_base(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb) FROM anon'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_complete_private_base(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb) FROM authenticated'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_complete_private_base(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb) FROM service_role';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb) TO service_role';
 END IF;
END $$;

-- 6. Emergency stop by any authorized role.
CREATE OR REPLACE FUNCTION public.mp_generation_require_stopper() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v uuid:=(SELECT auth.uid());
BEGIN
 IF v IS NULL THEN RAISE EXCEPTION 'authorized role required to stop generation' USING ERRCODE='42501'; END IF;
 -- The owner path is decided first and never reaches the reviewer-grant function.
 IF EXISTS(SELECT 1 FROM public.mp_generation_owners o WHERE o.user_id=v) THEN RETURN v; END IF;
 IF EXISTS(SELECT 1 FROM public.mp_generation_reviewers r WHERE r.user_id=v) AND public.mp_reviewer_grant_any_active(v) THEN RETURN v; END IF;
 RAISE EXCEPTION 'authorized role required to stop generation' USING ERRCODE='42501';
END $$;
REVOKE ALL ON FUNCTION public.mp_generation_require_stopper() FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.mp_generation_emergency_stop(p_reason text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_generation_require_stopper(); r bigint; n integer;
BEGIN
 IF p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 3 AND 256 THEN RAISE EXCEPTION 'stop reason required' USING ERRCODE='22023'; END IF;
 UPDATE public.mp_generation_control SET emergency_stop=true,stop_revision=stop_revision+1,stop_reason=trim(p_reason) WHERE singleton RETURNING stop_revision INTO r;
 UPDATE public.mp_generation_jobs SET state='queued',attempt=greatest(attempt-1,0),lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()
  WHERE state='leased';
 GET DIAGNOSTICS n=ROW_COUNT;
 PERFORM public.mp_generation_audit(NULL,NULL,'emergency-stop',v_actor::text,jsonb_build_object('reason',trim(p_reason),'revision',r,'requeued',n));
 RETURN r;
END $$;

-- 7. Ancestry for the server: every (child, parent) edge reachable from the given digests, read by the worker and delivery
-- to build their parent lookup. Unknown digests simply have no edges; the callers treat a missing record as unverified.
CREATE OR REPLACE FUNCTION public.mp_generation_lineage_ancestry(p_roots text[]) RETURNS TABLE(child_sha text,parent_sha text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH RECURSIVE walk(sha) AS (
  SELECT r FROM unnest(p_roots) r WHERE r ~ '^[a-f0-9]{64}$'
  UNION
  SELECT e.parent_sha FROM walk w JOIN public.mp_generation_lineage_edges e ON e.child_sha=w.sha)
 SELECT e.child_sha,e.parent_sha FROM public.mp_generation_lineage_edges e JOIN walk w ON w.sha=e.child_sha ORDER BY 1,2 $$;

-- 9. An authorization longer than seven days, whenever it was created, never leases or dispatches a job. Such rows are
-- frozen once here (and frozen again by a trigger if one is ever written active), so the claim and dispatch paths
-- cancel their jobs as "authorization no longer active" and move on to the next job instead of failing the queue.
-- Settlement of jobs already billed under them is unaffected.
DROP TRIGGER IF EXISTS mp_generation_authorization_window ON public.mp_generation_jobs;
DROP FUNCTION IF EXISTS public.mp_generation_authorization_window_guard();
CREATE OR REPLACE FUNCTION public.mp_generation_freeze_long_authorizations() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n integer;
BEGIN
 UPDATE public.mp_generation_authorizations SET status='frozen',revision=revision+1
  WHERE status='active' AND expires_at>created_at+interval '7 days';
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n>0 THEN PERFORM public.mp_generation_audit(NULL,NULL,'freeze-long-authorizations','policy-hardening',jsonb_build_object('frozen',n)); END IF;
 RETURN n;
END $$;
CREATE OR REPLACE FUNCTION public.mp_generation_authorization_window_freeze() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.status='active' AND NEW.expires_at>NEW.created_at+interval '7 days' THEN NEW.status:='frozen'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_generation_authorization_window_freeze ON public.mp_generation_authorizations;
CREATE TRIGGER mp_generation_authorization_window_freeze BEFORE INSERT OR UPDATE ON public.mp_generation_authorizations
 FOR EACH ROW EXECUTE FUNCTION public.mp_generation_authorization_window_freeze();
SELECT public.mp_generation_freeze_long_authorizations();
-- A budget release (20261215225000) never activates an authorization longer than seven days: it raises and records no
-- approval, so the authorization stays frozen instead of reporting active and then being unreleasable.
DO $$ BEGIN
 IF to_regprocedure('public.mp_admin_release_generation_budget_base(uuid)') IS NULL AND to_regprocedure('public.mp_admin_release_generation_budget(uuid)') IS NOT NULL THEN
  ALTER FUNCTION public.mp_admin_release_generation_budget(uuid) RENAME TO mp_admin_release_generation_budget_base;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.mp_admin_release_generation_budget(p_authorization uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.mp_admin_require_super();
 IF EXISTS(SELECT 1 FROM public.mp_generation_authorizations a WHERE a.id=p_authorization AND a.expires_at>a.created_at+interval '7 days') THEN
  RAISE EXCEPTION 'authorization exceeds the seven-day window and stays frozen' USING ERRCODE='55000';
 END IF;
 RETURN public.mp_admin_release_generation_budget_base(p_authorization);
END $$;

-- 10. Explicit grants for every function created or replaced above. SECURITY DEFINER callers reach the internal ones as owner.
DO $$
DECLARE f text; r text;
 internal text[]:=ARRAY['public.mp_generation_spec_valid(jsonb)','public.mp_generation_spec_admissible(jsonb)','public.mp_generation_spec_admissible_base(jsonb)',
  'public.mp_generation_slot_identity(jsonb)','public.mp_generation_lineage_edges_immutable()','public.mp_generation_digest_excluded_direct(text)',
  'public.mp_generation_digest_excluded(text)','public.mp_generation_complete(uuid,uuid,text,integer,text)',
  'public.mp_generation_complete_private_base(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb)','public.mp_generation_require_stopper()',
  'public.mp_generation_authorization_window_freeze()','public.mp_generation_freeze_long_authorizations()','public.mp_admin_release_generation_budget_base(uuid)'];
 owner_cmd text[]:=ARRAY['public.mp_generation_authorize(text[],integer,integer,bigint,timestamptz,text)','public.mp_generation_record_lineage(text,text)',
  'public.mp_generation_emergency_stop(text)','public.mp_admin_release_generation_budget(uuid)'];
 server text[]:=ARRAY['public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb)',
  'public.mp_generation_lineage_ancestry(text[])'];
BEGIN
 FOREACH f IN ARRAY internal||owner_cmd||server LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f);
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',f,r); END IF;
  END LOOP;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
  FOREACH f IN ARRAY owner_cmd LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',f); END LOOP;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
  FOREACH f IN ARRAY server LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f); END LOOP;
 END IF;
END $$;
