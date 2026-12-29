-- AutoSpy Premium territory, plan offers and activation requests.
--
-- Territory is exact ZIP membership per OEM and boundary version. Exclusivity
-- is enforced by the database: a hold or an active agreement writes one claim
-- row per (OEM, ZIP), and a unique index refuses a second claim, so two
-- concurrent holds or acceptances cannot both succeed. Viewing a preview never
-- reserves anything. Commercial terms (price, term length, clauses) are
-- operator configuration and are never invented here.
--
-- Every table: RLS on, no policies, no grants to anon or authenticated. Reads
-- and writes go through the autospy edge function after it verifies the caller.
-- Idempotent: safe to apply twice.

CREATE TABLE IF NOT EXISTS public.autospy_territories (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  oem              text NOT NULL CHECK (oem = upper(oem) AND length(oem) BETWEEN 2 AND 40),
  name             text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  boundary_version integer NOT NULL CHECK (boundary_version >= 1),
  rule             text NOT NULL DEFAULT 'zip_membership' CHECK (rule = 'zip_membership'),
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'retired')),
  quote_note       text,
  term_note        text,
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (oem, name, boundary_version)
);
ALTER TABLE public.autospy_territories ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_territories FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.autospy_territory_zips (
  territory_id uuid NOT NULL REFERENCES public.autospy_territories(id) ON DELETE CASCADE,
  zip          text NOT NULL CHECK (zip ~ '^\d{5}$'),
  PRIMARY KEY (territory_id, zip)
);
CREATE INDEX IF NOT EXISTS autospy_territory_zips_zip_idx ON public.autospy_territory_zips (zip);
ALTER TABLE public.autospy_territory_zips ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_territory_zips FROM anon, authenticated;

-- A published boundary is frozen: a new boundary is a new version.
CREATE OR REPLACE FUNCTION public.autospy_territory_zips_frozen() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE st text;
BEGIN
  SELECT status INTO st FROM public.autospy_territories WHERE id = COALESCE(NEW.territory_id, OLD.territory_id);
  IF st IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'territory_boundary_frozen';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
DROP TRIGGER IF EXISTS autospy_territory_zips_frozen ON public.autospy_territory_zips;
CREATE TRIGGER autospy_territory_zips_frozen BEFORE INSERT OR UPDATE OR DELETE ON public.autospy_territory_zips
  FOR EACH ROW EXECUTE FUNCTION public.autospy_territory_zips_frozen();

CREATE TABLE IF NOT EXISTS public.autospy_territory_allocations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territory_id    uuid NOT NULL REFERENCES public.autospy_territories(id),
  oem             text NOT NULL,
  tenant_id       uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  rooftop_ids     text[] NOT NULL CHECK (cardinality(rooftop_ids) >= 1),
  status          text NOT NULL CHECK (status IN ('review_requested', 'declined', 'hold', 'active', 'expired', 'released')),
  hold_expires_at timestamptz,
  effective_at    timestamptz,
  expires_at      timestamptz,
  contract_ref    text UNIQUE,
  version         integer NOT NULL DEFAULT 1,
  requested_by    uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'hold' OR hold_expires_at IS NOT NULL),
  CHECK (status <> 'active' OR (contract_ref IS NOT NULL AND effective_at IS NOT NULL AND expires_at IS NOT NULL AND expires_at > effective_at))
);
-- One open request per tenant and territory.
CREATE UNIQUE INDEX IF NOT EXISTS autospy_alloc_open_uq ON public.autospy_territory_allocations (tenant_id, territory_id)
  WHERE status IN ('review_requested', 'hold', 'active');
ALTER TABLE public.autospy_territory_allocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_territory_allocations FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.autospy_territory_claims (
  oem           text NOT NULL,
  zip           text NOT NULL CHECK (zip ~ '^\d{5}$'),
  allocation_id uuid NOT NULL REFERENCES public.autospy_territory_allocations(id) ON DELETE CASCADE,
  PRIMARY KEY (oem, zip)
);
CREATE INDEX IF NOT EXISTS autospy_claims_alloc_idx ON public.autospy_territory_claims (allocation_id);
ALTER TABLE public.autospy_territory_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_territory_claims FROM anon, authenticated;

-- Operator-configured plan offer for one rooftop. Without a row, a dealer never
-- sees a plan screen. Amounts are text the operator enters, shown verbatim.
CREATE TABLE IF NOT EXISTS public.autospy_offers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  rooftop_id    text NOT NULL,
  oem           text NOT NULL CHECK (oem = upper(oem)),
  standard_note text,
  premium_note  text,
  premium_offered boolean NOT NULL DEFAULT false,
  expires_at    timestamptz NOT NULL,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, rooftop_id, oem)
);
ALTER TABLE public.autospy_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_offers FROM anon, authenticated;

