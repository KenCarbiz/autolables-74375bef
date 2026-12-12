-- Shared helpers for the administration tests (80, 85, 90). Session-local only.
\ir ../marketpass_media_integration/02_helpers.sql
CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS
 $$ SELECT set_config('request.jwt.claims',CASE WHEN p_user IS NULL THEN '' ELSE json_build_object('sub',p_user)::text END,true) $$;
CREATE FUNCTION pg_temp.raises(p_sql text,p_state text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RETURN false; EXCEPTION WHEN others THEN RETURN SQLSTATE=p_state; END $$;
CREATE FUNCTION pg_temp.raises_like(p_sql text,p_state text,p_text text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RAISE NOTICE 'expected % but the statement succeeded',p_state; RETURN false;
EXCEPTION WHEN others THEN
 IF NOT (SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%') THEN RAISE NOTICE 'expected % %, got % %',p_state,p_text,SQLSTATE,SQLERRM; END IF;
 RETURN SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%'; END $$;
CREATE FUNCTION pg_temp.flags(p_overrides jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT (SELECT jsonb_object_agg(k,false) FROM unnest(public.mp_admin_rooftop_flag_keys()) k)||p_overrides $$;
-- A catalog object for a tenant with a synthetic digest (no bytes exist).
CREATE FUNCTION pg_temp.obj(p_tenant uuid,p_sha text,p_mime text DEFAULT 'image/webp') RETURNS uuid LANGUAGE sql AS $$
 INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
 VALUES(p_tenant,p_sha,p_tenant::text||'/'||p_sha||CASE p_mime WHEN 'image/png' THEN '.png' ELSE '.webp' END,p_mime,3,1600,900,statement_timestamp()-interval '1 second')
 RETURNING id $$;
CREATE FUNCTION pg_temp.bg(p_tenant uuid,p_family text,p_season text,p_sha text,p_approve boolean DEFAULT true) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE o uuid:=pg_temp.obj(p_tenant,p_sha); b uuid;
BEGIN
 INSERT INTO public.mp_background_masters(tenant_id,oem,family,geometry_id,collection_revision,season,lighting,profile,object_id,object_sha,facility_evidence_ref,rights_evidence_ref)
 VALUES(p_tenant,'INFINITI',p_family,'geo','col-'||p_sha,p_season,'daylight','wide-16x9',o,p_sha,'synthetic facility','synthetic licence') RETURNING id INTO b;
 IF p_approve THEN
  INSERT INTO public.mp_media_review_decisions(tenant_id,background_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
  VALUES(p_tenant,b,p_sha,1,'approved',gen_random_uuid(),'synthetic','policy',clock_timestamp()+interval '1 hour');
 END IF;
 RETURN b;
END $$;
