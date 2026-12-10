-- Producer side of the AutoFilm artwork reference exchange. Candidate; apply to a
-- disposable database only until release is approved. Replay-safe.
--
-- Adds: a persistent atomic nonce store, a distribution permission (placement
-- grant) with an append-only audit, a monotonic revision on the AutoFilm rooftop
-- mapping, and two service reads (authority, reference). No storage key, bucket,
-- URL or credential is ever returned. The hero-null publication gate is not
-- touched and nothing here enables publication or paid generation.
--
-- Super Admin wiring for the two grant command functions is a later step: they
-- are owner-only (no grants to any role) until it is authorized.
--
-- Fields with no truthful primary source in the schema (the reference read
-- returns zero rows rather than invent them): revisions.climate, via
-- mp_artwork_exchange_climate_revision(), which ships returning NULL. See
-- ARTWORK-EXCHANGE-RUNTIME.txt.
BEGIN;

DO $$ BEGIN
 IF to_regclass('public.mp_autofilm_rooftop_stores') IS NULL
  OR to_regclass('public.mp_media_platform_control') IS NULL
  OR to_regclass('public.mp_dealer_media_preferences') IS NULL
  OR to_regclass('public.mp_media_delivery_heads') IS NULL
  OR to_regclass('public.mp_appearance_evidence') IS NULL
  OR to_regprocedure('public.mp_private_rendition_lookup_candidate(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,text)') IS NULL THEN
  RAISE EXCEPTION 'requires the MarketPASS chain through 20261210118200';
 END IF;
END $$;

-- 1. Nonce store -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mp_artwork_exchange_nonces (
 issuer text NOT NULL,
 nonce uuid NOT NULL,
 expires_at timestamptz NOT NULL,
 claimed_at timestamptz DEFAULT clock_timestamp(),
 PRIMARY KEY(issuer,nonce)
);
CREATE INDEX IF NOT EXISTS mp_artwork_exchange_nonces_expiry ON public.mp_artwork_exchange_nonces(expires_at);

