-- Owner-only isolated candidate. Local final renditions only; no provider
-- intermediates or legacy release, no app runtime or publication grant.
BEGIN;
CREATE TABLE public.mp_media_local_release (
 job_id uuid PRIMARY KEY REFERENCES public.mp_media_result_intake(job_id),
 tenant_id uuid NOT NULL,store_id uuid NOT NULL,stay_id uuid NOT NULL,
 rendition_id uuid NOT NULL,object_sha text NOT NULL,
 master_review_id uuid NOT NULL REFERENCES public.mp_media_review_decisions(id),
 background_review_id uuid NOT NULL REFERENCES public.mp_media_review_decisions(id),
 rendition_review_id uuid NOT NULL REFERENCES public.mp_media_review_decisions(id),
 configuration_sha text CHECK(configuration_sha ~ '^[a-f0-9]{64}$'),
 evidence_sha text NOT NULL CHECK(evidence_sha ~ '^[a-f0-9]{64}$'),
 evidence_ref text NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 1 AND 256),
 actor_id uuid NOT NULL,reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 256),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(rendition_id,tenant_id,object_sha) REFERENCES public.mp_media_renditions(id,tenant_id,object_sha)
);
ALTER TABLE public.mp_media_local_release ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_media_local_release FROM public,anon,authenticated,service_role;
CREATE TRIGGER mp_local_release_immutable BEFORE UPDATE OR DELETE ON public.mp_media_local_release
 FOR EACH ROW EXECUTE FUNCTION public.mp_reject_media_review_mutation();
