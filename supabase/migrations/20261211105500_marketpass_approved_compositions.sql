-- Approved composition freeze (Ken, 2026-12-11): MP-01..MP-04 and RI-01..RI-04.
-- Contract: scripts/marketpass-media/composition-contract-v1.json (revision 2026-12-11-r1).
-- The Super Admin owns camera geometry, steering angles, composition enablement and
-- the binding of a rendition to a composition and native device profile; dealers only
-- select an approved composition. Camera geometry starts 'pending-spec' with every
-- measurement NULL: no calibrated value is invented here. No artwork is approved,
-- generated, delivered or activated; individual approval records are not touched.
-- A composition without a bound, currently approved master for the exact device
-- profile resolves to the fallback (original photo, else approved neutral scenery).
-- Replay-safe.
BEGIN;

CREATE TABLE IF NOT EXISTS public.mp_composition_camera_profiles (
 id text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9-]{2,40}$'),
 family text NOT NULL REFERENCES public.mp_image_families(family) ON DELETE RESTRICT,
 wheels text NOT NULL CHECK (wheels IN ('straight','turned')),
 label text NOT NULL CHECK (length(btrim(label)) BETWEEN 3 AND 120),
 calibration text NOT NULL DEFAULT 'pending-spec' CHECK (calibration IN ('pending-spec','calibrated')),
 vehicle_yaw_deg numeric, camera_height_m numeric, lens_mm numeric, steering_deg numeric,
 spec_ref text,
 revision bigint NOT NULL DEFAULT 1 CHECK (revision>=1),
 updated_by uuid, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (id,family),
 CONSTRAINT mp_composition_camera_geometry CHECK (
  (calibration='pending-spec' AND vehicle_yaw_deg IS NULL AND camera_height_m IS NULL AND lens_mm IS NULL AND steering_deg IS NULL AND spec_ref IS NULL)
  OR (calibration='calibrated' AND vehicle_yaw_deg BETWEEN -180 AND 180 AND camera_height_m>0 AND camera_height_m<=10
      AND lens_mm>0 AND lens_mm<=1000 AND length(btrim(spec_ref)) BETWEEN 3 AND 256
      AND ((wheels='straight' AND steering_deg=0) OR (wheels='turned' AND steering_deg<>0 AND abs(steering_deg)<=45))))
);
INSERT INTO public.mp_composition_camera_profiles(id,family,wheels,label) VALUES
 ('mp-locked-straight','cinematic','straight','MarketPASS locked vehicle camera (original), straight wheels'),
 ('ri-signature-straight','retail-inventory','straight','Retail Signature vehicle profile, straight wheels'),
 ('ri-sport-turned','retail-inventory','turned','Retail Sport vehicle profile, turned front wheels')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.mp_approved_compositions (
 code text PRIMARY KEY CHECK (code ~ '^(MP|RI)-0[1-4]$'),
 family text NOT NULL REFERENCES public.mp_image_families(family) ON DELETE RESTRICT,
 label text NOT NULL CHECK (length(btrim(label)) BETWEEN 3 AND 120),
 scene text CHECK (scene IN ('cinematic','daylight')),
 anchor text CHECK (anchor IN ('centered','right')),
 building_angle text NOT NULL CHECK (building_angle IN ('straight-on','angled')),
 camera_profile text NOT NULL,
 requirements text[] NOT NULL DEFAULT ARRAY[]::text[],
 contract_revision text NOT NULL,
 enabled boolean NOT NULL DEFAULT true,
 revision bigint NOT NULL DEFAULT 1 CHECK (revision>=1),
 updated_by uuid, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY (camera_profile,family) REFERENCES public.mp_composition_camera_profiles(id,family) ON DELETE RESTRICT,
 CHECK ((family='cinematic' AND code LIKE 'MP-%' AND scene IS NOT NULL AND anchor IS NOT NULL AND building_angle='angled')
     OR (family='retail-inventory' AND code LIKE 'RI-%' AND scene IS NULL AND anchor IS NULL))
);
INSERT INTO public.mp_approved_compositions(code,family,label,scene,anchor,building_angle,camera_profile,requirements,contract_revision) VALUES
 ('MP-01','cinematic','Signature Cinematic — Centered','cinematic','centered','angled','mp-locked-straight',ARRAY['visible-sky','regional-scenery']::text[],'2026-12-11-r1'),
 ('MP-02','cinematic','Signature Cinematic — Right','cinematic','right','angled','mp-locked-straight',ARRAY['visible-sky','regional-scenery']::text[],'2026-12-11-r1'),
 ('MP-03','cinematic','Signature Daylight — Centered','daylight','centered','angled','mp-locked-straight',ARRAY['visible-sky','regional-scenery']::text[],'2026-12-11-r1'),
 ('MP-04','cinematic','Signature Daylight — Right','daylight','right','angled','mp-locked-straight',ARRAY['visible-sky','regional-scenery']::text[],'2026-12-11-r1'),
 ('RI-01','retail-inventory','OEM Straight-on — Signature vehicle',NULL,NULL,'straight-on','ri-signature-straight',ARRAY[]::text[],'2026-12-11-r1'),
 ('RI-02','retail-inventory','OEM Straight-on — Sport vehicle',NULL,NULL,'straight-on','ri-sport-turned',ARRAY[]::text[],'2026-12-11-r1'),
 ('RI-03','retail-inventory','OEM Angled — Signature vehicle',NULL,NULL,'angled','ri-signature-straight',ARRAY[]::text[],'2026-12-11-r1'),
 ('RI-04','retail-inventory','OEM Angled — Sport vehicle',NULL,NULL,'angled','ri-sport-turned',ARRAY[]::text[],'2026-12-11-r1')
ON CONFLICT (code) DO NOTHING;

-- The frozen design columns cannot change; only enablement and revision move.
CREATE OR REPLACE FUNCTION public.mp_approved_compositions_frozen() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' OR (NEW.code,NEW.family,NEW.label,NEW.scene,NEW.anchor,NEW.building_angle,NEW.camera_profile,NEW.requirements,NEW.contract_revision)
   IS DISTINCT FROM (OLD.code,OLD.family,OLD.label,OLD.scene,OLD.anchor,OLD.building_angle,OLD.camera_profile,OLD.requirements,OLD.contract_revision) THEN
  RAISE EXCEPTION 'approved compositions are a design freeze; only enablement can change' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_approved_compositions_frozen ON public.mp_approved_compositions;
CREATE TRIGGER mp_approved_compositions_frozen BEFORE UPDATE OR DELETE ON public.mp_approved_compositions
 FOR EACH ROW EXECUTE FUNCTION public.mp_approved_compositions_frozen();
CREATE OR REPLACE FUNCTION public.mp_composition_camera_frozen() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' OR (NEW.id,NEW.family,NEW.wheels,NEW.label) IS DISTINCT FROM (OLD.id,OLD.family,OLD.wheels,OLD.label) THEN
  RAISE EXCEPTION 'camera profile identity is fixed; only its geometry can change' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_composition_camera_frozen ON public.mp_composition_camera_profiles;
CREATE TRIGGER mp_composition_camera_frozen BEFORE UPDATE OR DELETE ON public.mp_composition_camera_profiles
 FOR EACH ROW EXECUTE FUNCTION public.mp_composition_camera_frozen();

-- Native device profiles, mirrored by id and pixel size from the pinned
-- native-screen-profiles manifest. A viewport is never mapped by inference.
CREATE TABLE IF NOT EXISTS public.mp_composition_device_profiles (
 id text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9-]{2,64}$'),
 family text NOT NULL REFERENCES public.mp_image_families(family) ON DELETE RESTRICT,
 width integer NOT NULL CHECK (width BETWEEN 64 AND 16384),
 height integer NOT NULL CHECK (height BETWEEN 64 AND 16384),
 source_revision text NOT NULL
);
INSERT INTO public.mp_composition_device_profiles(id,family,width,height,source_revision) VALUES
 ('mp-ref02-desktop','cinematic',1920,1080,'2026-12-11-r1'),
 ('mp-ref02-desktop-hidpi','cinematic',2560,1440,'2026-12-11-r1'),
 ('mp-ref02-tablet','cinematic',1600,1200,'2026-12-11-r1'),
 ('mp-ref02-mobile','cinematic',1280,960,'2026-12-11-r1'),
 ('mp-ref02-ultrawide','cinematic',3440,1440,'2026-12-11-r1'),
 ('inventory-oem-classic-3x2','retail-inventory',1920,1280,'2026-12-11-r1'),
 ('inventory-oem-classic-4x3','retail-inventory',1920,1440,'2026-12-11-r1'),
 ('inventory-oem-classic-square','retail-inventory',1280,1280,'2026-12-11-r1'),
 ('inventory-oem-signature-3x2','retail-inventory',1920,1280,'2026-12-11-r1'),
 ('inventory-oem-signature-4x3','retail-inventory',1920,1440,'2026-12-11-r1'),
 ('inventory-oem-signature-square','retail-inventory',1280,1280,'2026-12-11-r1')
ON CONFLICT (id) DO NOTHING;
DROP TRIGGER IF EXISTS mp_composition_device_profiles_frozen ON public.mp_composition_device_profiles;
CREATE TRIGGER mp_composition_device_profiles_frozen BEFORE UPDATE OR DELETE ON public.mp_composition_device_profiles
 FOR EACH ROW EXECUTE FUNCTION public.mp_media_admin_audit_append_only();
