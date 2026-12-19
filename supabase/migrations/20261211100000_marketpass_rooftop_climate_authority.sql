-- Authoritative rooftop climate record. Candidate; disposable databases only until
-- release is approved. Replay-safe.
--
-- One verified record per rooftop (dealer store): verified location, IANA
-- timezone, an approved regional classification from a fixed list, evidence
-- source, verifier and time, a signage revision and a record revision. Only a
-- Super Admin writes it, through one audited SECURITY DEFINER transaction with
-- expected-revision concurrency. Every write is audited by trigger, so an owner
-- repair is audited too. No rooftop evidence is seeded here.
--
-- Season is derived on the server from the record's timezone, the date and the
-- region. The snow-free regions never resolve to winter. Unknown, invalid or
-- missing input resolves to 'neutral'. A rooftop without a record has no climate
-- revision at all: mp_artwork_exchange_climate_revision stays NULL (fail closed).
BEGIN;

DO $$ BEGIN
 IF to_regclass('public.dealer_stores') IS NULL OR to_regclass('public.mp_inventory_stays') IS NULL
  OR to_regprocedure('public.mp_invalidate_stays(uuid[],text,boolean)') IS NULL
  OR to_regprocedure('public.mp_artwork_exchange_climate_revision(uuid,uuid,uuid)') IS NULL
  OR to_regprocedure('public.has_role(uuid,public.app_role)') IS NULL THEN
  RAISE EXCEPTION 'requires the MarketPASS chain through 20261210119000 and public.has_role';
 END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.mp_rooftop_climate (
 store_id uuid PRIMARY KEY REFERENCES public.dealer_stores(id) ON DELETE RESTRICT,
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
 latitude numeric(9,6) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
 longitude numeric(9,6) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
 state_code text NOT NULL CHECK (state_code ~ '^[A-Z]{2}$'),
 country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
 timezone text NOT NULL CHECK (timezone ~ '^[A-Za-z]+(/[A-Za-z0-9_+-]+)+$' AND length(timezone)<=64),
 region text NOT NULL CHECK (region IN ('northeast','southeast','florida-subtropical','midwest','great-plains','mountain',
  'southwest-desert','pacific-northwest','california-coastal','unknown')),
 evidence_source text NOT NULL CHECK (length(btrim(evidence_source)) BETWEEN 3 AND 256),
 verified_by uuid NOT NULL,
 verified_at timestamptz NOT NULL,
 signage_revision bigint NOT NULL CHECK (signage_revision>=1),
 revision bigint NOT NULL CHECK (revision>=1),
 CHECK (region='unknown' OR country_code='US')
);
CREATE INDEX IF NOT EXISTS mp_rooftop_climate_tenant ON public.mp_rooftop_climate (tenant_id);

