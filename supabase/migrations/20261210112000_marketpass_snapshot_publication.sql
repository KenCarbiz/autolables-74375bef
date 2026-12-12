-- Prepared snapshot publication. Service-only; no public route or worker wired.
-- A trusted producer must validate the complete governed public projection first.
-- Replay-safe: the custody binding (20261210114000) replaces these functions under
-- the same names, so once it is installed a replay of this file changes nothing.
BEGIN;
DO $mig$ BEGIN
 IF to_regprocedure('public.mp_custody_seq(uuid)') IS NOT NULL THEN
  RAISE NOTICE '20261210112000: superseded by the custody binding, nothing to do';
  RETURN;
 END IF;
 EXECUTE $stmt$
CREATE OR REPLACE FUNCTION public.mp_publish_snapshot(
 p_tenant uuid,p_store uuid,p_stay uuid,p_revision bigint,
 p_source text,p_publication text,p_media text,p_body jsonb,p_expires timestamptz
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 s public.mp_inventory_stays%ROWTYPE;
 q public.mp_snapshot_state%ROWTYPE;
 h text;
 ts timestamptz;
BEGIN
 IF p_tenant IS NULL OR p_store IS NULL OR p_stay IS NULL OR p_revision IS NULL
 OR p_source IS NULL OR p_publication IS NULL OR p_media IS NULL OR p_body IS NULL
 OR p_expires IS NULL OR jsonb_typeof(p_body)<>'object'
 OR octet_length(p_body::text)>262144
 OR p_body->>'contractVersion' IS DISTINCT FROM 'marketpass-shared-1.0.0' THEN RETURN NULL; END IF;
 -- Lock current inventory before stay: same order required by the future mutation adapter.
 PERFORM 1 FROM public.store_inventory i
 JOIN public.mp_inventory_stays x ON x.inventory_id=i.id AND x.store_id=i.store_id AND x.vin=i.vin
 JOIN public.dealer_stores d ON d.id=i.store_id AND d.group_id=i.group_id AND d.tenant_id=x.tenant_id
 WHERE x.id=p_stay AND x.tenant_id=p_tenant AND x.store_id=p_store AND x.closed_at IS NULL
 AND i.presence='present' AND d.status='active' AND d.subscription_status='subscribed'
 FOR UPDATE OF i;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO s FROM public.mp_inventory_stays WHERE id=p_stay AND tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 IF NOT FOUND OR s.closed_at IS NOT NULL OR p_body#>>'{vehicle,vin}' IS DISTINCT FROM s.vin THEN RETURN NULL; END IF;
 SELECT * INTO q FROM public.mp_snapshot_state WHERE stay_id=s.id FOR UPDATE;
 IF NOT FOUND OR q.revision<>p_revision OR q.source_revision<>p_source OR q.publication_revision<>p_publication OR q.media_revision<>p_media THEN RETURN NULL; END IF;
 ts:=clock_timestamp();
 IF p_expires<=ts OR p_expires>ts+interval '15 minutes' THEN RETURN NULL; END IF;
 -- Digest computed from stored canonical JSONB text, not a client-supplied assertion.
 h:=encode(sha256(convert_to(p_body::text,'UTF8')),'hex');
 IF q.ready_sha IS NOT NULL THEN
   IF q.ready_sha=h AND EXISTS(SELECT 1 FROM public.mp_snapshot_content c
       WHERE c.stay_id=s.id AND c.revision=p_revision AND c.sha=h AND c.body=p_body AND c.expires_at=p_expires)
   THEN RETURN h; END IF;
   RETURN NULL;
 END IF;
 INSERT INTO public.mp_snapshot_content(stay_id,revision,sha,contract_version,body,expires_at)
 VALUES(s.id,p_revision,h,'marketpass-shared-1.0.0',p_body,p_expires);
 UPDATE public.mp_snapshot_state SET ready_sha=h WHERE stay_id=s.id;
 RETURN h;
END $$
$stmt$;
 EXECUTE $stmt$
CREATE OR REPLACE FUNCTION public.mp_read_snapshot(
 p_tenant uuid,p_store uuid,p_stay uuid,p_revision bigint,p_source text,p_publication text,p_media text
) RETURNS TABLE(body jsonb,sha text,expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT c.body,c.sha,c.expires_at FROM public.mp_inventory_stays s
 JOIN public.store_inventory i ON i.id=s.inventory_id AND i.store_id=s.store_id AND i.vin=s.vin
 JOIN public.dealer_stores d ON d.id=i.store_id AND d.group_id=i.group_id AND d.tenant_id=s.tenant_id
 JOIN public.mp_snapshot_state q ON q.stay_id=s.id
 JOIN public.mp_snapshot_content c ON c.stay_id=q.stay_id AND c.revision=q.revision AND c.sha=q.ready_sha
 WHERE s.id=p_stay AND s.tenant_id=p_tenant AND s.store_id=p_store AND s.closed_at IS NULL
 AND i.presence='present' AND d.status='active' AND d.subscription_status='subscribed'
 AND q.revision=p_revision AND q.source_revision=p_source AND q.publication_revision=p_publication
 AND q.media_revision=p_media AND c.expires_at>statement_timestamp()
$$
$stmt$;
 EXECUTE $stmt$
REVOKE ALL ON FUNCTION public.mp_publish_snapshot(uuid,uuid,uuid,bigint,text,text,text,jsonb,timestamptz),public.mp_read_snapshot(uuid,uuid,uuid,bigint,text,text,text) FROM public,anon,authenticated,service_role
$stmt$;
 EXECUTE $stmt$
GRANT EXECUTE ON FUNCTION public.mp_publish_snapshot(uuid,uuid,uuid,bigint,text,text,text,jsonb,timestamptz),public.mp_read_snapshot(uuid,uuid,uuid,bigint,text,text,text) TO service_role
$stmt$;

END $mig$;
COMMIT;
