-- Inventory-instance isolation (AutoLabels handoff V2, A2).
--
-- A VIN can be sold, traded back and reacquired. Until now every piece of
-- vehicle evidence (K-208 inspections, failed items, safety requests,
-- install proofs, addendums, clearance) was keyed on (tenant, VIN), so a
-- reacquired car could inherit an old signed K-208 or install proof and be
-- cleared for delivery on evidence that belongs to a previous owner.
--
-- This builds on the custody episodes already installed with the vehicle
-- history foundation (public.vehicle_instances: one row per custody episode,
-- reappearance reviewed by a manager as restore vs new episode). It does not
-- create a second instance model.
--
--   1. Evidence tables gain vehicle_instance_id + vehicle_instance_link
--      ('stamped' | 'backfill' | 'quarantined' | 'relinked'). New rows are
--      stamped with the active episode on insert; the link never changes
--      except through vehicle_instance_relink_evidence (audited).
--   2. Gates (delivery clearance, K-208 finalize, install finalize, retail
--      ready) count only evidence of the current episode, but ONLY for a
--      tenant whose isolation is enforced. Every other tenant behaves
--      exactly as before.
--   3. Rollout per tenant, each step a separate platform-admin call:
--        vehicle_instance_isolation_backfill(tenant, false)  -- dry run, writes nothing
--        vehicle_instance_isolation_backfill(tenant, true)   -- links + quarantines
--        vehicle_instance_isolation_enforce(tenant, true)    -- gates switch over
--      Ambiguous history is quarantined (never guessed): a VIN with more
--      than one episode, or with a gap of more than p_gap_days between
--      consecutive evidence rows (only rows after the last gap are linked).
--      Quarantined rows stay readable as history and never satisfy a gate.
--   4. Once enforced, a new listing opens an 'initial' episode, and a
--      listing that returns from archived is flagged for the existing
--      reappearance review instead of silently reusing old evidence.
--
-- Additive and idempotent: new columns, new functions, CREATE OR REPLACE of
-- the four gate functions with one extra predicate each. Rollback: run the
-- previous definitions of the four gates (20260727192427,
-- 20260726105000, 20260727192542, 20260629100000) and set enforced_at NULL.