CREATE TABLE IF NOT EXISTS public.mp_rooftop_climate_audit (
 seq bigserial PRIMARY KEY,
 store_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 revision bigint NOT NULL,
 actor_id uuid,
 reason text NOT NULL,
 before_state jsonb,
 after_state jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Season from region, timezone and an instant. Meteorological seasons in the
-- rooftop's local date; 'winter' (a snow treatment) only for the four snow
-- regions; everything unknown or invalid is 'neutral'.
CREATE OR REPLACE FUNCTION public.mp_climate_season(p_region text,p_timezone text,p_at timestamptz)
RETURNS text LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE m integer;
BEGIN
 IF p_region IS NULL OR p_timezone IS NULL OR p_at IS NULL OR NOT isfinite(p_at) OR p_region='unknown'
  OR p_region NOT IN ('northeast','southeast','florida-subtropical','midwest','great-plains','mountain',
   'southwest-desert','pacific-northwest','california-coastal') THEN
  RETURN 'neutral';
 END IF;
 BEGIN
  m:=extract(month FROM (p_at AT TIME ZONE p_timezone))::integer;
 EXCEPTION WHEN others THEN RETURN 'neutral';
 END;
 RETURN CASE
  WHEN m IN (3,4,5) THEN 'spring'
  WHEN m IN (6,7,8) THEN 'summer'
  WHEN m IN (9,10,11) THEN 'fall'
  WHEN m IN (12,1,2) AND p_region IN ('northeast','midwest','great-plains','mountain') THEN 'winter'
  ELSE 'neutral' END;
END $$;

-- The climate revision of a rooftop at an instant, or NULL without a record.
-- It moves with the record revision, the signage revision, the region and the
-- derived season.
CREATE OR REPLACE FUNCTION public.mp_rooftop_climate_revision(p_tenant uuid,p_store uuid,p_at timestamptz)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT 'mpcl1:'||c.revision::text||':'||c.signage_revision::text||':'||c.region||':'||public.mp_climate_season(c.region,c.timezone,p_at)
 FROM public.mp_rooftop_climate c
 JOIN public.dealer_stores d ON d.id=c.store_id AND d.tenant_id=c.tenant_id
 WHERE c.tenant_id=p_tenant AND c.store_id=p_store AND p_at IS NOT NULL
$$;

-- Wired to the real record. NULL (fail closed) when the rooftop has no verified
-- record or the stay is not an open stay of that rooftop.
CREATE OR REPLACE FUNCTION public.mp_artwork_exchange_climate_revision(p_tenant uuid,p_store uuid,p_stay uuid)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT public.mp_rooftop_climate_revision(p_tenant,p_store,statement_timestamp())
 WHERE EXISTS(SELECT 1 FROM public.mp_inventory_stays s
  WHERE s.id=p_stay AND s.tenant_id=p_tenant AND s.store_id=p_store AND s.closed_at IS NULL)
$$;

-- Regional selection: a background season is permitted for a rooftop only when a
-- record exists and the season is 'master' or equals the derived season. A
-- 'neutral' rooftop therefore takes only master (snow-free) backgrounds.
CREATE OR REPLACE FUNCTION public.mp_rooftop_background_season_permitted(p_tenant uuid,p_store uuid,p_season text,p_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((SELECT p_season='master' OR p_season=public.mp_climate_season(c.region,c.timezone,p_at)
  FROM public.mp_rooftop_climate c JOIN public.dealer_stores d ON d.id=c.store_id AND d.tenant_id=c.tenant_id
  WHERE c.tenant_id=p_tenant AND c.store_id=p_store),false)
$$;

-- Guards: identity immutable, revision rises by exactly one, no delete.
CREATE OR REPLACE FUNCTION public.mp_rooftop_climate_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'mp_rooftop_climate rows are never deleted' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.dealer_stores d WHERE d.id=NEW.store_id AND d.tenant_id=NEW.tenant_id) THEN
  RAISE EXCEPTION 'mp_rooftop_climate: store does not belong to the tenant' USING ERRCODE='23514';
 END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.revision<>1 THEN RAISE EXCEPTION 'mp_rooftop_climate: first revision is 1' USING ERRCODE='23514'; END IF;
 ELSE
  IF NEW.store_id<>OLD.store_id OR NEW.tenant_id<>OLD.tenant_id THEN RAISE EXCEPTION 'mp_rooftop_climate: identity is immutable' USING ERRCODE='42501'; END IF;
  IF NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'mp_rooftop_climate: revision must rise by one' USING ERRCODE='23514'; END IF;
  IF NEW.signage_revision<OLD.signage_revision THEN RAISE EXCEPTION 'mp_rooftop_climate: signage revision cannot fall' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_rooftop_climate_guard ON public.mp_rooftop_climate;
CREATE TRIGGER mp_rooftop_climate_guard BEFORE INSERT OR UPDATE OR DELETE ON public.mp_rooftop_climate
 FOR EACH ROW EXECUTE FUNCTION public.mp_rooftop_climate_guard();

CREATE OR REPLACE FUNCTION public.mp_rooftop_climate_reject_truncate() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION '% is append-only or never truncated',TG_TABLE_NAME USING ERRCODE='42501'; END $$;
DROP TRIGGER IF EXISTS mp_rooftop_climate_no_truncate ON public.mp_rooftop_climate;
CREATE TRIGGER mp_rooftop_climate_no_truncate BEFORE TRUNCATE ON public.mp_rooftop_climate
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_rooftop_climate_reject_truncate();
DROP TRIGGER IF EXISTS mp_rooftop_climate_audit_append_only ON public.mp_rooftop_climate_audit;
CREATE TRIGGER mp_rooftop_climate_audit_append_only BEFORE UPDATE OR DELETE ON public.mp_rooftop_climate_audit
 FOR EACH ROW EXECUTE FUNCTION public.mp_rooftop_climate_reject_truncate();
DROP TRIGGER IF EXISTS mp_rooftop_climate_audit_no_truncate ON public.mp_rooftop_climate_audit;
CREATE TRIGGER mp_rooftop_climate_audit_no_truncate BEFORE TRUNCATE ON public.mp_rooftop_climate_audit
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_rooftop_climate_reject_truncate();

-- Every write is audited, and a change to the classification, signage,
-- timezone or country unpoints the rooftop's current snapshots in the same
-- transaction (the 20261210116000 invalidation pattern).
CREATE OR REPLACE FUNCTION public.mp_rooftop_climate_after_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_reason text:=nullif(current_setting('mp.rooftop_climate_reason',true),'');
BEGIN
 INSERT INTO public.mp_rooftop_climate_audit(store_id,tenant_id,revision,actor_id,reason,before_state,after_state)
 VALUES(NEW.store_id,NEW.tenant_id,NEW.revision,(SELECT auth.uid()),coalesce(v_reason,'direct owner write'),
  CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD) END,to_jsonb(NEW));
 IF TG_OP='INSERT' OR NEW.region IS DISTINCT FROM OLD.region OR NEW.signage_revision IS DISTINCT FROM OLD.signage_revision
  OR NEW.timezone IS DISTINCT FROM OLD.timezone OR NEW.country_code IS DISTINCT FROM OLD.country_code THEN
  PERFORM public.mp_invalidate_stays(
   ARRAY(SELECT s.id FROM public.mp_inventory_stays s WHERE s.tenant_id=NEW.tenant_id AND s.store_id=NEW.store_id AND s.closed_at IS NULL),
   'climate',true);
 END IF;
 RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS mp_rooftop_climate_after_write ON public.mp_rooftop_climate;
