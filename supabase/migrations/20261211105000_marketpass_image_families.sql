-- Image families. Candidate; disposable databases only until release is
-- approved. Replay-safe.
--
-- Two families, never substituted for each other:
--   cinematic         MarketPASS and Customer Room (catalog family signature-v1)
--   retail-inventory  AutoLabels, AutoFilm and My Domain inventory, website
--                     VDP/SRP and authorized feeds (catalog family retail-inventory-v1)
-- A background collection and a composition (rendition) carry their family in
-- the catalog already. A vehicle master configuration is bound to exactly one
-- family by its first composition and can never be composed into the other.
-- An approval belongs to the family of the one asset it approves. A delivery
-- version can only point a channel at a rendition of that channel's family.
-- retail-marketing-v1 (marketing and social) is not one of the two governed
-- families: its renditions are left as they are and no family channel maps to it.
BEGIN;

DO $$ BEGIN
 IF to_regclass('public.mp_media_renditions') IS NULL OR to_regclass('public.mp_media_delivery_versions') IS NULL
  OR to_regclass('public.mp_media_rooftop_control') IS NULL OR to_regclass('public.dealer_stores') IS NULL
  OR to_regprocedure('public.mp_admin_rooftop_climate(uuid,uuid)') IS NULL THEN
  RAISE EXCEPTION 'requires the MarketPASS chain through 20261211100100';
 END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.mp_image_families (
 family text PRIMARY KEY CHECK (family IN ('cinematic','retail-inventory')),
 catalog_family text NOT NULL UNIQUE CHECK (catalog_family IN ('signature-v1','retail-inventory-v1')),
 label text NOT NULL CHECK (length(btrim(label)) BETWEEN 3 AND 120)
);
INSERT INTO public.mp_image_families(family,catalog_family,label) VALUES
 ('cinematic','signature-v1','Cinematic: MarketPASS and Customer Room'),
 ('retail-inventory','retail-inventory-v1','Retail inventory photography')
ON CONFLICT (family) DO NOTHING;

-- Every channel a family can be authorized on. The four website/feed channels
-- and the two cinematic channels are the catalog rendition channels; the
-- AutoLabels and AutoFilm inventory channels are authorization surfaces only.
CREATE TABLE IF NOT EXISTS public.mp_image_family_channels (
 channel text PRIMARY KEY CHECK (channel ~ '^[a-z][a-z-]{2,40}$'),
 family text NOT NULL REFERENCES public.mp_image_families(family) ON DELETE RESTRICT,
 label text NOT NULL CHECK (length(btrim(label)) BETWEEN 3 AND 120),
 sort_order integer NOT NULL CHECK (sort_order BETWEEN 1 AND 99)
);
INSERT INTO public.mp_image_family_channels(channel,family,label,sort_order) VALUES
 ('marketpass','cinematic','MarketPASS',1),
 ('customer-room','cinematic','Customer Room',2),
 ('autolabels-inventory','retail-inventory','AutoLabels inventory',3),
 ('autofilm-inventory','retail-inventory','AutoFilm inventory',4),
 ('my-domain-inventory','retail-inventory','My Domain inventory',5),
 ('website-vdp','retail-inventory','Website vehicle detail (VDP)',6),
 ('website-srp','retail-inventory','Website search results (SRP)',7),
 ('inventory-feed','retail-inventory','Authorized inventory feeds',8)
ON CONFLICT (channel) DO NOTHING;

-- A vehicle master configuration belongs to one family, bound by its first
-- composition (or explicitly by the owner). The binding never changes.
CREATE TABLE IF NOT EXISTS public.mp_image_family_masters (
 master_id uuid PRIMARY KEY REFERENCES public.mp_vehicle_masters(id) ON DELETE RESTRICT,
 tenant_id uuid NOT NULL,
 family text NOT NULL REFERENCES public.mp_image_families(family) ON DELETE RESTRICT,
 bound_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE OR REPLACE FUNCTION public.mp_image_family_of(p_catalog_family text)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT f.family FROM public.mp_image_families f WHERE f.catalog_family=p_catalog_family $$;

CREATE OR REPLACE FUNCTION public.mp_image_family_masters_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'a vehicle master family binding is permanent' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.mp_vehicle_masters m WHERE m.id=NEW.master_id AND m.tenant_id=NEW.tenant_id) THEN
  RAISE EXCEPTION 'vehicle master family binding: master does not belong to the tenant' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_image_family_masters_guard ON public.mp_image_family_masters;
CREATE TRIGGER mp_image_family_masters_guard BEFORE INSERT OR UPDATE OR DELETE ON public.mp_image_family_masters
 FOR EACH ROW EXECUTE FUNCTION public.mp_image_family_masters_guard();

