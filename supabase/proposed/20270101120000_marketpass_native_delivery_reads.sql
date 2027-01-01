-- PROPOSED, never applied to a hosted database. The four reads the native MarketPASS
-- delivery authority (services/marketpass-media-storage/native-delivery-authority.mjs)
-- makes, and the three records they need that no existing table holds:
--   mp_artwork_digest_provenance     per digest: is it a calibration render, and what attests it.
--   mp_artwork_configuration_codes   trim, paint, roof and wheel of an already registered configuration.
--   mp_marketpass_layout_policy      the layouts Super Admin allows per vehicle condition.
-- All three start empty, so applying this file makes nothing deliverable.
-- A missing record is never read as a favourable one: an unrecorded digest returns no
-- row, unrecorded codes return NULL, and a condition without a layout record returns no row.
-- Everything else comes from the existing stay, custody, rendition, head, review, binding,
-- appearance, configuration evidence, exclusion and library records.
-- Requires the proposed 20261215180000 (library), 20261215225000 (evidence reviews) and
-- 20261217100000 (lineage and transitive exclusion); applying without them is refused.
DO $$ BEGIN
 IF to_regclass('public.mp_library_assets') IS NULL OR to_regclass('public.mp_generation_evidence_reviews') IS NULL
  OR to_regprocedure('public.mp_generation_digest_excluded_direct(text)') IS NULL OR to_regclass('public.mp_composition_bindings') IS NULL THEN
  RAISE EXCEPTION 'requires 20261215180000, 20261215225000 and 20261217100000' USING ERRCODE='55000';
 END IF;
END $$;

-- 1. Digest provenance. calibration is NOT NULL with no default: whoever records a digest has to say which it is.
CREATE TABLE IF NOT EXISTS public.mp_artwork_digest_provenance (
 sha256 text PRIMARY KEY CHECK (sha256 ~ '^[a-f0-9]{64}$'),
 calibration boolean NOT NULL,
 origin text CHECK (origin IN ('original-provider-generation','owner-supplied-reference')),
 provider_receipt_sha256 text CHECK (provider_receipt_sha256 ~ '^[a-f0-9]{64}$'),
 registry_id text CHECK (length(btrim(registry_id)) BETWEEN 1 AND 128),
 registry_sha256 text CHECK (registry_sha256 ~ '^[a-f0-9]{64}$'),
 width integer CHECK (width BETWEEN 1 AND 20000), height integer CHECK (height BETWEEN 1 AND 20000),
 evidence_ref text NOT NULL CHECK (length(btrim(evidence_ref)) BETWEEN 3 AND 256),
 recorded_by uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 flagged_by uuid, flagged_at timestamptz,
 CHECK ((width IS NULL)=(height IS NULL)),
 -- The calibration canvas is never recorded as ordinary artwork.
 CHECK (calibration OR (width,height) IS DISTINCT FROM (2560,1440)),
 CHECK ((origin IS NOT DISTINCT FROM 'original-provider-generation')=(provider_receipt_sha256 IS NOT NULL)),
 CHECK ((origin IS NOT DISTINCT FROM 'owner-supplied-reference')=(registry_id IS NOT NULL) AND (registry_id IS NULL)=(registry_sha256 IS NULL)),
 CHECK (registry_sha256 IS NULL OR registry_sha256=sha256),
 CHECK ((flagged_by IS NULL)=(flagged_at IS NULL) AND (flagged_by IS NULL OR calibration))
);
-- One correction is possible: a digest recorded as ordinary turns out to be a calibration render. Never the reverse.
CREATE OR REPLACE FUNCTION public.mp_artwork_digest_provenance_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'digest provenance is never removed' USING ERRCODE='42501'; END IF;
 IF OLD.calibration OR NOT NEW.calibration OR NEW.flagged_by IS NULL
  OR (to_jsonb(NEW)-'calibration'-'flagged_by'-'flagged_at') IS DISTINCT FROM (to_jsonb(OLD)-'calibration'-'flagged_by'-'flagged_at') THEN
  RAISE EXCEPTION 'digest provenance is immutable except to flag a calibration render' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_artwork_digest_provenance_guard ON public.mp_artwork_digest_provenance;
CREATE TRIGGER mp_artwork_digest_provenance_guard BEFORE UPDATE OR DELETE ON public.mp_artwork_digest_provenance
 FOR EACH ROW EXECUTE FUNCTION public.mp_artwork_digest_provenance_guard();
