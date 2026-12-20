-- ── MarketPASS Branding: per-rooftop override ─────────────────────────────
--
-- Adds a rooftop level under the dealer-group override saved by
-- 20261207170000. A vehicle prints its rooftop's design, else its dealer
-- group's, else the platform default. A rooftop row is keyed by
-- dealer_stores.id (the id vehicle listings carry in owning_store_id /
-- store_id) and always carries its store's tenant_id.
--
-- Changes no existing row and adds none, so every dealership keeps the design
-- it prints today. The two existing RPCs are replaced only to read and lock
-- the group row (store_id IS NULL) once rooftop rows exist beside it.
-- Rooftop writes go through save_marketpass_rooftop_branding: server role
-- check, the store must belong to the tenant, revision check, audit row.
-- Idempotent. Not applied automatically: see CLAUDE.md.
-- ──────────────────────────────────────────────────────────────────────────

ALTER TABLE public.marketpass_branding_settings
  ADD COLUMN IF NOT EXISTS store_id uuid NULL REFERENCES public.dealer_stores(id) ON DELETE CASCADE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'marketpass_branding_store_has_tenant'
      AND conrelid = 'public.marketpass_branding_settings'::regclass
  ) THEN
    ALTER TABLE public.marketpass_branding_settings
      ADD CONSTRAINT marketpass_branding_store_has_tenant CHECK (store_id IS NULL OR tenant_id IS NOT NULL);
  END IF;
END $$;

-- One group row per tenant and one row per rooftop. The old tenant index
-- would refuse a rooftop row beside its group row, so it is replaced by the
-- same rule limited to group rows.
DROP INDEX IF EXISTS public.marketpass_branding_settings_tenant_uq;
CREATE UNIQUE INDEX IF NOT EXISTS marketpass_branding_settings_group_uq
  ON public.marketpass_branding_settings (tenant_id) WHERE tenant_id IS NOT NULL AND store_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS marketpass_branding_settings_store_uq
  ON public.marketpass_branding_settings (store_id) WHERE store_id IS NOT NULL;

