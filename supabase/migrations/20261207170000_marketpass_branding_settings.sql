-- ── MarketPASS Branding: system default + dealership override ───────────
--
-- One design from the 25-design MarketPASS Branding catalog
-- (src/lib/factorySticker/render/marketpassBranding/catalog.generated.ts)
-- prints in each window sticker's reserved MarketPASS box. The system row
-- (tenant_id NULL) is the platform default; a tenant row overrides it.
-- variant_id NULL on the system row, and no row at all, keep every
-- template's existing MarketPASS panel, so applying this changes no
-- sticker until someone saves a choice. 'legacy-panel' lets a dealership
-- keep today's panel while the system default names a design.
--
-- Writes go through save_marketpass_branding only: it checks the role on
-- the server, refuses a stale revision (optimistic concurrency) and writes
-- an audit_log row with the value before and after. Idempotent; applies
-- nothing else. Not applied automatically: see CLAUDE.md.
-- ──────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.marketpass_branding_settings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  variant_id  text NULL,
  revision    integer NOT NULL DEFAULT 1,
  updated_by  uuid NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT marketpass_branding_variant_known CHECK (
    variant_id IS NULL OR variant_id = ANY (ARRAY[
      'legacy-panel','v-oem-admin','v-modern-admin','v-national-admin','v-dealer-admin','w-oem-board','w-modern-board','w-national-board','w-dealer-board','w-oem-showcase','w-modern-showcase','w-national-showcase','w-minimal-showcase','w-oem-compact','w-modern-compact','w-national-compact','w-minimal-compact','v-oem-proof','v-modern-proof','v-national-proof','v-minimal-proof','s-oem','s-modern','s-national','s-dealer','s-minimal'
    ]::text[])
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS marketpass_branding_settings_system_uq
  ON public.marketpass_branding_settings ((true)) WHERE tenant_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS marketpass_branding_settings_tenant_uq
  ON public.marketpass_branding_settings (tenant_id) WHERE tenant_id IS NOT NULL;

ALTER TABLE public.marketpass_branding_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.marketpass_branding_settings FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.marketpass_branding_settings FROM authenticated;
GRANT SELECT ON public.marketpass_branding_settings TO authenticated;

DROP POLICY IF EXISTS "marketpass branding read" ON public.marketpass_branding_settings;
CREATE POLICY "marketpass branding read"
  ON public.marketpass_branding_settings FOR SELECT
  TO authenticated
  USING (
    tenant_id IS NULL
    OR tenant_id IN (
      SELECT tenant_id FROM public.tenant_members
      WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL
    )
  );

-- Read: persisted override, system default, effective choice, revisions and
-- what the caller may change. A non-member gets 'not authorized'.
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
    FROM public.marketpass_branding_settings WHERE tenant_id IS NULL;
  SELECT variant_id, revision, updated_at INTO v_ten
    FROM public.marketpass_branding_settings WHERE tenant_id = _tenant_id;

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

-- Write: _tenant_id NULL saves the system default (platform admins only);
-- otherwise the dealership override (settings-managing roles). _variant_id
-- NULL clears the override (reset to inherited). A revision other than the
-- one the editor loaded raises 'stale_revision' (40001) and writes nothing.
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
      FROM public.marketpass_branding_settings WHERE tenant_id IS NULL FOR UPDATE;
  ELSE
    SELECT id, variant_id, revision INTO v_row
      FROM public.marketpass_branding_settings WHERE tenant_id = _tenant_id FOR UPDATE;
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

REVOKE ALL ON FUNCTION public.get_marketpass_branding(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_marketpass_branding(uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_marketpass_branding(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_marketpass_branding(uuid, text, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