DROP TRIGGER IF EXISTS mp_artwork_digest_provenance_no_truncate ON public.mp_artwork_digest_provenance;
CREATE TRIGGER mp_artwork_digest_provenance_no_truncate BEFORE TRUNCATE ON public.mp_artwork_digest_provenance
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_media_admin_audit_append_only();

-- 2. Codes of a configuration that already has OEM evidence. The evidence table names year and model only.
CREATE TABLE IF NOT EXISTS public.mp_artwork_configuration_codes (
 configuration_sha text NOT NULL, oem text NOT NULL,
 "trim" text NOT NULL CHECK (length(btrim("trim")) BETWEEN 1 AND 64),
 paint_code text NOT NULL CHECK (paint_code ~ '^[A-Za-z0-9._-]{1,32}$'),
 roof_code text NOT NULL CHECK (roof_code ~ '^[A-Za-z0-9._-]{1,32}$'),
 wheel_code text NOT NULL CHECK (wheel_code ~ '^[A-Za-z0-9._-]{1,32}$'),
 recorded_by uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (configuration_sha,oem),
 FOREIGN KEY (configuration_sha,oem) REFERENCES public.mp_generation_configuration_evidence(configuration_sha,oem)
);
DROP TRIGGER IF EXISTS mp_artwork_configuration_codes_immutable ON public.mp_artwork_configuration_codes;
CREATE TRIGGER mp_artwork_configuration_codes_immutable BEFORE UPDATE OR DELETE ON public.mp_artwork_configuration_codes
 FOR EACH ROW EXECUTE FUNCTION public.mp_media_admin_audit_append_only();
DROP TRIGGER IF EXISTS mp_artwork_configuration_codes_no_truncate ON public.mp_artwork_configuration_codes;
CREATE TRIGGER mp_artwork_configuration_codes_no_truncate BEFORE TRUNCATE ON public.mp_artwork_configuration_codes
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_media_admin_audit_append_only();

