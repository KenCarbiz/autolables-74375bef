-- PROPOSED, not applied. Install proof review, follow-up: the two readers that
-- do not go through is_verified skip a pending or rejected proof.
--   * equipment_has_verified_proof (equipment status) and
--     get_install_proofs_public (the customer passport) are unchanged apart
--     from that one condition.
--   * While require_install_review is off every proof is 'verified', so
--     neither result changes.
--   * review_state is read through to_jsonb so both functions keep working in
--     any order with 20261217130000 and its rollback.
-- Idempotent. Grants are kept (CREATE OR REPLACE).
-- Rollback: 20261220100000_install_proof_review_readers.rollback.sql.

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
       AND coalesce(to_jsonb(p) ->> 'review_state', 'verified') = 'verified'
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
  WHERE v.slug = _slug AND coalesce(to_jsonb(ip) ->> 'review_state', 'verified') = 'verified'
  ORDER BY ip.created_at DESC;
$function$;