CREATE TRIGGER mp_rooftop_climate_after_write AFTER INSERT OR UPDATE ON public.mp_rooftop_climate
 FOR EACH ROW EXECUTE FUNCTION public.mp_rooftop_climate_after_write();

-- The only write path for application callers. Super Admin only (the platform
-- check used by 20261210116800). p_expected is 0 to create, else the current
-- revision; anything else is refused as stale.
CREATE OR REPLACE FUNCTION public.mp_set_rooftop_climate(
 p_tenant uuid,p_store uuid,p_expected bigint,p_latitude numeric,p_longitude numeric,p_state text,p_country text,
 p_timezone text,p_region text,p_evidence_source text,p_signage_revision bigint,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid()); old_row public.mp_rooftop_climate%ROWTYPE; new_row public.mp_rooftop_climate%ROWTYPE;
BEGIN
 IF v_actor IS NULL OR public.has_role(v_actor,'admin'::public.app_role) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'not authorized' USING ERRCODE='42501';
 END IF;
 IF p_tenant IS NULL OR p_store IS NULL OR p_expected IS NULL OR p_expected<0 OR p_signage_revision IS NULL OR p_signage_revision<1
  OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 256 THEN
  RAISE EXCEPTION 'invalid scope, revision or reason' USING ERRCODE='22023';
 END IF;
 IF p_latitude IS NULL OR p_longitude IS NULL OR p_latitude NOT BETWEEN -90 AND 90 OR p_longitude NOT BETWEEN -180 AND 180
  OR p_state IS NULL OR p_state!~'^[A-Z]{2}$' OR p_country IS NULL OR p_country!~'^[A-Z]{2}$'
  OR p_region IS NULL OR p_region NOT IN ('northeast','southeast','florida-subtropical','midwest','great-plains','mountain',
   'southwest-desert','pacific-northwest','california-coastal','unknown')
  OR (p_region<>'unknown' AND p_country<>'US')
  OR p_evidence_source IS NULL OR length(btrim(p_evidence_source)) NOT BETWEEN 3 AND 256 THEN
  RAISE EXCEPTION 'invalid climate evidence' USING ERRCODE='22023';
 END IF;
 IF p_timezone IS NULL OR p_timezone!~'^[A-Za-z]+(/[A-Za-z0-9_+-]+)+$' OR length(p_timezone)>64 OR p_timezone ~ '^(Etc|SystemV)/'
  OR NOT EXISTS(SELECT 1 FROM pg_timezone_names z WHERE z.name=p_timezone) THEN
  RAISE EXCEPTION 'invalid IANA timezone' USING ERRCODE='22023';
 END IF;
 PERFORM 1 FROM public.dealer_stores d WHERE d.id=p_store AND d.tenant_id=p_tenant FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid rooftop scope' USING ERRCODE='22023'; END IF;
 PERFORM set_config('mp.rooftop_climate_reason',btrim(p_reason),true);
 SELECT * INTO old_row FROM public.mp_rooftop_climate c WHERE c.store_id=p_store FOR UPDATE;
 IF NOT FOUND THEN
  IF p_expected<>0 THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
  INSERT INTO public.mp_rooftop_climate(store_id,tenant_id,latitude,longitude,state_code,country_code,timezone,region,
   evidence_source,verified_by,verified_at,signage_revision,revision)
  VALUES(p_store,p_tenant,p_latitude,p_longitude,p_state,p_country,p_timezone,p_region,btrim(p_evidence_source),v_actor,
   clock_timestamp(),p_signage_revision,1) RETURNING * INTO new_row;
 ELSE
  IF old_row.tenant_id<>p_tenant OR old_row.revision<>p_expected THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
  IF p_signage_revision<old_row.signage_revision THEN RAISE EXCEPTION 'signage revision cannot fall' USING ERRCODE='22023'; END IF;
  UPDATE public.mp_rooftop_climate SET latitude=p_latitude,longitude=p_longitude,state_code=p_state,country_code=p_country,
   timezone=p_timezone,region=p_region,evidence_source=btrim(p_evidence_source),verified_by=v_actor,verified_at=clock_timestamp(),
   signage_revision=p_signage_revision,revision=old_row.revision+1
  WHERE store_id=p_store RETURNING * INTO new_row;
 END IF;
 PERFORM set_config('mp.rooftop_climate_reason','',true);
 RETURN jsonb_build_object('revision',new_row.revision::text,'region',new_row.region,
  'season',public.mp_climate_season(new_row.region,new_row.timezone,statement_timestamp()));
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001';
END $$;