-- 3. Super Admin's layout allow-list. The identifiers are marketpass-layout-registry-v1.json.
CREATE TABLE IF NOT EXISTS public.mp_marketpass_layout_policy (
 condition text PRIMARY KEY CHECK (condition IN ('new','used','cpo')),
 layouts text[] NOT NULL CHECK (array_position(layouts,NULL) IS NULL AND cardinality(layouts)<=8 AND layouts <@ ARRAY[
  '01-overview','02-advisor','03-verified','04-scenic','05-intelligence','06-dashboard','07-dealership','08-mountain']::text[]),
 revision bigint NOT NULL CHECK (revision>=1),
 updated_by uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Writers. Super Admin only, checked inside each function.
CREATE OR REPLACE FUNCTION public.mp_admin_record_digest_provenance(p_sha text,p_calibration boolean,p_evidence_ref text,
 p_origin text DEFAULT NULL,p_provider_receipt_sha text DEFAULT NULL,p_registry_id text DEFAULT NULL,p_width integer DEFAULT NULL,p_height integer DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); o public.mp_artwork_digest_provenance%ROWTYPE;
BEGIN
 IF p_sha IS NULL OR p_sha !~ '^[a-f0-9]{64}$' OR p_calibration IS NULL THEN RAISE EXCEPTION 'a digest and an explicit calibration answer are required' USING ERRCODE='22023'; END IF;
 IF public.mp_generation_digest_excluded_direct(p_sha) THEN RAISE EXCEPTION 'historical-or-excluded-digest' USING ERRCODE='42501'; END IF;
 INSERT INTO public.mp_artwork_digest_provenance(sha256,calibration,origin,provider_receipt_sha256,registry_id,registry_sha256,width,height,evidence_ref,recorded_by)
  VALUES(p_sha,p_calibration,p_origin,p_provider_receipt_sha,p_registry_id,CASE WHEN p_registry_id IS NOT NULL THEN p_sha END,p_width,p_height,p_evidence_ref,v_actor)
  ON CONFLICT (sha256) DO NOTHING;
 IF FOUND THEN RETURN 'recorded'; END IF;
 SELECT * INTO o FROM public.mp_artwork_digest_provenance WHERE sha256=p_sha FOR UPDATE;
 IF p_calibration AND NOT o.calibration THEN
  UPDATE public.mp_artwork_digest_provenance SET calibration=true,flagged_by=v_actor,flagged_at=clock_timestamp() WHERE sha256=p_sha;
  RETURN 'flagged-calibration';
 END IF;
 IF (o.calibration,o.origin,o.provider_receipt_sha256,o.registry_id,o.width,o.height) IS DISTINCT FROM (p_calibration,p_origin,p_provider_receipt_sha,p_registry_id,p_width,p_height) THEN
  RAISE EXCEPTION 'digest already recorded differently' USING ERRCODE='23505';
 END IF;
 RETURN 'unchanged';
END $$;
CREATE OR REPLACE FUNCTION public.mp_admin_record_configuration_codes(p_configuration_sha text,p_oem text,p_trim text,p_paint text,p_roof text,p_wheel text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super();
BEGIN
 INSERT INTO public.mp_artwork_configuration_codes(configuration_sha,oem,"trim",paint_code,roof_code,wheel_code,recorded_by)
  VALUES(p_configuration_sha,p_oem,p_trim,p_paint,p_roof,p_wheel,v_actor);
END $$;
CREATE OR REPLACE FUNCTION public.mp_admin_set_marketpass_layouts(p_condition text,p_expected bigint,p_layouts text[],p_reason text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason);
 o public.mp_marketpass_layout_policy%ROWTYPE; n public.mp_marketpass_layout_policy%ROWTYPE;
BEGIN
 IF p_condition IS NULL OR p_expected IS NULL OR p_layouts IS NULL THEN RAISE EXCEPTION 'invalid request' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mp_marketpass_layout_policy:'||p_condition,0));
 SELECT * INTO o FROM public.mp_marketpass_layout_policy WHERE condition=p_condition FOR UPDATE;
 IF coalesce(o.revision,0)<>p_expected THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
 INSERT INTO public.mp_marketpass_layout_policy(condition,layouts,revision,updated_by) VALUES(p_condition,p_layouts,1,v_actor)
  ON CONFLICT (condition) DO UPDATE SET layouts=EXCLUDED.layouts,revision=mp_marketpass_layout_policy.revision+1,updated_by=v_actor,updated_at=clock_timestamp()
  RETURNING * INTO n;
 INSERT INTO public.mp_media_admin_audit(scope,subject,revision,actor_id,reason,before_state,after_state)
  VALUES('platform-policy','marketpass-layouts:'||p_condition,n.revision,v_actor,v_reason,CASE WHEN o.condition IS NULL THEN NULL ELSE to_jsonb(o) END,to_jsonb(n));
 RETURN n.revision;
END $$;

-- 4. Internal helpers, executable by no client role.
CREATE OR REPLACE FUNCTION public.mp_native_delivery_as_of() RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT to_char(statement_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;
-- The one stay that is open, active and in stock at this tenant's own store.
CREATE OR REPLACE FUNCTION public.mp_native_delivery_stay(p_tenant uuid,p_store uuid,p_stay uuid)
RETURNS TABLE(instance_id uuid,vin text,condition text,year integer,make text,model text,"trim" text,source_revision text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.instance_id,s.vin,i.condition,i.year,i.make,i.model,i."trim",q.source_revision
 FROM public.mp_inventory_stays s
 JOIN public.dealer_stores d ON d.id=s.store_id AND d.tenant_id=s.tenant_id AND d.status='active'
 JOIN public.store_inventory i ON i.id=s.inventory_id AND i.store_id=s.store_id AND i.vin=s.vin AND i.presence='present'
 JOIN public.vehicle_instances vi ON vi.id=s.instance_id AND vi.tenant_id=s.tenant_id AND vi.store_id=s.store_id AND vi.vin=s.vin
  AND vi.status='active' AND vi.custody_state='in_stock'
 JOIN public.mp_snapshot_state q ON q.stay_id=s.id AND q.tenant_id=s.tenant_id AND q.store_id=s.store_id AND q.vin=s.vin
 WHERE s.id=p_stay AND s.tenant_id=p_tenant AND s.store_id=p_store AND s.closed_at IS NULL $$;
-- A configuration counts only with one pinned catalog and both independent evidence reviews.
CREATE OR REPLACE FUNCTION public.mp_native_delivery_configuration(p_sha text)
RETURNS TABLE(model_year integer,make text,model text,"trim" text,paint_code text,roof_code text,wheel_code text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH e AS (
  SELECT e.model_year,upper(e.oem) AS make,e.model,k."trim",k.paint_code,k.roof_code,k.wheel_code
  FROM public.mp_generation_configuration_evidence e
  JOIN public.mp_generation_oem_catalogs c ON c.oem=e.oem AND c.model_year=e.model_year AND c.model=e.model AND c.catalog_sha256=e.catalog_sha256 AND c.status='pinned'
  JOIN public.mp_generation_evidence_reviews rc ON rc.subject_kind='configuration' AND rc.subject=e.configuration_sha
  JOIN public.mp_generation_evidence_reviews rk ON rk.subject_kind='catalog' AND rk.subject=e.catalog_sha256
  JOIN public.mp_artwork_configuration_codes k ON k.configuration_sha=e.configuration_sha AND k.oem=e.oem
  WHERE e.configuration_sha=p_sha AND NOT public.mp_generation_digest_excluded_direct(e.source_document_sha))
 SELECT * FROM e WHERE (SELECT count(*) FROM e)=1 $$;

-- 5. The vehicle. decode_verified is true only for a configuration with reviewed OEM evidence that the inventory
-- record does not contradict. Used and CPO have no such record, so it is false and identity is the inventory's own.
-- The VIN photograph is the approved source of this stay's own actual-vehicle master; no other photo digest is stored.
CREATE OR REPLACE FUNCTION public.mp_native_delivery_vehicle(p_tenant uuid,p_store uuid,p_stay uuid)
RETURNS TABLE(tenant_id uuid,store_id uuid,stay_id uuid,instance_id uuid,vin text,condition text,model_year integer,make text,model text,"trim" text,
 paint_code text,roof_code text,wheel_code text,appearance_sha text,configuration_sha text,decode_verified boolean,
 photo_authorized boolean,photo_vin text,photo_sha text,as_of text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH s AS (SELECT * FROM public.mp_native_delivery_stay(p_tenant,p_store,p_stay)),
 a AS (SELECT min(e.appearance_sha) AS appearance_sha,min(e.full_configuration_sha) AS configuration_sha
  FROM public.mp_appearance_evidence e JOIN s ON e.vin=s.vin AND e.source_revision=s.source_revision
  WHERE e.tenant_id=p_tenant AND e.store_id=p_store AND e.stay_id=p_stay AND e.appearance_kind='exterior'
  HAVING count(DISTINCT e.appearance_sha)=1 AND count(DISTINCT e.full_configuration_sha)=1),
 p AS (SELECT m.vin,m.source_sha FROM public.mp_vehicle_masters m
  JOIN s ON m.vin=s.vin
  CROSS JOIN LATERAL public.mp_artwork_approval_state(m.tenant_id,'master',m.id,m.object_sha) st
  WHERE m.tenant_id=p_tenant AND m.store_id=p_store AND m.stay_id=p_stay AND m.source_kind='actual-enhanced'
   AND st.state='approved' AND public.mp_media_approval_current(m.tenant_id,'master',m.id,m.object_sha,st.policy_revision)
  ORDER BY m.created_at DESC,m.id LIMIT 1)
 SELECT p_tenant,p_store,p_stay,s.instance_id,s.vin,s.condition,
  CASE WHEN s.condition='new' THEN c.model_year ELSE s.year END,
  CASE WHEN s.condition='new' THEN c.make ELSE upper(s.make) END,
  CASE WHEN s.condition='new' THEN c.model ELSE s.model END,
  CASE WHEN s.condition='new' THEN c."trim" ELSE s."trim" END,
  c.paint_code,c.roof_code,c.wheel_code,a.appearance_sha,a.configuration_sha,
  c.model_year IS NOT NULL AND (s.year IS NULL OR s.year=c.model_year) AND (s.make IS NULL OR upper(s.make)=c.make) AND (s.model IS NULL OR upper(s.model)=upper(c.model)),
  p.source_sha IS NOT NULL,p.vin,p.source_sha,public.mp_native_delivery_as_of()
 FROM s LEFT JOIN a ON true LEFT JOIN LATERAL public.mp_native_delivery_configuration(a.configuration_sha) c ON s.condition='new' LEFT JOIN p ON true $$;

-- 6. The registry record of one delivery version. No row unless the vehicle is in stock at this store, and none when the
-- artwork kind is wrong for its condition: new is factory, used and CPO are this stay's own photograph.
-- An old version returns its row with superseded_by set. calibration is NULL when the object was never recorded.
CREATE OR REPLACE FUNCTION public.mp_native_delivery_registry(p_tenant uuid,p_store uuid,p_version uuid)
RETURNS TABLE(tenant_id uuid,version_id uuid,artwork_id uuid,object_sha text,source_sha text,background_sha text,composition_sha text,
 head_revision text,artwork_revision text,superseded_by uuid,calibration boolean,composition_code text,approved_layouts text[],
 object_status text,background_status text,storage_verified boolean,matched_configuration jsonb,photo_vin text,as_of text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT v.tenant_id,v.id,r.id,r.object_sha,m.source_sha,r.background_sha,r.identity_sha,h.revision::text,v.revision::text,
  CASE WHEN h.version_id<>v.id THEN h.version_id END,g.calibration,b.composition_code,l.layouts,
  CASE WHEN public.mp_media_approval_current(v.tenant_id,'rendition',r.id,r.object_sha,v.policy_revision) THEN 'approved' ELSE 'not-approved' END,
  CASE WHEN public.mp_media_approval_current(v.tenant_id,'background',r.background_id,r.background_sha,v.policy_revision) THEN 'approved' ELSE 'not-approved' END,
  o.verified_at<=statement_timestamp() AND NOT EXISTS(SELECT 1 FROM public.mp_library_assets x WHERE x.sha256=r.object_sha AND NOT public.mp_library_storage_ok(x.id)),
  CASE WHEN m.source_kind='factory' THEN (SELECT to_jsonb(c) FROM public.mp_native_delivery_configuration(m.exact_configuration_sha) c) END,
  m.vin,public.mp_native_delivery_as_of()
 FROM public.mp_media_delivery_versions v
 JOIN public.mp_media_delivery_heads h ON h.tenant_id=v.tenant_id AND h.store_id=v.store_id AND h.stay_id=v.stay_id AND h.vin=v.vin AND h.channel=v.channel AND h.profile=v.profile
 JOIN public.mp_native_delivery_stay(p_tenant,p_store,v.stay_id) s ON s.vin=v.vin
 JOIN public.mp_media_renditions r ON r.id=v.rendition_id AND r.tenant_id=v.tenant_id AND r.store_id=v.store_id AND r.stay_id=v.stay_id
 JOIN public.mp_media_objects o ON o.id=r.object_id AND o.tenant_id=r.tenant_id AND o.sha256=r.object_sha
 JOIN public.mp_vehicle_masters m ON m.id=r.master_id AND m.tenant_id=r.tenant_id AND m.object_sha=r.master_sha
 LEFT JOIN public.mp_composition_bindings b ON b.rendition_id=r.id AND b.tenant_id=r.tenant_id AND b.object_sha=r.object_sha AND b.device_profile='mp-ref02-desktop'
 LEFT JOIN public.mp_artwork_digest_provenance g ON g.sha256=r.object_sha
 LEFT JOIN public.mp_marketpass_layout_policy l ON l.condition=s.condition
 WHERE v.id=p_version AND v.tenant_id=p_tenant AND v.store_id=p_store AND v.channel='marketpass' AND v.profile='wide-16x9' AND v.action IN ('assign','rollback')
  AND CASE WHEN s.condition='new' THEN m.source_kind='factory'
   ELSE m.source_kind='actual-enhanced' AND m.vin=s.vin AND m.stay_id=v.stay_id AND m.store_id=v.store_id END $$;

-- 7. Per-digest evidence, one row per recorded digest. A digest nobody recorded returns no row, so the caller's
-- count falls short. Revoked covers the tenant's sticky revocation, the exclusion and historical lists and a retired
-- library asset. A stored object at the calibration size is a calibration render whatever its record says.
CREATE OR REPLACE FUNCTION public.mp_native_delivery_digest_evidence(p_tenant uuid,p_digests text[])
RETURNS TABLE(sha256 text,revoked boolean,calibration boolean,width integer,height integer,origin text,provider_receipt_sha256 text,
 registry_id text,registry_sha256 text,as_of text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
BEGIN
 IF p_tenant IS NULL OR p_digests IS NULL OR cardinality(p_digests) NOT BETWEEN 1 AND 512 THEN RAISE EXCEPTION 'invalid digest request' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.tenants t WHERE t.id=p_tenant) THEN RETURN; END IF;
 RETURN QUERY
 SELECT g.sha256,
  EXISTS(SELECT 1 FROM public.mp_media_review_decisions d WHERE d.tenant_id=p_tenant AND d.object_sha=g.sha256 AND d.decision='revoked')
   OR public.mp_generation_digest_excluded_direct(g.sha256)
   OR EXISTS(SELECT 1 FROM public.mp_library_assets a WHERE a.sha256=g.sha256 AND a.state='retired'),
  g.calibration OR (o.width,o.height) IS NOT DISTINCT FROM (2560,1440) OR (a.width,a.height) IS NOT DISTINCT FROM (2560,1440) OR (x.width,x.height) IS NOT DISTINCT FROM (2560,1440),
  coalesce(o.width,a.width,x.width,g.width),coalesce(o.height,a.height,x.height,g.height),
  g.origin,g.provider_receipt_sha256,g.registry_id,g.registry_sha256,public.mp_native_delivery_as_of()
 FROM (SELECT DISTINCT unnest(p_digests) AS sha256) q
 JOIN public.mp_artwork_digest_provenance g ON g.sha256=q.sha256
 LEFT JOIN public.mp_media_objects o ON o.tenant_id=p_tenant AND o.sha256=g.sha256
 LEFT JOIN public.mp_library_assets a ON a.sha256=g.sha256
 LEFT JOIN public.mp_generation_outputs x ON x.result_sha=g.sha256;
END $$;

-- 8. Layouts. AutoLabels stores no rooftop layout choice, so rooftop_layout is NULL and the allow-list is the whole
-- answer. No row when Super Admin has not opened MarketPASS, this condition or any layout for it.
CREATE OR REPLACE FUNCTION public.mp_native_delivery_layout_policy(p_tenant uuid,p_store uuid,p_condition text)
RETURNS TABLE(tenant_id uuid,store_id uuid,condition text,platform_layouts text[],rooftop_layout text,revision text,as_of text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT d.tenant_id,d.id,l.condition,l.layouts,NULL::text,l.revision::text,public.mp_native_delivery_as_of()
 FROM public.dealer_stores d
 JOIN public.mp_marketpass_layout_policy l ON l.condition=p_condition AND cardinality(l.layouts)>0
 JOIN public.mp_media_platform_policy y ON y.singleton AND NOT y.emergency_shutdown AND 'marketpass'=ANY(y.authorized_channels)
  AND CASE p_condition WHEN 'new' THEN y.condition_new WHEN 'used' THEN y.condition_used WHEN 'cpo' THEN y.condition_cpo ELSE false END
 WHERE d.id=p_store AND d.tenant_id=p_tenant AND d.status='active' AND d.subscription_status='subscribed' $$;

-- 9. Explicit grants. Nothing inherits PUBLIC or the platform's default privileges.
ALTER TABLE public.mp_artwork_digest_provenance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_artwork_configuration_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_marketpass_layout_policy ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE f text; r text; t text;
 tables text[]:=ARRAY['public.mp_artwork_digest_provenance','public.mp_artwork_configuration_codes','public.mp_marketpass_layout_policy'];
 internal text[]:=ARRAY['public.mp_artwork_digest_provenance_guard()','public.mp_native_delivery_as_of()','public.mp_native_delivery_stay(uuid,uuid,uuid)','public.mp_native_delivery_configuration(text)'];
 admin text[]:=ARRAY['public.mp_admin_record_digest_provenance(text,boolean,text,text,text,text,integer,integer)',
  'public.mp_admin_record_configuration_codes(text,text,text,text,text,text)','public.mp_admin_set_marketpass_layouts(text,bigint,text[],text)'];
 server text[]:=ARRAY['public.mp_native_delivery_vehicle(uuid,uuid,uuid)','public.mp_native_delivery_registry(uuid,uuid,uuid)',
  'public.mp_native_delivery_digest_evidence(uuid,text[])','public.mp_native_delivery_layout_policy(uuid,uuid,text)'];
BEGIN
 FOREACH t IN ARRAY tables LOOP EXECUTE format('REVOKE ALL ON %s FROM PUBLIC',t); END LOOP;
 FOREACH f IN ARRAY internal||admin||server LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f); END LOOP;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  CONTINUE WHEN NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r);
  FOREACH t IN ARRAY tables LOOP EXECUTE format('REVOKE ALL ON %s FROM %I',t,r); END LOOP;
  FOREACH f IN ARRAY internal||admin||server LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',f,r); END LOOP;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
  FOREACH f IN ARRAY admin LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',f); END LOOP;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
  FOREACH f IN ARRAY server LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f); END LOOP;
 END IF;
END $$;
