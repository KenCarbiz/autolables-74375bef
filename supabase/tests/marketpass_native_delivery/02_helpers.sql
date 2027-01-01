-- Session-local helpers for the native delivery suites.
\ir ../marketpass_artwork_exchange/79_admin_helpers.sql
CREATE TEMP TABLE cw(k text PRIMARY KEY,tenant uuid,store uuid,stay uuid,instance uuid,version uuid,rendition uuid,approval uuid,photograph uuid,object_sha text,master_sha text,source_sha text,background_sha text,composition_sha text);
-- p_beside puts the new store in the tenant of an existing world.
CREATE FUNCTION pg_temp.make(p_k text,p_condition text,p_beside text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
 INSERT INTO cw SELECT p_k,w.tenant,w.store,w.stay,w.instance,w.version,w.rendition,w.approval,w.photograph,w.object_sha,w.master_sha,w.source_sha,w.background_sha,w.composition_sha
  FROM nd_test.world(p_condition,NULL,54,(SELECT c.tenant FROM cw c WHERE c.k=p_beside)) w $$;
CREATE FUNCTION pg_temp.trust(p_k text,p_col text) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT to_jsonb(d) FROM cw w CROSS JOIN LATERAL public.mp_native_delivery_trust(ARRAY[to_jsonb(w)->>p_col]) d WHERE w.k=p_k $$;
-- Each read as JSON, NULL when it returns no row. p_as names whose tenant and store are claimed.
CREATE FUNCTION pg_temp.veh(p_k text,p_tenant_as text DEFAULT NULL,p_store_as text DEFAULT NULL) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT to_jsonb(v) FROM cw w JOIN cw t ON t.k=coalesce(p_tenant_as,p_k) JOIN cw s ON s.k=coalesce(p_store_as,p_k) CROSS JOIN LATERAL public.mp_native_delivery_vehicle(t.tenant,s.store,w.stay) v WHERE w.k=p_k $$;
CREATE FUNCTION pg_temp.reg(p_k text,p_tenant_as text DEFAULT NULL,p_store_as text DEFAULT NULL) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT to_jsonb(r) FROM cw w JOIN cw t ON t.k=coalesce(p_tenant_as,p_k) JOIN cw s ON s.k=coalesce(p_store_as,p_k) CROSS JOIN LATERAL public.mp_native_delivery_registry(t.tenant,s.store,w.version) r WHERE w.k=p_k $$;
CREATE FUNCTION pg_temp.dig(p_k text,p_col text) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT to_jsonb(d) FROM cw w CROSS JOIN LATERAL public.mp_native_delivery_digest_evidence(w.tenant,ARRAY[to_jsonb(w)->>p_col]) d WHERE w.k=p_k $$;
CREATE FUNCTION pg_temp.lay(p_k text,p_condition text DEFAULT 'new',p_tenant_as text DEFAULT NULL) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT to_jsonb(l) FROM cw w JOIN cw t ON t.k=coalesce(p_tenant_as,p_k) CROSS JOIN LATERAL public.mp_native_delivery_layout_policy(t.tenant,w.store,p_condition) l WHERE w.k=p_k $$;
CREATE FUNCTION pg_temp.yes(p_sql text) RETURNS boolean LANGUAGE plpgsql AS $$ DECLARE b boolean; BEGIN EXECUTE 'SELECT '||p_sql INTO b; RETURN b; END $$;
-- A plant: the state is changed inside a subtransaction, p_refused must become true, and everything is undone.
-- p_edits ({function, text, replacement} triples) then removes the named guard: p_refused must stop being true.
CREATE FUNCTION pg_temp.plant(p_name text,p_change text,p_refused text,p_edits text[] DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got boolean; without boolean; def text; i integer; who text:=current_setting('request.jwt.claims',true);
BEGIN
 BEGIN
  IF p_change<>'' THEN EXECUTE p_change; END IF;
  got:=pg_temp.yes(p_refused);
  IF p_edits IS NOT NULL THEN
   FOR i IN 1..array_length(p_edits,1) LOOP
    def:=pg_get_functiondef(p_edits[i][1]::regprocedure);
    IF length(def)-length(replace(def,p_edits[i][2],''))<>length(p_edits[i][2]) THEN RAISE EXCEPTION 'FAILED: guard text not found exactly once: %',p_edits[i][2]; END IF;
    EXECUTE replace(def,p_edits[i][2],p_edits[i][3]);
   END LOOP;
   without:=pg_temp.yes(p_refused);
  END IF;
  RAISE EXCEPTION 'undo' USING ERRCODE='MPRB1';
 EXCEPTION WHEN SQLSTATE 'MPRB1' THEN NULL;
 END;
 PERFORM set_config('request.jwt.claims',coalesce(who,''),false);
 PERFORM pg_temp.ok(got,p_name);
 IF p_edits IS NOT NULL THEN PERFORM pg_temp.ok(without IS NOT TRUE,p_name||' [guard removed: no longer refused]'); END IF;
END $$;