DO $$
BEGIN
  IF to_regclass('public.vehicle_instances') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_schema = 'public' AND table_name = 'vehicle_instances'
                       AND column_name = 'custody_state') THEN
    RAISE EXCEPTION 'requires the vehicle history foundation (vehicle_instances with custody_state)';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.vehicle_instance_isolation_rollout (
  tenant_id     uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  backfilled_at timestamptz,
  backfilled_by uuid,
  backfill_report jsonb,
  enforced_at   timestamptz,
  enforced_by   uuid,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.vehicle_instance_isolation_rollout ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "vehicle_instance_isolation_rollout_read" ON public.vehicle_instance_isolation_rollout;
CREATE POLICY "vehicle_instance_isolation_rollout_read"
  ON public.vehicle_instance_isolation_rollout FOR SELECT
  TO authenticated
  USING (
    tenant_id IN (
      SELECT tenant_id FROM public.tenant_members
      WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL
    )
  );
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.vehicle_instance_isolation_rollout FROM anon, authenticated;
GRANT SELECT ON public.vehicle_instance_isolation_rollout TO authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.vehicle_instance_isolation_rollout FROM sandbox_exec;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.vehicle_instance_isolation_enforced(p_tenant uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.vehicle_instance_isolation_rollout
                  WHERE tenant_id = p_tenant AND enforced_at IS NOT NULL);
$$;

CREATE OR REPLACE FUNCTION public.active_vehicle_instance(p_tenant uuid, p_vin text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM public.vehicle_instances
   WHERE tenant_id = p_tenant AND vin = upper(trim(coalesce(p_vin, ''))) AND status = 'active'
   ORDER BY created_at DESC LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.vehicle_instance_isolation_enforced(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.active_vehicle_instance(uuid, text) TO authenticated, service_role;

-- Which tables carry episode-scoped evidence, and their VIN column.
CREATE OR REPLACE FUNCTION public.vehicle_instance_evidence_tables()
RETURNS TABLE (table_name text, vin_column text) LANGUAGE sql IMMUTABLE AS $$
  VALUES
    ('safety_inspections', 'vin'), ('safety_inspection_item_failures', 'vin'),
    ('safety_inspection_revisions', 'vin'), ('service_requests', 'vin'),
    ('install_proofs', 'vehicle_vin'), ('addendums', 'vehicle_vin'),
    ('addendum_signings', 'vin'), ('signature_evidence', 'vin'),
    ('get_ready_records', 'vin'), ('detail_signoffs', 'vin'), ('prep_sign_offs', 'vin'),
    ('pdi_signoffs', 'vin'), ('recon_estimates', 'vin'), ('inspection_evidence', 'vin'),
    ('used_vehicle_inspections', 'vin'), ('evidence_receipts', 'vin'),
    ('advertised_prices', 'vin'), ('vehicle_delivery_clearance', 'vin')
$$;

-- Stamp on insert. TG_ARGV[0] is the VIN column. An explicit link supplied
-- by a trusted writer is kept; otherwise the active episode, or none.
CREATE OR REPLACE FUNCTION public.vehicle_instance_stamp()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_row jsonb := to_jsonb(NEW); v_inst uuid;
BEGIN
  IF v_row->>'vehicle_instance_id' IS NOT NULL THEN RETURN NEW; END IF;
  v_inst := public.active_vehicle_instance((v_row->>'tenant_id')::uuid, v_row->>TG_ARGV[0]);
  IF v_inst IS NULL THEN RETURN NEW; END IF;
  RETURN jsonb_populate_record(NEW, jsonb_build_object(
    'vehicle_instance_id', v_inst, 'vehicle_instance_link', 'stamped'));
END; $$;

-- The link is evidence too: it moves only inside the backfill or the audited
-- relink function (transaction-local marker), never by a plain UPDATE.
-- vehicle_delivery_clearance is a recomputed cache, so it is exempt.
CREATE OR REPLACE FUNCTION public.vehicle_instance_link_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF (to_jsonb(NEW)->>'vehicle_instance_id') IS DISTINCT FROM (to_jsonb(OLD)->>'vehicle_instance_id')
     OR (to_jsonb(NEW)->>'vehicle_instance_link') IS DISTINCT FROM (to_jsonb(OLD)->>'vehicle_instance_link') THEN
    IF coalesce(current_setting('vehicle_instance.relink', true), '') <> 'on' THEN
      RAISE EXCEPTION 'vehicle_instance_link_immutable';
    END IF;
  END IF;
  RETURN NEW;
END; $$;

DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT * FROM public.vehicle_instance_evidence_tables() LOOP
    IF to_regclass('public.' || t.table_name) IS NULL THEN
      RAISE NOTICE 'skipping %: table not present', t.table_name;
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS vehicle_instance_id uuid REFERENCES public.vehicle_instances(id)', t.table_name);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS vehicle_instance_link text', t.table_name);
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', t.table_name, t.table_name || '_vehicle_instance_link_check');
    EXECUTE format($f$ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (vehicle_instance_link IS NULL OR vehicle_instance_link IN ('stamped','backfill','quarantined','relinked'))$f$,
      t.table_name, t.table_name || '_vehicle_instance_link_check');
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (vehicle_instance_id)', 'idx_' || t.table_name || '_vehicle_instance', t.table_name);
    EXECUTE format('DROP TRIGGER IF EXISTS vehicle_instance_stamp ON public.%I', t.table_name);
    EXECUTE format('CREATE TRIGGER vehicle_instance_stamp BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.vehicle_instance_stamp(%L)', t.table_name, t.vin_column);
    IF t.table_name <> 'vehicle_delivery_clearance' THEN
      EXECUTE format('DROP TRIGGER IF EXISTS vehicle_instance_link_guard ON public.%I', t.table_name);
      EXECUTE format('CREATE TRIGGER vehicle_instance_link_guard BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.vehicle_instance_link_guard()', t.table_name);
    END IF;
  END LOOP;
END $$;

-- The one predicate every gate uses. Not enforced: everything counts (legacy
-- behaviour). Enforced: only evidence linked to the active episode counts,
-- and nothing counts while a reappearance review for the VIN is open.
-- Unlinked and quarantined rows never count.
CREATE OR REPLACE FUNCTION public.vehicle_evidence_counts(p_tenant uuid, p_vin text, p_instance uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN NOT public.vehicle_instance_isolation_enforced(p_tenant) THEN true
    ELSE p_instance IS NOT NULL
     AND p_instance = public.active_vehicle_instance(p_tenant, p_vin)
     AND NOT EXISTS (SELECT 1 FROM public.vehicle_reappearance_reviews r
                      WHERE r.tenant_id = p_tenant AND r.vin = upper(trim(coalesce(p_vin, '')))
                        AND r.status = 'open')
  END;
$$;

GRANT EXECUTE ON FUNCTION public.vehicle_evidence_counts(uuid, text, uuid) TO anon, authenticated, service_role;

-- A listing that comes back from archived (or a new listing for a VIN with
-- history) while isolation is enforced is flagged for the existing manager
-- reappearance review instead of silently reusing old evidence.
CREATE OR REPLACE FUNCTION public.vehicle_instance_on_listing_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_vin text := upper(trim(coalesce(NEW.vin, ''))); v_active public.vehicle_instances%ROWTYPE; v_any boolean;
BEGIN
  IF NEW.tenant_id IS NULL OR v_vin !~ '^[A-HJ-NPR-Z0-9]{17}$'
     OR NOT public.vehicle_instance_isolation_enforced(NEW.tenant_id) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND NOT (OLD.status = 'archived' AND NEW.status IS DISTINCT FROM 'archived') THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_active FROM public.vehicle_instances
   WHERE tenant_id = NEW.tenant_id AND vin = v_vin AND status = 'active'
   ORDER BY created_at DESC LIMIT 1;
  v_any := EXISTS (SELECT 1 FROM public.vehicle_instances WHERE tenant_id = NEW.tenant_id AND vin = v_vin);

  IF TG_OP = 'INSERT' AND NOT v_any THEN
    INSERT INTO public.vehicles (vin) VALUES (v_vin) ON CONFLICT (vin) DO NOTHING;
    INSERT INTO public.vehicle_instances (tenant_id, vin, listing_id, opened_reason, custody_state, status)
    VALUES (NEW.tenant_id, v_vin, NEW.id, 'initial', 'in_stock', 'active')
    ON CONFLICT (tenant_id, vin) WHERE status = 'active' DO NOTHING;
    RETURN NULL;
  END IF;

  -- Returned from archived, or a new listing for a VIN with history: a
  -- manager decides whether this is the same custody episode.
  INSERT INTO public.vehicle_reappearance_reviews (tenant_id, vin, listing_id, prior_instance_id,
      prior_custody_state, detected_source, detected_ref)
  SELECT NEW.tenant_id, v_vin, NEW.id, p.id, p.custody_state, 'autolabels_listing',
         CASE WHEN TG_OP = 'INSERT' THEN 'listing_created' ELSE 'listing_unarchived' END
    FROM (SELECT id, custody_state FROM public.vehicle_instances
           WHERE tenant_id = NEW.tenant_id AND vin = v_vin ORDER BY created_at DESC LIMIT 1) p
  ON CONFLICT (tenant_id, vin) WHERE status = 'open' DO NOTHING;
  BEGIN
    PERFORM public.recompute_delivery_clearance(NEW.tenant_id, v_vin);
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- Bookkeeping must never break a listing write; the gates already refuse
  -- unlinked evidence, so a failure here fails closed.
  RAISE WARNING 'vehicle_instance_on_listing_change: %', SQLERRM;
  RETURN NULL;
END; $$;

DROP TRIGGER IF EXISTS vehicle_instance_on_listing_insert ON public.vehicle_listings;
CREATE TRIGGER vehicle_instance_on_listing_insert AFTER INSERT ON public.vehicle_listings
  FOR EACH ROW EXECUTE FUNCTION public.vehicle_instance_on_listing_change();
DROP TRIGGER IF EXISTS vehicle_instance_on_listing_unarchive ON public.vehicle_listings;
CREATE TRIGGER vehicle_instance_on_listing_unarchive AFTER UPDATE OF status ON public.vehicle_listings
  FOR EACH ROW EXECUTE FUNCTION public.vehicle_instance_on_listing_change();

CREATE OR REPLACE FUNCTION public.vehicle_instance_is_platform_operator()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(current_setting('role', true), '') = 'service_role'
      OR coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '') = 'service_role'
      OR EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = (SELECT auth.uid()) AND r.role::text = 'admin');
$$;

-- Dry run (p_apply = false) writes nothing and returns the plan. Apply links
-- unambiguous rows to the tenant's single episode for that VIN and
-- quarantines the rest.
CREATE OR REPLACE FUNCTION public.vehicle_instance_isolation_backfill(
  p_tenant uuid, p_apply boolean DEFAULT false, p_gap_days integer DEFAULT 120
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t record; v_report jsonb; v_by_table jsonb := '{}'::jsonb; v_samples jsonb; v_no_episode int;
BEGIN
  IF NOT public.vehicle_instance_is_platform_operator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
  IF p_tenant IS NULL OR p_gap_days IS NULL OR p_gap_days < 1 THEN RAISE EXCEPTION 'invalid_arguments'; END IF;

  IF to_regclass('pg_temp._vi_ev') IS NOT NULL THEN DROP TABLE pg_temp._vi_ev; END IF;
  CREATE TEMP TABLE _vi_ev (tbl text, row_id uuid, vin text, created_at timestamptz) ON COMMIT DROP;
  FOR t IN SELECT * FROM public.vehicle_instance_evidence_tables() WHERE table_name <> 'vehicle_delivery_clearance' LOOP
    IF to_regclass('public.' || t.table_name) IS NULL
       OR NOT EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = 'public'
                       AND c.table_name = t.table_name AND c.column_name = 'id' AND c.data_type = 'uuid')
       OR NOT EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = 'public'
                       AND c.table_name = t.table_name AND c.column_name = 'created_at') THEN
      CONTINUE;
    END IF;
    EXECUTE format($q$INSERT INTO _vi_ev SELECT %L, id, upper(trim(%I)), created_at FROM public.%I
                      WHERE tenant_id = $1 AND vehicle_instance_id IS NULL
                        AND coalesce(vehicle_instance_link, '') <> 'quarantined'
                        AND coalesce(trim(%I), '') <> ''$q$,
                   t.table_name, t.vin_column, t.table_name, t.vin_column) USING p_tenant;
  END LOOP;

  IF to_regclass('pg_temp._vi_plan') IS NOT NULL THEN DROP TABLE pg_temp._vi_plan; END IF;
  CREATE TEMP TABLE _vi_plan ON COMMIT DROP AS
  WITH inst AS (
    SELECT vin, count(*) AS n, (array_agg(id ORDER BY created_at DESC))[1] AS only_id
      FROM public.vehicle_instances WHERE tenant_id = p_tenant GROUP BY vin
  ), gaps AS (
    SELECT vin, created_at,
           created_at - lag(created_at) OVER (PARTITION BY vin ORDER BY created_at) AS gap
      FROM _vi_ev
  ), cut AS (
    SELECT vin, max(created_at) AS cutoff FROM gaps
     WHERE gap > make_interval(days => p_gap_days) GROUP BY vin
  )
  SELECT e.tbl, e.row_id, e.vin,
         CASE WHEN i.n IS NULL THEN 'no_episode'
              WHEN i.n > 1 THEN 'quarantine'
              WHEN c.cutoff IS NOT NULL AND e.created_at < c.cutoff THEN 'quarantine'
              ELSE 'link' END AS action,
         CASE WHEN i.n = 1 THEN i.only_id END AS instance_id
    FROM _vi_ev e LEFT JOIN inst i ON i.vin = e.vin LEFT JOIN cut c ON c.vin = e.vin;

  SELECT coalesce(jsonb_object_agg(tbl, counts), '{}'::jsonb) INTO v_by_table FROM (
    SELECT tbl, jsonb_build_object(
      'link', count(*) FILTER (WHERE action = 'link'),
      'quarantine', count(*) FILTER (WHERE action = 'quarantine'),
      'no_episode', count(*) FILTER (WHERE action = 'no_episode')) AS counts
      FROM _vi_plan GROUP BY tbl) s;
  SELECT coalesce(jsonb_agg(vin), '[]'::jsonb) INTO v_samples FROM (
    SELECT DISTINCT vin FROM _vi_plan WHERE action = 'quarantine' ORDER BY vin LIMIT 100) s;
  SELECT count(*) INTO v_no_episode FROM public.vehicle_listings l
   WHERE l.tenant_id = p_tenant AND upper(trim(l.vin)) ~ '^[A-HJ-NPR-Z0-9]{17}$'
     AND NOT EXISTS (SELECT 1 FROM public.vehicle_instances vi
                      WHERE vi.tenant_id = l.tenant_id AND vi.vin = upper(trim(l.vin)));

  v_report := jsonb_build_object('tenant_id', p_tenant, 'applied', p_apply, 'gap_days', p_gap_days,
    'by_table', v_by_table, 'quarantined_vins_sample', v_samples,
    'listings_without_episode', v_no_episode, 'computed_at', now());

  IF p_apply THEN
    IF v_no_episode > 0 THEN
      RAISE EXCEPTION 'listings_without_episode: % listings have no custody episode; run vehicle_history_backfill_tenant first', v_no_episode;
    END IF;
    PERFORM set_config('vehicle_instance.relink', 'on', true);
    FOR t IN SELECT DISTINCT tbl FROM _vi_plan LOOP
      EXECUTE format($q$UPDATE public.%I x SET vehicle_instance_id = p.instance_id, vehicle_instance_link = 'backfill'
                        FROM _vi_plan p WHERE p.tbl = %L AND p.row_id = x.id AND p.action = 'link'$q$, t.tbl, t.tbl);
      EXECUTE format($q$UPDATE public.%I x SET vehicle_instance_link = 'quarantined'
                        FROM _vi_plan p WHERE p.tbl = %L AND p.row_id = x.id AND p.action = 'quarantine'$q$, t.tbl, t.tbl);
    END LOOP;
    PERFORM set_config('vehicle_instance.relink', '', true);
    INSERT INTO public.vehicle_instance_isolation_rollout (tenant_id, backfilled_at, backfilled_by, backfill_report, updated_at)
    VALUES (p_tenant, now(), (SELECT auth.uid()), v_report, now())
    ON CONFLICT (tenant_id) DO UPDATE SET backfilled_at = now(), backfilled_by = EXCLUDED.backfilled_by,
      backfill_report = EXCLUDED.backfill_report, updated_at = now();
    INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
    VALUES ('vehicle_instance_backfill_applied', 'tenant', p_tenant::text, p_tenant::text, (SELECT auth.uid()), v_report);
  END IF;
  RETURN v_report;