CREATE TRIGGER mp_local_release_no_truncate BEFORE TRUNCATE ON public.mp_media_local_release
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_reject_media_review_mutation();
-- Evaluate exact scope, current controls, custody, source and pinned reviews.
-- No recursion into the approval oracle; each hold must independently qualify.
CREATE FUNCTION public.mp_local_release_current_candidate(
 p_job uuid,p_tenant uuid,p_rendition uuid,p_sha text,p_policy text,p_review uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT EXISTS(
 SELECT 1 FROM public.mp_media_local_release l
 JOIN public.mp_media_result_intake x ON x.job_id=l.job_id
 JOIN public.mp_media_jobs j ON j.id=x.job_id
 JOIN public.mp_media_renditions r ON r.id=l.rendition_id AND r.tenant_id=l.tenant_id
 JOIN public.mp_vehicle_masters m ON m.id=r.master_id AND m.tenant_id=r.tenant_id AND m.object_sha=r.master_sha
 JOIN public.mp_background_masters b ON b.id=r.background_id AND b.tenant_id=r.tenant_id AND b.object_sha=r.background_sha
 JOIN public.mp_snapshot_state q ON q.stay_id=j.stay_id AND q.tenant_id=j.tenant_id AND q.store_id=j.store_id AND q.vin=j.vin
 CROSS JOIN LATERAL public.mp_media_control_context_candidate(j.tenant_id,j.store_id,j.stay_id,j.candidate_channel) c
 JOIN public.mp_media_review_decisions md ON md.id=l.master_review_id
 JOIN public.mp_media_review_decisions bd ON bd.id=l.background_review_id
 JOIN public.mp_media_review_decisions rd ON rd.id=l.rendition_review_id
 JOIN public.mp_media_objects o ON o.id=r.object_id AND o.tenant_id=r.tenant_id AND o.sha256=r.object_sha
 WHERE l.job_id=p_job AND l.tenant_id=p_tenant AND l.rendition_id=p_rendition AND l.object_sha=p_sha AND l.rendition_review_id=p_review
 AND x.disposition='local-review-required' AND x.tenant_id=j.tenant_id AND x.store_id=j.store_id AND x.object_id=j.result_object_id AND x.object_sha=j.result_sha
 AND j.tenant_id=l.tenant_id AND j.store_id=l.store_id AND j.stay_id=l.stay_id
 AND j.state='ready' AND j.operation='compose-approved-master' AND j.actual_cost_cents=0 AND j.reservation_cents=0 AND j.dispatch_key IS NULL AND j.receipt_ref IS NULL
 AND j.policy_revision=p_policy AND j.settings_revision=c.settings_revision AND j.candidate_custody_seq=q.custody_seq
 AND j.source_revision=q.source_revision AND j.publication_revision=q.publication_revision AND j.media_revision=q.media_revision
 AND r.store_id=j.store_id AND r.stay_id=j.stay_id AND r.vin=j.vin AND r.channel=j.candidate_channel
 AND r.object_id=j.result_object_id AND r.object_sha=j.result_sha AND r.object_sha=l.object_sha
 AND r.source_revision=j.source_revision AND r.publication_revision=j.publication_revision AND r.media_revision=j.media_revision
 AND r.family=b.family AND r.profile=b.profile AND m.lighting=b.lighting
 AND o.verified_at<=statement_timestamp() AND o.byte_count BETWEEN 1 AND 16777216 AND o.width::bigint*o.height::bigint<=40000000
 AND abs(o.height::numeric-o.width::numeric*CASE r.profile
 WHEN 'wide-16x9' THEN 9::numeric/16 WHEN 'compact-4x3' THEN 3::numeric/4 WHEN 'landscape-4x3' THEN 3::numeric/4
 WHEN 'landscape-3x2' THEN 2::numeric/3 WHEN 'square-1x1' THEN 1::numeric WHEN 'ultrawide-3440x1440' THEN 18::numeric/43 ELSE NULL END)<=2
 AND m.source_kind=j.candidate_source_kind AND c.allow_delivery
 AND CASE m.source_kind WHEN 'factory' THEN c.allow_factory AND m.exact_configuration_sha=l.configuration_sha
 WHEN 'representative' THEN c.allow_representative AND m.exact_configuration_sha=l.configuration_sha
 WHEN 'actual-enhanced' THEN c.allow_actual AND m.stay_id=j.stay_id AND m.store_id=j.store_id AND m.vin=j.vin
  AND m.exact_configuration_sha IS NOT DISTINCT FROM l.configuration_sha ELSE false END
 AND md.master_id=r.master_id AND md.object_sha=r.master_sha
 AND bd.background_id=r.background_id AND bd.object_sha=r.background_sha
 AND rd.rendition_id=r.id AND rd.object_sha=r.object_sha AND rd.reviewer_id<>l.actor_id
 AND md.tenant_id=p_tenant AND bd.tenant_id=p_tenant AND rd.tenant_id=p_tenant
 AND md.decision='approved' AND bd.decision='approved' AND rd.decision='approved'
 AND md.policy_revision=p_policy AND bd.policy_revision=p_policy AND rd.policy_revision=p_policy
 AND md.rights_valid_until>statement_timestamp() AND bd.rights_valid_until>statement_timestamp() AND rd.rights_valid_until>statement_timestamp()
 AND isfinite(md.rights_valid_until) AND isfinite(bd.rights_valid_until) AND isfinite(rd.rights_valid_until)
 AND NOT EXISTS(SELECT 1 FROM public.mp_media_review_decisions z WHERE z.tenant_id=p_tenant AND
  ((z.master_id=md.master_id AND z.decision_revision>md.decision_revision)
  OR (z.background_id=bd.background_id AND z.decision_revision>bd.decision_revision)
  OR (z.rendition_id=rd.rendition_id AND z.decision_revision>rd.decision_revision)))
 AND NOT EXISTS(SELECT 1 FROM public.mp_media_review_decisions z WHERE z.tenant_id=p_tenant AND z.decision='revoked' AND z.object_sha IN (r.master_sha,r.background_sha,r.object_sha))
 AND NOT EXISTS(SELECT 1 FROM public.mp_media_result_intake z WHERE z.tenant_id=p_tenant AND z.object_sha IN (r.master_sha,r.background_sha))
 )
$$;
-- Require a distinct admin decision and exact immutable review pins. The
-- evidence manifest is a reference, not independently verified by SQL.
CREATE FUNCTION public.mp_release_local_rendition_candidate(
 p_tenant uuid,p_store uuid,p_job uuid,p_rendition uuid,p_review uuid,
 p_configuration_sha text,p_evidence_sha text,p_evidence_ref text,p_reason text
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE j public.mp_media_jobs%ROWTYPE; x public.mp_media_result_intake%ROWTYPE; r public.mp_media_renditions%ROWTYPE;
 md uuid; bd uuid; rd uuid; actor uuid:=auth.uid();
BEGIN
 IF actor IS NULL OR public.has_role(actor,'admin'::public.app_role) IS DISTINCT FROM true THEN RETURN false; END IF;
 IF p_rendition IS NULL OR p_review IS NULL OR p_evidence_sha IS NULL OR p_evidence_sha !~ '^[a-f0-9]{64}$'
 OR (p_configuration_sha IS NOT NULL AND p_configuration_sha !~ '^[a-f0-9]{64}$')
 OR p_evidence_ref IS NULL OR length(trim(p_evidence_ref)) NOT BETWEEN 1 AND 256
 OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 1 AND 256 THEN RETURN false; END IF;
 j:=public.mp_lock_bound_media_job_candidate(p_tenant,p_store,p_job);
 IF j.id IS NULL OR j.state<>'review' OR j.operation<>'compose-approved-master' OR j.actual_cost_cents IS DISTINCT FROM 0
 OR j.reservation_cents<>0 OR j.dispatch_key IS NOT NULL THEN RETURN false; END IF;
 SELECT * INTO x FROM public.mp_media_result_intake WHERE job_id=j.id AND tenant_id=j.tenant_id AND store_id=j.store_id;
 IF NOT FOUND OR x.disposition<>'local-review-required' OR x.object_id IS DISTINCT FROM j.result_object_id OR x.object_sha IS DISTINCT FROM j.result_sha THEN RETURN false; END IF;
 SELECT * INTO r FROM public.mp_media_renditions WHERE id=p_rendition AND tenant_id=j.tenant_id AND store_id=j.store_id AND stay_id=j.stay_id
 AND vin=j.vin AND channel=j.candidate_channel AND object_id=x.object_id AND object_sha=x.object_sha
 AND source_revision=j.source_revision AND publication_revision=j.publication_revision AND media_revision=j.media_revision;
 IF NOT FOUND THEN RETURN false; END IF;
 -- Use the same master/background/rendition lock order as assignment.
 PERFORM 1 FROM public.mp_vehicle_masters WHERE id=r.master_id AND tenant_id=r.tenant_id AND object_sha=r.master_sha FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM public.mp_background_masters WHERE id=r.background_id AND tenant_id=r.tenant_id AND object_sha=r.background_sha FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM public.mp_media_renditions WHERE id=r.id FOR UPDATE;
 SELECT id INTO md FROM public.mp_media_review_decisions WHERE tenant_id=j.tenant_id AND master_id=r.master_id ORDER BY decision_revision DESC LIMIT 1;
 SELECT id INTO bd FROM public.mp_media_review_decisions WHERE tenant_id=j.tenant_id AND background_id=r.background_id ORDER BY decision_revision DESC LIMIT 1;
 SELECT id INTO rd FROM public.mp_media_review_decisions WHERE tenant_id=j.tenant_id AND rendition_id=r.id ORDER BY decision_revision DESC LIMIT 1;
 IF md IS NULL OR bd IS NULL OR rd IS DISTINCT FROM p_review THEN RETURN false; END IF;
 -- Validate the exact record within a subtransaction; a failed current check
 -- rolls back both the release event and state transition. No network I/O.
 BEGIN
  INSERT INTO public.mp_media_local_release(job_id,tenant_id,store_id,stay_id,rendition_id,object_sha,master_review_id,background_review_id,rendition_review_id,configuration_sha,evidence_sha,evidence_ref,actor_id,reason)
  VALUES(j.id,j.tenant_id,j.store_id,j.stay_id,r.id,r.object_sha,md,bd,rd,p_configuration_sha,p_evidence_sha,trim(p_evidence_ref),actor,trim(p_reason));
  UPDATE public.mp_media_jobs SET state='ready' WHERE id=j.id;
  IF NOT public.mp_local_release_current_candidate(j.id,j.tenant_id,r.id,r.object_sha,j.policy_revision,rd) THEN
   RAISE EXCEPTION 'release fence denied' USING ERRCODE='PMP01';
  END IF;
 EXCEPTION WHEN SQLSTATE 'PMP01' THEN RETURN false;
 END;
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION public.mp_media_approval_current(p_tenant uuid,p_kind text,p_asset uuid,p_sha text,p_policy text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((
  SELECT d.decision='approved' AND d.object_sha=p_sha AND d.policy_revision=p_policy
   AND d.rights_valid_until>statement_timestamp() AND isfinite(d.rights_valid_until)
   AND NOT EXISTS(SELECT 1 FROM public.mp_media_review_decisions blocked
     WHERE blocked.tenant_id=p_tenant AND blocked.object_sha=p_sha AND blocked.decision='revoked')
   AND NOT EXISTS(SELECT 1 FROM public.mp_media_result_intake x
    WHERE x.tenant_id=p_tenant AND x.object_sha=p_sha
    AND NOT (p_kind='rendition' AND public.mp_local_release_current_candidate(x.job_id,p_tenant,p_asset,p_sha,p_policy,d.id)))
  FROM public.mp_media_review_decisions d
  WHERE d.tenant_id=p_tenant AND ((p_kind='master' AND d.master_id=p_asset) OR
    (p_kind='background' AND d.background_id=p_asset) OR (p_kind='rendition' AND d.rendition_id=p_asset))
  ORDER BY d.decision_revision DESC LIMIT 1
 ),false)
$$;
REVOKE ALL ON FUNCTION public.mp_local_release_current_candidate(uuid,uuid,uuid,text,text,uuid),
 public.mp_release_local_rendition_candidate(uuid,uuid,uuid,uuid,uuid,text,text,text,text),
 public.mp_media_approval_current(uuid,text,uuid,text,text) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_media_local_release FROM sandbox_exec';
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_local_release_current_candidate(uuid,uuid,uuid,text,text,uuid),public.mp_release_local_rendition_candidate(uuid,uuid,uuid,uuid,uuid,text,text,text,text),public.mp_media_approval_current(uuid,text,uuid,text,text) FROM sandbox_exec';
END IF; END $$;
GRANT EXECUTE ON FUNCTION public.mp_media_approval_current(uuid,text,uuid,text,text) TO service_role;
-- No runtime release grant, no provider result release, no hero gate change.
COMMIT;