-- A dealer's request to activate. It takes no payment and grants nothing;
-- billing (AutoCurb) is the only writer of entitlements.
CREATE TABLE IF NOT EXISTS public.autospy_activation_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  rooftop_id   text NOT NULL,
  oem          text NOT NULL,
  plan         text NOT NULL CHECK (plan IN ('autospy', 'autospy_premium')),
  status       text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'in_review', 'closed')),
  requested_by uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS autospy_activation_open_uq ON public.autospy_activation_requests (tenant_id, rooftop_id, oem)
  WHERE status IN ('requested', 'in_review');
ALTER TABLE public.autospy_activation_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_activation_requests FROM anon, authenticated;

-- Would Standard (or Premium) access for this tenant/ZIP/OEM break someone
-- else's exclusivity? True means blocked. Answers only yes/no: never who.
CREATE OR REPLACE FUNCTION public.autospy_zip_blocked(p_oem text, p_zip text, p_tenant uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.autospy_territory_claims c
    JOIN public.autospy_territory_allocations a ON a.id = c.allocation_id
    WHERE c.oem = upper(p_oem) AND c.zip = p_zip AND a.tenant_id <> p_tenant
  );
$$;
REVOKE ALL ON FUNCTION public.autospy_zip_blocked(text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_zip_blocked(text, text, uuid) TO service_role;

-- Nonbinding preview: can this tenant be offered this territory right now?
-- Answers only available/unavailable, never which agreement or subscriber is
-- in the way. Reserves nothing.
CREATE OR REPLACE FUNCTION public.autospy_territory_availability(p_territory uuid, p_tenant uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN t.status <> 'published' THEN 'unavailable'
    WHEN EXISTS (
      SELECT 1 FROM public.autospy_territory_zips z
      JOIN public.autospy_territory_claims c ON c.oem = t.oem AND c.zip = z.zip
      JOIN public.autospy_territory_allocations a ON a.id = c.allocation_id
      WHERE z.territory_id = t.id AND a.tenant_id <> p_tenant
    ) THEN 'unavailable'
    WHEN EXISTS (
      SELECT 1 FROM public.autospy_entitlements e
      JOIN public.autospy_directory d ON d.id = e.rooftop_id
      JOIN public.autospy_territory_zips z ON z.territory_id = t.id AND z.zip = d.zip
      WHERE e.oem = t.oem AND e.tenant_id <> p_tenant AND e.status IN ('active', 'canceled', 'past_due') AND e.paid_through > now()
    ) THEN 'unavailable'
    ELSE 'available'
  END
  FROM public.autospy_territories t WHERE t.id = p_territory;
$$;
REVOKE ALL ON FUNCTION public.autospy_territory_availability(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_territory_availability(uuid, uuid) TO service_role;

-- Operator places an expiring hold. Refuses when another tenant already has a
-- live same-OEM entitlement at a rooftop inside the territory (existing
-- customers are never silently displaced), or when any ZIP is claimed.
CREATE OR REPLACE FUNCTION public.autospy_territory_hold(p_allocation uuid, p_hold_hours integer, p_actor uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.autospy_territory_allocations%ROWTYPE; t public.autospy_territories%ROWTYPE;
BEGIN
  IF p_hold_hours IS NULL OR p_hold_hours < 1 OR p_hold_hours > 24 * 30 THEN RETURN 'hold_hours_invalid'; END IF;
  SELECT * INTO a FROM public.autospy_territory_allocations WHERE id = p_allocation FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF a.status <> 'review_requested' THEN RETURN 'wrong_state'; END IF;
  SELECT * INTO t FROM public.autospy_territories WHERE id = a.territory_id;
  IF t.status <> 'published' THEN RETURN 'territory_not_published'; END IF;
  -- Serialize allocation work per OEM.
  PERFORM pg_advisory_xact_lock(hashtext('autospy_territory:' || a.oem));
  IF EXISTS (
    SELECT 1 FROM public.autospy_entitlements e
    JOIN public.autospy_directory d ON d.id = e.rooftop_id
    JOIN public.autospy_territory_zips z ON z.territory_id = t.id AND z.zip = d.zip
    WHERE e.oem = a.oem AND e.tenant_id <> a.tenant_id AND e.status IN ('active', 'canceled', 'past_due') AND e.paid_through > now()
  ) THEN
    RETURN 'existing_subscriber_conflict';
  END IF;
  BEGIN
    INSERT INTO public.autospy_territory_claims (oem, zip, allocation_id)
      SELECT a.oem, z.zip, a.id FROM public.autospy_territory_zips z WHERE z.territory_id = t.id;
  EXCEPTION WHEN unique_violation THEN
    RETURN 'territory_conflict';
  END;
  UPDATE public.autospy_territory_allocations
    SET status = 'hold', hold_expires_at = now() + make_interval(hours => p_hold_hours), version = version + 1, updated_at = now()
    WHERE id = a.id;
  INSERT INTO public.autospy_audit (tenant_id, actor_id, actor_kind, action, subject, before, after)
    VALUES (a.tenant_id, p_actor, 'operator', 'territory_hold', a.id::text, jsonb_build_object('status', a.status), jsonb_build_object('status', 'hold', 'hours', p_hold_hours));
  RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public.autospy_territory_hold(uuid, integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_territory_hold(uuid, integer, uuid) TO service_role;

-- Accept a held allocation into an active agreement. Revalidates the hold,
-- the boundary and a live Premium entitlement for every covered rooftop, all
-- inside one transaction. Idempotent on the contract reference.
CREATE OR REPLACE FUNCTION public.autospy_territory_accept(p_allocation uuid, p_contract_ref text, p_effective timestamptz, p_expires timestamptz, p_actor uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.autospy_territory_allocations%ROWTYPE; missing integer;
BEGIN
  IF p_contract_ref IS NULL OR length(trim(p_contract_ref)) < 3 THEN RETURN 'contract_ref_required'; END IF;
  IF p_effective IS NULL OR p_expires IS NULL OR p_expires <= p_effective THEN RETURN 'term_invalid'; END IF;
  SELECT * INTO a FROM public.autospy_territory_allocations WHERE id = p_allocation FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF a.status = 'active' AND a.contract_ref = p_contract_ref THEN RETURN 'ok'; END IF;
  IF a.status <> 'hold' THEN RETURN 'wrong_state'; END IF;
  IF a.hold_expires_at <= now() THEN RETURN 'hold_expired'; END IF;
  IF (SELECT status FROM public.autospy_territories WHERE id = a.territory_id) <> 'published' THEN RETURN 'territory_not_published'; END IF;
  SELECT count(*) INTO missing FROM unnest(a.rooftop_ids) r(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.autospy_entitlements e
      WHERE e.tenant_id = a.tenant_id AND e.rooftop_id = r.id AND e.oem = a.oem AND e.plan = 'autospy_premium'
        AND e.status IN ('active', 'canceled') AND e.paid_through > now()
    );
  IF missing > 0 THEN RETURN 'premium_entitlement_missing'; END IF;
  IF (SELECT count(*) FROM public.autospy_territory_claims WHERE allocation_id = a.id)
     <> (SELECT count(*) FROM public.autospy_territory_zips WHERE territory_id = a.territory_id) THEN
    RETURN 'claims_incomplete';
  END IF;
  UPDATE public.autospy_territory_allocations
    SET status = 'active', contract_ref = p_contract_ref, effective_at = p_effective, expires_at = p_expires, hold_expires_at = NULL, version = version + 1, updated_at = now()
    WHERE id = a.id;
  INSERT INTO public.autospy_audit (tenant_id, actor_id, actor_kind, action, subject, before, after)
    VALUES (a.tenant_id, p_actor, 'operator', 'territory_accept', a.id::text, jsonb_build_object('status', 'hold'), jsonb_build_object('status', 'active', 'contract_ref', p_contract_ref));
  RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public.autospy_territory_accept(uuid, text, timestamptz, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_territory_accept(uuid, text, timestamptz, timestamptz, uuid) TO service_role;

-- Release one allocation (operator) or sweep expired holds and agreements.
CREATE OR REPLACE FUNCTION public.autospy_territory_release(p_allocation uuid, p_actor uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.autospy_territory_allocations%ROWTYPE;
BEGIN
  SELECT * INTO a FROM public.autospy_territory_allocations WHERE id = p_allocation FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF a.status NOT IN ('review_requested', 'hold', 'active') THEN RETURN 'wrong_state'; END IF;
  DELETE FROM public.autospy_territory_claims WHERE allocation_id = a.id;
  UPDATE public.autospy_territory_allocations SET status = CASE WHEN a.status = 'review_requested' THEN 'declined' ELSE 'released' END, version = version + 1, updated_at = now() WHERE id = a.id;
  INSERT INTO public.autospy_audit (tenant_id, actor_id, actor_kind, action, subject, before, after)
    VALUES (a.tenant_id, p_actor, 'operator', 'territory_release', a.id::text, jsonb_build_object('status', a.status), NULL);
  RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public.autospy_territory_release(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_territory_release(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.autospy_territory_sweep() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  WITH gone AS (
    UPDATE public.autospy_territory_allocations SET status = 'expired', version = version + 1, updated_at = now()
    WHERE (status = 'hold' AND hold_expires_at <= now()) OR (status = 'active' AND expires_at <= now())
    RETURNING id
  ), del AS (
    DELETE FROM public.autospy_territory_claims WHERE allocation_id IN (SELECT id FROM gone) RETURNING 1
  )
  SELECT count(*) INTO n FROM gone;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.autospy_territory_sweep() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_territory_sweep() TO service_role;

NOTIFY pgrst, 'reload schema';