-- Read-only projection for the Super Admin rooftop table: every rooftop, with
-- its record or NULLs. A rooftop without a record is 'unverified' and has no
-- season (absent is not neutral evidence).
CREATE OR REPLACE FUNCTION public.mp_admin_rooftop_climate(p_tenant uuid DEFAULT NULL,p_store uuid DEFAULT NULL)
RETURNS TABLE(tenant_id uuid,store_id uuid,store_name text,climate_status text,latitude numeric,longitude numeric,
 state_code text,country_code text,timezone text,region text,evidence_source text,verified_by uuid,verified_at timestamptz,
 signage_revision text,revision text,current_season text,climate_revision text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid());
BEGIN
 IF v_actor IS NULL OR public.has_role(v_actor,'admin'::public.app_role) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'not authorized' USING ERRCODE='42501';
 END IF;
 RETURN QUERY
 SELECT d.tenant_id,d.id,d.display_name,CASE WHEN c.store_id IS NULL THEN 'unverified' ELSE 'verified' END,
  c.latitude,c.longitude,c.state_code,c.country_code,c.timezone,c.region,c.evidence_source,c.verified_by,c.verified_at,
  c.signage_revision::text,c.revision::text,
  CASE WHEN c.store_id IS NOT NULL THEN public.mp_climate_season(c.region,c.timezone,statement_timestamp()) END,
  public.mp_rooftop_climate_revision(d.tenant_id,d.id,statement_timestamp())
 FROM public.dealer_stores d
 LEFT JOIN public.mp_rooftop_climate c ON c.store_id=d.id AND c.tenant_id=d.tenant_id
 WHERE (p_tenant IS NULL OR d.tenant_id=p_tenant) AND (p_store IS NULL OR d.id=p_store)
 ORDER BY d.tenant_id,d.display_name,d.id;