-- A composition must take its background and its vehicle master from its own
-- family, and must name a channel of that family. The catalog CHECK already
-- pairs family and channel; this adds the background and master fences, which
-- nothing enforced before, and binds an unbound master on first use.
CREATE OR REPLACE FUNCTION public.mp_image_family_rendition_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE fam text; bg_fam text; ch_fam text; m_fam text;
BEGIN
 fam:=public.mp_image_family_of(NEW.family);
 IF fam IS NULL THEN RETURN NEW; END IF;
 SELECT f.family INTO ch_fam FROM public.mp_image_family_channels f WHERE f.channel=NEW.channel;
 IF ch_fam IS DISTINCT FROM fam THEN
  RAISE EXCEPTION 'cross-family substitution refused: a % composition cannot serve channel %',fam,NEW.channel USING ERRCODE='23514';
 END IF;
 SELECT public.mp_image_family_of(b.family) INTO bg_fam FROM public.mp_background_masters b
  WHERE b.id=NEW.background_id AND b.tenant_id=NEW.tenant_id;
 IF bg_fam IS DISTINCT FROM fam THEN
  RAISE EXCEPTION 'cross-family substitution refused: a % composition cannot use a % background',fam,coalesce(bg_fam,'ungoverned') USING ERRCODE='23514';
 END IF;
 SELECT x.family INTO m_fam FROM public.mp_image_family_masters x WHERE x.master_id=NEW.master_id FOR UPDATE;
 IF m_fam IS NULL THEN
  INSERT INTO public.mp_image_family_masters(master_id,tenant_id,family) VALUES(NEW.master_id,NEW.tenant_id,fam)
  ON CONFLICT (master_id) DO NOTHING;
  SELECT x.family INTO m_fam FROM public.mp_image_family_masters x WHERE x.master_id=NEW.master_id;
 END IF;
 IF m_fam IS DISTINCT FROM fam THEN
  RAISE EXCEPTION 'cross-family substitution refused: vehicle master belongs to the % family',m_fam USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_image_family_rendition_guard ON public.mp_media_renditions;
CREATE TRIGGER mp_image_family_rendition_guard BEFORE INSERT OR UPDATE ON public.mp_media_renditions
 FOR EACH ROW EXECUTE FUNCTION public.mp_image_family_rendition_guard();

-- No delivery version may point a channel at another family's rendition.
CREATE OR REPLACE FUNCTION public.mp_image_family_assignment_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r_fam text; ch_fam text;
BEGIN
 IF NEW.rendition_id IS NULL THEN RETURN NEW; END IF;
 SELECT public.mp_image_family_of(r.family) INTO r_fam FROM public.mp_media_renditions r WHERE r.id=NEW.rendition_id;
 SELECT f.family INTO ch_fam FROM public.mp_image_family_channels f WHERE f.channel=NEW.channel;
 IF r_fam IS DISTINCT FROM ch_fam AND (r_fam IS NOT NULL OR ch_fam IS NOT NULL) THEN
  RAISE EXCEPTION 'cross-family substitution refused: channel % cannot show a % rendition',NEW.channel,coalesce(r_fam,'ungoverned') USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_image_family_assignment_guard ON public.mp_media_delivery_versions;
CREATE TRIGGER mp_image_family_assignment_guard BEFORE INSERT ON public.mp_media_delivery_versions
 FOR EACH ROW EXECUTE FUNCTION public.mp_image_family_assignment_guard();

CREATE OR REPLACE FUNCTION public.mp_image_family_registry_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION '% is fixed by migration',TG_TABLE_NAME USING ERRCODE='42501'; END $$;
DROP TRIGGER IF EXISTS mp_image_families_immutable ON public.mp_image_families;
CREATE TRIGGER mp_image_families_immutable BEFORE UPDATE OR DELETE ON public.mp_image_families
 FOR EACH ROW EXECUTE FUNCTION public.mp_image_family_registry_immutable();
DROP TRIGGER IF EXISTS mp_image_family_channels_immutable ON public.mp_image_family_channels;
CREATE TRIGGER mp_image_family_channels_immutable BEFORE UPDATE OR DELETE ON public.mp_image_family_channels
 FOR EACH ROW EXECUTE FUNCTION public.mp_image_family_registry_immutable();

ALTER TABLE public.mp_image_families ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_image_family_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_image_family_masters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_image_families,public.mp_image_family_channels,public.mp_image_family_masters FROM public,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION
 public.mp_image_family_of(text),
 public.mp_image_family_masters_guard(),
 public.mp_image_family_rendition_guard(),
 public.mp_image_family_assignment_guard(),
 public.mp_image_family_registry_immutable()
 FROM public,anon,authenticated,service_role;
DO $sbx$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON public.mp_image_families,public.mp_image_family_channels,public.mp_image_family_masters FROM sandbox_exec';
 END IF;
END $sbx$;

COMMIT;
NOTIFY pgrst, 'reload schema';
