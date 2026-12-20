-- 1. Invitations are accepted only on proof of the mailbox.
CREATE OR REPLACE FUNCTION public.link_invited_member_to_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.email_confirmed_at IS NULL OR NEW.email IS NULL THEN
    RETURN NEW;
  END IF;

  -- A password sign-up confirmed automatically proves nothing about who holds
  -- the address. Accept the invitation only when a confirmation or invitation
  -- email was sent to it, or an identity provider vouches for it. Otherwise the
  -- invitation stays pending and is claimed at sign-in once the mailbox is proven.
  IF COALESCE(NEW.raw_app_meta_data ->> 'provider', 'email') = 'email'
     AND NEW.confirmation_sent_at IS NULL
     AND NEW.invited_at IS NULL THEN
    RETURN NEW;
  END IF;

  UPDATE public.tenant_members
  SET user_id = NEW.id,
      accepted_at = COALESCE(accepted_at, now())
  WHERE lower(invited_email) = lower(NEW.email)
    AND (user_id IS NULL OR user_id = NEW.id);

  RETURN NEW;
END;
$function$;

-- 2. Signing a prep sign-off or unlocking a listing is a manager decision.
CREATE OR REPLACE FUNCTION public.prep_sign_offs_guard_approval()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_approving boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_approving := COALESCE(NEW.listing_unlocked, false) OR NEW.status = 'signed';
  ELSE
    v_approving :=
      (COALESCE(NEW.listing_unlocked, false) AND NOT COALESCE(OLD.listing_unlocked, false))
      OR (NEW.status = 'signed' AND OLD.status IS DISTINCT FROM 'signed')
      OR ((COALESCE(OLD.listing_unlocked, false) OR OLD.status = 'signed')
          AND (NEW.foreman_name IS DISTINCT FROM OLD.foreman_name
               OR NEW.foreman_signature_data IS DISTINCT FROM OLD.foreman_signature_data
               OR NEW.signed_at IS DISTINCT FROM OLD.signed_at));
  END IF;

  IF NOT v_approving THEN
    RETURN NEW;
  END IF;

  -- Server-side callers (no end-user session) keep working.
  IF v_uid IS NULL AND COALESCE((SELECT auth.role()), '') IN ('service_role', '') THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NOT NULL AND (
       public.has_role(v_uid, 'admin')
       OR (NEW.tenant_id IS NOT NULL AND public.tenant_role_in(NEW.tenant_id, ARRAY[
            'owner','admin','general_manager','gsm','manager','sales_manager',
            'used_car_manager','inventory_manager','service_manager']))
     ) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'prep_approval_requires_manager: only a manager can sign off vehicle prep or unlock a listing'
    USING ERRCODE = 'insufficient_privilege';
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.prep_sign_offs_guard_approval() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zz_prep_sign_offs_guard_approval ON public.prep_sign_offs;
CREATE TRIGGER zz_prep_sign_offs_guard_approval
  BEFORE INSERT OR UPDATE ON public.prep_sign_offs
  FOR EACH ROW EXECUTE FUNCTION public.prep_sign_offs_guard_approval();

-- 3. Vendor contacts receive work-order emails, so only managers maintain them.
DROP POLICY IF EXISTS "installer contacts writable by tenant" ON public.installer_contacts;

CREATE POLICY "installer contacts insert by managers"
  ON public.installer_contacts FOR INSERT
  TO authenticated
  WITH CHECK (
    public.tenant_role_in(tenant_id, ARRAY[
      'owner','admin','general_manager','gsm','manager','sales_manager',
      'used_car_manager','inventory_manager','service_manager'])
  );

CREATE POLICY "installer contacts update by managers"
  ON public.installer_contacts FOR UPDATE
  TO authenticated
  USING (
    public.tenant_role_in(tenant_id, ARRAY[
      'owner','admin','general_manager','gsm','manager','sales_manager',
      'used_car_manager','inventory_manager','service_manager'])
  )
  WITH CHECK (
    public.tenant_role_in(tenant_id, ARRAY[
      'owner','admin','general_manager','gsm','manager','sales_manager',
      'used_car_manager','inventory_manager','service_manager'])
  );

CREATE POLICY "installer contacts delete by managers"
  ON public.installer_contacts FOR DELETE
  TO authenticated
  USING (
    public.tenant_role_in(tenant_id, ARRAY[
      'owner','admin','general_manager','gsm','manager','sales_manager',
      'used_car_manager','inventory_manager','service_manager'])
  );