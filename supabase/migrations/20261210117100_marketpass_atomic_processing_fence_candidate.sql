-- Isolated owner-only candidate. No provider, delivery, or runtime grants.
BEGIN;
-- Legacy jobs are intentionally unbound and cannot be claimed or dispatched.
ALTER TABLE public.mp_media_jobs
 ADD COLUMN candidate_channel text,
 ADD COLUMN candidate_source_kind text,
 ADD COLUMN candidate_custody_seq bigint,
 ADD CONSTRAINT mp_job_candidate_binding CHECK (
  (candidate_channel IS NULL AND candidate_source_kind IS NULL AND candidate_custody_seq IS NULL)
  OR (candidate_channel IS NOT NULL AND candidate_source_kind IS NOT NULL AND candidate_custody_seq IS NOT NULL
      AND candidate_channel IN ('marketpass','customer-room','website-vdp','website-srp','inventory-feed','my-domain-inventory','website-marketing','my-domain-marketing','social')
      AND candidate_source_kind IN ('factory','actual-enhanced','representative') AND candidate_custody_seq>=0));

-- Lock current authorization rows before checking them. The administrative
-- writers use platform -> store -> rooftop -> preference. Inventory/stay
-- writes serialize on inventory/stay; the custody writer locks the instance.
-- Strong instance lock also conflicts with FK key-share locks on new milestones.
-- Call in a short READ COMMITTED transaction, never across network I/O.
CREATE FUNCTION public.mp_lock_media_processing_context_candidate(
 p_tenant uuid,p_store uuid,p_stay uuid,p_channel text,p_kind text,p_operation text,p_trigger text,
 p_source text,p_publication text,p_media text,p_settings text
) RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE s public.mp_inventory_stays%ROWTYPE; q public.mp_snapshot_state%ROWTYPE; c record;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
 IF p_channel IS NULL OR p_kind IS NULL OR p_operation IS NULL OR p_trigger IS NULL
 OR p_source IS NULL OR p_publication IS NULL OR p_media IS NULL OR p_settings IS NULL THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.mp_media_platform_control WHERE singleton FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.dealer_stores WHERE id=p_store AND tenant_id=p_tenant FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.mp_media_rooftop_control WHERE tenant_id=p_tenant AND store_id=p_store FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.mp_dealer_media_preferences WHERE tenant_id=p_tenant AND store_id=p_store FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.store_inventory i JOIN public.mp_inventory_stays x
  ON x.inventory_id=i.id AND x.store_id=i.store_id AND x.vin=i.vin
  WHERE x.id=p_stay AND x.tenant_id=p_tenant AND x.store_id=p_store FOR UPDATE OF i;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO s FROM public.mp_inventory_stays WHERE id=p_stay AND tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 IF NOT FOUND OR s.closed_at IS NOT NULL THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.vehicle_instances WHERE id=s.instance_id AND tenant_id=p_tenant AND vin=s.vin FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO q FROM public.mp_snapshot_state WHERE stay_id=s.id AND tenant_id=p_tenant AND store_id=p_store AND vin=s.vin FOR UPDATE;
 IF NOT FOUND OR q.source_revision IS DISTINCT FROM p_source OR q.publication_revision IS DISTINCT FROM p_publication
 OR q.media_revision IS DISTINCT FROM p_media THEN RETURN NULL; END IF;
 SELECT * INTO c FROM public.mp_media_control_context_candidate(p_tenant,p_store,p_stay,p_channel);
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF c.settings_revision IS DISTINCT FROM p_settings OR c.allow_prepare IS DISTINCT FROM true
 OR c.allow_delivery IS DISTINCT FROM true THEN RETURN NULL; END IF;
 IF (CASE p_kind WHEN 'factory' THEN c.allow_factory WHEN 'actual-enhanced' THEN c.allow_actual
  WHEN 'representative' THEN c.allow_representative ELSE false END) IS DISTINCT FROM true THEN RETURN NULL; END IF;
 IF p_trigger='season-prewarm' AND c.allow_seasonal IS DISTINCT FROM true THEN RETURN NULL; END IF;
 IF p_operation NOT IN ('compose-approved-master','segment-actual-photo','prepare-reviewed-illustration')
 OR (p_operation='segment-actual-photo' AND p_kind<>'actual-enhanced')
 OR (p_operation='prepare-reviewed-illustration' AND p_kind NOT IN ('factory','representative'))
 OR (p_operation<>'compose-approved-master' AND c.allow_paid_policy IS DISTINCT FROM true) THEN RETURN NULL; END IF;
 RETURN q.custody_seq;
