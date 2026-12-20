-- A4 Evidence integrity: append-only evidence, server-computed hashes,
-- retention and legal hold.
--
--   * evidence_integrity_tables registers each evidence table: which columns
--     may still change after insert (workflow columns such as an SB 766
--     return status), which foreign keys may only be cleared by an ON DELETE
--     SET NULL, and which columns may be filled once (audit_log's chain).
--   * evidence_append_only_guard refuses every other UPDATE and every DELETE
--     on those tables. A delete is possible only inside
--     evidence_retention_purge, past the tenant's retention period, and never
--     for a record under legal hold. Because tenant deletes cascade into some
--     of these tables, a tenant that holds evidence can no longer be deleted
--     outright; that is intended.
--   * evidence_ledger is a per-tenant hash chain written by the server on
--     every insert. row_hash is SHA-256 of the row as stored (workflow
--     columns excluded), so neither the client nor a later edit chooses it.
--     evidence_verify_ledger recomputes every hash and reports changed,
--     missing and chain-broken records.
--   * server_ip on signings, signature evidence and install proofs is taken
--     from the request headers the server received. A client-supplied IP is
--     kept in its existing column as what the client reported.
--   * evidence_legal_holds (tenant-wide or per VIN) block retention purges.
--     Placing and releasing a hold are recorded; a hold row is never deleted.
--   * evidence_retention_policy: 7 years by default and as the floor. Purge
--     is a dry run unless a platform operator applies it; each purged row
--     leaves a 'purged' entry in the ledger.
--
-- Idempotent. Destroys nothing. Existing rows are protected by the guard
-- from the moment this applies; evidence_ledger_backfill(tenant) adds hashes
-- for rows recorded before it.

DO $$
BEGIN
  IF to_regprocedure('public.vehicle_instance_is_platform_operator()') IS NULL THEN
    RAISE EXCEPTION 'apply 20261206210000_vehicle_instance_evidence_isolation.sql first';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.evidence_integrity_tables (
  table_name          text PRIMARY KEY,
  tenant_column       text NOT NULL DEFAULT 'tenant_id',
  vin_column          text,
  time_column         text NOT NULL DEFAULT 'created_at',
  mutable_columns     text[] NOT NULL DEFAULT '{}',
  nullable_fk_columns text[] NOT NULL DEFAULT '{}',
  set_once_columns    text[] NOT NULL DEFAULT '{}',
  guarded             boolean NOT NULL DEFAULT true,
  ledgered            boolean NOT NULL DEFAULT true,
  purgeable           boolean NOT NULL DEFAULT true
);

INSERT INTO public.evidence_integrity_tables
  (table_name, vin_column, time_column, mutable_columns, nullable_fk_columns, set_once_columns, guarded, ledgered, purgeable)
VALUES
  ('signature_evidence', 'vin', 'created_at', '{}', '{}', '{}', true, true, true),
  ('install_proofs', 'vehicle_vin', 'created_at', '{}', '{}', '{}', true, true, true),
  ('evidence_receipts', 'vin', 'created_at', '{}', '{}', '{}', true, true, true),
  ('advertised_prices', 'vin', 'created_at',
     '{listing_promotion,listing_promotion_detail,captured_method,source_channel}', '{}', '{}', true, true, true),
  ('addendum_signings', 'vin', 'signed_at',
     '{return_status,return_requested_at,return_completed_at,return_reason,return_restocking_fee}',
     '{addendum_id,deal_token_id,vehicle_listing_id,prep_sign_off_id}', '{}', true, true, true),
  ('audit_log', NULL, 'created_at', '{}', '{}', '{prev_hash,row_hash}', true, false, false),
  ('deal_versions', 'vin', 'created_at', '{}', '{}', '{}', false, true, false),
  ('consent_item_events', 'vin', 'decided_at', '{}', '{}', '{}', false, true, false)
ON CONFLICT (table_name) DO UPDATE SET
  tenant_column = EXCLUDED.tenant_column, vin_column = EXCLUDED.vin_column,
  time_column = EXCLUDED.time_column, mutable_columns = EXCLUDED.mutable_columns,
  nullable_fk_columns = EXCLUDED.nullable_fk_columns, set_once_columns = EXCLUDED.set_once_columns,
  guarded = EXCLUDED.guarded, ledgered = EXCLUDED.ledgered, purgeable = EXCLUDED.purgeable;

CREATE TABLE IF NOT EXISTS public.evidence_ledger (
  seq          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id    uuid NOT NULL,
  source_table text NOT NULL,
  source_id    uuid NOT NULL,
  event        text NOT NULL CHECK (event IN ('recorded', 'purged')),
  row_hash     text NOT NULL,
  prev_hash    text,
  chain_hash   text NOT NULL,
  backfilled   boolean NOT NULL DEFAULT false,
  recorded_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_table, source_id, event)
);
CREATE INDEX IF NOT EXISTS idx_evidence_ledger_tenant_seq ON public.evidence_ledger (tenant_id, seq);