DO $frz$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['mp_composition_device_profiles','mp_approved_compositions','mp_composition_camera_profiles','mp_historical_artwork_digests'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I',t||'_no_truncate',t);
  EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.mp_media_admin_audit_append_only()',t||'_no_truncate',t);
 END LOOP;
END $frz$;
-- The historical record only grows.
DROP TRIGGER IF EXISTS mp_historical_artwork_digests_append_only ON public.mp_historical_artwork_digests;
CREATE TRIGGER mp_historical_artwork_digests_append_only BEFORE UPDATE OR DELETE ON public.mp_historical_artwork_digests
 FOR EACH ROW EXECUTE FUNCTION public.mp_media_admin_audit_append_only();

CREATE TABLE IF NOT EXISTS public.mp_composition_admin_audit (
 seq bigserial PRIMARY KEY,
 subject_kind text NOT NULL CHECK (subject_kind IN ('composition','camera-profile','binding')),
 subject text NOT NULL,
 tenant_id uuid,
 revision bigint,
 actor_id uuid NOT NULL,
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 256),
 before_state jsonb,
 after_state jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
DROP TRIGGER IF EXISTS mp_composition_admin_audit_append_only ON public.mp_composition_admin_audit;
CREATE TRIGGER mp_composition_admin_audit_append_only BEFORE UPDATE OR DELETE ON public.mp_composition_admin_audit
 FOR EACH ROW EXECUTE FUNCTION public.mp_media_admin_audit_append_only();
DROP TRIGGER IF EXISTS mp_composition_admin_audit_no_truncate ON public.mp_composition_admin_audit;
CREATE TRIGGER mp_composition_admin_audit_no_truncate BEFORE TRUNCATE ON public.mp_composition_admin_audit
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_media_admin_audit_append_only();

-- Which approved composition and native device profile a rendition implements.
-- A binding asserts design lineage only; it approves nothing and is immutable.
CREATE TABLE IF NOT EXISTS public.mp_composition_bindings (
 rendition_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 object_sha text NOT NULL,
 composition_code text NOT NULL REFERENCES public.mp_approved_compositions(code) ON DELETE RESTRICT,
 device_profile text NOT NULL REFERENCES public.mp_composition_device_profiles(id) ON DELETE RESTRICT,
 camera_profile text NOT NULL REFERENCES public.mp_composition_camera_profiles(id) ON DELETE RESTRICT,
 program text NOT NULL CHECK (program='mp-native-2026-12'),
 contract_revision text NOT NULL,
 bound_by uuid NOT NULL,
 bound_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY (rendition_id,tenant_id,object_sha) REFERENCES public.mp_media_renditions(id,tenant_id,object_sha) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS mp_composition_bindings_lookup ON public.mp_composition_bindings(tenant_id,composition_code,device_profile);
DROP TRIGGER IF EXISTS mp_composition_bindings_immutable ON public.mp_composition_bindings;
CREATE TRIGGER mp_composition_bindings_immutable BEFORE UPDATE OR DELETE ON public.mp_composition_bindings
 FOR EACH ROW EXECUTE FUNCTION public.mp_media_admin_audit_append_only();
DROP TRIGGER IF EXISTS mp_composition_bindings_no_truncate ON public.mp_composition_bindings;
CREATE TRIGGER mp_composition_bindings_no_truncate BEFORE TRUNCATE ON public.mp_composition_bindings
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_media_admin_audit_append_only();

-- True when any digest in a rendition's lineage (object, vehicle master and its
-- source, background and its object) belongs to the historical archives.
CREATE OR REPLACE FUNCTION public.mp_rendition_is_historical(p_rendition uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.mp_media_renditions r
  LEFT JOIN public.mp_vehicle_masters m ON m.id=r.master_id AND m.tenant_id=r.tenant_id
  JOIN public.mp_historical_artwork_digests h ON h.sha256 IN (r.object_sha,r.master_sha,r.background_sha,m.source_sha)
  WHERE r.id=p_rendition)
$$;

ALTER TABLE public.mp_dealer_studio_settings
 ADD COLUMN IF NOT EXISTS marketpass_composition text REFERENCES public.mp_approved_compositions(code) ON DELETE RESTRICT,
 ADD COLUMN IF NOT EXISTS retail_composition text REFERENCES public.mp_approved_compositions(code) ON DELETE RESTRICT;
DO $chk$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='mp_dealer_studio_settings_composition_family' AND conrelid='public.mp_dealer_studio_settings'::regclass) THEN
  ALTER TABLE public.mp_dealer_studio_settings ADD CONSTRAINT mp_dealer_studio_settings_composition_family
   CHECK ((marketpass_composition IS NULL OR marketpass_composition LIKE 'MP-%') AND (retail_composition IS NULL OR retail_composition LIKE 'RI-%'));
 END IF;
END $chk$;
-- Design freeze: MarketPASS has no straight-on background, and a chosen
-- composition always carries its own building angle. Unapplied rows from the
-- facade candidate alone are normalised before the constraint is added.
UPDATE public.mp_dealer_studio_settings SET marketpass_facade='default' WHERE marketpass_facade='straight-on';
DO $chk2$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='mp_dealer_studio_settings_composition_angle' AND conrelid='public.mp_dealer_studio_settings'::regclass) THEN
  ALTER TABLE public.mp_dealer_studio_settings ADD CONSTRAINT mp_dealer_studio_settings_composition_angle CHECK (
   marketpass_facade<>'straight-on'
   AND (marketpass_composition IS NULL OR marketpass_facade='angled')
   AND (retail_composition IS NULL OR (retail_composition IN ('RI-01','RI-02') AND retail_facade='straight-on') OR (retail_composition IN ('RI-03','RI-04') AND retail_facade='angled')));
 END IF;
END $chk2$;

CREATE OR REPLACE FUNCTION public.mp_composition_catalog() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('code',c.code,'family',c.family,'label',c.label,'scene',c.scene,'anchor',c.anchor,
   'buildingAngle',c.building_angle,'cameraProfile',c.camera_profile,'wheels',k.wheels,'calibration',k.calibration,
   'requirements',to_jsonb(c.requirements),'enabled',c.enabled,'revision',c.revision::text,
   'deviceProfiles',(SELECT coalesce(jsonb_agg(d.id ORDER BY d.width DESC,d.height DESC,d.id),'[]'::jsonb) FROM public.mp_composition_device_profiles d WHERE d.family=c.family))
  ORDER BY c.code),'[]'::jsonb)
 FROM public.mp_approved_compositions c JOIN public.mp_composition_camera_profiles k ON k.id=c.camera_profile
$$;

