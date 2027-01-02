-- PROPOSED, never applied to a hosted database. The five reads the native MarketPASS delivery authority
-- (services/marketpass-media-storage/native-delivery-authority.mjs) makes over the existing stay, custody, rendition,
-- head, review, binding, appearance and exclusion records and the evidence of 20270101110000. They write nothing.
-- A missing record is never read as a favourable one: an unrecorded or unverified digest returns no row, a configuration
-- without its document returns NULL codes, and a condition without a layout record returns no row.
-- jit is off as in mp_private_rendition_lookup_service: compiling the vehicle read took 0.8 s on the scratch database,
-- running it takes 4 ms, and the authority waits 2 s.
-- Requires 20270101110000; applying without it is refused.
-- The hosted read role is not named here, because Lovable's migration tool refuses a file that names it. Its rights on
-- these objects are removed by the owner-run file 20270101120000_marketpass_native_delivery.sandbox.sql.
DO $$ BEGIN
 IF to_regprocedure('public.mp_artwork_digest_standing(text)') IS NULL OR to_regclass('public.mp_artwork_delivery_approvals') IS NULL THEN
  RAISE EXCEPTION 'requires 20270101110000' USING ERRCODE='55000';
 END IF;
END $$;

-- 1. Internal helpers, executable by no client role.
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
-- A configuration counts only with one pinned catalog, both independent evidence reviews and the document its digest is
-- the hash of. An authoritative null roof paint means no separate roof colour.
CREATE OR REPLACE FUNCTION public.mp_native_delivery_configuration(p_sha text)
RETURNS TABLE(model_year integer,make text,model text,"trim" text,paint_code text,roof_code text,wheel_code text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH e AS (
  SELECT e.model_year,upper(e.oem) AS make,e.model,k.document#>>'{identity,trim}' AS "trim",k.document#>>'{identity,paint_code}' AS paint_code,
   coalesce(k.document#>>'{identity,roof_paint_code}','no-separate-roof-paint') AS roof_code,k.document#>>'{identity,wheel_code}' AS wheel_code
  FROM public.mp_generation_configuration_evidence e
  JOIN public.mp_generation_oem_catalogs c ON c.oem=e.oem AND c.model_year=e.model_year AND c.model=e.model AND c.catalog_sha256=e.catalog_sha256 AND c.status='pinned'
  JOIN public.mp_generation_evidence_reviews rc ON rc.subject_kind='configuration' AND rc.subject=e.configuration_sha
  JOIN public.mp_generation_evidence_reviews rk ON rk.subject_kind='catalog' AND rk.subject=e.catalog_sha256
  JOIN public.mp_artwork_configuration_documents k ON k.configuration_sha=e.configuration_sha AND k.oem=e.oem
   AND k.document#>>'{identity,model_year}'=e.model_year::text AND k.document#>>'{identity,model}'=e.model AND public.mp_artwork_configuration_digest(k.document)=e.configuration_sha
  WHERE e.configuration_sha=p_sha AND NOT public.mp_generation_digest_excluded_direct(e.source_document_sha))
 SELECT * FROM e WHERE (SELECT count(*) FROM e)=1 $$;

-- The recorded decode of this VIN, only while the source payload it was copied from is unchanged. Two that differ are none.
CREATE OR REPLACE FUNCTION public.mp_native_delivery_decode(p_tenant uuid,p_vin text)
RETURNS TABLE(model_year integer,make text,model text,"trim" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT min(d.model_year),min(upper(d.make)),min(d.model),min(d."trim") FROM public.mp_vehicle_decode_records d
  JOIN public.vehicle_source_records r ON r.id=d.source_record_id AND r.tenant_id=d.tenant_id AND upper(btrim(r.vin))=d.vin AND r.source_kind=d.decoder_kind
   AND encode(sha256(convert_to(r.payload::text,'UTF8')),'hex')=d.payload_sha256
  WHERE d.tenant_id=p_tenant AND d.vin=p_vin
  HAVING count(*)>0 AND count(DISTINCT (d.model_year,upper(d.make),upper(d.model)))=1 $$;

-- 2. The vehicle. New: identity is the reviewed OEM configuration and decode_verified says the VIN's year code and the
-- inventory agree with it. Used and CPO: identity is the recorded VIN decode when there is one and the inventory agrees,
-- else the inventory's own and decode_verified is false; a decode the inventory contradicts leaves identity NULL.
-- Whatever a decode says, artwork for a used or CPO vehicle is its own photograph (the registry read enforces that).
-- The photograph is the newest approved one of this stay, stored by digest and bound to this VIN.
CREATE OR REPLACE FUNCTION public.mp_native_delivery_vehicle(p_tenant uuid,p_store uuid,p_stay uuid)
RETURNS TABLE(tenant_id uuid,store_id uuid,stay_id uuid,instance_id uuid,vin text,condition text,model_year integer,make text,model text,"trim" text,
 paint_code text,roof_code text,wheel_code text,appearance_sha text,configuration_sha text,decode_verified boolean,
 photo_authorized boolean,photo_vin text,photo_sha text,as_of text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET jit=off AS $$
 WITH s AS (SELECT * FROM public.mp_native_delivery_stay(p_tenant,p_store,p_stay)),
 a AS (SELECT min(e.appearance_sha) AS appearance_sha,min(e.full_configuration_sha) AS configuration_sha
  FROM public.mp_appearance_evidence e JOIN s ON e.vin=s.vin AND e.source_revision=s.source_revision
  WHERE e.tenant_id=p_tenant AND e.store_id=p_store AND e.stay_id=p_stay AND e.appearance_kind='exterior'
  HAVING count(DISTINCT e.appearance_sha)=1 AND count(DISTINCT e.full_configuration_sha)=1),
 p AS (SELECT h.vin,h.sha256 FROM public.mp_vehicle_photographs h JOIN s ON h.vin=s.vin
  WHERE h.tenant_id=p_tenant AND h.store_id=p_store AND h.stay_id=p_stay AND public.mp_vehicle_photograph_approved(h.id)
  ORDER BY h.intake_at DESC,h.id LIMIT 1),
 i AS (SELECT s.*,c.paint_code,c.roof_code,c.wheel_code,
   CASE WHEN s.condition='new' THEN c.model_year ELSE d.model_year END AS known_year,CASE WHEN s.condition='new' THEN c.make ELSE d.make END AS known_make,
   CASE WHEN s.condition='new' THEN c.model ELSE d.model END AS known_model,CASE WHEN s.condition='new' THEN c."trim" ELSE d."trim" END AS known_trim,a.appearance_sha,a.configuration_sha
  FROM s LEFT JOIN a ON true LEFT JOIN LATERAL public.mp_native_delivery_configuration(a.configuration_sha) c ON s.condition='new'
  LEFT JOIN LATERAL public.mp_native_delivery_decode(p_tenant,s.vin) d ON s.condition<>'new'),
 k AS (SELECT i.*,i.known_year IS NOT NULL AS known,i.known_year IS NOT NULL AND i.known_year IS NOT DISTINCT FROM public.mp_vin_model_year(i.vin)
   AND (i.year IS NULL OR i.year=i.known_year) AND (i.make IS NULL OR upper(i.make)=i.known_make) AND (i.model IS NULL OR upper(i.model)=upper(i.known_model)) AS agrees FROM i)
 SELECT p_tenant,p_store,p_stay,k.instance_id,k.vin,k.condition,
  CASE WHEN k.known AND (k.agrees OR k.condition='new') THEN k.known_year WHEN NOT k.known AND k.condition<>'new' THEN k.year END,
  CASE WHEN k.known AND (k.agrees OR k.condition='new') THEN k.known_make WHEN NOT k.known AND k.condition<>'new' THEN upper(k.make) END,
  CASE WHEN k.known AND (k.agrees OR k.condition='new') THEN k.known_model WHEN NOT k.known AND k.condition<>'new' THEN k.model END,
  CASE WHEN k.known AND (k.agrees OR k.condition='new') THEN k.known_trim WHEN NOT k.known AND k.condition<>'new' THEN k."trim" END,
  k.paint_code,k.roof_code,k.wheel_code,k.appearance_sha,k.configuration_sha,k.agrees,
  p.sha256 IS NOT NULL,p.vin,p.sha256,public.mp_native_delivery_as_of()
 FROM k LEFT JOIN p ON true $$;

-- 3. The registry record of one delivery version. No row unless the vehicle is in stock at this store, and none when the
-- artwork kind is wrong for its condition: new is factory, used and CPO are this stay's own photograph.
-- An old version returns its row with superseded_by set. calibration is NULL when the object is unrecorded or unverified.
-- approved_layouts are those of the live approval of exactly this composite; NULL when there is none. Only the 1920x1080
-- desktop composite has a row here: 2560x1440 is calibration, never a destination.
CREATE OR REPLACE FUNCTION public.mp_native_delivery_registry(p_tenant uuid,p_store uuid,p_version uuid)
RETURNS TABLE(tenant_id uuid,version_id uuid,artwork_id uuid,object_sha text,source_sha text,background_sha text,composition_sha text,
 head_revision text,artwork_revision text,superseded_by uuid,calibration boolean,composition_code text,approved_layouts text[],
 object_status text,background_status text,storage_verified boolean,matched_configuration jsonb,photo_vin text,as_of text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET jit=off AS $$
 SELECT v.tenant_id,v.id,r.id,r.object_sha,m.source_sha,r.background_sha,r.identity_sha,h.revision::text,v.revision::text,
  CASE WHEN h.version_id<>v.id THEN h.version_id END,
  CASE WHEN g.calibration OR g.standing='disagrees' THEN true WHEN g.standing='verified' THEN g.calibration END,b.composition_code,y.layouts,
  CASE WHEN public.mp_media_approval_current(v.tenant_id,'rendition',r.id,r.object_sha,v.policy_revision) THEN 'approved' ELSE 'not-approved' END,
  CASE WHEN public.mp_media_approval_current(v.tenant_id,'background',r.background_id,r.background_sha,v.policy_revision) THEN 'approved' ELSE 'not-approved' END,
  o.verified_at<=statement_timestamp() AND NOT EXISTS(SELECT 1 FROM public.mp_library_assets x WHERE x.sha256=r.object_sha AND NOT public.mp_library_storage_ok(x.id)),
  CASE WHEN m.source_kind='factory' THEN (SELECT to_jsonb(c) FROM public.mp_native_delivery_configuration(m.exact_configuration_sha) c) END,
  q.vin,public.mp_native_delivery_as_of()
 FROM public.mp_media_delivery_versions v
 JOIN public.mp_media_delivery_heads h ON h.tenant_id=v.tenant_id AND h.store_id=v.store_id AND h.stay_id=v.stay_id AND h.vin=v.vin AND h.channel=v.channel AND h.profile=v.profile
 JOIN public.mp_native_delivery_stay(p_tenant,p_store,v.stay_id) s ON s.vin=v.vin
 JOIN public.mp_media_renditions r ON r.id=v.rendition_id AND r.tenant_id=v.tenant_id AND r.store_id=v.store_id AND r.stay_id=v.stay_id
 JOIN public.mp_media_objects o ON o.id=r.object_id AND o.tenant_id=r.tenant_id AND o.sha256=r.object_sha AND (o.width,o.height)=(1920,1080)
 JOIN public.mp_vehicle_masters m ON m.id=r.master_id AND m.tenant_id=r.tenant_id AND m.object_sha=r.master_sha
 LEFT JOIN public.mp_composition_bindings b ON b.rendition_id=r.id AND b.tenant_id=r.tenant_id AND b.object_sha=r.object_sha AND b.device_profile='mp-ref02-desktop'
 LEFT JOIN LATERAL (SELECT d.calibration,public.mp_artwork_digest_standing(d.sha256) AS standing FROM public.mp_artwork_digest_provenance d WHERE d.sha256=r.object_sha) g ON true
 LEFT JOIN public.mp_artwork_delivery_approvals y ON y.rendition_id=r.id AND y.tenant_id=r.tenant_id AND y.revoked_at IS NULL
  AND y.object_sha=r.object_sha AND y.vehicle_sha=r.master_sha AND y.background_sha=r.background_sha AND y.composition_code=b.composition_code
 LEFT JOIN LATERAL (SELECT h2.vin FROM public.mp_vehicle_photographs h2 WHERE h2.sha256=m.source_sha AND h2.tenant_id=v.tenant_id AND h2.store_id=v.store_id AND h2.stay_id=v.stay_id
  AND public.mp_vehicle_photograph_approved(h2.id)) q ON m.source_kind='actual-enhanced'
 WHERE v.id=p_version AND v.tenant_id=p_tenant AND v.store_id=p_store AND v.channel='marketpass' AND v.profile='wide-16x9' AND v.action IN ('assign','rollback')
  AND CASE WHEN s.condition='new' THEN m.source_kind='factory'
   ELSE m.source_kind='actual-enhanced' AND m.vin=s.vin AND m.stay_id=v.stay_id AND m.store_id=v.store_id AND q.vin IS NOT DISTINCT FROM s.vin END $$;

-- 4. Per-digest evidence, one row per digest whose record stands. A digest nobody recorded, or nobody independent has
-- verified, returns no row, so the caller's count falls short. A record that no longer derives from the database's own
-- facts is read as a calibration render. Revoked covers the tenant's sticky revocation, a revoked photograph, the
-- exclusion and historical lists and a retired library asset.
CREATE OR REPLACE FUNCTION public.mp_native_delivery_digest_evidence(p_tenant uuid,p_digests text[])
RETURNS TABLE(sha256 text,revoked boolean,calibration boolean,width integer,height integer,origin text,provider_receipt_sha256 text,
 registry_id text,registry_sha256 text,as_of text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog SET jit=off AS $$
#variable_conflict use_column
BEGIN
 IF p_tenant IS NULL OR p_digests IS NULL OR cardinality(p_digests) NOT BETWEEN 1 AND 512 THEN RAISE EXCEPTION 'invalid digest request' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.tenants t WHERE t.id=p_tenant) THEN RETURN; END IF;
 RETURN QUERY
 SELECT g.sha256,
  EXISTS(SELECT 1 FROM public.mp_media_review_decisions d WHERE d.tenant_id=p_tenant AND d.object_sha=g.sha256 AND d.decision='revoked')
   OR EXISTS(SELECT 1 FROM public.mp_vehicle_photographs h JOIN public.mp_vehicle_photograph_decisions d ON d.photograph_id=h.id WHERE h.sha256=g.sha256 AND d.decision='revoked')
   OR public.mp_generation_digest_excluded_direct(g.sha256)
   OR EXISTS(SELECT 1 FROM public.mp_library_assets a WHERE a.sha256=g.sha256 AND a.state='retired'),
  g.calibration OR g.standing='disagrees',g.width,g.height,g.origin,g.provider_receipt_sha256,g.registry_id,g.registry_sha256,public.mp_native_delivery_as_of()
 FROM (SELECT p.*,public.mp_artwork_digest_standing(p.sha256) AS standing FROM (SELECT DISTINCT unnest(p_digests) AS sha256) q JOIN public.mp_artwork_digest_provenance p ON p.sha256=q.sha256) g
 WHERE g.calibration OR g.standing IN ('verified','disagrees');
END $$;

-- 5. What the server itself vouches for among these digests: provider receipts and reference registry entries, derived
-- live from the generation, plate, slot, OEM evidence, composition and photograph records, not from the provenance table.
-- A withdrawn slot, a revoked photograph or evidence that lost its review is no longer vouched for.
CREATE OR REPLACE FUNCTION public.mp_native_delivery_trust(p_digests text[])
RETURNS TABLE(kind text,reference text,sha256 text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET jit=off AS $$
 SELECT CASE x.origin WHEN 'original-provider-generation' THEN 'receipt' ELSE 'registry' END,coalesce(x.receipt,x.registry_id),q.sha256
 FROM (SELECT DISTINCT unnest(p_digests) AS sha256) q CROSS JOIN LATERAL public.mp_artwork_digest_facts(q.sha256) x
 WHERE cardinality(p_digests)<=512 AND x.trusted AND x.origin IS NOT NULL $$;

-- 6. Layouts. AutoFilm owns the rooftop's layout preference and signs it into the request, so rooftop_layout is always
-- NULL here and this is Super Admin's allow-list only. This function is the one seam if that ownership ever changes.
-- No row when Super Admin has not opened MarketPASS, this condition or any layout for it.
CREATE OR REPLACE FUNCTION public.mp_native_delivery_layout_policy(p_tenant uuid,p_store uuid,p_condition text)
RETURNS TABLE(tenant_id uuid,store_id uuid,condition text,platform_layouts text[],rooftop_layout text,revision text,as_of text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET jit=off AS $$
 SELECT d.tenant_id,d.id,l.condition,l.layouts,NULL::text,l.revision::text,public.mp_native_delivery_as_of()
 FROM public.dealer_stores d
 JOIN public.mp_marketpass_layout_policy l ON l.condition=p_condition AND cardinality(l.layouts)>0
 JOIN public.mp_media_platform_policy y ON y.singleton AND NOT y.emergency_shutdown AND 'marketpass'=ANY(y.authorized_channels)
  AND CASE p_condition WHEN 'new' THEN y.condition_new WHEN 'used' THEN y.condition_used WHEN 'cpo' THEN y.condition_cpo ELSE false END
 WHERE d.id=p_store AND d.tenant_id=p_tenant AND d.status='active' AND d.subscription_status='subscribed' $$;

-- 7. Explicit grants. Nothing inherits PUBLIC or the platform's default privileges.
DO $$
DECLARE f text; r text;
 internal text[]:=ARRAY['mp_native_delivery_as_of()','mp_native_delivery_stay(uuid,uuid,uuid)','mp_native_delivery_configuration(text)','mp_native_delivery_decode(uuid,text)'];
 server text[]:=ARRAY['mp_native_delivery_vehicle(uuid,uuid,uuid)','mp_native_delivery_registry(uuid,uuid,uuid)','mp_native_delivery_digest_evidence(uuid,text[])',
  'mp_native_delivery_trust(text[])','mp_native_delivery_layout_policy(uuid,uuid,text)'];
BEGIN
 FOREACH f IN ARRAY internal||server LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC',f);
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I',f,r); END IF;
  END LOOP;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
  FOREACH f IN ARRAY server LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role',f); END LOOP;
 END IF;
END $$;