END $$;

-- Read-only projection for the dealer studio: the rooftop's current season for a
-- member of its tenant (or a Super Admin). No record: season 'neutral',
-- verified false, no climate revision.
CREATE OR REPLACE FUNCTION public.mp_dealer_current_season(p_tenant uuid,p_store uuid)
RETURNS TABLE(tenant_id uuid,store_id uuid,verified boolean,region text,timezone text,local_date date,season text,
 next_season text,next_season_starts date,climate_revision text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid()); c public.mp_rooftop_climate%ROWTYPE; v_have boolean; v_local date; v_next date; v_season text;
BEGIN
 IF v_actor IS NULL OR p_tenant IS NULL OR p_store IS NULL THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 IF public.has_role(v_actor,'admin'::public.app_role) IS DISTINCT FROM true
  AND NOT EXISTS(SELECT 1 FROM public.tenant_members m WHERE m.tenant_id=p_tenant AND m.user_id=v_actor) THEN
  RAISE EXCEPTION 'not authorized' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.dealer_stores d WHERE d.id=p_store AND d.tenant_id=p_tenant) THEN RETURN; END IF;
 SELECT * INTO c FROM public.mp_rooftop_climate x WHERE x.store_id=p_store AND x.tenant_id=p_tenant;
 v_have:=FOUND;
 v_season:=CASE WHEN v_have THEN public.mp_climate_season(c.region,c.timezone,statement_timestamp()) ELSE 'neutral' END;
 IF v_have THEN
  BEGIN v_local:=(statement_timestamp() AT TIME ZONE c.timezone)::date; EXCEPTION WHEN others THEN v_local:=NULL; END;
 END IF;
 IF v_local IS NOT NULL THEN
  v_next:=(date_trunc('month',v_local)+make_interval(months=>3-(extract(month FROM v_local)::integer%3)))::date;
 END IF;
 RETURN QUERY SELECT p_tenant,p_store,v_have,CASE WHEN v_have THEN c.region END,CASE WHEN v_have THEN c.timezone END,v_local,v_season,
  CASE WHEN v_have AND v_next IS NOT NULL THEN public.mp_climate_season(c.region,c.timezone,(v_next::timestamp+interval '12 hours') AT TIME ZONE c.timezone) END,
  v_next,public.mp_rooftop_climate_revision(p_tenant,p_store,statement_timestamp());
END $$;

ALTER TABLE public.mp_rooftop_climate ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_rooftop_climate_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_rooftop_climate,public.mp_rooftop_climate_audit FROM public,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.mp_rooftop_climate_audit_seq_seq FROM public,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION
 public.mp_climate_season(text,text,timestamptz),
 public.mp_rooftop_climate_revision(uuid,uuid,timestamptz),
 public.mp_artwork_exchange_climate_revision(uuid,uuid,uuid),
 public.mp_rooftop_background_season_permitted(uuid,uuid,text,timestamptz),
 public.mp_rooftop_climate_guard(),
 public.mp_rooftop_climate_reject_truncate(),
 public.mp_rooftop_climate_after_write(),
 public.mp_set_rooftop_climate(uuid,uuid,bigint,numeric,numeric,text,text,text,text,text,bigint,text),
 public.mp_admin_rooftop_climate(uuid,uuid),
 public.mp_dealer_current_season(uuid,uuid)
 FROM public,anon,authenticated,service_role;
-- Each of these checks the caller itself (Super Admin, or tenant membership).
GRANT EXECUTE ON FUNCTION
 public.mp_set_rooftop_climate(uuid,uuid,bigint,numeric,numeric,text,text,text,text,text,bigint,text),
 public.mp_admin_rooftop_climate(uuid,uuid),
 public.mp_dealer_current_season(uuid,uuid)
 TO authenticated;
DO $sbx$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON public.mp_rooftop_climate,public.mp_rooftop_climate_audit FROM sandbox_exec';
  EXECUTE 'REVOKE ALL ON SEQUENCE public.mp_rooftop_climate_audit_seq_seq FROM sandbox_exec';
 END IF;
END $sbx$;

COMMIT;
NOTIFY pgrst, 'reload schema';