CREATE OR REPLACE FUNCTION public.mp_dealer_studio_limits(p_tenant uuid,p_store uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g public.mp_media_platform_control%ROWTYPE; y public.mp_media_platform_policy%ROWTYPE; v public.mp_media_rooftop_privilege%ROWTYPE;
 r public.mp_media_rooftop_control%ROWTYPE; d public.dealer_stores%ROWTYPE; c public.mp_rooftop_climate%ROWTYPE;
 have_r boolean; have_v boolean; have_c boolean; ent boolean; base boolean; seasonal boolean; restr jsonb:='[]'::jsonb;
 used text[]; cpo text[]; seasons text[];
BEGIN
 SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton;
 SELECT * INTO y FROM public.mp_media_platform_policy WHERE singleton;
 SELECT * INTO d FROM public.dealer_stores x WHERE x.id=p_store AND x.tenant_id=p_tenant;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO v FROM public.mp_media_rooftop_privilege x WHERE x.tenant_id=p_tenant AND x.store_id=p_store; have_v:=FOUND;
 SELECT * INTO r FROM public.mp_media_rooftop_control x WHERE x.tenant_id=p_tenant AND x.store_id=p_store; have_r:=FOUND;
 SELECT * INTO c FROM public.mp_rooftop_climate x WHERE x.store_id=p_store AND x.tenant_id=p_tenant; have_c:=FOUND;
 ent:=(SELECT count(*)=1 AND bool_and(e.status='active' AND (e.expires_at IS NULL OR e.expires_at>statement_timestamp()))
  FROM public.app_entitlements e WHERE e.tenant_id=p_tenant AND e.app_slug='autolabels');
 IF d.status<>'active' THEN restr:=restr||jsonb_build_object('code','store-inactive','message','This rooftop is inactive.'); END IF;
 IF d.subscription_status<>'subscribed' OR ent IS NOT TRUE THEN restr:=restr||jsonb_build_object('code','subscription','message','This rooftop has no active AutoLabels subscription.'); END IF;
 IF y.emergency_shutdown THEN restr:=restr||jsonb_build_object('code','emergency-shutdown','message','The Super Admin has engaged an emergency shutdown of MarketPASS imagery.');
 ELSIF NOT g.enabled THEN restr:=restr||jsonb_build_object('code','platform-off','message','MarketPASS imagery is turned off for the whole platform by the Super Admin.'); END IF;
 IF NOT have_v OR v.status<>'granted' THEN restr:=restr||jsonb_build_object('code','privilege','message',CASE coalesce(v.status,'none')
   WHEN 'suspended' THEN 'The Super Admin has suspended imagery for this rooftop.' WHEN 'revoked' THEN 'The Super Admin has revoked imagery for this rooftop.'
   ELSE 'The Super Admin has not granted imagery to this rooftop.' END);
 ELSIF NOT have_r OR NOT r.enabled THEN restr:=restr||jsonb_build_object('code','rooftop-off','message','The Super Admin has turned imagery off for this rooftop.'); END IF;
 IF NOT g.delivery THEN restr:=restr||jsonb_build_object('code','delivery-closed','message','Customer delivery is closed in this build. Saved choices take effect only when delivery is authorized.'); END IF;
 base:=d.status='active' AND d.subscription_status='subscribed' AND ent IS TRUE AND g.enabled AND NOT y.emergency_shutdown
  AND have_v AND v.status='granted' AND have_r AND r.enabled;
 used:=ARRAY['original']||CASE WHEN base AND y.condition_used AND r.used_enhancement THEN ARRAY['actual-enhanced'] ELSE ARRAY[]::text[] END
  ||CASE WHEN base AND y.condition_used AND r.representative_used THEN ARRAY['representative'] ELSE ARRAY[]::text[] END
  ||CASE WHEN base AND y.condition_used AND (r.used_enhancement OR r.representative_used) THEN ARRAY['intelligent'] ELSE ARRAY[]::text[] END;
 cpo:=ARRAY['original']||CASE WHEN base AND y.condition_cpo AND r.cpo THEN array_remove(used,'original') ELSE ARRAY[]::text[] END;
 seasonal:=base AND g.preparation AND r.preparation AND r.geographic AND r.seasonal AND have_c AND c.region<>'unknown';
 SELECT coalesce(array_agg(DISTINCT b.season ORDER BY b.season),ARRAY[]::text[]) INTO seasons
 FROM public.mp_background_masters b
 CROSS JOIN LATERAL public.mp_artwork_approval_state(b.tenant_id,'background',b.id,b.object_sha) s
 WHERE seasonal AND b.tenant_id=p_tenant AND b.family='signature-v1' AND b.season IN ('spring','summer','fall','winter') AND s.state='approved'
  AND (b.season<>'winter' OR c.region IN ('northeast','midwest','great-plains','mountain'));
 RETURN jsonb_build_object(
  'base',base,'restrictions',restr,
  'families',jsonb_build_object('cinematic',base AND v.cinematic,'retailInventory',base AND v.retail_inventory),
  'channels',to_jsonb(public.mp_rooftop_allowed_channels(p_tenant,p_store)),
  'facades',jsonb_build_object(
   'marketpass',to_jsonb(ARRAY['default']||CASE WHEN base AND v.cinematic AND 'marketpass'=ANY(public.mp_rooftop_allowed_channels(p_tenant,p_store)) THEN ARRAY['angled'] ELSE ARRAY[]::text[] END),
   'retailInventory',to_jsonb(ARRAY['default']||CASE WHEN base AND v.retail_inventory AND public.mp_rooftop_allowed_channels(p_tenant,p_store)&&ARRAY['autolabels-inventory','autofilm-inventory','my-domain-inventory','website-vdp','website-srp','inventory-feed'] THEN ARRAY['straight-on','angled'] ELSE ARRAY[]::text[] END)),
  'newModes',to_jsonb(ARRAY['original']||CASE WHEN base AND y.condition_new AND (v.cinematic OR v.retail_inventory) THEN ARRAY['factory'] ELSE ARRAY[]::text[] END),
  'usedModes',to_jsonb(used),'cpoModes',to_jsonb(cpo),
  'seasonSelections',to_jsonb(ARRAY['year-round']||CASE WHEN seasonal THEN ARRAY['default','manual'] ELSE ARRAY[]::text[] END),
  'manualSeasons',to_jsonb(seasons),
  'signage',to_jsonb(ARRAY['none']||CASE WHEN base AND v.cinematic THEN ARRAY['dealer-name','dealer-logo'] ELSE ARRAY[]::text[] END),
  'compositions',jsonb_build_object(
   'marketpass',to_jsonb(ARRAY['default']||CASE WHEN base AND v.cinematic AND 'marketpass'=ANY(public.mp_rooftop_allowed_channels(p_tenant,p_store))
     THEN ARRAY(SELECT ac.code FROM public.mp_approved_compositions ac WHERE ac.family='cinematic' AND ac.enabled ORDER BY ac.code) ELSE ARRAY[]::text[] END),
   'retailInventory',to_jsonb(ARRAY['default']||CASE WHEN base AND v.retail_inventory AND public.mp_rooftop_allowed_channels(p_tenant,p_store)&&ARRAY['autolabels-inventory','autofilm-inventory','my-domain-inventory','website-vdp','website-srp','inventory-feed']
     THEN ARRAY(SELECT ac.code FROM public.mp_approved_compositions ac WHERE ac.family='retail-inventory' AND ac.enabled ORDER BY ac.code) ELSE ARRAY[]::text[] END)),
  'compositionCatalog',public.mp_composition_catalog(),
  'showroomUltrawide',base AND v.cinematic,
  'vinOverrides',base,
  'climate',CASE WHEN have_c THEN jsonb_build_object('verified',true,'region',c.region,'timezone',c.timezone,'stateCode',c.state_code,
    'season',public.mp_climate_season(c.region,c.timezone,statement_timestamp()),'revision',c.revision::text,'verifiedAt',c.verified_at)
   ELSE jsonb_build_object('verified',false,'region',NULL,'timezone',NULL,'stateCode',NULL,'season','neutral','revision',NULL,'verifiedAt',NULL) END,
  'revisions',jsonb_build_object('platform',g.revision::text,'policy',y.revision::text,'rooftop',CASE WHEN have_r THEN r.revision::text END,
    'privilege',CASE WHEN have_v THEN v.revision::text END));
END $$;

CREATE OR REPLACE FUNCTION public.mp_dealer_studio_document(p_tenant uuid,p_store uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN p.tenant_id IS NULL THEN NULL ELSE jsonb_build_object(
  'newMode',p.new_mode,'usedMode',p.used_mode,'cpoMode',p.cpo_mode,
  'channels',to_jsonb(coalesce(x.channels,p.channels)),
  'families',jsonb_build_object('cinematic',coalesce(x.cinematic,false),'retailInventory',coalesce(x.retail_inventory,false)),
  'season',jsonb_build_object('selection',coalesce(x.season_selection,CASE WHEN p.season_mode='automatic' THEN 'default' ELSE 'year-round' END),'manualSeason',x.manual_season),
  'branding',jsonb_build_object('signage',coalesce(x.signage,'none'),'showroomUltrawide',coalesce(x.showroom_ultrawide,false)),
  'facades',jsonb_build_object('marketpass',coalesce(x.marketpass_facade,'default'),'retailInventory',coalesce(x.retail_facade,'default')),
  'compositions',jsonb_build_object('marketpass',coalesce(x.marketpass_composition,'default'),'retailInventory',coalesce(x.retail_composition,'default')),
  'vinOverrides',coalesce(x.vin_overrides,'[]'::jsonb)) END
 FROM (SELECT 1) one
 LEFT JOIN public.mp_dealer_media_preferences p ON p.tenant_id=p_tenant AND p.store_id=p_store
 LEFT JOIN public.mp_dealer_studio_settings x ON x.tenant_id=p_tenant AND x.store_id=p_store
$$;

CREATE OR REPLACE FUNCTION public.mp_dealer_studio_default_document() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT '{"newMode":"original","usedMode":"original","cpoMode":"original","channels":[],"families":{"cinematic":false,"retailInventory":false},
  "season":{"selection":"year-round","manualSeason":null},"branding":{"signage":"none","showroomUltrawide":false},"facades":{"marketpass":"default","retailInventory":"default"},"compositions":{"marketpass":"default","retailInventory":"default"},"vinOverrides":[]}'::jsonb $$;


CREATE OR REPLACE FUNCTION public.mp_dealer_image_studio_save(p_store uuid,p_expected bigint,p_document jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid()); v_reason text:=public.mp_admin_check_reason(p_reason); a record; lim jsonb; doc jsonb:=p_document;
 g public.mp_media_platform_control%ROWTYPE; r public.mp_media_rooftop_control%ROWTYPE; o public.mp_dealer_media_preferences%ROWTYPE;
 n public.mp_dealer_media_preferences%ROWTYPE; have boolean; ch text[]; core_ch text[]; o_doc jsonb; e jsonb; k text; seen text[]:=ARRAY[]::text[];
 fam_c boolean; fam_r boolean; sel text; ms text; legacy_facades boolean;
BEGIN
 SELECT * INTO a FROM public.mp_dealer_studio_access(p_store);
 IF a.tenant_id IS NULL OR a.access IS DISTINCT FROM 'edit' THEN RAISE EXCEPTION 'not authorized: only a dealer administrator of this rooftop can save' USING ERRCODE='42501'; END IF;
 IF p_expected IS NULL OR p_expected<0 THEN PERFORM public.mp_dealer_studio_invalid('expectedRevision'); END IF;
 -- Shape: exactly the known keys, nothing else (no paid, budget or control field exists).
 IF doc IS NULL OR jsonb_typeof(doc)<>'object' THEN PERFORM public.mp_dealer_studio_invalid('document'); END IF;
 legacy_facades:=NOT (doc ? 'facades');
 IF legacy_facades THEN doc:=doc||'{"facades":{"marketpass":"default","retailInventory":"default"}}'::jsonb; END IF;
 SELECT k2 INTO k FROM jsonb_object_keys(doc) k2 WHERE k2 NOT IN ('newMode','usedMode','cpoMode','channels','families','season','branding','vinOverrides','facades') LIMIT 1;
 IF k IS NOT NULL THEN RAISE EXCEPTION 'unknown field: %',k USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(doc))<>9 THEN PERFORM public.mp_dealer_studio_invalid('document'); END IF;
 IF jsonb_typeof(doc->'channels')<>'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements(doc->'channels') x WHERE jsonb_typeof(x)<>'string') THEN PERFORM public.mp_dealer_studio_invalid('channels'); END IF;
 IF jsonb_typeof(doc->'families')<>'object' OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(doc->'families') x)<>ARRAY['cinematic','retailInventory']
  OR jsonb_typeof(doc#>'{families,cinematic}')<>'boolean' OR jsonb_typeof(doc#>'{families,retailInventory}')<>'boolean' THEN PERFORM public.mp_dealer_studio_invalid('families'); END IF;
 IF jsonb_typeof(doc->'season')<>'object' OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(doc->'season') x)<>ARRAY['manualSeason','selection']
  OR NOT (doc#>>'{season,selection}' IN ('year-round','default','manual'))
  OR NOT (jsonb_typeof(doc#>'{season,manualSeason}')='null' OR doc#>>'{season,manualSeason}' IN ('spring','summer','fall','winter'))
  OR ((doc#>>'{season,selection}')='manual')<>(jsonb_typeof(doc#>'{season,manualSeason}')='string') THEN PERFORM public.mp_dealer_studio_invalid('season'); END IF;
 IF jsonb_typeof(doc->'branding')<>'object' OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(doc->'branding') x)<>ARRAY['showroomUltrawide','signage']
  OR NOT (doc#>>'{branding,signage}' IN ('none','dealer-name','dealer-logo')) OR jsonb_typeof(doc#>'{branding,showroomUltrawide}')<>'boolean' THEN PERFORM public.mp_dealer_studio_invalid('branding'); END IF;
 IF jsonb_typeof(doc->'facades') IS DISTINCT FROM 'object' THEN PERFORM public.mp_dealer_studio_invalid('facades'); END IF;
 IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(doc->'facades') x) IS DISTINCT FROM ARRAY['marketpass','retailInventory']
  OR (doc#>>'{facades,marketpass}' IN ('default','straight-on','angled')) IS NOT TRUE
  OR (doc#>>'{facades,retailInventory}' IN ('default','straight-on','angled')) IS NOT TRUE THEN PERFORM public.mp_dealer_studio_invalid('facades'); END IF;
 IF NOT (doc->>'newMode' IN ('original','factory')) THEN PERFORM public.mp_dealer_studio_invalid('newMode'); END IF;
 IF NOT (doc->>'usedMode' IN ('original','actual-enhanced','representative','intelligent')) THEN PERFORM public.mp_dealer_studio_invalid('usedMode'); END IF;
 IF NOT (doc->>'cpoMode' IN ('original','actual-enhanced','representative','intelligent')) THEN PERFORM public.mp_dealer_studio_invalid('cpoMode'); END IF;
 IF jsonb_typeof(doc->'vinOverrides')<>'array' OR jsonb_array_length(doc->'vinOverrides')>500 THEN PERFORM public.mp_dealer_studio_invalid('vinOverrides'); END IF;
 SELECT coalesce(array_agg(DISTINCT x ORDER BY x),ARRAY[]::text[]) INTO ch FROM jsonb_array_elements_text(doc->'channels') x;
 IF cardinality(ch)<>jsonb_array_length(doc->'channels') THEN PERFORM public.mp_dealer_studio_invalid('channels'); END IF;

 -- Lock order: policy, platform, store, privilege, rooftop, preferences.
 PERFORM 1 FROM public.mp_media_platform_policy WHERE singleton FOR SHARE;
 SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton FOR SHARE;
 PERFORM 1 FROM public.dealer_stores d WHERE d.id=p_store AND d.tenant_id=a.tenant_id FOR SHARE;
 PERFORM 1 FROM public.mp_media_rooftop_privilege v WHERE v.tenant_id=a.tenant_id AND v.store_id=p_store FOR SHARE;
 SELECT * INTO r FROM public.mp_media_rooftop_control x WHERE x.tenant_id=a.tenant_id AND x.store_id=p_store FOR SHARE;
 SELECT * INTO o FROM public.mp_dealer_media_preferences x WHERE x.tenant_id=a.tenant_id AND x.store_id=p_store FOR UPDATE;
 have:=FOUND;
 IF (have AND o.revision<>p_expected) OR (NOT have AND p_expected<>0) THEN
  RAISE EXCEPTION 'stale revision: these settings were saved elsewhere' USING ERRCODE='40001';
 END IF;

 -- A legacy client cannot silently erase a selected facade.
 IF legacy_facades AND EXISTS(SELECT 1 FROM public.mp_dealer_studio_settings x WHERE x.tenant_id=a.tenant_id AND x.store_id=p_store AND (x.marketpass_facade<>'default' OR x.retail_facade<>'default')) THEN
  RAISE EXCEPTION 'stale document: reload Image Studio before changing these preferences' USING ERRCODE='40001';
 END IF;
 lim:=public.mp_dealer_studio_limits(a.tenant_id,p_store);
 IF ((lim#>'{facades,marketpass}') ? (doc#>>'{facades,marketpass}')) IS NOT TRUE THEN
  PERFORM public.mp_dealer_studio_refuse('facades.marketpass','MarketPASS background selection is not granted for this rooftop.');
 END IF;
 IF ((lim#>'{facades,retailInventory}') ? (doc#>>'{facades,retailInventory}')) IS NOT TRUE THEN
  PERFORM public.mp_dealer_studio_refuse('facades.retailInventory','Retail background selection is not granted for this rooftop.');
 END IF;
 fam_c:=(doc#>>'{families,cinematic}')::boolean; fam_r:=(doc#>>'{families,retailInventory}')::boolean;
 IF fam_c AND NOT (lim#>>'{families,cinematic}')::boolean THEN PERFORM public.mp_dealer_studio_refuse('families.cinematic','The cinematic family is not enabled for this rooftop by the Super Admin.'); END IF;
 IF fam_r AND NOT (lim#>>'{families,retailInventory}')::boolean THEN PERFORM public.mp_dealer_studio_refuse('families.retailInventory','Retail inventory photography is not enabled for this rooftop by the Super Admin.'); END IF;
 IF NOT (lim->'newModes') ? (doc->>'newMode') THEN PERFORM public.mp_dealer_studio_refuse('newMode','This new-vehicle mode is not granted.'); END IF;
 IF NOT (lim->'usedModes') ? (doc->>'usedMode') THEN PERFORM public.mp_dealer_studio_refuse('usedMode','This pre-owned mode is not granted.'); END IF;
 IF NOT (lim->'cpoModes') ? (doc->>'cpoMode') THEN PERFORM public.mp_dealer_studio_refuse('cpoMode','This certified pre-owned mode is not granted.'); END IF;
 SELECT x INTO k FROM unnest(ch) x WHERE NOT (lim->'channels') ? x
  OR NOT EXISTS(SELECT 1 FROM public.mp_image_family_channels f WHERE f.channel=x AND ((f.family='cinematic' AND fam_c) OR (f.family='retail-inventory' AND fam_r))) LIMIT 1;
 IF k IS NOT NULL THEN PERFORM public.mp_dealer_studio_refuse('channels','Channel '||k||' is not authorized for this rooftop, or its image family is off.'); END IF;
 sel:=doc#>>'{season,selection}'; ms:=doc#>>'{season,manualSeason}';
 IF NOT (lim->'seasonSelections') ? sel THEN PERFORM public.mp_dealer_studio_refuse('season.selection','Seasonal scenery is not granted, or this rooftop has no verified climate.'); END IF;
 IF sel='manual' AND NOT (lim->'manualSeasons') ? ms THEN PERFORM public.mp_dealer_studio_refuse('season.manualSeason','No approved '||ms||' variant is available for this rooftop''s verified region.'); END IF;
 IF NOT (lim->'signage') ? (doc#>>'{branding,signage}') OR ((doc#>>'{branding,showroomUltrawide}')::boolean AND NOT (lim->>'showroomUltrawide')::boolean) THEN
  PERFORM public.mp_dealer_studio_refuse('branding','Showroom signage needs the cinematic family enabled for this rooftop.');
 END IF;
 IF jsonb_array_length(doc->'vinOverrides')>0 AND NOT (lim->>'vinOverrides')::boolean THEN
  PERFORM public.mp_dealer_studio_refuse('vinOverrides','VIN overrides are not available while this rooftop is restricted.');
 END IF;
 FOR e IN SELECT x FROM jsonb_array_elements(doc->'vinOverrides') x LOOP
  IF jsonb_typeof(e)<>'object' OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(e) x)<>ARRAY['channel','choice','renditionId','stayId','vin']
   OR e->>'stayId' IS NULL OR e->>'stayId'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR e->>'vin' IS NULL OR e->>'vin'!~'^[A-HJ-NPR-Z0-9]{17}$' OR NOT (e->>'choice' IN ('original','artwork'))
   OR ((e->>'choice')='original')<>(jsonb_typeof(e->'renditionId')='null')
   OR (jsonb_typeof(e->'renditionId')='string' AND e->>'renditionId'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
   PERFORM public.mp_dealer_studio_invalid('vinOverrides');
  END IF;
  IF (e->>'stayId')||'|'||(e->>'channel')=ANY(seen) THEN PERFORM public.mp_dealer_studio_invalid('vinOverrides (duplicate vehicle and channel)'); END IF;
  seen:=seen||((e->>'stayId')||'|'||(e->>'channel'));
  IF NOT EXISTS(SELECT 1 FROM public.mp_inventory_stays s JOIN public.store_inventory i ON i.id=s.inventory_id AND i.store_id=s.store_id AND i.vin=s.vin
    WHERE s.id=(e->>'stayId')::uuid AND s.tenant_id=a.tenant_id AND s.store_id=p_store AND s.vin=e->>'vin' AND s.closed_at IS NULL AND i.presence='present') THEN
   PERFORM public.mp_dealer_studio_refuse('vinOverrides','VIN '||(e->>'vin')||' is not in this rooftop''s current inventory.');
  END IF;
  IF NOT (lim->'channels') ? (e->>'channel') THEN PERFORM public.mp_dealer_studio_refuse('vinOverrides','Channel '||(e->>'channel')||' is not authorized for this rooftop.'); END IF;
  IF e->>'choice'='artwork' AND NOT EXISTS(
    SELECT 1 FROM public.mp_media_renditions rr
    CROSS JOIN LATERAL public.mp_artwork_approval_state(rr.tenant_id,'rendition',rr.id,rr.object_sha) st
    WHERE rr.id=(e->>'renditionId')::uuid AND rr.tenant_id=a.tenant_id AND rr.store_id=p_store AND rr.stay_id=(e->>'stayId')::uuid
     AND rr.vin=e->>'vin' AND rr.channel=e->>'channel' AND st.state='approved'
     AND public.mp_rendition_approvals_current(rr.tenant_id,rr.id,st.policy_revision)) THEN
   PERFORM public.mp_dealer_studio_refuse('vinOverrides','Only already-approved artwork composed for this exact vehicle and channel can be chosen.');
  END IF;
 END LOOP;
 IF r.tenant_id IS NULL THEN PERFORM public.mp_dealer_studio_refuse('rooftop','The Super Admin has not set up imagery for this rooftop.'); END IF;

 core_ch:=ARRAY(SELECT x FROM unnest(ch) x WHERE x IN ('marketpass','customer-room','website-vdp','website-srp','inventory-feed','my-domain-inventory') ORDER BY x);
 o_doc:=public.mp_dealer_studio_document(a.tenant_id,p_store);
 IF have AND o_doc IS NOT NULL AND o.platform_revision=g.revision AND o.rooftop_revision=r.revision
  AND o_doc=(doc||jsonb_build_object('channels',to_jsonb(ch))) THEN
  RETURN jsonb_build_object('changed',false,'revision',o.revision::text);
 END IF;
 IF NOT have THEN
  INSERT INTO public.mp_dealer_media_preferences(tenant_id,store_id,platform_revision,rooftop_revision)
  VALUES(a.tenant_id,p_store,g.revision,r.revision) RETURNING * INTO o;
 END IF;
 UPDATE public.mp_dealer_media_preferences SET revision=o.revision+1,platform_revision=g.revision,rooftop_revision=r.revision,
  new_mode=doc->>'newMode',used_mode=doc->>'usedMode',cpo_mode=doc->>'cpoMode',
  season_mode=CASE WHEN sel='default' THEN 'automatic' ELSE 'year-round' END,channels=core_ch
 WHERE tenant_id=a.tenant_id AND store_id=p_store RETURNING * INTO n;
 INSERT INTO public.mp_dealer_media_preference_audit(tenant_id,store_id,revision,actor_id,reason,before_state,after_state)
 VALUES(a.tenant_id,p_store,n.revision,v_actor,v_reason,to_jsonb(o),to_jsonb(n));
 INSERT INTO public.mp_dealer_studio_settings AS x(tenant_id,store_id,preference_revision,channels,cinematic,retail_inventory,season_selection,manual_season,signage,showroom_ultrawide,vin_overrides,marketpass_facade,retail_facade)
 VALUES(a.tenant_id,p_store,n.revision,ch,fam_c,fam_r,sel,ms,doc#>>'{branding,signage}',(doc#>>'{branding,showroomUltrawide}')::boolean,doc->'vinOverrides',doc#>>'{facades,marketpass}',doc#>>'{facades,retailInventory}')
 ON CONFLICT (tenant_id,store_id) DO UPDATE SET preference_revision=EXCLUDED.preference_revision,channels=EXCLUDED.channels,cinematic=EXCLUDED.cinematic,
  retail_inventory=EXCLUDED.retail_inventory,season_selection=EXCLUDED.season_selection,manual_season=EXCLUDED.manual_season,signage=EXCLUDED.signage,
  showroom_ultrawide=EXCLUDED.showroom_ultrawide,vin_overrides=EXCLUDED.vin_overrides,
  marketpass_facade=EXCLUDED.marketpass_facade,retail_facade=EXCLUDED.retail_facade;
 INSERT INTO public.mp_dealer_studio_history(tenant_id,store_id,revision,actor_id,reason,document,platform_revision,rooftop_revision)
 VALUES(a.tenant_id,p_store,n.revision,v_actor,v_reason,public.mp_dealer_studio_document(a.tenant_id,p_store),g.revision,r.revision);
 RETURN jsonb_build_object('changed',true,'revision',n.revision::text);
END $$;

CREATE OR REPLACE FUNCTION public.mp_dealer_image_studio_save(p_store uuid,p_expected bigint,p_document jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid()); v_reason text:=public.mp_admin_check_reason(p_reason); a record; lim jsonb; doc jsonb:=p_document;
 g public.mp_media_platform_control%ROWTYPE; r public.mp_media_rooftop_control%ROWTYPE; o public.mp_dealer_media_preferences%ROWTYPE;
 n public.mp_dealer_media_preferences%ROWTYPE; have boolean; ch text[]; core_ch text[]; o_doc jsonb; e jsonb; k text; seen text[]:=ARRAY[]::text[];
 fam_c boolean; fam_r boolean; sel text; ms text; legacy_facades boolean; legacy_compositions boolean; c_mp public.mp_approved_compositions%ROWTYPE; c_ri public.mp_approved_compositions%ROWTYPE;
BEGIN
 SELECT * INTO a FROM public.mp_dealer_studio_access(p_store);
 IF a.tenant_id IS NULL OR a.access IS DISTINCT FROM 'edit' THEN RAISE EXCEPTION 'not authorized: only a dealer administrator of this rooftop can save' USING ERRCODE='42501'; END IF;
 IF p_expected IS NULL OR p_expected<0 THEN PERFORM public.mp_dealer_studio_invalid('expectedRevision'); END IF;
 -- Shape: exactly the known keys, nothing else (no paid, budget or control field exists).
 IF doc IS NULL OR jsonb_typeof(doc)<>'object' THEN PERFORM public.mp_dealer_studio_invalid('document'); END IF;
 legacy_facades:=NOT (doc ? 'facades');
 IF legacy_facades THEN doc:=doc||'{"facades":{"marketpass":"default","retailInventory":"default"}}'::jsonb; END IF;
 legacy_compositions:=NOT (doc ? 'compositions');
 IF legacy_compositions THEN doc:=doc||'{"compositions":{"marketpass":"default","retailInventory":"default"}}'::jsonb; END IF;
 SELECT k2 INTO k FROM jsonb_object_keys(doc) k2 WHERE k2 NOT IN ('newMode','usedMode','cpoMode','channels','families','season','branding','vinOverrides','facades','compositions') LIMIT 1;
 IF k IS NOT NULL THEN RAISE EXCEPTION 'unknown field: %',k USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(doc))<>10 THEN PERFORM public.mp_dealer_studio_invalid('document'); END IF;
 IF jsonb_typeof(doc->'channels')<>'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements(doc->'channels') x WHERE jsonb_typeof(x)<>'string') THEN PERFORM public.mp_dealer_studio_invalid('channels'); END IF;
 IF jsonb_typeof(doc->'families')<>'object' OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(doc->'families') x)<>ARRAY['cinematic','retailInventory']
  OR jsonb_typeof(doc#>'{families,cinematic}')<>'boolean' OR jsonb_typeof(doc#>'{families,retailInventory}')<>'boolean' THEN PERFORM public.mp_dealer_studio_invalid('families'); END IF;
 IF jsonb_typeof(doc->'season')<>'object' OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(doc->'season') x)<>ARRAY['manualSeason','selection']
  OR NOT (doc#>>'{season,selection}' IN ('year-round','default','manual'))
  OR NOT (jsonb_typeof(doc#>'{season,manualSeason}')='null' OR doc#>>'{season,manualSeason}' IN ('spring','summer','fall','winter'))
  OR ((doc#>>'{season,selection}')='manual')<>(jsonb_typeof(doc#>'{season,manualSeason}')='string') THEN PERFORM public.mp_dealer_studio_invalid('season'); END IF;
 IF jsonb_typeof(doc->'branding')<>'object' OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(doc->'branding') x)<>ARRAY['showroomUltrawide','signage']
  OR NOT (doc#>>'{branding,signage}' IN ('none','dealer-name','dealer-logo')) OR jsonb_typeof(doc#>'{branding,showroomUltrawide}')<>'boolean' THEN PERFORM public.mp_dealer_studio_invalid('branding'); END IF;
 IF jsonb_typeof(doc->'facades') IS DISTINCT FROM 'object' THEN PERFORM public.mp_dealer_studio_invalid('facades'); END IF;
 IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(doc->'facades') x) IS DISTINCT FROM ARRAY['marketpass','retailInventory']
  OR (doc#>>'{facades,marketpass}' IN ('default','straight-on','angled')) IS NOT TRUE
  OR (doc#>>'{facades,retailInventory}' IN ('default','straight-on','angled')) IS NOT TRUE THEN PERFORM public.mp_dealer_studio_invalid('facades'); END IF;
 IF jsonb_typeof(doc->'compositions') IS DISTINCT FROM 'object'
  OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(doc->'compositions') x) IS DISTINCT FROM ARRAY['marketpass','retailInventory']
  OR jsonb_typeof(doc#>'{compositions,marketpass}') IS DISTINCT FROM 'string' OR jsonb_typeof(doc#>'{compositions,retailInventory}') IS DISTINCT FROM 'string' THEN
  PERFORM public.mp_dealer_studio_invalid('compositions');
 END IF;
 IF doc#>>'{compositions,marketpass}'<>'default' THEN
  SELECT * INTO c_mp FROM public.mp_approved_compositions c WHERE c.code=doc#>>'{compositions,marketpass}' AND c.family='cinematic';
  IF NOT FOUND THEN PERFORM public.mp_dealer_studio_invalid('compositions.marketpass'); END IF;
 END IF;
 IF doc#>>'{compositions,retailInventory}'<>'default' THEN
  SELECT * INTO c_ri FROM public.mp_approved_compositions c WHERE c.code=doc#>>'{compositions,retailInventory}' AND c.family='retail-inventory';
  IF NOT FOUND THEN PERFORM public.mp_dealer_studio_invalid('compositions.retailInventory'); END IF;
 END IF;
 -- The approved composition fixes the building angle; a facade that disagrees is refused, a default facade takes the composition's.
 IF c_mp.code IS NOT NULL THEN
  IF doc#>>'{facades,marketpass}' NOT IN ('default',c_mp.building_angle) THEN PERFORM public.mp_dealer_studio_invalid('facades.marketpass (conflicts with composition '||c_mp.code||')'); END IF;
  doc:=jsonb_set(doc,'{facades,marketpass}',to_jsonb(c_mp.building_angle));
 END IF;
 IF c_ri.code IS NOT NULL THEN
  IF doc#>>'{facades,retailInventory}' NOT IN ('default',c_ri.building_angle) THEN PERFORM public.mp_dealer_studio_invalid('facades.retailInventory (conflicts with composition '||c_ri.code||')'); END IF;
  doc:=jsonb_set(doc,'{facades,retailInventory}',to_jsonb(c_ri.building_angle));
 END IF;
 IF NOT (doc->>'newMode' IN ('original','factory')) THEN PERFORM public.mp_dealer_studio_invalid('newMode'); END IF;
 IF NOT (doc->>'usedMode' IN ('original','actual-enhanced','representative','intelligent')) THEN PERFORM public.mp_dealer_studio_invalid('usedMode'); END IF;
 IF NOT (doc->>'cpoMode' IN ('original','actual-enhanced','representative','intelligent')) THEN PERFORM public.mp_dealer_studio_invalid('cpoMode'); END IF;
 IF jsonb_typeof(doc->'vinOverrides')<>'array' OR jsonb_array_length(doc->'vinOverrides')>500 THEN PERFORM public.mp_dealer_studio_invalid('vinOverrides'); END IF;
 SELECT coalesce(array_agg(DISTINCT x ORDER BY x),ARRAY[]::text[]) INTO ch FROM jsonb_array_elements_text(doc->'channels') x;
 IF cardinality(ch)<>jsonb_array_length(doc->'channels') THEN PERFORM public.mp_dealer_studio_invalid('channels'); END IF;

 -- Lock order: policy, platform, store, privilege, rooftop, preferences.
 PERFORM 1 FROM public.mp_media_platform_policy WHERE singleton FOR SHARE;
 SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton FOR SHARE;
 PERFORM 1 FROM public.dealer_stores d WHERE d.id=p_store AND d.tenant_id=a.tenant_id FOR SHARE;
 PERFORM 1 FROM public.mp_media_rooftop_privilege v WHERE v.tenant_id=a.tenant_id AND v.store_id=p_store FOR SHARE;
 SELECT * INTO r FROM public.mp_media_rooftop_control x WHERE x.tenant_id=a.tenant_id AND x.store_id=p_store FOR SHARE;
 SELECT * INTO o FROM public.mp_dealer_media_preferences x WHERE x.tenant_id=a.tenant_id AND x.store_id=p_store FOR UPDATE;
 have:=FOUND;
 IF (have AND o.revision<>p_expected) OR (NOT have AND p_expected<>0) THEN
  RAISE EXCEPTION 'stale revision: these settings were saved elsewhere' USING ERRCODE='40001';
 END IF;

 -- A legacy client cannot silently erase a selected facade.
 IF legacy_facades AND EXISTS(SELECT 1 FROM public.mp_dealer_studio_settings x WHERE x.tenant_id=a.tenant_id AND x.store_id=p_store AND (x.marketpass_facade<>'default' OR x.retail_facade<>'default')) THEN
  RAISE EXCEPTION 'stale document: reload Image Studio before changing these preferences' USING ERRCODE='40001';
 END IF;
 -- Nor can it silently erase a selected composition.
 IF legacy_compositions AND EXISTS(SELECT 1 FROM public.mp_dealer_studio_settings x WHERE x.tenant_id=a.tenant_id AND x.store_id=p_store AND (x.marketpass_composition IS NOT NULL OR x.retail_composition IS NOT NULL)) THEN
  RAISE EXCEPTION 'stale document: reload Image Studio before changing these preferences' USING ERRCODE='40001';
 END IF;
 PERFORM 1 FROM public.mp_approved_compositions FOR SHARE;
 lim:=public.mp_dealer_studio_limits(a.tenant_id,p_store);
 IF ((lim#>'{compositions,marketpass}') ? (doc#>>'{compositions,marketpass}')) IS NOT TRUE THEN
  PERFORM public.mp_dealer_studio_refuse('compositions.marketpass',CASE WHEN c_mp.code IS NOT NULL AND NOT c_mp.enabled THEN c_mp.code||' has been turned off by the Super Admin.' ELSE 'This MarketPASS composition is not available for this rooftop.' END);
 END IF;
 IF ((lim#>'{compositions,retailInventory}') ? (doc#>>'{compositions,retailInventory}')) IS NOT TRUE THEN
  PERFORM public.mp_dealer_studio_refuse('compositions.retailInventory',CASE WHEN c_ri.code IS NOT NULL AND NOT c_ri.enabled THEN c_ri.code||' has been turned off by the Super Admin.' ELSE 'This retail composition is not available for this rooftop.' END);
 END IF;
 -- A composition is only meaningful with its family on and one of its channels chosen.
 IF c_mp.code IS NOT NULL AND (NOT (doc#>>'{families,cinematic}')::boolean OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(doc->'channels') x
   JOIN public.mp_image_family_channels f ON f.channel=x AND f.family='cinematic')) THEN
  PERFORM public.mp_dealer_studio_invalid('compositions.marketpass (turn on cinematic imagery and choose a channel)');
 END IF;
 IF c_ri.code IS NOT NULL AND (NOT (doc#>>'{families,retailInventory}')::boolean OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(doc->'channels') x
   JOIN public.mp_image_family_channels f ON f.channel=x AND f.family='retail-inventory')) THEN
  PERFORM public.mp_dealer_studio_invalid('compositions.retailInventory (turn on retail imagery and choose a channel)');
 END IF;
 IF ((lim#>'{facades,marketpass}') ? (doc#>>'{facades,marketpass}')) IS NOT TRUE THEN
  PERFORM public.mp_dealer_studio_refuse('facades.marketpass','MarketPASS background selection is not granted for this rooftop.');
 END IF;
 IF ((lim#>'{facades,retailInventory}') ? (doc#>>'{facades,retailInventory}')) IS NOT TRUE THEN
  PERFORM public.mp_dealer_studio_refuse('facades.retailInventory','Retail background selection is not granted for this rooftop.');
 END IF;
 fam_c:=(doc#>>'{families,cinematic}')::boolean; fam_r:=(doc#>>'{families,retailInventory}')::boolean;
 IF fam_c AND NOT (lim#>>'{families,cinematic}')::boolean THEN PERFORM public.mp_dealer_studio_refuse('families.cinematic','The cinematic family is not enabled for this rooftop by the Super Admin.'); END IF;
 IF fam_r AND NOT (lim#>>'{families,retailInventory}')::boolean THEN PERFORM public.mp_dealer_studio_refuse('families.retailInventory','Retail inventory photography is not enabled for this rooftop by the Super Admin.'); END IF;
 IF NOT (lim->'newModes') ? (doc->>'newMode') THEN PERFORM public.mp_dealer_studio_refuse('newMode','This new-vehicle mode is not granted.'); END IF;
 IF NOT (lim->'usedModes') ? (doc->>'usedMode') THEN PERFORM public.mp_dealer_studio_refuse('usedMode','This pre-owned mode is not granted.'); END IF;
 IF NOT (lim->'cpoModes') ? (doc->>'cpoMode') THEN PERFORM public.mp_dealer_studio_refuse('cpoMode','This certified pre-owned mode is not granted.'); END IF;
 SELECT x INTO k FROM unnest(ch) x WHERE NOT (lim->'channels') ? x
  OR NOT EXISTS(SELECT 1 FROM public.mp_image_family_channels f WHERE f.channel=x AND ((f.family='cinematic' AND fam_c) OR (f.family='retail-inventory' AND fam_r))) LIMIT 1;
 IF k IS NOT NULL THEN PERFORM public.mp_dealer_studio_refuse('channels','Channel '||k||' is not authorized for this rooftop, or its image family is off.'); END IF;
 sel:=doc#>>'{season,selection}'; ms:=doc#>>'{season,manualSeason}';
 IF NOT (lim->'seasonSelections') ? sel THEN PERFORM public.mp_dealer_studio_refuse('season.selection','Seasonal scenery is not granted, or this rooftop has no verified climate.'); END IF;
 IF sel='manual' AND NOT (lim->'manualSeasons') ? ms THEN PERFORM public.mp_dealer_studio_refuse('season.manualSeason','No approved '||ms||' variant is available for this rooftop''s verified region.'); END IF;
 IF NOT (lim->'signage') ? (doc#>>'{branding,signage}') OR ((doc#>>'{branding,showroomUltrawide}')::boolean AND NOT (lim->>'showroomUltrawide')::boolean) THEN
  PERFORM public.mp_dealer_studio_refuse('branding','Showroom signage needs the cinematic family enabled for this rooftop.');
 END IF;
 IF jsonb_array_length(doc->'vinOverrides')>0 AND NOT (lim->>'vinOverrides')::boolean THEN
  PERFORM public.mp_dealer_studio_refuse('vinOverrides','VIN overrides are not available while this rooftop is restricted.');
 END IF;
 FOR e IN SELECT x FROM jsonb_array_elements(doc->'vinOverrides') x LOOP
  IF jsonb_typeof(e)<>'object' OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(e) x)<>ARRAY['channel','choice','renditionId','stayId','vin']
   OR e->>'stayId' IS NULL OR e->>'stayId'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR e->>'vin' IS NULL OR e->>'vin'!~'^[A-HJ-NPR-Z0-9]{17}$' OR NOT (e->>'choice' IN ('original','artwork'))
   OR ((e->>'choice')='original')<>(jsonb_typeof(e->'renditionId')='null')
   OR (jsonb_typeof(e->'renditionId')='string' AND e->>'renditionId'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
   PERFORM public.mp_dealer_studio_invalid('vinOverrides');
  END IF;
  IF (e->>'stayId')||'|'||(e->>'channel')=ANY(seen) THEN PERFORM public.mp_dealer_studio_invalid('vinOverrides (duplicate vehicle and channel)'); END IF;
  seen:=seen||((e->>'stayId')||'|'||(e->>'channel'));
  IF NOT EXISTS(SELECT 1 FROM public.mp_inventory_stays s JOIN public.store_inventory i ON i.id=s.inventory_id AND i.store_id=s.store_id AND i.vin=s.vin
    WHERE s.id=(e->>'stayId')::uuid AND s.tenant_id=a.tenant_id AND s.store_id=p_store AND s.vin=e->>'vin' AND s.closed_at IS NULL AND i.presence='present') THEN
   PERFORM public.mp_dealer_studio_refuse('vinOverrides','VIN '||(e->>'vin')||' is not in this rooftop''s current inventory.');
  END IF;
  IF NOT (lim->'channels') ? (e->>'channel') THEN PERFORM public.mp_dealer_studio_refuse('vinOverrides','Channel '||(e->>'channel')||' is not authorized for this rooftop.'); END IF;
  IF e->>'choice'='artwork' AND NOT EXISTS(
    SELECT 1 FROM public.mp_media_renditions rr
    CROSS JOIN LATERAL public.mp_artwork_approval_state(rr.tenant_id,'rendition',rr.id,rr.object_sha) st
    WHERE rr.id=(e->>'renditionId')::uuid AND rr.tenant_id=a.tenant_id AND rr.store_id=p_store AND rr.stay_id=(e->>'stayId')::uuid
     AND rr.vin=e->>'vin' AND rr.channel=e->>'channel' AND st.state='approved'
     AND public.mp_rendition_approvals_current(rr.tenant_id,rr.id,st.policy_revision)) THEN
   PERFORM public.mp_dealer_studio_refuse('vinOverrides','Only already-approved artwork composed for this exact vehicle and channel can be chosen.');
  END IF;
 END LOOP;
 IF r.tenant_id IS NULL THEN PERFORM public.mp_dealer_studio_refuse('rooftop','The Super Admin has not set up imagery for this rooftop.'); END IF;

 core_ch:=ARRAY(SELECT x FROM unnest(ch) x WHERE x IN ('marketpass','customer-room','website-vdp','website-srp','inventory-feed','my-domain-inventory') ORDER BY x);
 o_doc:=public.mp_dealer_studio_document(a.tenant_id,p_store);
 IF have AND o_doc IS NOT NULL AND o.platform_revision=g.revision AND o.rooftop_revision=r.revision
  AND o_doc=(doc||jsonb_build_object('channels',to_jsonb(ch))) THEN
  RETURN jsonb_build_object('changed',false,'revision',o.revision::text);
 END IF;
 IF NOT have THEN
  INSERT INTO public.mp_dealer_media_preferences(tenant_id,store_id,platform_revision,rooftop_revision)
  VALUES(a.tenant_id,p_store,g.revision,r.revision) RETURNING * INTO o;
 END IF;
 UPDATE public.mp_dealer_media_preferences SET revision=o.revision+1,platform_revision=g.revision,rooftop_revision=r.revision,
  new_mode=doc->>'newMode',used_mode=doc->>'usedMode',cpo_mode=doc->>'cpoMode',
  season_mode=CASE WHEN sel='default' THEN 'automatic' ELSE 'year-round' END,channels=core_ch
 WHERE tenant_id=a.tenant_id AND store_id=p_store RETURNING * INTO n;
 INSERT INTO public.mp_dealer_media_preference_audit(tenant_id,store_id,revision,actor_id,reason,before_state,after_state)
 VALUES(a.tenant_id,p_store,n.revision,v_actor,v_reason,to_jsonb(o),to_jsonb(n));
 INSERT INTO public.mp_dealer_studio_settings AS x(tenant_id,store_id,preference_revision,channels,cinematic,retail_inventory,season_selection,manual_season,signage,showroom_ultrawide,vin_overrides,marketpass_facade,retail_facade,marketpass_composition,retail_composition)
 VALUES(a.tenant_id,p_store,n.revision,ch,fam_c,fam_r,sel,ms,doc#>>'{branding,signage}',(doc#>>'{branding,showroomUltrawide}')::boolean,doc->'vinOverrides',doc#>>'{facades,marketpass}',doc#>>'{facades,retailInventory}',
  NULLIF(doc#>>'{compositions,marketpass}','default'),NULLIF(doc#>>'{compositions,retailInventory}','default'))
 ON CONFLICT (tenant_id,store_id) DO UPDATE SET preference_revision=EXCLUDED.preference_revision,channels=EXCLUDED.channels,cinematic=EXCLUDED.cinematic,
  retail_inventory=EXCLUDED.retail_inventory,season_selection=EXCLUDED.season_selection,manual_season=EXCLUDED.manual_season,signage=EXCLUDED.signage,
  showroom_ultrawide=EXCLUDED.showroom_ultrawide,vin_overrides=EXCLUDED.vin_overrides,
  marketpass_facade=EXCLUDED.marketpass_facade,retail_facade=EXCLUDED.retail_facade,
  marketpass_composition=EXCLUDED.marketpass_composition,retail_composition=EXCLUDED.retail_composition;
 INSERT INTO public.mp_dealer_studio_history(tenant_id,store_id,revision,actor_id,reason,document,platform_revision,rooftop_revision)
 VALUES(a.tenant_id,p_store,n.revision,v_actor,v_reason,public.mp_dealer_studio_document(a.tenant_id,p_store),g.revision,r.revision);
 RETURN jsonb_build_object('changed',true,'revision',n.revision::text);
END $$;

-- Super Admin read of the composition program.
CREATE OR REPLACE FUNCTION public.mp_admin_compositions() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super();
BEGIN
 RETURN jsonb_build_object('contractRevision','2026-12-11-r1','program','mp-native-2026-12',
  'compositions',public.mp_composition_catalog(),
  'cameraProfiles',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',k.id,'family',k.family,'wheels',k.wheels,'label',k.label,'calibration',k.calibration,
     'geometry',CASE WHEN k.calibration='calibrated' THEN jsonb_build_object('vehicleYawDeg',k.vehicle_yaw_deg,'cameraHeightM',k.camera_height_m,'lensMm',k.lens_mm,'steeringDeg',k.steering_deg) END,
     'specRef',k.spec_ref,'revision',k.revision::text,'updatedAt',k.updated_at) ORDER BY k.id),'[]'::jsonb) FROM public.mp_composition_camera_profiles k),
  'deviceProfiles',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'family',d.family,'width',d.width,'height',d.height,'sourceRevision',d.source_revision) ORDER BY d.family,d.id),'[]'::jsonb) FROM public.mp_composition_device_profiles d),
  'bindings',(SELECT coalesce(jsonb_object_agg(x.code,x.n),'{}'::jsonb) FROM (SELECT b.composition_code code,count(*) n FROM public.mp_composition_bindings b GROUP BY 1) x),
  'historicalDigests',(SELECT count(*) FROM public.mp_historical_artwork_digests),
  'recentAudit',coalesce((SELECT jsonb_agg(a ORDER BY (a->>'seq')::bigint DESC) FROM (
    SELECT jsonb_build_object('seq',x.seq,'kind',x.subject_kind,'subject',x.subject,'revision',x.revision::text,'reason',x.reason,'at',x.created_at) a
    FROM public.mp_composition_admin_audit x ORDER BY x.seq DESC LIMIT 20) s),'[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_set_composition_enabled(p_code text,p_expected bigint,p_enabled boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason);
 o public.mp_approved_compositions%ROWTYPE; n public.mp_approved_compositions%ROWTYPE;
BEGIN
 IF p_code IS NULL OR p_expected IS NULL OR p_enabled IS NULL THEN RAISE EXCEPTION 'invalid request' USING ERRCODE='22023'; END IF;
 SELECT * INTO o FROM public.mp_approved_compositions WHERE code=p_code FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown composition' USING ERRCODE='22023'; END IF;
 IF o.revision<>p_expected THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
 IF o.enabled=p_enabled THEN RETURN jsonb_build_object('changed',false,'revision',o.revision::text); END IF;
 UPDATE public.mp_approved_compositions SET enabled=p_enabled,revision=o.revision+1,updated_by=v_actor,updated_at=clock_timestamp()
 WHERE code=p_code RETURNING * INTO n;
 INSERT INTO public.mp_composition_admin_audit(subject_kind,subject,revision,actor_id,reason,before_state,after_state)
 VALUES('composition',p_code,n.revision,v_actor,v_reason,to_jsonb(o),to_jsonb(n));
 RETURN jsonb_build_object('changed',true,'revision',n.revision::text);
END $$;

-- Geometry comes from the versioned master-artwork specification (spec_ref);
-- NULL returns a profile to pending-spec. The table constraint enforces
-- straight wheels at 0 degrees and turned wheels at a non-zero angle.
CREATE OR REPLACE FUNCTION public.mp_admin_set_camera_geometry(p_profile text,p_expected bigint,p_geometry jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason);
 o public.mp_composition_camera_profiles%ROWTYPE; n public.mp_composition_camera_profiles%ROWTYPE; k text;
BEGIN
 IF p_profile IS NULL OR p_expected IS NULL THEN RAISE EXCEPTION 'invalid request' USING ERRCODE='22023'; END IF;
 IF p_geometry IS NOT NULL THEN
  IF jsonb_typeof(p_geometry)<>'object' OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(p_geometry) x)
    IS DISTINCT FROM ARRAY['cameraHeightM','lensMm','specRef','steeringDeg','vehicleYawDeg'] THEN
   RAISE EXCEPTION 'invalid geometry' USING ERRCODE='22023';
  END IF;
  FOREACH k IN ARRAY ARRAY['cameraHeightM','lensMm','steeringDeg','vehicleYawDeg'] LOOP
   IF jsonb_typeof(p_geometry->k)<>'number' THEN RAISE EXCEPTION 'invalid geometry: %',k USING ERRCODE='22023'; END IF;
  END LOOP;
  IF jsonb_typeof(p_geometry->'specRef')<>'string' THEN RAISE EXCEPTION 'invalid geometry: specRef' USING ERRCODE='22023'; END IF;
 END IF;
 SELECT * INTO o FROM public.mp_composition_camera_profiles WHERE id=p_profile FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown camera profile' USING ERRCODE='22023'; END IF;
 IF o.revision<>p_expected THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
 BEGIN
  UPDATE public.mp_composition_camera_profiles SET
   calibration=CASE WHEN p_geometry IS NULL THEN 'pending-spec' ELSE 'calibrated' END,
   vehicle_yaw_deg=(p_geometry->>'vehicleYawDeg')::numeric,camera_height_m=(p_geometry->>'cameraHeightM')::numeric,
   lens_mm=(p_geometry->>'lensMm')::numeric,steering_deg=(p_geometry->>'steeringDeg')::numeric,spec_ref=btrim(p_geometry->>'specRef'),
   revision=o.revision+1,updated_by=v_actor,updated_at=clock_timestamp()
  WHERE id=p_profile RETURNING * INTO n;
 EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'geometry outside the permitted range for a % wheel profile',o.wheels USING ERRCODE='22023';
 END;
 INSERT INTO public.mp_composition_admin_audit(subject_kind,subject,revision,actor_id,reason,before_state,after_state)
 VALUES('camera-profile',p_profile,n.revision,v_actor,v_reason,to_jsonb(o),to_jsonb(n));
 RETURN jsonb_build_object('changed',true,'revision',n.revision::text,'calibration',n.calibration);
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_bind_composition(p_tenant uuid,p_rendition uuid,p_code text,p_device text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason);
 r public.mp_media_renditions%ROWTYPE; c public.mp_approved_compositions%ROWTYPE; d public.mp_composition_device_profiles%ROWTYPE; fam text; n public.mp_composition_bindings%ROWTYPE;
 o public.mp_media_objects%ROWTYPE;
BEGIN
 IF p_tenant IS NULL OR p_rendition IS NULL OR p_code IS NULL OR p_device IS NULL THEN RAISE EXCEPTION 'invalid request' USING ERRCODE='22023'; END IF;
 SELECT * INTO r FROM public.mp_media_renditions WHERE id=p_rendition AND tenant_id=p_tenant FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'rendition not found' USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM public.mp_approved_compositions WHERE code=p_code FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown composition' USING ERRCODE='22023'; END IF;
 SELECT * INTO d FROM public.mp_composition_device_profiles WHERE id=p_device;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown device profile' USING ERRCODE='22023'; END IF;
 SELECT f.family INTO fam FROM public.mp_image_families f WHERE f.catalog_family=r.family;
 IF fam IS DISTINCT FROM c.family OR d.family<>c.family THEN
  RAISE EXCEPTION 'cross-family binding refused' USING ERRCODE='22023';
 END IF;
 SELECT * INTO o FROM public.mp_media_objects x WHERE x.id=r.object_id AND x.tenant_id=r.tenant_id AND x.sha256=r.object_sha;
 IF NOT FOUND OR o.width<>d.width OR o.height<>d.height THEN
  RAISE EXCEPTION 'not a native master: % needs exactly %x%',d.id,d.width,d.height USING ERRCODE='22023';
 END IF;
 IF public.mp_rendition_is_historical(r.id) THEN
  RAISE EXCEPTION 'historical archive artwork cannot be a new production master' USING ERRCODE='42501';
 END IF;
 IF EXISTS(SELECT 1 FROM public.mp_composition_bindings b WHERE b.rendition_id=p_rendition) THEN
  RAISE EXCEPTION 'rendition is already bound' USING ERRCODE='23505';
 END IF;
 INSERT INTO public.mp_composition_bindings(rendition_id,tenant_id,object_sha,composition_code,device_profile,camera_profile,program,contract_revision,bound_by)
 VALUES(r.id,r.tenant_id,r.object_sha,c.code,d.id,c.camera_profile,'mp-native-2026-12',c.contract_revision,v_actor) RETURNING * INTO n;
 INSERT INTO public.mp_composition_admin_audit(subject_kind,subject,tenant_id,actor_id,reason,after_state)
 VALUES('binding',p_rendition::text,p_tenant,v_actor,v_reason,to_jsonb(n));
 RETURN jsonb_build_object('bound',true,'composition',c.code,'deviceProfile',d.id,'cameraProfile',c.camera_profile);
END $$;

DROP FUNCTION IF EXISTS public.mp_composition_resolve(uuid,uuid,uuid,text,text,text);
-- Server-side resolution for one vehicle, channel and native device profile.
-- Every gate fails closed to the fallback and names the reason.
CREATE OR REPLACE FUNCTION public.mp_composition_resolve(p_tenant uuid,p_store uuid,p_stay uuid,p_channel text,p_device text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE fam text; v_code text; d public.mp_composition_device_profiles%ROWTYPE; c public.mp_approved_compositions%ROWTYPE;
 k public.mp_composition_camera_profiles%ROWTYPE; lim jsonb; rid uuid;
 fallback CONSTANT jsonb:=jsonb_build_object('status','fallback','fallback','original-photo-or-neutral','renditionId',NULL);
BEGIN
 IF p_tenant IS NULL OR p_store IS NULL OR p_stay IS NULL OR p_channel IS NULL OR p_device IS NULL THEN
  RETURN fallback||jsonb_build_object('reason','invalid-request','composition',NULL);
 END IF;
 SELECT f.family INTO fam FROM public.mp_image_family_channels f WHERE f.channel=p_channel;
 IF fam IS NULL THEN RETURN fallback||jsonb_build_object('reason','unknown-channel','composition',NULL); END IF;
 SELECT * INTO d FROM public.mp_composition_device_profiles WHERE id=p_device AND family=fam;
 IF NOT FOUND THEN RETURN fallback||jsonb_build_object('reason','device-profile-unsupported','composition',NULL); END IF;
 SELECT CASE fam WHEN 'cinematic' THEN x.marketpass_composition ELSE x.retail_composition END INTO v_code
 FROM public.mp_dealer_studio_settings x WHERE x.tenant_id=p_tenant AND x.store_id=p_store;
 IF v_code IS NULL THEN RETURN fallback||jsonb_build_object('reason','no-composition-selected','composition',NULL); END IF;
 SELECT * INTO c FROM public.mp_approved_compositions a WHERE a.code=v_code;
 IF NOT FOUND OR NOT c.enabled OR c.family<>fam THEN RETURN fallback||jsonb_build_object('reason','composition-disabled','composition',v_code); END IF;
 IF NOT (SELECT g.delivery FROM public.mp_media_platform_control g WHERE g.singleton) THEN
  RETURN fallback||jsonb_build_object('reason','delivery-closed','composition',v_code);
 END IF;
 lim:=public.mp_dealer_studio_limits(p_tenant,p_store);
 IF lim IS NULL OR NOT (lim->>'base')::boolean OR NOT (lim->'channels') ? p_channel
  OR NOT (CASE fam WHEN 'cinematic' THEN (lim#>>'{families,cinematic}')::boolean ELSE (lim#>>'{families,retailInventory}')::boolean END)
  OR NOT EXISTS(SELECT 1 FROM public.mp_dealer_studio_settings x WHERE x.tenant_id=p_tenant AND x.store_id=p_store AND p_channel=ANY(x.channels)
    AND CASE fam WHEN 'cinematic' THEN x.cinematic ELSE x.retail_inventory END) THEN
  RETURN fallback||jsonb_build_object('reason','not-authorized','composition',v_code);
 END IF;
 SELECT * INTO k FROM public.mp_composition_camera_profiles WHERE id=c.camera_profile;
 IF k.calibration<>'calibrated' THEN RETURN fallback||jsonb_build_object('reason','camera-uncalibrated','composition',v_code); END IF;
 -- Approval is read from the rendition's own current decision (sticky revocation
 -- included), never from a caller-supplied policy.
 SELECT r.id INTO rid FROM public.mp_composition_bindings b
  JOIN public.mp_media_renditions r ON r.id=b.rendition_id AND r.tenant_id=b.tenant_id AND r.object_sha=b.object_sha
  JOIN public.mp_media_objects o ON o.id=r.object_id AND o.tenant_id=r.tenant_id AND o.sha256=r.object_sha AND o.width=d.width AND o.height=d.height
  JOIN public.mp_inventory_stays s ON s.id=r.stay_id AND s.tenant_id=r.tenant_id AND s.store_id=r.store_id AND s.closed_at IS NULL
  CROSS JOIN LATERAL public.mp_artwork_approval_state(r.tenant_id,'rendition',r.id,r.object_sha) st
  WHERE b.tenant_id=p_tenant AND b.composition_code=c.code AND b.device_profile=d.id AND b.camera_profile=c.camera_profile
   AND r.store_id=p_store AND r.stay_id=p_stay AND r.channel=p_channel
   AND NOT public.mp_rendition_is_historical(r.id)
   AND st.state='approved' AND public.mp_rendition_approvals_current(r.tenant_id,r.id,st.policy_revision)
  ORDER BY b.bound_at DESC LIMIT 1;
 IF rid IS NULL THEN RETURN fallback||jsonb_build_object('reason','master-unavailable','composition',v_code); END IF;
 RETURN jsonb_build_object('status','available','composition',v_code,'deviceProfile',d.id,'cameraProfile',c.camera_profile,'renditionId',rid,'reason',NULL,'fallback',NULL);
END $$;

ALTER TABLE public.mp_composition_camera_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_approved_compositions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_composition_device_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_composition_admin_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_composition_bindings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_composition_camera_profiles,public.mp_approved_compositions,public.mp_composition_device_profiles,
 public.mp_composition_admin_audit,public.mp_composition_bindings FROM public,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.mp_composition_admin_audit_seq_seq FROM public,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION
 public.mp_approved_compositions_frozen(),
 public.mp_composition_camera_frozen(),
 public.mp_composition_catalog(),
 public.mp_rendition_is_historical(uuid),
 public.mp_dealer_studio_limits(uuid,uuid),
 public.mp_dealer_studio_document(uuid,uuid),
 public.mp_dealer_studio_default_document(),
 public.mp_dealer_image_studio_save(uuid,bigint,jsonb,text),
 public.mp_admin_compositions(),
 public.mp_admin_set_composition_enabled(text,bigint,boolean,text),
 public.mp_admin_set_camera_geometry(text,bigint,jsonb,text),
 public.mp_admin_bind_composition(uuid,uuid,text,text,text),
 public.mp_composition_resolve(uuid,uuid,uuid,text,text)
 FROM public,anon,authenticated,service_role;
-- Each checks the caller itself (Super Admin or dealer administrator).
GRANT EXECUTE ON FUNCTION
 public.mp_dealer_image_studio_save(uuid,bigint,jsonb,text),
 public.mp_admin_compositions(),
 public.mp_admin_set_composition_enabled(text,bigint,boolean,text),
 public.mp_admin_set_camera_geometry(text,bigint,jsonb,text),
 public.mp_admin_bind_composition(uuid,uuid,text,text,text)
 TO authenticated;
GRANT EXECUTE ON FUNCTION public.mp_composition_resolve(uuid,uuid,uuid,text,text) TO service_role;
DO $sbx$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON public.mp_composition_camera_profiles,public.mp_approved_compositions,public.mp_composition_device_profiles,public.mp_composition_admin_audit,public.mp_composition_bindings FROM sandbox_exec';
  EXECUTE 'REVOKE ALL ON SEQUENCE public.mp_composition_admin_audit_seq_seq FROM sandbox_exec';
 END IF;
END $sbx$;

COMMIT;
NOTIFY pgrst, 'reload schema';
