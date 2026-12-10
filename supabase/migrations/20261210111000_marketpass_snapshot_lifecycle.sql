-- Development-only lifecycle RPCs. The trusted ingest adapter is not installed.
-- Replay-safe: the custody binding (20261210114000) replaces these functions under
-- the same names, so once it is installed a replay of this file changes nothing.
BEGIN;
DO $mig$ BEGIN
 IF to_regprocedure('public.mp_custody_seq(uuid)') IS NOT NULL THEN
  RAISE NOTICE '20261210111000: superseded by the custody binding, nothing to do';
  RETURN;
 END IF;
 EXECUTE $stmt$
CREATE OR REPLACE FUNCTION public.mp_open_stay(p_tenant uuid,p_store uuid,p_inventory uuid,p_episode text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE inv public.store_inventory%ROWTYPE; prev public.mp_inventory_stays%ROWTYPE; result_id uuid;
BEGIN
 IF p_tenant IS NULL OR p_store IS NULL OR p_inventory IS NULL OR p_episode IS NULL OR length(p_episode) NOT BETWEEN 1 AND 128 THEN RETURN NULL; END IF;
 SELECT i.* INTO inv FROM public.store_inventory i JOIN public.dealer_stores d ON d.id=i.store_id
 WHERE i.id=p_inventory AND i.store_id=p_store AND i.group_id=d.group_id AND d.tenant_id=p_tenant
 AND d.status='active' AND i.presence='present' FOR UPDATE OF i;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO prev FROM public.mp_inventory_stays WHERE inventory_id=p_inventory AND episode_key=p_episode;
 IF FOUND THEN
   IF prev.closed_at IS NULL AND prev.tenant_id=p_tenant AND prev.store_id=p_store AND prev.vin=inv.vin THEN RETURN prev.id; END IF;
   RETURN NULL;
 END IF;
 IF EXISTS(SELECT 1 FROM public.mp_inventory_stays WHERE inventory_id=p_inventory AND closed_at IS NULL) THEN RETURN NULL; END IF;
 INSERT INTO public.mp_inventory_stays(inventory_id,tenant_id,store_id,vin,episode_key)
 VALUES(p_inventory,p_tenant,p_store,inv.vin,p_episode) RETURNING id INTO result_id;
 RETURN result_id;
END $$
$stmt$;
 EXECUTE $stmt$
CREATE OR REPLACE FUNCTION public.mp_close_stay(p_tenant uuid,p_store uuid,p_stay uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE affected integer;
BEGIN
 UPDATE public.mp_inventory_stays SET closed_at=clock_timestamp()
 WHERE id=p_stay AND tenant_id=p_tenant AND store_id=p_store AND closed_at IS NULL;
 GET DIAGNOSTICS affected=ROW_COUNT;
 IF affected<>1 THEN RETURN false; END IF;
 UPDATE public.mp_snapshot_state SET ready_sha=NULL WHERE stay_id=p_stay;
 RETURN true;
END $$
$stmt$;
 EXECUTE $stmt$
CREATE OR REPLACE FUNCTION public.mp_advance_snapshot(p_tenant uuid,p_store uuid,p_stay uuid,p_revision bigint,p_source text,p_publication text,p_media text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.mp_inventory_stays%ROWTYPE; affected integer;
BEGIN
 IF p_revision IS NULL OR p_revision<1 OR p_source IS NULL OR length(p_source) NOT BETWEEN 1 AND 256
 OR p_publication IS NULL OR length(p_publication) NOT BETWEEN 1 AND 256 OR p_media IS NULL OR length(p_media) NOT BETWEEN 1 AND 256 THEN RETURN false; END IF;
 SELECT * INTO s FROM public.mp_inventory_stays WHERE id=p_stay AND tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 IF NOT FOUND OR s.closed_at IS NOT NULL THEN RETURN false; END IF;
 INSERT INTO public.mp_snapshot_state(stay_id,tenant_id,store_id,vin,revision,source_revision,publication_revision,media_revision)
 VALUES(s.id,s.tenant_id,s.store_id,s.vin,p_revision,p_source,p_publication,p_media)
 ON CONFLICT(stay_id) DO UPDATE SET revision=EXCLUDED.revision,source_revision=EXCLUDED.source_revision,
 publication_revision=EXCLUDED.publication_revision,media_revision=EXCLUDED.media_revision,ready_sha=NULL
 WHERE public.mp_snapshot_state.revision<EXCLUDED.revision;
 GET DIAGNOSTICS affected=ROW_COUNT;
 RETURN affected=1;
END $$
$stmt$;
 EXECUTE $stmt$
REVOKE ALL ON FUNCTION public.mp_open_stay(uuid,uuid,uuid,text),public.mp_close_stay(uuid,uuid,uuid),public.mp_advance_snapshot(uuid,uuid,uuid,bigint,text,text,text) FROM public,anon,authenticated,service_role
$stmt$;
 EXECUTE $stmt$
GRANT EXECUTE ON FUNCTION public.mp_open_stay(uuid,uuid,uuid,text),public.mp_close_stay(uuid,uuid,uuid),public.mp_advance_snapshot(uuid,uuid,uuid,bigint,text,text,text) TO service_role
$stmt$;

END $mig$;
COMMIT;
