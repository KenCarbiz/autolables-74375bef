-- Installer proof: fail closed (AutoLabels handoff V2, section 5).
--
-- Before this migration the public /install/:token page called the 11-arg
-- record_install_proof and, on any error mentioning "function" or
-- "argument", silently retried the legacy 8-arg overload, which stores no
-- signature and no IP. The 11-arg version itself accepted an empty photo,
-- an empty signature, a free-text product and any installed_at.
--
-- After it:
--   * the legacy 8-arg overload can no longer be executed by anon or
--     authenticated callers (kept, not dropped, so history stays readable);
--   * the 11-arg overload refuses to record unless, in one transaction:
--       - the token resolves to a vehicle (VIN + tenant),
--       - _product_id is a catalog product of that tenant (or a legacy
--         tenant-less row, matching the products read policy) and the
--         stored product_name comes from the catalog, not the client,
--       - the photo exists in the install-proofs bucket under the token's
--         own folder,
--       - a signature and a known signature type are present,
--       - the installer is named,
--       - installed_at is given and not in the future;
--   * install_token_catalog(token) lets the installer pick the product
--     from the dealer's catalog (id + name only, no prices).
-- created_at stays the server receipt time.
--
-- Idempotent: REVOKE / CREATE OR REPLACE only. Rollback: re-grant the
-- 8-arg overload and re-run 20260618011448's function body.

REVOKE EXECUTE ON FUNCTION public.record_install_proof(
  uuid, uuid, text, text, text, timestamptz, text, text
) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_install_proof(
  _install_token uuid, _product_id uuid, _product_name text,
  _installer_name text, _installer_company text,
  _installed_at timestamptz, _photo_path text, _notes text,
  _installer_signature_data text, _installer_signature_type text, _installer_ip text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _vin text; _tenant uuid; _id uuid; _catalog_name text;
BEGIN
  SELECT vin, tenant_id INTO _vin, _tenant
    FROM public.vehicle_listings WHERE install_token = _install_token LIMIT 1;
  IF _vin IS NULL THEN RAISE EXCEPTION 'invalid install token'; END IF;

  IF _product_id IS NULL THEN RAISE EXCEPTION 'catalog product required'; END IF;
  SELECT name INTO _catalog_name FROM public.products
   WHERE id = _product_id
     AND is_active
     AND (tenant_id = _tenant OR tenant_id IS NULL);
  IF _catalog_name IS NULL THEN RAISE EXCEPTION 'product not in this dealer catalog'; END IF;

  IF coalesce(btrim(_installer_name), '') = '' THEN
    RAISE EXCEPTION 'installer name required';
  END IF;
  IF coalesce(_installer_signature_data, '') = ''
     OR _installer_signature_type NOT IN ('draw', 'type') THEN
    RAISE EXCEPTION 'installer signature required';
  END IF;
  IF coalesce(_photo_path, '') = ''
     OR left(_photo_path, length(_install_token::text) + 1) <> _install_token::text || '/'
     OR NOT EXISTS (SELECT 1 FROM storage.objects
                     WHERE bucket_id = 'install-proofs' AND name = _photo_path) THEN
    RAISE EXCEPTION 'installation photo required';
  END IF;
  IF _installed_at IS NULL OR _installed_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'installed time must be given and not in the future';
  END IF;

  INSERT INTO public.install_proofs (tenant_id, vehicle_vin, product_id, product_name,
    installer_name, installer_company, installed_at, photo_path, notes,
    installer_signature_data, installer_signature_type, installer_ip,
    verified_at)
  VALUES (_tenant, _vin, _product_id, _catalog_name, btrim(_installer_name),
    nullif(btrim(_installer_company), ''), _installed_at, _photo_path, _notes,
    _installer_signature_data, _installer_signature_type, _installer_ip,
    now())
  RETURNING id INTO _id;
  RETURN _id;
END; $$;

REVOKE EXECUTE ON FUNCTION public.record_install_proof(
  uuid, uuid, text, text, text, timestamptz, text, text, text, text, text
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_install_proof(
  uuid, uuid, text, text, text, timestamptz, text, text, text, text, text
) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.install_token_catalog(_install_token uuid)
RETURNS TABLE (id uuid, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, p.name
    FROM public.vehicle_listings v
    JOIN public.products p
      ON p.is_active AND (p.tenant_id = v.tenant_id OR p.tenant_id IS NULL)
   WHERE v.install_token = _install_token
   ORDER BY p.sort_order, p.name;
$$;

REVOKE EXECUTE ON FUNCTION public.install_token_catalog(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.install_token_catalog(uuid) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
