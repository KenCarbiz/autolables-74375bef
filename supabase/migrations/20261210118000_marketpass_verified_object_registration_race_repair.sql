-- Repairs concurrent verified-object registration. The candidate in
-- 20261210116400 named only (tenant_id, sha256) as the conflict target, so a
-- concurrent insert that trips the other unique key on the same row,
-- (tenant_id, storage_key), raised 23505 instead of taking the idempotent path.
-- With no conflict target every unique index is an arbiter. The storage key is
-- derived from (tenant, sha, mime) by a table check, so any conflict is the same
-- object or a metadata mismatch, and the existing checks below decide which.
-- Only the conflict handling differs from 20261210116400. Replay-safe.
BEGIN;
CREATE OR REPLACE FUNCTION public.mp_register_verified_media_candidate(
 p_tenant uuid,p_sha text,p_mime text,p_bytes bigint,p_width integer,p_height integer
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE k text; result_id uuid; existing public.mp_media_objects%ROWTYPE;
BEGIN
 IF p_tenant IS NULL OR p_sha IS NULL OR p_sha !~ '^[a-f0-9]{64}$'
 OR p_mime IS NULL OR p_mime NOT IN ('image/png','image/webp','image/jpeg')
 OR p_bytes IS NULL OR p_bytes NOT BETWEEN 1 AND 52428800
 OR p_width IS NULL OR p_width NOT BETWEEN 1 AND 16384
 OR p_height IS NULL OR p_height NOT BETWEEN 1 AND 16384
 OR p_width::bigint*p_height::bigint>40000000 THEN RETURN NULL; END IF;
 k:=p_tenant::text||'/'||p_sha||CASE p_mime WHEN 'image/png' THEN '.png' WHEN 'image/webp' THEN '.webp' ELSE '.jpg' END;
 INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
 VALUES(p_tenant,p_sha,k,p_mime,p_bytes,p_width,p_height,clock_timestamp())
 ON CONFLICT DO NOTHING RETURNING id INTO result_id;
 IF result_id IS NOT NULL THEN RETURN result_id; END IF;
 SELECT * INTO existing FROM public.mp_media_objects WHERE tenant_id=p_tenant AND sha256=p_sha;
 IF NOT FOUND OR existing.storage_key IS DISTINCT FROM k OR existing.mime_type IS DISTINCT FROM p_mime
 OR existing.byte_count IS DISTINCT FROM p_bytes OR existing.width IS DISTINCT FROM p_width
 OR existing.height IS DISTINCT FROM p_height THEN RETURN NULL; END IF;
 RETURN existing.id;
END $$;
REVOKE ALL ON FUNCTION public.mp_register_verified_media_candidate(uuid,text,text,bigint,integer,integer) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_register_verified_media_candidate(uuid,text,text,bigint,integer,integer) FROM sandbox_exec';
END IF; END $$;
COMMIT;