END $$;

-- Canonical identity, rooftop-local period, authoritative entitlement and
-- appearance/review/provider evidence must still come from the future adapter.
CREATE FUNCTION public.mp_reserve_controlled_media_job_candidate(
 p_tenant uuid,p_store uuid,p_stay uuid,p_period date,p_identity text,p_operation text,p_trigger text,
 p_source text,p_publication text,p_media text,p_policy text,p_settings text,p_cost bigint,p_channel text,p_kind text
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE seq bigint; prior public.mp_media_jobs%ROWTYPE; job_id uuid;
BEGIN
 seq:=public.mp_lock_media_processing_context_candidate(p_tenant,p_store,p_stay,p_channel,p_kind,p_operation,p_trigger,p_source,p_publication,p_media,p_settings);
 IF seq IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO prior FROM public.mp_media_jobs WHERE tenant_id=p_tenant AND identity_sha=p_identity;
 IF FOUND AND (prior.candidate_channel IS DISTINCT FROM p_channel OR prior.candidate_source_kind IS DISTINCT FROM p_kind
 OR prior.candidate_custody_seq IS DISTINCT FROM seq OR prior.trigger_kind IS DISTINCT FROM p_trigger
 OR prior.state NOT IN ('queued','processing')) THEN RETURN NULL; END IF;
 job_id:=public.mp_reserve_media_job(p_tenant,p_store,p_stay,p_period,p_identity,p_operation,p_trigger,p_source,p_publication,p_media,p_policy,p_settings,p_cost);
 IF job_id IS NULL THEN RETURN NULL; END IF;
 IF prior.id IS NULL THEN
  UPDATE public.mp_media_jobs SET candidate_channel=p_channel,candidate_source_kind=p_kind,candidate_custody_seq=seq
   WHERE id=job_id AND tenant_id=p_tenant AND store_id=p_store AND candidate_channel IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'candidate job binding race' USING ERRCODE='40001'; END IF;
 END IF;
 RETURN job_id;
END $$;

-- Read immutable scope, acquire the same authorization locks, then lock the
-- job and compare every input. A stale job receives no new processing right.
CREATE FUNCTION public.mp_lock_bound_media_job_candidate(p_tenant uuid,p_store uuid,p_job uuid)
RETURNS public.mp_media_jobs LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE initial public.mp_media_jobs%ROWTYPE; j public.mp_media_jobs%ROWTYPE; seq bigint;
BEGIN
 SELECT * INTO initial FROM public.mp_media_jobs WHERE id=p_job AND tenant_id=p_tenant AND store_id=p_store;
 IF NOT FOUND OR initial.candidate_custody_seq IS NULL THEN RETURN NULL; END IF;
 seq:=public.mp_lock_media_processing_context_candidate(p_tenant,p_store,initial.stay_id,initial.candidate_channel,
  initial.candidate_source_kind,initial.operation,initial.trigger_kind,initial.source_revision,initial.publication_revision,
  initial.media_revision,initial.settings_revision);
 IF seq IS NULL OR seq IS DISTINCT FROM initial.candidate_custody_seq THEN RETURN NULL; END IF;
 SELECT * INTO j FROM public.mp_media_jobs WHERE id=p_job AND tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 IF NOT FOUND OR ROW(j.stay_id,j.vin,j.identity_sha,j.period_start,j.operation,j.trigger_kind,j.source_revision,j.publication_revision,j.media_revision,j.policy_revision,j.settings_revision,j.max_cost_cents,j.candidate_channel,j.candidate_source_kind,j.candidate_custody_seq)
 IS DISTINCT FROM ROW(initial.stay_id,initial.vin,initial.identity_sha,initial.period_start,initial.operation,initial.trigger_kind,initial.source_revision,initial.publication_revision,initial.media_revision,initial.policy_revision,initial.settings_revision,initial.max_cost_cents,initial.candidate_channel,initial.candidate_source_kind,initial.candidate_custody_seq)
 THEN RETURN NULL; END IF;
 RETURN j;
END $$;

-- Replace both previously owner-only candidates so unbound jobs cannot use
-- the old claim/dispatch signatures as a bypass. No worker wiring is added.
CREATE OR REPLACE FUNCTION public.mp_claim_media_job(p_tenant uuid,p_store uuid,p_job uuid,p_seconds integer)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE j public.mp_media_jobs%ROWTYPE; b public.mp_media_budgets%ROWTYPE; token uuid;
BEGIN
 IF p_seconds IS NULL OR p_seconds NOT BETWEEN 1 AND 300 THEN RETURN NULL; END IF;
 j:=public.mp_lock_bound_media_job_candidate(p_tenant,p_store,p_job);
 IF j.id IS NULL OR j.state<>'queued' OR j.attempt>=2 OR j.dispatch_key IS NOT NULL THEN RETURN NULL; END IF;
 SELECT * INTO b FROM public.mp_media_budgets WHERE tenant_id=j.tenant_id AND store_id=j.store_id AND period_start=j.period_start FOR UPDATE;
 IF NOT FOUND OR NOT b.enabled OR b.frozen OR b.reserved_cents<j.reservation_cents THEN RETURN NULL; END IF;
 token:=gen_random_uuid();
 UPDATE public.mp_media_jobs SET state='processing',attempt=attempt+1,lease_token=token,lease_until=clock_timestamp()+make_interval(secs=>p_seconds) WHERE id=j.id;
 RETURN token;
END $$;

CREATE OR REPLACE FUNCTION public.mp_stage_media_dispatch(p_tenant uuid,p_store uuid,p_job uuid,p_lease uuid,p_provider text,p_key text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE j public.mp_media_jobs%ROWTYPE; b public.mp_media_budgets%ROWTYPE;
BEGIN
 IF p_lease IS NULL OR p_provider IS NULL OR length(trim(p_provider)) NOT BETWEEN 1 AND 128
 OR p_key IS NULL OR length(trim(p_key)) NOT BETWEEN 1 AND 128 THEN RETURN false; END IF;
 j:=public.mp_lock_bound_media_job_candidate(p_tenant,p_store,p_job);
 IF j.id IS NULL OR j.state<>'processing' OR j.lease_token IS DISTINCT FROM p_lease
 OR j.dispatch_key IS NOT NULL OR j.operation='compose-approved-master' OR j.reservation_cents<=0 THEN RETURN false; END IF;
 SELECT * INTO b FROM public.mp_media_budgets WHERE tenant_id=j.tenant_id AND store_id=j.store_id AND period_start=j.period_start FOR UPDATE;
 IF NOT FOUND OR NOT b.enabled OR b.frozen OR b.reserved_cents<j.reservation_cents
 OR j.lease_until<=clock_timestamp() THEN RETURN false; END IF;
 UPDATE public.mp_media_jobs SET provider_id=trim(p_provider),dispatch_key=trim(p_key),dispatched_at=clock_timestamp() WHERE id=j.id;
 RETURN true;
END $$;

REVOKE ALL ON FUNCTION
 public.mp_lock_media_processing_context_candidate(uuid,uuid,uuid,text,text,text,text,text,text,text,text),
 public.mp_reserve_controlled_media_job_candidate(uuid,uuid,uuid,date,text,text,text,text,text,text,text,text,bigint,text,text),
 public.mp_lock_bound_media_job_candidate(uuid,uuid,uuid),
 public.mp_claim_media_job(uuid,uuid,uuid,integer),
 public.mp_stage_media_dispatch(uuid,uuid,uuid,uuid,text,text)
 FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_lock_media_processing_context_candidate(uuid,uuid,uuid,text,text,text,text,text,text,text,text),public.mp_reserve_controlled_media_job_candidate(uuid,uuid,uuid,date,text,text,text,text,text,text,text,text,bigint,text,text),public.mp_lock_bound_media_job_candidate(uuid,uuid,uuid),public.mp_claim_media_job(uuid,uuid,uuid,integer),public.mp_stage_media_dispatch(uuid,uuid,uuid,uuid,text,text) FROM sandbox_exec';
END IF; END $$;
-- Intent is atomic only inside PostgreSQL. No authorization across the network
-- boundary is implied. Financial settlement must remain possible after a stop.
COMMIT;