-- Unchanged contract; the group row is now the one with store_id IS NULL.
CREATE OR REPLACE FUNCTION public.get_marketpass_branding(_tenant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_role text;
  v_admin boolean;
  v_sys record;
  v_ten record;
  v_effective text;
BEGIN
  SELECT lower(trim(tm.role)) INTO v_role
    FROM public.tenant_members tm
    WHERE tm.tenant_id = _tenant_id AND tm.user_id = v_uid AND tm.accepted_at IS NOT NULL
    LIMIT 1;
  v_admin := public.has_role(v_uid, 'admin'::public.app_role);
  IF v_role IS NULL AND NOT v_admin THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;

  SELECT variant_id, revision, updated_at INTO v_sys
    FROM public.marketpass_branding_settings WHERE tenant_id IS NULL AND store_id IS NULL;
  SELECT variant_id, revision, updated_at INTO v_ten
    FROM public.marketpass_branding_settings WHERE tenant_id = _tenant_id AND store_id IS NULL;

  v_effective := coalesce(v_ten.variant_id, v_sys.variant_id, 'legacy-panel');

  RETURN jsonb_build_object(
    'tenant_id', _tenant_id,
    'override_id', v_ten.variant_id,
    'override_revision', coalesce(v_ten.revision, 0),
    'override_updated_at', v_ten.updated_at,
    'system_id', v_sys.variant_id,
    'system_revision', coalesce(v_sys.revision, 0),
    'effective_id', v_effective,
    'source', CASE WHEN v_ten.variant_id IS NOT NULL THEN 'dealership'
                   WHEN v_sys.variant_id IS NOT NULL THEN 'system'
                   ELSE 'legacy' END,
    'can_edit_dealership', v_admin OR v_role = ANY (ARRAY['owner','admin','general_manager','gsm','manager']),
    'can_edit_system', v_admin
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.save_marketpass_branding(_tenant_id uuid, _variant_id text, _expected_revision integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_role text;
  v_admin boolean;
  v_row record;
  v_prev text;
  v_rev integer;
BEGIN
  v_admin := public.has_role(v_uid, 'admin'::public.app_role);
  IF _tenant_id IS NULL THEN
    IF NOT v_admin THEN
      RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
    END IF;
  ELSE
    SELECT lower(trim(tm.role)) INTO v_role
      FROM public.tenant_members tm
      WHERE tm.tenant_id = _tenant_id AND tm.user_id = v_uid AND tm.accepted_at IS NOT NULL
      LIMIT 1;
    IF NOT v_admin AND (v_role IS NULL OR NOT (v_role = ANY (ARRAY['owner','admin','general_manager','gsm','manager']))) THEN
      RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF _tenant_id IS NULL THEN
    SELECT id, variant_id, revision INTO v_row
      FROM public.marketpass_branding_settings WHERE tenant_id IS NULL AND store_id IS NULL FOR UPDATE;
  ELSE
    SELECT id, variant_id, revision INTO v_row
      FROM public.marketpass_branding_settings WHERE tenant_id = _tenant_id AND store_id IS NULL FOR UPDATE;
  END IF;

  IF coalesce(v_row.revision, 0) <> coalesce(_expected_revision, -1) THEN
    RAISE EXCEPTION 'stale_revision' USING ERRCODE = '40001',
      DETAIL = format('expected %s, current %s', _expected_revision, coalesce(v_row.revision, 0));
  END IF;

  v_prev := v_row.variant_id;
  IF v_row.id IS NULL THEN
    INSERT INTO public.marketpass_branding_settings (tenant_id, variant_id, revision, updated_by)
    VALUES (_tenant_id, _variant_id, 1, v_uid)
    RETURNING revision INTO v_rev;
  ELSE
    UPDATE public.marketpass_branding_settings
      SET variant_id = _variant_id, revision = revision + 1, updated_by = v_uid, updated_at = now()
      WHERE id = v_row.id
      RETURNING revision INTO v_rev;
  END IF;

  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES ('marketpass_branding_changed',
          CASE WHEN _tenant_id IS NULL THEN 'platform' ELSE 'tenant' END,
          coalesce(_tenant_id::text, 'system'),
          _tenant_id::text, v_uid,
          jsonb_build_object('prev', v_prev, 'next', _variant_id, 'revision', v_rev));

  RETURN jsonb_build_object('variant_id', _variant_id, 'revision', v_rev);
END;
$function$;

-- Read every level for one dealer group: the platform default, the group
-- choice and each active rooftop with its own choice and what it inherits.
CREATE OR REPLACE FUNCTION public.get_marketpass_branding_scopes(_tenant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_role text;
  v_admin boolean;
  v_edit boolean;
  v_sys record;
  v_grp record;
  v_inherited text;
  v_stores jsonb;
BEGIN
  SELECT lower(trim(tm.role)) INTO v_role
    FROM public.tenant_members tm
    WHERE tm.tenant_id = _tenant_id AND tm.user_id = v_uid AND tm.accepted_at IS NOT NULL
    LIMIT 1;
  v_admin := public.has_role(v_uid, 'admin'::public.app_role);
  IF v_role IS NULL AND NOT v_admin THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;
  v_edit := v_admin OR v_role = ANY (ARRAY['owner','admin','general_manager','gsm','manager']);

  SELECT variant_id, revision INTO v_sys
    FROM public.marketpass_branding_settings WHERE tenant_id IS NULL AND store_id IS NULL;
  SELECT variant_id, revision INTO v_grp
    FROM public.marketpass_branding_settings WHERE tenant_id = _tenant_id AND store_id IS NULL;
  v_inherited := coalesce(v_grp.variant_id, v_sys.variant_id, 'legacy-panel');

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'store_id', ds.id,
           'name', ds.display_name,
           'city', ds.city,
           'state', ds.state,
           'override_id', mb.variant_id,
           'override_revision', coalesce(mb.revision, 0),
           'effective_id', coalesce(mb.variant_id, v_inherited),
           'source', CASE WHEN mb.variant_id IS NOT NULL THEN 'rooftop'
                          WHEN v_grp.variant_id IS NOT NULL THEN 'group'
                          WHEN v_sys.variant_id IS NOT NULL THEN 'system'
                          ELSE 'legacy' END
         ) ORDER BY ds.display_name, ds.id), '[]'::jsonb)
    INTO v_stores
    FROM public.dealer_stores ds
    LEFT JOIN public.marketpass_branding_settings mb ON mb.store_id = ds.id AND mb.tenant_id = _tenant_id
    WHERE ds.tenant_id = _tenant_id AND ds.status = 'active';

  RETURN jsonb_build_object(
    'tenant_id', _tenant_id,
    'system_id', v_sys.variant_id,
    'system_revision', coalesce(v_sys.revision, 0),
    'group_id', v_grp.variant_id,
    'group_revision', coalesce(v_grp.revision, 0),
    'group_effective_id', v_inherited,
    'stores', v_stores,
    'can_edit_rooftop', v_edit,
    'can_edit_group', v_edit,
    'can_edit_system', v_admin
  );
END;
$function$;

-- Write one rooftop's choice. _variant_id NULL clears it (the rooftop
-- inherits the group, then the platform default). A store outside the tenant
-- is refused; a revision other than the one the editor loaded raises
-- 'stale_revision' (40001) and writes nothing.
CREATE OR REPLACE FUNCTION public.save_marketpass_rooftop_branding(_tenant_id uuid, _store_id uuid, _variant_id text, _expected_revision integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_role text;
  v_admin boolean;
  v_row record;
  v_prev text;
  v_rev integer;
BEGIN
  IF _tenant_id IS NULL OR _store_id IS NULL THEN
    RAISE EXCEPTION 'store_required' USING ERRCODE = '22023';
  END IF;
  v_admin := public.has_role(v_uid, 'admin'::public.app_role);
  SELECT lower(trim(tm.role)) INTO v_role
    FROM public.tenant_members tm
    WHERE tm.tenant_id = _tenant_id AND tm.user_id = v_uid AND tm.accepted_at IS NOT NULL
    LIMIT 1;
  IF NOT v_admin AND (v_role IS NULL OR NOT (v_role = ANY (ARRAY['owner','admin','general_manager','gsm','manager']))) THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.dealer_stores ds WHERE ds.id = _store_id AND ds.tenant_id = _tenant_id) THEN
    RAISE EXCEPTION 'store_not_in_tenant' USING ERRCODE = '42501';
  END IF;

  SELECT id, variant_id, revision INTO v_row
    FROM public.marketpass_branding_settings WHERE store_id = _store_id FOR UPDATE;

  IF coalesce(v_row.revision, 0) <> coalesce(_expected_revision, -1) THEN
    RAISE EXCEPTION 'stale_revision' USING ERRCODE = '40001',
      DETAIL = format('expected %s, current %s', _expected_revision, coalesce(v_row.revision, 0));
  END IF;

  v_prev := v_row.variant_id;
  IF v_row.id IS NULL THEN
    INSERT INTO public.marketpass_branding_settings (tenant_id, store_id, variant_id, revision, updated_by)
    VALUES (_tenant_id, _store_id, _variant_id, 1, v_uid)
    RETURNING revision INTO v_rev;
  ELSE
    UPDATE public.marketpass_branding_settings
      SET variant_id = _variant_id, revision = revision + 1, updated_by = v_uid, updated_at = now()
      WHERE id = v_row.id
      RETURNING revision INTO v_rev;
  END IF;

  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES ('marketpass_branding_changed', 'store', _store_id::text, _tenant_id::text, v_uid,
          jsonb_build_object('prev', v_prev, 'next', _variant_id, 'revision', v_rev, 'level', 'rooftop'));

  RETURN jsonb_build_object('variant_id', _variant_id, 'revision', v_rev);
END;
$function$;

REVOKE ALL ON FUNCTION public.get_marketpass_branding_scopes(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_marketpass_rooftop_branding(uuid, uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_marketpass_branding_scopes(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_marketpass_rooftop_branding(uuid, uuid, text, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