CREATE OR REPLACE FUNCTION public.mp_claim_artwork_exchange_nonce(p_issuer text,p_nonce uuid,p_expires_ms bigint)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_now_ms bigint;
BEGIN
 IF p_issuer IS NULL OR p_nonce IS NULL OR p_expires_ms IS NULL OR p_issuer<>'autofilm-server' THEN RETURN false; END IF;
 v_now_ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 IF p_expires_ms<=v_now_ms OR p_expires_ms>v_now_ms+60000 THEN RETURN false; END IF;
 INSERT INTO public.mp_artwork_exchange_nonces(issuer,nonce,expires_at)
 VALUES(p_issuer,p_nonce,to_timestamp(p_expires_ms::numeric/1000))
 ON CONFLICT(issuer,nonce) DO NOTHING;
 RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.mp_purge_artwork_exchange_nonces(p_limit integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_n integer;
BEGIN
 IF p_limit IS NULL OR p_limit<1 THEN RETURN 0; END IF;
 WITH doomed AS (
  SELECT n.issuer,n.nonce FROM public.mp_artwork_exchange_nonces n
  WHERE n.expires_at<clock_timestamp()-interval '5 minutes'
  ORDER BY n.expires_at LIMIT least(p_limit,100000) FOR UPDATE SKIP LOCKED)
 DELETE FROM public.mp_artwork_exchange_nonces t USING doomed d WHERE t.issuer=d.issuer AND t.nonce=d.nonce;
 GET DIAGNOSTICS v_n=ROW_COUNT;
 RETURN v_n;
END $$;

-- 2. Placement grants ------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mp_artwork_placement_grants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
 store_id uuid NOT NULL REFERENCES public.dealer_stores(id) ON DELETE RESTRICT,
 app text NOT NULL CHECK(app IN ('autolabels','autofilm')),
 channel text NOT NULL CHECK(channel IN ('marketpass','customer-room')),
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','revoked','retired')),
 expires_at timestamptz NOT NULL,
 reason text CHECK(reason IS NULL OR length(trim(reason)) BETWEEN 1 AND 256),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(app='autofilm' OR channel='marketpass')
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_artwork_placement_one_live
 ON public.mp_artwork_placement_grants(tenant_id,store_id,app,channel) WHERE status IN ('active','suspended');

CREATE TABLE IF NOT EXISTS public.mp_artwork_placement_grant_audit (
 seq bigserial PRIMARY KEY,
 grant_id uuid NOT NULL,
 op text NOT NULL CHECK(op IN ('insert','update')),
 revision bigint NOT NULL,
 tenant_id uuid NOT NULL, store_id uuid NOT NULL, app text NOT NULL, channel text NOT NULL,
 old_status text, new_status text NOT NULL,
 expires_at timestamptz NOT NULL, reason text,
 actor text NOT NULL DEFAULT session_user,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE OR REPLACE FUNCTION public.mp_artwork_placement_grant_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'mp_artwork_placement_grants: rows are never deleted' USING ERRCODE='restrict_violation'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.dealer_stores d WHERE d.id=NEW.store_id AND d.tenant_id=NEW.tenant_id) THEN
  RAISE EXCEPTION 'mp_artwork_placement_grants: store does not belong to the tenant' USING ERRCODE='check_violation';
 END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.revision<>1 OR NEW.status<>'active' THEN
   RAISE EXCEPTION 'mp_artwork_placement_grants: a new grant starts active at revision 1' USING ERRCODE='check_violation';
  END IF;
  NEW.created_at:=clock_timestamp();
 ELSE
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.store_id IS DISTINCT FROM OLD.store_id
   OR NEW.app IS DISTINCT FROM OLD.app OR NEW.channel IS DISTINCT FROM OLD.channel OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
   RAISE EXCEPTION 'mp_artwork_placement_grants: identity columns are immutable' USING ERRCODE='check_violation';
  END IF;
  IF OLD.status IN ('revoked','retired') THEN
   RAISE EXCEPTION 'mp_artwork_placement_grants: % is terminal; issue a new grant', OLD.status USING ERRCODE='check_violation';
  END IF;
  IF NEW.revision IS DISTINCT FROM OLD.revision+1 THEN
   RAISE EXCEPTION 'mp_artwork_placement_grants: revision must increase by exactly 1' USING ERRCODE='check_violation';
  END IF;
 END IF;
 NEW.updated_at:=clock_timestamp();
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.mp_artwork_placement_grant_audit_write() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO public.mp_artwork_placement_grant_audit(grant_id,op,revision,tenant_id,store_id,app,channel,old_status,new_status,expires_at,reason)
 VALUES(NEW.id,lower(TG_OP),NEW.revision,NEW.tenant_id,NEW.store_id,NEW.app,NEW.channel,
  CASE WHEN TG_OP='UPDATE' THEN OLD.status END,NEW.status,NEW.expires_at,NEW.reason);
 RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.mp_artwork_exchange_reject_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 RAISE EXCEPTION '%: append-only', TG_TABLE_NAME USING ERRCODE='restrict_violation';
END $$;

DROP TRIGGER IF EXISTS mp_artwork_placement_grant_guard ON public.mp_artwork_placement_grants;
CREATE TRIGGER mp_artwork_placement_grant_guard BEFORE INSERT OR UPDATE OR DELETE ON public.mp_artwork_placement_grants
 FOR EACH ROW EXECUTE FUNCTION public.mp_artwork_placement_grant_guard();
DROP TRIGGER IF EXISTS mp_artwork_placement_grant_no_truncate ON public.mp_artwork_placement_grants;
CREATE TRIGGER mp_artwork_placement_grant_no_truncate BEFORE TRUNCATE ON public.mp_artwork_placement_grants
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_artwork_exchange_reject_mutation();
DROP TRIGGER IF EXISTS mp_artwork_placement_grant_audit_write ON public.mp_artwork_placement_grants;
CREATE TRIGGER mp_artwork_placement_grant_audit_write AFTER INSERT OR UPDATE ON public.mp_artwork_placement_grants
 FOR EACH ROW EXECUTE FUNCTION public.mp_artwork_placement_grant_audit_write();
DROP TRIGGER IF EXISTS mp_artwork_placement_audit_immutable ON public.mp_artwork_placement_grant_audit;
CREATE TRIGGER mp_artwork_placement_audit_immutable BEFORE UPDATE OR DELETE ON public.mp_artwork_placement_grant_audit
 FOR EACH ROW EXECUTE FUNCTION public.mp_artwork_exchange_reject_mutation();
DROP TRIGGER IF EXISTS mp_artwork_placement_audit_no_truncate ON public.mp_artwork_placement_grant_audit;
CREATE TRIGGER mp_artwork_placement_audit_no_truncate BEFORE TRUNCATE ON public.mp_artwork_placement_grant_audit
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_artwork_exchange_reject_mutation();

CREATE OR REPLACE FUNCTION public.mp_issue_artwork_placement_grant(
 p_tenant uuid,p_store uuid,p_app text,p_channel text,p_expires timestamptz,p_reason text
) RETURNS uuid LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE v_id uuid;
BEGIN
 IF p_tenant IS NULL OR p_store IS NULL OR p_app IS NULL OR p_channel IS NULL OR p_expires IS NULL OR NOT isfinite(p_expires)
  OR p_expires<=clock_timestamp() OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 1 AND 256 THEN
  RAISE EXCEPTION 'mp_issue_artwork_placement_grant: invalid arguments' USING ERRCODE='invalid_parameter_value';
 END IF;
 INSERT INTO public.mp_artwork_placement_grants(tenant_id,store_id,app,channel,expires_at,reason)
 VALUES(p_tenant,p_store,p_app,p_channel,p_expires,p_reason) RETURNING id INTO v_id;
 RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.mp_set_artwork_placement_grant_status(
 p_grant uuid,p_expected_revision bigint,p_status text,p_reason text
) RETURNS bigint LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE v_rev bigint;
BEGIN
 IF p_grant IS NULL OR p_expected_revision IS NULL OR p_status IS NULL OR p_status NOT IN ('active','suspended','revoked','retired')
  OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 1 AND 256 THEN
  RAISE EXCEPTION 'mp_set_artwork_placement_grant_status: invalid arguments' USING ERRCODE='invalid_parameter_value';
 END IF;
 UPDATE public.mp_artwork_placement_grants g SET status=p_status,reason=p_reason,revision=g.revision+1
 WHERE g.id=p_grant AND g.revision=p_expected_revision RETURNING g.revision INTO v_rev;
 RETURN v_rev;
END $$;

-- 3. Mapping revision ------------------------------------------------------
ALTER TABLE public.mp_autofilm_rooftop_stores ADD COLUMN IF NOT EXISTS revision bigint NOT NULL DEFAULT 1;
CREATE OR REPLACE FUNCTION public.mp_autofilm_rooftop_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 NEW.revision:=OLD.revision+1;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_autofilm_rooftop_revision ON public.mp_autofilm_rooftop_stores;
CREATE TRIGGER mp_autofilm_rooftop_revision BEFORE UPDATE ON public.mp_autofilm_rooftop_stores
 FOR EACH ROW EXECUTE FUNCTION public.mp_autofilm_rooftop_revision();

-- 4. Authority read --------------------------------------------------------
-- STABLE so every table read below uses the snapshot of the calling statement.
-- expires_at is the earliest of the grant expiry and the 20-second boundary at or
-- below now+30s (so 10 to 30 seconds ahead). The producer and consumer compare
-- the value across the reads of one exchange; a moving now+30s would never match.
-- A read pair that straddles a boundary is refused and a retry succeeds.
CREATE OR REPLACE FUNCTION public.mp_artwork_exchange_authority(
 p_tenant uuid,p_store uuid,p_instance uuid,p_vin text,p_app text,p_channel text,p_profile text,p_grant uuid
) RETURNS TABLE(verified boolean,current boolean,entitled boolean,placement_authorized boolean,custody_verified boolean,
 in_stock boolean,grant_revision text,mapping_revision text,stay_id uuid,expires_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_now timestamptz:=clock_timestamp();
 v_cap timestamptz:=to_timestamp(floor(extract(epoch FROM clock_timestamp()+interval '30 seconds')/20)*20);
 v_wf boolean; v_ent integer; v_ent_ok integer; v_map integer; v_map_rev bigint;
 gr public.mp_artwork_placement_grants%ROWTYPE; v_have boolean;
 v_plat boolean; v_roof boolean; v_serve boolean; v_ctl integer; v_stays integer; v_stay uuid;
 v_entitled boolean; v_placement boolean; v_custody boolean; v_stock boolean; v_verified boolean;
BEGIN
 v_wf:=p_tenant IS NOT NULL AND p_store IS NOT NULL AND p_instance IS NOT NULL AND p_grant IS NOT NULL
  AND p_vin IS NOT NULL AND p_vin~'^[A-HJ-NPR-Z0-9]{17}$'
  AND p_app IN ('autolabels','autofilm') AND p_channel IN ('marketpass','customer-room')
  AND p_profile IN ('wide-16x9','compact-4x3','landscape-4x3','landscape-3x2','square-1x1','ultrawide-3440x1440')
  AND (p_app='autofilm' OR p_channel='marketpass');
 IF NOT v_wf THEN
  RETURN QUERY SELECT false,false,false,false,false,false,NULL::text,NULL::text,NULL::uuid,v_cap;
  RETURN;
 END IF;

 SELECT count(*),count(*) FILTER (WHERE e.status='active' AND (e.expires_at IS NULL OR e.expires_at>v_now))
  INTO v_ent,v_ent_ok FROM public.app_entitlements e WHERE e.tenant_id=p_tenant AND e.app_slug=p_app;
 SELECT count(*),max(m.revision) INTO v_map,v_map_rev FROM public.mp_autofilm_rooftop_stores m
  WHERE m.tenant_id=p_tenant AND m.store_id=p_store AND m.enabled;
 v_entitled:=v_ent=1 AND v_ent_ok=1 AND (p_app='autolabels' OR v_map=1);

 SELECT * INTO gr FROM public.mp_artwork_placement_grants g WHERE g.id=p_grant;
 v_have:=FOUND AND gr.tenant_id=p_tenant AND gr.store_id=p_store AND gr.app=p_app AND gr.channel=p_channel;
 SELECT c.enabled AND c.delivery INTO v_plat FROM public.mp_media_platform_control c WHERE c.singleton;
 SELECT r.enabled AND CASE p_channel WHEN 'marketpass' THEN r.marketpass WHEN 'customer-room' THEN r.customer_room ELSE false END
  INTO v_roof FROM public.mp_media_rooftop_control r WHERE r.tenant_id=p_tenant AND r.store_id=p_store;
 SELECT NOT s.serving_paused,1 INTO v_serve,v_ctl FROM public.mp_snapshot_controls s WHERE s.id;
 v_placement:=v_have AND gr.status='active' AND gr.expires_at>v_now AND coalesce(v_plat,false) AND coalesce(v_roof,false) AND coalesce(v_serve,false);

 SELECT count(*) INTO v_stays FROM public.mp_inventory_stays s
  WHERE s.tenant_id=p_tenant AND s.store_id=p_store AND s.vin=p_vin AND s.closed_at IS NULL;
 SELECT s.id INTO v_stay FROM public.mp_inventory_stays s
  WHERE s.tenant_id=p_tenant AND s.store_id=p_store AND s.vin=p_vin AND s.closed_at IS NULL AND s.instance_id=p_instance;
 v_custody:=v_stays=1 AND v_stay IS NOT NULL AND EXISTS(SELECT 1 FROM public.vehicle_instances vi
  WHERE vi.id=p_instance AND vi.tenant_id=p_tenant AND vi.vin=p_vin AND vi.status='active');
 v_stock:=EXISTS(SELECT 1 FROM public.mp_inventory_stays s
  JOIN public.store_inventory i ON i.id=s.inventory_id AND i.store_id=s.store_id AND i.vin=s.vin
  JOIN public.vehicle_instances vi ON vi.id=s.instance_id AND vi.tenant_id=s.tenant_id AND vi.vin=s.vin
  WHERE s.tenant_id=p_tenant AND s.store_id=p_store AND s.vin=p_vin AND s.instance_id=p_instance AND s.closed_at IS NULL
  AND i.presence='present' AND vi.status='active' AND vi.custody_state='in_stock');

 v_verified:=v_ent<=1 AND v_map<=1 AND v_stays<=1 AND v_plat IS NOT NULL AND v_ctl IS NOT NULL;
 RETURN QUERY SELECT v_verified,
  v_verified AND v_entitled AND v_placement AND v_custody AND v_stock,
  v_entitled,v_placement,v_custody,v_stock,
  CASE WHEN v_have THEN gr.revision::text END,
  CASE WHEN p_app='autolabels' THEN 'not-applicable' WHEN v_map=1 THEN v_map_rev::text END,
  v_stay,
  CASE WHEN v_have THEN least(gr.expires_at,v_cap) ELSE v_cap END;
END $$;

-- 5. Unsourced inputs ------------------------------------------------------
-- The schema stores no climate revision for a stay (GEOGRAPHIC-SEASONAL-INTELLIGENCE
-- says it must be added to the composition and invalidation contract; it has not
-- been). Until a primary record exists this returns NULL and the reference read
-- below returns no row. Owner-only; replace the body, never return a literal.
CREATE OR REPLACE FUNCTION public.mp_artwork_exchange_climate_revision(p_tenant uuid,p_store uuid,p_stay uuid)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$ SELECT NULL::text $$;

-- 6. Reference read --------------------------------------------------------
-- One statement, so every table below is read from one snapshot. The pins are
-- derived from the primary records and passed to the fenced lookup, which
-- re-verifies them. raw_* come from the lookup; expected_* come from the tables.
-- jit is off for this function: the set-returning fences are estimated at 1000
-- rows each, the planner then prices the join at billions, and JIT compilation
-- alone cost 1.5 seconds for a one-row answer.
CREATE OR REPLACE FUNCTION public.mp_artwork_exchange_reference(
 p_tenant uuid,p_store uuid,p_instance uuid,p_vin text,p_app text,p_channel text,p_profile text,p_grant uuid
) RETURNS TABLE(
 authority_verified boolean,authority_current boolean,authority_entitled boolean,authority_placement_authorized boolean,
 authority_custody_verified boolean,authority_in_stock boolean,authority_grant_revision text,authority_mapping_revision text,
 authority_expires_at timestamptz,
 raw_tenant_id uuid,raw_store_id uuid,raw_instance_id uuid,raw_vin text,raw_condition text,
 raw_platform text,raw_rooftop text,raw_preferences text,raw_snapshot text,raw_head text,raw_custody_seq text,
 raw_source text,raw_publication text,raw_media text,raw_policy text,raw_climate text,raw_sign text,
 raw_artwork_id uuid,raw_composition_sha text,raw_source_kind text,raw_appearance_sha text,raw_configuration_sha text,
 raw_source_sha text,raw_background_sha text,
 raw_version_id uuid,raw_object_sha text,raw_mime text,raw_byte_count bigint,raw_width integer,raw_height integer,
 raw_profile text,raw_expires_at timestamptz,
 expected_tenant_id uuid,expected_store_id uuid,expected_instance_id uuid,expected_vin text,expected_condition text,
 expected_platform text,expected_rooftop text,expected_preferences text,expected_snapshot text,expected_head text,expected_custody_seq text,
 expected_source text,expected_publication text,expected_media text,expected_policy text,expected_climate text,expected_sign text,
 expected_artwork_id uuid,expected_composition_sha text,expected_source_kind text,expected_appearance_sha text,expected_configuration_sha text,
 expected_source_sha text,expected_background_sha text,
 expected_version_id uuid,expected_object_sha text,expected_mime text,expected_byte_count bigint,expected_width integer,expected_height integer,
 expected_profile text,expected_expires_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET jit=off AS $$
 WITH a AS MATERIALIZED (
  SELECT * FROM public.mp_artwork_exchange_authority(p_tenant,p_store,p_instance,p_vin,p_app,p_channel,p_profile,p_grant)),
 base AS (
  SELECT a.verified AS a_verified,a.current AS a_current,a.entitled AS a_entitled,a.placement_authorized AS a_placement,
   a.custody_verified AS a_custody,a.in_stock AS a_stock,a.grant_revision AS a_grant,a.mapping_revision AS a_mapping,a.expires_at AS a_expires,
   s.id AS stay_id,s.tenant_id,s.store_id,s.instance_id,s.vin,inv.condition,
   q.revision AS snap_rev,q.source_revision,q.publication_revision,q.media_revision,
   public.mp_custody_seq(s.instance_id) AS custody_seq,h.revision AS head_rev,h.version_id,v.policy_revision,
   r.id AS rendition_id,r.sign_revision,r.identity_sha AS composition_sha,r.profile AS rprofile,
   m.source_kind,m.source_sha,m.exact_configuration_sha,bg.object_sha AS background_sha,
   o.sha256 AS object_sha,o.mime_type,o.byte_count,o.width,o.height,
   g.revision AS plat_rev,rc.revision AS roof_rev,pr.revision AS pref_rev,
   'mpc1:'||g.revision::text||':'||rc.revision::text||':'||pr.revision::text AS settings,
   public.mp_artwork_exchange_climate_revision(s.tenant_id,s.store_id,s.id) AS climate,
   CASE WHEN m.source_kind IN ('factory','representative') THEN
    (SELECT CASE WHEN count(DISTINCT e.appearance_sha)=1 THEN min(e.appearance_sha) END FROM public.mp_appearance_evidence e
     WHERE e.tenant_id=s.tenant_id AND e.stay_id=s.id AND e.source_revision=q.source_revision
     AND e.appearance_kind='exterior' AND e.full_configuration_sha=m.exact_configuration_sha) END AS appearance
  FROM a
  JOIN public.mp_inventory_stays s ON s.tenant_id=p_tenant AND s.store_id=p_store AND s.vin=p_vin AND s.instance_id=p_instance AND s.closed_at IS NULL
  JOIN public.store_inventory inv ON inv.id=s.inventory_id AND inv.store_id=s.store_id AND inv.vin=s.vin
  JOIN public.mp_snapshot_state q ON q.stay_id=s.id AND q.tenant_id=s.tenant_id AND q.store_id=s.store_id AND q.vin=s.vin
  JOIN public.mp_media_delivery_heads h ON h.tenant_id=s.tenant_id AND h.store_id=s.store_id AND h.stay_id=s.id AND h.vin=s.vin
   AND h.channel=p_channel AND h.profile=p_profile
  JOIN public.mp_media_delivery_versions v ON v.id=h.version_id AND v.revision=h.revision AND v.action IN ('assign','rollback')
  JOIN public.mp_media_renditions r ON r.id=v.rendition_id AND r.tenant_id=s.tenant_id
  JOIN public.mp_media_objects o ON o.id=r.object_id AND o.tenant_id=r.tenant_id AND o.sha256=r.object_sha
  JOIN public.mp_vehicle_masters m ON m.id=r.master_id AND m.tenant_id=r.tenant_id AND m.object_sha=r.master_sha
  JOIN public.mp_background_masters bg ON bg.id=r.background_id AND bg.tenant_id=r.tenant_id AND bg.object_sha=r.background_sha
  JOIN public.mp_media_platform_control g ON g.singleton
  JOIN public.mp_media_rooftop_control rc ON rc.tenant_id=s.tenant_id AND rc.store_id=s.store_id
  JOIN public.mp_dealer_media_preferences pr ON pr.tenant_id=s.tenant_id AND pr.store_id=s.store_id
  WHERE a.current AND p_app='autofilm'),
 l AS (
  SELECT x.* FROM base b CROSS JOIN LATERAL public.mp_private_rendition_lookup_candidate(
   b.tenant_id,b.store_id,b.stay_id,p_channel,p_profile,b.policy_revision,b.settings,b.version_id,
   b.source_kind,b.exact_configuration_sha,b.source_sha,b.background_sha) x),
 one AS (SELECT l.* FROM l WHERE (SELECT count(*) FROM l)=1 AND (SELECT count(*) FROM base)=1)
 SELECT b.a_verified,b.a_current,b.a_entitled,b.a_placement,b.a_custody,b.a_stock,b.a_grant,b.a_mapping,b.a_expires,
  o.tenant_id,o.store_id,s2.instance_id,dv.vin,c.condition,
  CASE WHEN o.settings_revision~'^mpc1:[0-9]+:[0-9]+:[0-9]+$' THEN split_part(o.settings_revision,':',2) END,
  CASE WHEN o.settings_revision~'^mpc1:[0-9]+:[0-9]+:[0-9]+$' THEN split_part(o.settings_revision,':',3) END,
  CASE WHEN o.settings_revision~'^mpc1:[0-9]+:[0-9]+:[0-9]+$' THEN split_part(o.settings_revision,':',4) END,
  o.snapshot_revision::text,o.head_revision::text,o.custody_seq::text,
  o.source_revision,o.publication_revision,o.media_revision,o.policy_revision,
  public.mp_artwork_exchange_climate_revision(o.tenant_id,o.store_id,o.stay_id),rr.sign_revision,
  o.rendition_id,rr.identity_sha,b.source_kind,
  CASE WHEN b.source_kind IN ('factory','representative') THEN
   (SELECT CASE WHEN count(DISTINCT e.appearance_sha)=1 THEN min(e.appearance_sha) END FROM public.mp_appearance_evidence e
    WHERE e.tenant_id=o.tenant_id AND e.stay_id=o.stay_id AND e.source_revision=o.source_revision
    AND e.appearance_kind='exterior' AND e.full_configuration_sha=mm.exact_configuration_sha) END,
  CASE WHEN b.source_kind IN ('factory','representative') THEN mm.exact_configuration_sha END,
  mm.source_sha,bb.object_sha,
  o.version_id,o.object_sha,o.mime_type,o.byte_count,o.width,o.height,o.profile,o.eligible_until,
  b.tenant_id,b.store_id,b.instance_id,b.vin,b.condition,
  b.plat_rev::text,b.roof_rev::text,b.pref_rev::text,b.snap_rev::text,b.head_rev::text,b.custody_seq::text,
  b.source_revision,b.publication_revision,b.media_revision,b.policy_revision,b.climate,b.sign_revision,
  b.rendition_id,b.composition_sha,b.source_kind,b.appearance,
  CASE WHEN b.source_kind IN ('factory','representative') THEN b.exact_configuration_sha END,
  b.source_sha,b.background_sha,
  b.version_id,b.object_sha,b.mime_type,b.byte_count,b.width,b.height,b.rprofile,b.a_expires
 FROM one o
 JOIN base b ON b.stay_id=o.stay_id
 JOIN public.mp_inventory_stays s2 ON s2.id=o.stay_id
 JOIN public.mp_media_delivery_versions dv ON dv.id=o.version_id
 JOIN public.mp_media_renditions rr ON rr.id=o.rendition_id
 JOIN public.mp_vehicle_masters mm ON mm.id=rr.master_id
 JOIN public.mp_background_masters bb ON bb.id=rr.background_id
 CROSS JOIN LATERAL public.mp_media_control_context_candidate(o.tenant_id,o.store_id,o.stay_id,p_channel) c
 WHERE public.mp_artwork_exchange_climate_revision(o.tenant_id,o.store_id,o.stay_id) IS NOT NULL AND b.climate IS NOT NULL
 AND (b.source_kind='actual-enhanced' OR b.appearance IS NOT NULL)
$$;

-- 7. Privileges ------------------------------------------------------------
ALTER TABLE public.mp_artwork_exchange_nonces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_artwork_placement_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_artwork_placement_grant_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_artwork_exchange_nonces,public.mp_artwork_placement_grants,public.mp_artwork_placement_grant_audit
 FROM public,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.mp_artwork_placement_grant_audit_seq_seq FROM public,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION
 public.mp_claim_artwork_exchange_nonce(text,uuid,bigint),
 public.mp_purge_artwork_exchange_nonces(integer),
 public.mp_artwork_placement_grant_guard(),
 public.mp_artwork_placement_grant_audit_write(),
 public.mp_artwork_exchange_reject_mutation(),
 public.mp_issue_artwork_placement_grant(uuid,uuid,text,text,timestamptz,text),
 public.mp_set_artwork_placement_grant_status(uuid,bigint,text,text),
 public.mp_autofilm_rooftop_revision(),
 public.mp_artwork_exchange_authority(uuid,uuid,uuid,text,text,text,text,uuid),
 public.mp_artwork_exchange_climate_revision(uuid,uuid,uuid),
 public.mp_artwork_exchange_reference(uuid,uuid,uuid,text,text,text,text,uuid)
 FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION
 public.mp_claim_artwork_exchange_nonce(text,uuid,bigint),
 public.mp_purge_artwork_exchange_nonces(integer),
 public.mp_artwork_exchange_authority(uuid,uuid,uuid,text,text,text,text,uuid),
 public.mp_artwork_exchange_reference(uuid,uuid,uuid,text,text,text,text,uuid)
 TO service_role;
DO $sbx$ DECLARE t text; BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  FOREACH t IN ARRAY ARRAY['mp_artwork_exchange_nonces','mp_artwork_placement_grants','mp_artwork_placement_grant_audit'] LOOP
   EXECUTE format('REVOKE ALL ON public.%I FROM sandbox_exec',t);
  END LOOP;
  EXECUTE 'REVOKE ALL ON SEQUENCE public.mp_artwork_placement_grant_audit_seq_seq FROM sandbox_exec';
  EXECUTE 'REVOKE ALL ON FUNCTION public.mp_claim_artwork_exchange_nonce(text,uuid,bigint),public.mp_purge_artwork_exchange_nonces(integer),
   public.mp_artwork_placement_grant_guard(),public.mp_artwork_placement_grant_audit_write(),public.mp_artwork_exchange_reject_mutation(),
   public.mp_issue_artwork_placement_grant(uuid,uuid,text,text,timestamptz,text),public.mp_set_artwork_placement_grant_status(uuid,bigint,text,text),
   public.mp_autofilm_rooftop_revision(),public.mp_artwork_exchange_authority(uuid,uuid,uuid,text,text,text,text,uuid),
   public.mp_artwork_exchange_climate_revision(uuid,uuid,uuid),public.mp_artwork_exchange_reference(uuid,uuid,uuid,text,text,text,text,uuid)
   FROM sandbox_exec';
 END IF;
END $sbx$;
-- Closed: no route, no publication, no paid generation, no storage key or URL.
-- Entitlement is per tenant (app_entitlements has no store column), so it cannot
-- distinguish rooftops of one dealer group; the placement grant and mapping do.
COMMIT;