CREATE TABLE IF NOT EXISTS public.evidence_legal_holds (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL,
  vin            text,
  reason         text NOT NULL CHECK (length(trim(reason)) >= 10),
  placed_by      uuid,
  placed_at      timestamptz NOT NULL DEFAULT now(),
  released_at    timestamptz,
  released_by    uuid,
  release_reason text,
  CHECK (vin IS NULL OR vin = upper(trim(vin))),
  CHECK ((released_at IS NULL) = (release_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_evidence_legal_holds_active ON public.evidence_legal_holds (tenant_id, vin) WHERE released_at IS NULL;

CREATE TABLE IF NOT EXISTS public.evidence_retention_policy (
  tenant_id       uuid PRIMARY KEY,
  retention_years integer NOT NULL DEFAULT 7 CHECK (retention_years BETWEEN 7 AND 50),
  updated_by      uuid,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['evidence_integrity_tables','evidence_ledger','evidence_legal_holds','evidence_retention_policy'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM sandbox_exec', t);
    END IF;
  END LOOP;
END $$;

DROP POLICY IF EXISTS "evidence_integrity_tables_read" ON public.evidence_integrity_tables;
CREATE POLICY "evidence_integrity_tables_read" ON public.evidence_integrity_tables
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "evidence_ledger_tenant_read" ON public.evidence_ledger;
CREATE POLICY "evidence_ledger_tenant_read" ON public.evidence_ledger
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM public.tenant_members WHERE user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS "evidence_legal_holds_tenant_read" ON public.evidence_legal_holds;
CREATE POLICY "evidence_legal_holds_tenant_read" ON public.evidence_legal_holds
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM public.tenant_members WHERE user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS "evidence_retention_policy_tenant_read" ON public.evidence_retention_policy;
CREATE POLICY "evidence_retention_policy_tenant_read" ON public.evidence_retention_policy
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM public.tenant_members WHERE user_id = (SELECT auth.uid())));

-- Server-observed request IP --------------------------------------------------

CREATE OR REPLACE FUNCTION public.request_client_ip()
RETURNS TABLE (ip text, source text) LANGUAGE sql STABLE SET search_path = public AS $$
  WITH h AS (SELECT nullif(current_setting('request.headers', true), '')::jsonb AS j),
       c AS (
         SELECT nullif(trim(j->>'cf-connecting-ip'), '') AS cf,
                nullif(trim(split_part(coalesce(j->>'x-forwarded-for', ''), ',', 1)), '') AS xff,
                nullif(trim(j->>'x-real-ip'), '') AS xr
           FROM h)
  SELECT coalesce(cf, xff, xr),
         CASE WHEN cf IS NOT NULL THEN 'cf-connecting-ip'
              WHEN xff IS NOT NULL THEN 'x-forwarded-for'
              WHEN xr IS NOT NULL THEN 'x-real-ip'
              ELSE 'none' END
    FROM c;
$$;

CREATE OR REPLACE FUNCTION public.evidence_stamp_server_ip()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_ip text; v_src text;
BEGIN
  IF coalesce(current_setting('role', true), '') = 'service_role'
     OR coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '') = 'service_role' THEN
    -- A server function's request carries the function's address, not the
    -- customer's: record that rather than a misleading IP.
    NEW.server_ip := NULL;
    NEW.server_ip_source := 'server_function';
  ELSE
    SELECT ip, source INTO v_ip, v_src FROM public.request_client_ip();
    NEW.server_ip := v_ip;
    NEW.server_ip_source := v_src;
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['addendum_signings','signature_evidence','install_proofs'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS server_ip text', t);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS server_ip_source text', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_evidence_stamp_server_ip ON public.%I', t);
    EXECUTE format('CREATE TRIGGER trg_evidence_stamp_server_ip BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.evidence_stamp_server_ip()', t);
  END LOOP;
END $$;

-- Hashing ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._evidence_row_hash(p_table text, p_row jsonb)
RETURNS text LANGUAGE plpgsql STABLE SET search_path = public, extensions AS $$
DECLARE r public.evidence_integrity_tables; v_row jsonb;
BEGIN
  SELECT * INTO r FROM public.evidence_integrity_tables WHERE table_name = p_table;
  v_row := p_row - r.mutable_columns - r.nullable_fk_columns - r.set_once_columns
                 - ARRAY['vehicle_instance_id', 'vehicle_instance_link'];
  RETURN encode(digest(p_table || '|' || v_row::text, 'sha256'), 'hex');
END $$;

CREATE OR REPLACE FUNCTION public._evidence_ledger_append(
  p_tenant uuid, p_table text, p_id uuid, p_event text, p_row_hash text, p_backfilled boolean
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_prev text; v_tenant uuid := coalesce(p_tenant, '00000000-0000-0000-0000-000000000000');
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('evidence_ledger:' || v_tenant::text, 0));
  SELECT chain_hash INTO v_prev FROM public.evidence_ledger
   WHERE tenant_id = v_tenant ORDER BY seq DESC LIMIT 1;
  INSERT INTO public.evidence_ledger (tenant_id, source_table, source_id, event, row_hash, prev_hash, chain_hash, backfilled)
  VALUES (v_tenant, p_table, p_id, p_event, p_row_hash, v_prev,
          encode(digest(coalesce(v_prev, 'GENESIS') || '|' || p_event || '|' || p_table || '|' || p_id::text || '|' || p_row_hash, 'sha256'), 'hex'),
          p_backfilled)
  ON CONFLICT (source_table, source_id, event) DO NOTHING;
END $$;

-- Timestamps hash in UTC whatever the caller's session time zone.
CREATE OR REPLACE FUNCTION public.evidence_ledger_record()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions SET "TimeZone" = 'UTC' AS $$
DECLARE v_row jsonb := to_jsonb(NEW); v_col text;
BEGIN
  SELECT tenant_column INTO v_col FROM public.evidence_integrity_tables WHERE table_name = TG_TABLE_NAME;
  PERFORM public._evidence_ledger_append(nullif(v_row->>v_col, '')::uuid, TG_TABLE_NAME, (v_row->>'id')::uuid,
                                         'recorded', public._evidence_row_hash(TG_TABLE_NAME, v_row), false);
  RETURN NULL;
END $$;

-- Append-only guard -----------------------------------------------------------

CREATE OR REPLACE FUNCTION public.evidence_row_on_hold(p_tenant uuid, p_vin text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.evidence_legal_holds h
     WHERE h.tenant_id = p_tenant AND h.released_at IS NULL
       AND (h.vin IS NULL OR h.vin = upper(trim(coalesce(p_vin, '')))));
$$;

CREATE OR REPLACE FUNCTION public._evidence_table_config(p_table text)
RETURNS public.evidence_integrity_tables LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT * FROM public.evidence_integrity_tables WHERE table_name = p_table;
$$;

-- SECURITY INVOKER on purpose: current_user must be the caller, so a
-- retention delete is honoured only inside evidence_retention_purge.
CREATE OR REPLACE FUNCTION public.evidence_append_only_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  r public.evidence_integrity_tables;
  v_old jsonb := to_jsonb(OLD);
  v_new jsonb;
  c text;
BEGIN
  r := public._evidence_table_config(TG_TABLE_NAME);
  IF TG_OP = 'DELETE' THEN
    IF coalesce(current_setting('evidence.retention_purge', true), '') = 'on'
       AND current_user NOT IN ('anon', 'authenticated', 'sandbox_exec')
       AND NOT public.evidence_row_on_hold(nullif(v_old->>r.tenant_column, '')::uuid,
                                           CASE WHEN r.vin_column IS NULL THEN NULL ELSE v_old->>r.vin_column END) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'evidence_append_only: % records cannot be deleted', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_new := to_jsonb(NEW);
  FOREACH c IN ARRAY r.nullable_fk_columns LOOP
    IF (v_new->c) IS DISTINCT FROM (v_old->c) AND v_new->>c IS NOT NULL THEN
      RAISE EXCEPTION 'evidence_append_only: %.% can only be cleared', TG_TABLE_NAME, c
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END LOOP;
  FOREACH c IN ARRAY r.set_once_columns LOOP
    IF (v_new->c) IS DISTINCT FROM (v_old->c) AND v_old->>c IS NOT NULL THEN
      RAISE EXCEPTION 'evidence_append_only: %.% is already set', TG_TABLE_NAME, c
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END LOOP;
  IF (v_new - r.mutable_columns - r.nullable_fk_columns - r.set_once_columns
            - ARRAY['vehicle_instance_id', 'vehicle_instance_link'])
     IS DISTINCT FROM
     (v_old - r.mutable_columns - r.nullable_fk_columns - r.set_once_columns
            - ARRAY['vehicle_instance_id', 'vehicle_instance_link']) THEN
    RAISE EXCEPTION 'evidence_append_only: % records cannot be changed', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM public.evidence_integrity_tables LOOP
    IF to_regclass('public.' || r.table_name) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS trg_evidence_append_only ON public.%I', r.table_name);
    IF r.guarded THEN
      EXECUTE format('CREATE TRIGGER trg_evidence_append_only BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.evidence_append_only_guard()', r.table_name);
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS trg_evidence_ledger_record ON public.%I', r.table_name);
    IF r.ledgered THEN
      EXECUTE format('CREATE TRIGGER trg_evidence_ledger_record AFTER INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.evidence_ledger_record()', r.table_name);
    END IF;
    EXECUTE format('REVOKE TRUNCATE ON public.%I FROM anon, authenticated', r.table_name);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.%I FROM sandbox_exec', r.table_name);
    END IF;
  END LOOP;
END $$;

-- The ledger and hold records are themselves append-only (a hold may be
-- released once).
CREATE OR REPLACE FUNCTION public.evidence_ledger_immutable()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'evidence_append_only: evidence_ledger entries cannot be changed or deleted'
    USING ERRCODE = 'insufficient_privilege';
END $$;
DROP TRIGGER IF EXISTS trg_evidence_ledger_immutable ON public.evidence_ledger;
CREATE TRIGGER trg_evidence_ledger_immutable BEFORE UPDATE OR DELETE ON public.evidence_ledger
  FOR EACH ROW EXECUTE FUNCTION public.evidence_ledger_immutable();

CREATE OR REPLACE FUNCTION public.evidence_legal_hold_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'evidence_append_only: legal holds cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.released_at IS NOT NULL
     OR (to_jsonb(NEW) - ARRAY['released_at','released_by','release_reason'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['released_at','released_by','release_reason']) THEN
    RAISE EXCEPTION 'evidence_append_only: a legal hold can only be released, once' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_evidence_legal_hold_guard ON public.evidence_legal_holds;
CREATE TRIGGER trg_evidence_legal_hold_guard BEFORE UPDATE OR DELETE ON public.evidence_legal_holds
  FOR EACH ROW EXECUTE FUNCTION public.evidence_legal_hold_guard();

-- Authority -------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._evidence_is_tenant_role(p_tenant uuid, p_roles text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.vehicle_instance_is_platform_operator() OR EXISTS (
    SELECT 1 FROM public.tenant_members m
     WHERE m.tenant_id = p_tenant AND m.user_id = (SELECT auth.uid()) AND m.accepted_at IS NOT NULL
       AND lower(trim(m.role)) = ANY (p_roles));
$$;

CREATE OR REPLACE FUNCTION public.evidence_place_legal_hold(p_tenant uuid, p_vin text, p_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT public._evidence_is_tenant_role(p_tenant, ARRAY['owner','admin','general_manager']) THEN
    RAISE EXCEPTION 'not_authorized';
  END IF;
  IF length(trim(coalesce(p_reason, ''))) < 10 THEN RAISE EXCEPTION 'reason_required'; END IF;
  INSERT INTO public.evidence_legal_holds (tenant_id, vin, reason, placed_by)
  VALUES (p_tenant, nullif(upper(trim(coalesce(p_vin, ''))), ''), trim(p_reason), (SELECT auth.uid()))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.evidence_release_legal_hold(p_hold_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_hold public.evidence_legal_holds;
BEGIN
  SELECT * INTO v_hold FROM public.evidence_legal_holds WHERE id = p_hold_id FOR UPDATE;
  IF v_hold.id IS NULL THEN RAISE EXCEPTION 'hold_not_found'; END IF;
  IF NOT public._evidence_is_tenant_role(v_hold.tenant_id, ARRAY['owner','admin']) THEN
    RAISE EXCEPTION 'not_authorized';
  END IF;
  IF length(trim(coalesce(p_reason, ''))) < 10 THEN RAISE EXCEPTION 'reason_required'; END IF;
  IF v_hold.released_at IS NOT NULL THEN RAISE EXCEPTION 'hold_already_released'; END IF;
  UPDATE public.evidence_legal_holds
     SET released_at = now(), released_by = (SELECT auth.uid()), release_reason = trim(p_reason)
   WHERE id = p_hold_id;
END $$;

CREATE OR REPLACE FUNCTION public.evidence_set_retention_years(p_tenant uuid, p_years integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public._evidence_is_tenant_role(p_tenant, ARRAY['owner','admin']) THEN RAISE EXCEPTION 'not_authorized'; END IF;
  IF p_years IS NULL OR p_years < 7 OR p_years > 50 THEN RAISE EXCEPTION 'retention_years_out_of_range'; END IF;
  INSERT INTO public.evidence_retention_policy (tenant_id, retention_years, updated_by)
  VALUES (p_tenant, p_years, (SELECT auth.uid()))
  ON CONFLICT (tenant_id) DO UPDATE SET retention_years = EXCLUDED.retention_years,
    updated_by = EXCLUDED.updated_by, updated_at = now();
END $$;

-- Verification ----------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.evidence_verify_ledger(p_tenant uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions SET "TimeZone" = 'UTC' AS $$
DECLARE
  e record; v_prev text; v_expect text; v_row jsonb;
  n_checked int := 0; n_intact int := 0; n_changed int := 0; n_missing int := 0; n_breaks int := 0; n_purged int := 0;
  v_problems jsonb := '[]'::jsonb;
BEGIN
  IF NOT public._evidence_is_tenant_role(p_tenant, ARRAY['owner','admin','general_manager','gsm','used_car_manager','inventory_manager']) THEN
    RAISE EXCEPTION 'not_authorized';
  END IF;
  FOR e IN SELECT * FROM public.evidence_ledger WHERE tenant_id = p_tenant ORDER BY seq LOOP
    n_checked := n_checked + 1;
    v_expect := encode(digest(coalesce(v_prev, 'GENESIS') || '|' || e.event || '|' || e.source_table || '|' || e.source_id::text || '|' || e.row_hash, 'sha256'), 'hex');
    IF e.prev_hash IS DISTINCT FROM v_prev OR e.chain_hash <> v_expect THEN
      n_breaks := n_breaks + 1;
      v_problems := v_problems || jsonb_build_object('seq', e.seq, 'problem', 'chain_break');
    END IF;
    v_prev := e.chain_hash;
    IF e.event = 'purged' THEN n_purged := n_purged + 1; CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM public.evidence_ledger p WHERE p.source_table = e.source_table
                 AND p.source_id = e.source_id AND p.event = 'purged') THEN
      CONTINUE;
    END IF;
    EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE t.id = $1', e.source_table) INTO v_row USING e.source_id;
    IF v_row IS NULL THEN
      n_missing := n_missing + 1;
      v_problems := v_problems || jsonb_build_object('seq', e.seq, 'table', e.source_table, 'id', e.source_id, 'problem', 'missing');
    ELSIF public._evidence_row_hash(e.source_table, v_row) <> e.row_hash THEN
      n_changed := n_changed + 1;
      v_problems := v_problems || jsonb_build_object('seq', e.seq, 'table', e.source_table, 'id', e.source_id, 'problem', 'changed');
    ELSE
      n_intact := n_intact + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('tenant_id', p_tenant, 'checked', n_checked, 'intact', n_intact,
    'changed', n_changed, 'missing', n_missing, 'chain_breaks', n_breaks, 'purged', n_purged,
    'ok', (n_changed + n_missing + n_breaks) = 0,
    'problems', (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM (SELECT x FROM jsonb_array_elements(v_problems) x LIMIT 50) s));
END $$;

-- Hashes rows recorded before this migration, oldest first. Platform operator.
CREATE OR REPLACE FUNCTION public.evidence_ledger_backfill(p_tenant uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions SET "TimeZone" = 'UTC' AS $$
DECLARE r public.evidence_integrity_tables; x record; v_out jsonb := '{}'::jsonb; n int;
BEGIN
  IF NOT public.vehicle_instance_is_platform_operator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
  FOR r IN SELECT * FROM public.evidence_integrity_tables WHERE ledgered ORDER BY table_name LOOP
    IF to_regclass('public.' || r.table_name) IS NULL THEN CONTINUE; END IF;
    n := 0;
    FOR x IN EXECUTE format(
      'SELECT t.id, to_jsonb(t) AS j FROM public.%1$I t
        WHERE t.%2$I = $1
          AND NOT EXISTS (SELECT 1 FROM public.evidence_ledger l WHERE l.source_table = %3$L AND l.source_id = t.id)
        ORDER BY t.%4$I, t.id', r.table_name, r.tenant_column, r.table_name, r.time_column) USING p_tenant
    LOOP
      PERFORM public._evidence_ledger_append(p_tenant, r.table_name, x.id, 'recorded',
                                             public._evidence_row_hash(r.table_name, x.j), true);
      n := n + 1;
    END LOOP;
    v_out := v_out || jsonb_build_object(r.table_name, n);
  END LOOP;
  RETURN v_out;
END $$;

-- Retention -------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.evidence_retention_purge(p_tenant uuid, p_apply boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions SET "TimeZone" = 'UTC' AS $$
DECLARE
  r public.evidence_integrity_tables; x record;
  v_years int; v_cutoff timestamptz; v_out jsonb := '{}'::jsonb;
  n_eligible int; n_held int; n_purged int; n_blocked int;
BEGIN
  IF p_apply THEN
    IF NOT public.vehicle_instance_is_platform_operator() THEN RAISE EXCEPTION 'not_authorized'; END IF;
  ELSIF NOT public._evidence_is_tenant_role(p_tenant, ARRAY['owner','admin']) THEN
    RAISE EXCEPTION 'not_authorized';
  END IF;
  SELECT coalesce((SELECT retention_years FROM public.evidence_retention_policy WHERE tenant_id = p_tenant), 7) INTO v_years;
  v_cutoff := now() - make_interval(years => v_years);
  FOR r IN SELECT * FROM public.evidence_integrity_tables WHERE purgeable ORDER BY table_name LOOP
    IF to_regclass('public.' || r.table_name) IS NULL THEN CONTINUE; END IF;
    n_eligible := 0; n_held := 0; n_purged := 0; n_blocked := 0;
    FOR x IN EXECUTE format(
      'SELECT t.id, to_jsonb(t) AS j FROM public.%1$I t WHERE t.%2$I = $1 AND t.%3$I < $2 ORDER BY t.%3$I, t.id',
      r.table_name, r.tenant_column, r.time_column) USING p_tenant, v_cutoff
    LOOP
      IF public.evidence_row_on_hold(p_tenant, CASE WHEN r.vin_column IS NULL THEN NULL ELSE x.j->>r.vin_column END) THEN
        n_held := n_held + 1; CONTINUE;
      END IF;
      n_eligible := n_eligible + 1;
      IF p_apply THEN
        BEGIN
          PERFORM set_config('evidence.retention_purge', 'on', true);
          PERFORM public._evidence_ledger_append(p_tenant, r.table_name, x.id, 'purged',
                                                 public._evidence_row_hash(r.table_name, x.j), false);
          EXECUTE format('DELETE FROM public.%I WHERE id = $1', r.table_name) USING x.id;
          PERFORM set_config('evidence.retention_purge', 'off', true);
          n_purged := n_purged + 1;
        EXCEPTION WHEN OTHERS THEN
          PERFORM set_config('evidence.retention_purge', 'off', true);
          n_blocked := n_blocked + 1;
        END;
      END IF;
    END LOOP;
    v_out := v_out || jsonb_build_object(r.table_name,
      jsonb_build_object('eligible', n_eligible, 'held', n_held, 'purged', n_purged, 'blocked', n_blocked));
  END LOOP;
  RETURN jsonb_build_object('tenant_id', p_tenant, 'retention_years', v_years, 'cutoff', v_cutoff,
                            'applied', p_apply, 'tables', v_out);
END $$;

-- Grants ----------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.request_client_ip() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._evidence_row_hash(text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._evidence_ledger_append(uuid, text, uuid, text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._evidence_is_tenant_role(uuid, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.evidence_row_on_hold(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._evidence_table_config(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.evidence_row_on_hold(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public._evidence_table_config(text) TO authenticated;
REVOKE ALL ON FUNCTION public.evidence_place_legal_hold(uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.evidence_release_legal_hold(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.evidence_set_retention_years(uuid, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.evidence_verify_ledger(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.evidence_ledger_backfill(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.evidence_retention_purge(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.evidence_place_legal_hold(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.evidence_release_legal_hold(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.evidence_set_retention_years(uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.evidence_verify_ledger(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.evidence_retention_purge(uuid, boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';
