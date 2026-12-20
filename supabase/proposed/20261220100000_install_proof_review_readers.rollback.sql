-- Rollback for 20261220100000_install_proof_review_readers.sql: the hosted
-- definitions as read from staging and production on 2026-12-20.

CREATE OR REPLACE FUNCTION public.equipment_has_verified_proof(_vin text, _name text, _ref text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.install_proofs p
     WHERE p.vehicle_vin = upper(_vin)
       AND p.photo_path IS NOT NULL
       AND (
         (_ref IS NOT NULL AND p.product_id::text = _ref)
         OR lower(coalesce(p.product_name,'')) = lower(coalesce(_name,''))
       )
  );
$function$;

CREATE OR REPLACE FUNCTION public.get_install_proofs_public(_slug text)
 RETURNS TABLE(id uuid, product_name text, installer_company text, installed_at timestamp with time zone, photo_path text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT ip.id, ip.product_name, ip.installer_company, ip.installed_at, ip.photo_path
  FROM public.install_proofs ip
  JOIN public.vehicle_listings v ON v.vin = ip.vehicle_vin AND v.tenant_id = ip.tenant_id
  WHERE v.slug = _slug ORDER BY ip.created_at DESC;
$function$;