END; $$;

-- Switch the gates over (or back). Refuses before a backfill, and refuses if
-- anything beyond the known guard triggers listens on vehicle_instances, so
-- opening an episode here can never fire a cross-app event unreviewed.
CREATE OR REPLACE FUNCTION public.vehicle_instance_isolation_enforce(p_tenant uuid, p_on boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_extra text[]; v_vin text; v_n int := 0;
BEGIN
  IF NOT public.vehicle_instance_is_platform_operator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
  IF p_on THEN
    IF NOT EXISTS (SELECT 1 FROM public.vehicle_instance_isolation_rollout
                    WHERE tenant_id = p_tenant AND backfilled_at IS NOT NULL) THEN
      RAISE EXCEPTION 'backfill_required';
    END IF;
    SELECT array_agg(tgname::text) INTO v_extra FROM pg_trigger
     WHERE tgrelid = 'public.vehicle_instances'::regclass AND NOT tgisinternal
       AND tgname NOT IN ('vehicle_instances_custody_guard', 'vehicle_instances_set_updated_at');
    IF v_extra IS NOT NULL THEN
      RAISE EXCEPTION 'unreviewed_triggers_on_vehicle_instances: %', v_extra;
    END IF;
  END IF;
  UPDATE public.vehicle_instance_isolation_rollout
     SET enforced_at = CASE WHEN p_on THEN now() END,
         enforced_by = CASE WHEN p_on THEN (SELECT auth.uid()) END,
         updated_at = now()
   WHERE tenant_id = p_tenant;
  FOR v_vin IN SELECT vin FROM public.vehicle_delivery_clearance WHERE tenant_id = p_tenant LOOP
    BEGIN
      PERFORM public.recompute_delivery_clearance(p_tenant, v_vin);
      v_n := v_n + 1;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END LOOP;
  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES (CASE WHEN p_on THEN 'vehicle_instance_isolation_enforced' ELSE 'vehicle_instance_isolation_relaxed' END,
          'tenant', p_tenant::text, p_tenant::text, (SELECT auth.uid()), jsonb_build_object('recomputed', v_n));
  RETURN jsonb_build_object('tenant_id', p_tenant, 'enforced', p_on, 'recomputed', v_n);
END; $$;

-- A manager resolves one quarantined (or mislinked) row, with a reason. The
-- target episode must be the same tenant and VIN as the row.
CREATE OR REPLACE FUNCTION public.vehicle_instance_relink_evidence(
  p_table text, p_row_id uuid, p_instance_id uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_vin_col text; v_tenant uuid; v_vin text; v_before uuid; v_inst public.vehicle_instances%ROWTYPE;
BEGIN
  SELECT vin_column INTO v_vin_col FROM public.vehicle_instance_evidence_tables()
   WHERE table_name = p_table AND table_name <> 'vehicle_delivery_clearance';
  IF v_vin_col IS NULL THEN RAISE EXCEPTION 'unknown_evidence_table'; END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 10 THEN RAISE EXCEPTION 'reason_required'; END IF;
  EXECUTE format('SELECT tenant_id, upper(trim(%I)), vehicle_instance_id FROM public.%I WHERE id = $1 FOR UPDATE', v_vin_col, p_table)
    INTO v_tenant, v_vin, v_before USING p_row_id;
  IF v_tenant IS NULL THEN RAISE EXCEPTION 'unknown_row'; END IF;
  IF NOT (public.vehicle_instance_is_platform_operator() OR EXISTS (
      SELECT 1 FROM public.tenant_members m
       WHERE m.tenant_id = v_tenant AND m.user_id = (SELECT auth.uid()) AND m.accepted_at IS NOT NULL
         AND lower(trim(m.role)) IN ('owner','admin','general_manager','gsm','used_car_manager','inventory_manager'))) THEN
    RAISE EXCEPTION 'not_authorized';
  END IF;
  IF p_instance_id IS NOT NULL THEN
    SELECT * INTO v_inst FROM public.vehicle_instances WHERE id = p_instance_id;
    IF v_inst.id IS NULL OR v_inst.tenant_id <> v_tenant OR v_inst.vin <> v_vin THEN
      RAISE EXCEPTION 'episode_does_not_match_row';
    END IF;
  END IF;
  PERFORM set_config('vehicle_instance.relink', 'on', true);
  EXECUTE format('UPDATE public.%I SET vehicle_instance_id = $1, vehicle_instance_link = $2 WHERE id = $3', p_table)
    USING p_instance_id, CASE WHEN p_instance_id IS NULL THEN 'quarantined' ELSE 'relinked' END, p_row_id;
  PERFORM set_config('vehicle_instance.relink', '', true);
  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES ('vehicle_evidence_relinked', p_table, p_row_id::text, v_tenant::text, (SELECT auth.uid()),
          jsonb_build_object('vin', v_vin, 'from_instance', v_before, 'to_instance', p_instance_id, 'reason', p_reason));
  BEGIN
    PERFORM public.recompute_delivery_clearance(v_tenant, v_vin);
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN jsonb_build_object('ok', true, 'table', p_table, 'row_id', p_row_id, 'instance_id', p_instance_id);
END; $$;

REVOKE EXECUTE ON FUNCTION public.vehicle_instance_isolation_backfill(uuid, boolean, integer) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.vehicle_instance_isolation_enforce(uuid, boolean) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.vehicle_instance_relink_evidence(text, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vehicle_instance_isolation_backfill(uuid, boolean, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vehicle_instance_isolation_enforce(uuid, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vehicle_instance_relink_evidence(text, uuid, uuid, text) TO authenticated, service_role;

-- ── Gates: one added predicate each, otherwise byte-for-byte the previous
-- definitions.

CREATE OR REPLACE FUNCTION public.recompute_delivery_clearance(p_tenant_id uuid, p_vin text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_vin text := upper(trim(coalesce(p_vin, '')));
  v_condition text;
  v_recall text;
  v_latest_signed public.safety_inspections%ROWTYPE;
  v_workflow_state text;
  v_any boolean;
  v_open_failures boolean;
  v_safety_pending boolean;
  v_safety_declined boolean;
  v_gate_blocked boolean;
  v_state text;
  v_codes text[] := '{}';
  v_prev text;
BEGIN
  IF p_tenant_id IS NULL OR v_vin = '' THEN RAISE EXCEPTION 'tenant_and_vin_required'; END IF;
  IF v_uid IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.tenant_members
    WHERE tenant_id = p_tenant_id AND user_id = v_uid AND accepted_at IS NOT NULL
  ) AND NOT public.has_role(v_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'not_a_member';
  END IF;

  SELECT lower(coalesce(condition, 'used')), coalesce(recall_status, '')
    INTO v_condition, v_recall
    FROM public.vehicle_listings WHERE tenant_id = p_tenant_id AND vin = v_vin LIMIT 1;

  SELECT * INTO v_latest_signed FROM public.safety_inspections
    WHERE tenant_id = p_tenant_id AND vin = v_vin AND status = 'signed'
      AND public.vehicle_evidence_counts(tenant_id, vin, vehicle_instance_id)
    ORDER BY signed_at DESC NULLS LAST, created_at DESC LIMIT 1;

  SELECT inspection_state INTO v_workflow_state FROM public.safety_inspections
    WHERE tenant_id = p_tenant_id AND vin = v_vin AND status <> 'voided'
      AND public.vehicle_evidence_counts(tenant_id, vin, vehicle_instance_id)
    ORDER BY created_at DESC LIMIT 1;
  v_any := FOUND;

  v_open_failures := EXISTS (
    SELECT 1 FROM public.safety_inspection_item_failures
    WHERE tenant_id = p_tenant_id AND vin = v_vin
      AND repair_state <> 'passed_on_reinspection'
      AND public.vehicle_evidence_counts(tenant_id, vin, vehicle_instance_id));

  v_safety_pending := EXISTS (
    SELECT 1 FROM public.service_requests r
    WHERE r.tenant_id = p_tenant_id AND r.vin = v_vin
      AND r.is_safety AND r.status IN ('pending','clarify')
      AND public.vehicle_evidence_counts(r.tenant_id, r.vin, r.vehicle_instance_id));
  v_safety_declined := EXISTS (
    SELECT 1 FROM public.service_requests r
    WHERE r.tenant_id = p_tenant_id AND r.vin = v_vin
      AND r.is_safety AND r.status = 'declined'
      AND public.vehicle_evidence_counts(r.tenant_id, r.vin, r.vehicle_instance_id)
      AND (r.inspection_item_id IS NULL OR EXISTS (
        SELECT 1 FROM public.safety_inspection_item_failures f
        WHERE f.id = r.inspection_item_id
          AND f.repair_state <> 'passed_on_reinspection')));

  v_gate_blocked := public.get_ready_blocks_finalize(p_tenant_id, v_vin);

  IF v_condition IS NOT NULL AND v_condition NOT IN ('used','cpo','certified') THEN
    IF v_gate_blocked THEN
      v_state := 'blocked_k208_not_executed';
      v_codes := array_append(v_codes, 'FINALIZE_GATE_BLOCKED');
    ELSE
      v_state := 'cleared_for_delivery';
      v_codes := array_append(v_codes, 'NOT_APPLICABLE_NEW_VEHICLE');
    END IF;
  ELSIF (v_latest_signed.id IS NOT NULL AND v_latest_signed.result = 'fail') OR v_open_failures
        OR v_safety_pending OR v_safety_declined THEN
    v_state := 'blocked_failed_items';
    IF v_latest_signed.id IS NOT NULL AND v_latest_signed.result = 'fail' THEN
      v_codes := array_append(v_codes, 'SIGNED_INSPECTION_FAILED');
    END IF;
    IF v_open_failures THEN v_codes := array_append(v_codes, 'FAILED_ITEMS_OPEN'); END IF;
    IF v_safety_pending THEN v_codes := array_append(v_codes, 'SAFETY_REQUEST_PENDING'); END IF;
    IF v_safety_declined THEN v_codes := array_append(v_codes, 'SAFETY_DECLINED_UNRESOLVED'); END IF;
  ELSIF v_recall ILIKE '%do_not_drive%' OR v_recall ILIKE '%do-not-drive%' THEN
    v_state := 'blocked_failed_items';
    v_codes := array_append(v_codes, 'RECALL_DO_NOT_DRIVE');
  ELSIF NOT v_any OR coalesce(v_workflow_state, 'not_started') = 'not_started' THEN
    v_state := 'blocked_inspection_not_started';
    v_codes := array_append(v_codes, 'INSPECTION_NOT_STARTED');
  ELSIF v_workflow_state IN ('in_progress','repairs_in_progress','ready_for_reinspection') THEN
    v_state := 'blocked_inspection_in_progress';
    v_codes := array_append(v_codes,
      CASE WHEN v_workflow_state = 'ready_for_reinspection'
           THEN 'REINSPECTION_REQUIRED' ELSE 'INSPECTION_IN_PROGRESS' END);
  ELSIF v_gate_blocked THEN
    v_state := 'blocked_k208_not_executed';
    v_codes := array_append(v_codes, 'K208_READY_NOT_EXECUTED');
  ELSIF v_latest_signed.id IS NULL THEN
    v_state := 'blocked_k208_not_executed';
    v_codes := array_append(v_codes, 'K208_READY_NOT_EXECUTED');
  ELSE
    v_state := 'cleared_for_delivery';
  END IF;

  SELECT state INTO v_prev FROM public.vehicle_delivery_clearance
    WHERE tenant_id = p_tenant_id AND vin = v_vin;

  INSERT INTO public.vehicle_delivery_clearance AS c (tenant_id, vin, state, reason_codes, computed_at, vehicle_instance_id)
  VALUES (p_tenant_id, v_vin, v_state, v_codes, now(), public.active_vehicle_instance(p_tenant_id, v_vin))
  ON CONFLICT (tenant_id, vin) DO UPDATE
    SET state = EXCLUDED.state, reason_codes = EXCLUDED.reason_codes, computed_at = now(),
        vehicle_instance_id = EXCLUDED.vehicle_instance_id;

  IF v_prev IS DISTINCT FROM v_state THEN
    BEGIN
      INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
      VALUES ('delivery_clearance_changed', 'vehicle', v_vin, p_tenant_id::text, v_uid,
              jsonb_build_object('prev_state', v_prev, 'new_state', v_state, 'reason_codes', to_jsonb(v_codes)));
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  RETURN jsonb_build_object('ok', true, 'state', v_state, 'reason_codes', to_jsonb(v_codes));
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_ready_blocks_finalize(_tenant_id uuid, _vin text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_require boolean; v_require_cert boolean; v_condition text;
        v_vin text := upper(coalesce(_vin, '')); v_k208 boolean := false;
BEGIN
  IF _tenant_id IS NULL OR v_vin = '' THEN RETURN false; END IF;

  SELECT (settings ->> 'require_safety_inspection')::boolean,
         (settings ->> 'require_k208_licensee_certification')::boolean
    INTO v_require, v_require_cert
    FROM public.dealer_profiles WHERE tenant_id = _tenant_id;

  IF v_require IS TRUE OR v_require_cert IS TRUE THEN
    SELECT lower(coalesce(condition, 'used')) INTO v_condition
      FROM public.vehicle_listings WHERE tenant_id = _tenant_id AND vin = v_vin LIMIT 1;

    IF FOUND AND v_condition IN ('used','cpo','certified') THEN
      IF v_require IS TRUE THEN
        IF NOT public.k208_authority_configured(_tenant_id) THEN
          v_k208 := NOT EXISTS (
            SELECT 1 FROM public.safety_inspections
            WHERE tenant_id = _tenant_id AND vin = v_vin AND status = 'signed'
              AND result IS DISTINCT FROM 'fail'
              AND public.vehicle_evidence_counts(tenant_id, vin, vehicle_instance_id)
          );
        ELSE
          v_k208 := NOT EXISTS (
            SELECT 1 FROM public.safety_inspections si
            WHERE si.tenant_id = _tenant_id AND si.vin = v_vin AND si.status = 'signed'
              AND si.result IS DISTINCT FROM 'fail'
              AND public.vehicle_evidence_counts(si.tenant_id, si.vin, si.vehicle_instance_id)
              AND public.k208_signer_allowed(_tenant_id, si.created_by)
          );
        END IF;
      END IF;

      IF NOT v_k208 AND v_require_cert IS TRUE THEN
        v_k208 := NOT EXISTS (
          SELECT 1 FROM public.safety_inspections
          WHERE tenant_id = _tenant_id AND vin = v_vin AND status = 'signed'
            AND result IS DISTINCT FROM 'fail'
            AND public.vehicle_evidence_counts(tenant_id, vin, vehicle_instance_id)
            AND licensee_certified_at IS NOT NULL
        );
      END IF;
    END IF;
  END IF;

  IF v_k208 THEN RETURN true; END IF;

  RETURN public.installs_block_finalize(_tenant_id, v_vin);
END;
$function$;

CREATE OR REPLACE FUNCTION public.installs_block_finalize(_tenant_id uuid, _vin text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_require boolean; v_vin text := upper(coalesce(_vin, '')); v_snap jsonb;
BEGIN
  IF _tenant_id IS NULL OR v_vin = '' THEN RETURN false; END IF;
  SELECT (settings ->> 'require_install_verification')::boolean INTO v_require
    FROM public.dealer_profiles WHERE tenant_id = _tenant_id;
  IF v_require IS NOT TRUE THEN RETURN false; END IF;     -- default off

  SELECT products_snapshot INTO v_snap
    FROM public.addendums
    WHERE tenant_id = _tenant_id AND vehicle_vin = v_vin
      AND public.vehicle_evidence_counts(tenant_id, vehicle_vin, vehicle_instance_id)
    ORDER BY created_at DESC
    LIMIT 1;
  IF v_snap IS NULL OR jsonb_typeof(v_snap) <> 'array' THEN RETURN false; END IF;

  -- Block if any installed (pre-installed) line has no matching verified proof.
  RETURN EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_snap) prod
    WHERE coalesce(prod->>'badge_type', 'installed') = 'installed'
      AND coalesce(btrim(prod->>'name'), '') <> ''
      AND NOT EXISTS (
        SELECT 1 FROM public.install_proofs ip
        WHERE ip.tenant_id = _tenant_id AND upper(ip.vehicle_vin) = v_vin
          AND ip.is_verified = true
          AND public.vehicle_evidence_counts(ip.tenant_id, ip.vehicle_vin, ip.vehicle_instance_id)
          AND lower(btrim(ip.product_name)) = lower(btrim(prod->>'name'))
      )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.mark_vehicle_retail_ready(p_vehicle_id uuid, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_row public.vehicle_lifecycle%ROWTYPE;
  v_authorized boolean;
  v_cl_state text;
  v_cl_codes text[];
  v_certified_at timestamptz;
  v_member record;
BEGIN
  SELECT * INTO v_row FROM public.vehicle_lifecycle WHERE vehicle_id = p_vehicle_id FOR UPDATE;
  IF v_row.id IS NULL THEN RAISE EXCEPTION 'lifecycle row not found'; END IF;
  IF v_uid IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.tenant_members tm
      WHERE tm.tenant_id = v_row.tenant_id AND tm.user_id = v_uid AND tm.accepted_at IS NOT NULL
        AND lower(trim(tm.role)) IN ('owner','general_manager','gsm','admin','manager','used_car_manager','inventory_manager','sales_manager')
    ) OR public.has_role(v_uid, 'admin'::public.app_role) INTO v_authorized;
    IF NOT v_authorized THEN RAISE EXCEPTION 'not_authorized'; END IF;
  END IF;
  IF v_row.state = 'RETAIL_READY' THEN
    RETURN jsonb_build_object('ok', true, 'already', true, 'retail_ready_at', v_row.retail_ready_at);
  END IF;
  IF v_row.state IN ('AWAITING_MANAGER_AUTHORIZATION','ON_HOLD','WHOLESALE','REMOVED') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_eligible', 'state', v_row.state);
  END IF;
  SELECT c.state, c.reason_codes INTO v_cl_state, v_cl_codes
    FROM public.vehicle_delivery_clearance c
    WHERE c.tenant_id = v_row.tenant_id AND c.vin = v_row.vin
      AND public.vehicle_evidence_counts(c.tenant_id, c.vin, c.vehicle_instance_id);
  IF coalesce(v_cl_state, '') <> 'cleared_for_delivery' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_cleared',
      'blockers', to_jsonb(coalesce(v_cl_codes, '{}'::text[])));
  END IF;
  SELECT s.licensee_certified_at INTO v_certified_at
    FROM public.safety_inspections s
    WHERE s.tenant_id = v_row.tenant_id AND s.vin = v_row.vin
      AND s.status = 'signed' AND lower(coalesce(s.result, '')) <> 'fail'
      AND public.vehicle_evidence_counts(s.tenant_id, s.vin, s.vehicle_instance_id)
    ORDER BY s.signed_at DESC NULLS LAST, s.created_at DESC LIMIT 1;
  IF v_certified_at IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_certified');
  END IF;
  UPDATE public.vehicle_lifecycle
  SET state = 'RETAIL_READY', state_changed_by = v_uid, gate_reason = p_note
  WHERE id = v_row.id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES ('vehicle_marked_retail_ready', 'vehicle', v_row.vin, v_row.tenant_id::text, v_uid,
          jsonb_build_object('prev_state', v_row.state, 'note', p_note));
  FOR v_member IN
    SELECT tm.user_id FROM public.tenant_members tm
    WHERE tm.tenant_id = v_row.tenant_id AND tm.accepted_at IS NOT NULL
      AND lower(trim(tm.role)) IN ('sales_manager','gsm','general_manager','owner')
  LOOP
    INSERT INTO public.user_notifications (tenant_id, user_id, type, dedupe_key, vin, payload)
    VALUES (v_row.tenant_id, v_member.user_id, 'vehicle_retail_ready',
            'vehicle_retail_ready:' || v_row.tenant_id || ':' || v_row.vin || ':' || v_member.user_id,
            v_row.vin, jsonb_build_object('note', p_note))
    ON CONFLICT (dedupe_key) DO NOTHING;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'state', 'RETAIL_READY');
END; $$;

REVOKE ALL ON FUNCTION public.mark_vehicle_retail_ready(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_vehicle_retail_ready(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.recompute_delivery_clearance(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_ready_blocks_finalize(uuid, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.installs_block_finalize(uuid, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
