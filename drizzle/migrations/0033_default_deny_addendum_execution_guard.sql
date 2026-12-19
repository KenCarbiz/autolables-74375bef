CREATE OR REPLACE FUNCTION public.enforce_price_verified_before_sign()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_signing_authorized boolean := COALESCE(current_setting('app.addendum_customer_signing', true), 'off') = 'on';
  v_price_authorized boolean := COALESCE(current_setting('app.addendum_price_verification', true), 'off') = 'on';
  v_execution_changed boolean;
  v_price_changed boolean;
BEGIN
  v_execution_changed := NEW.status = 'signed' OR NEW.customer_signed_at IS NOT NULL;

  IF TG_OP = 'UPDATE' THEN
    v_execution_changed := v_execution_changed AND (
      NEW.status IS DISTINCT FROM OLD.status
      OR NEW.customer_signed_at IS DISTINCT FROM OLD.customer_signed_at
      OR NEW.customer_signature_data IS DISTINCT FROM OLD.customer_signature_data
      OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
      OR NEW.esign_consent IS DISTINCT FROM OLD.esign_consent
    );
    v_price_changed := NEW.price_verified IS DISTINCT FROM OLD.price_verified
      OR NEW.price_verified_at IS DISTINCT FROM OLD.price_verified_at
      OR NEW.price_verification_status IS DISTINCT FROM OLD.price_verification_status
      OR NEW.price_verification_method IS DISTINCT FROM OLD.price_verification_method
      OR NEW.price_verification_delta IS DISTINCT FROM OLD.price_verification_delta;
  ELSE
    v_price_changed := COALESCE(NEW.price_verified, false)
      OR NEW.price_verified_at IS NOT NULL
      OR COALESCE(NEW.price_verification_status, 'pending') <> 'pending'
      OR NEW.price_verification_method IS NOT NULL
      OR NEW.price_verification_delta IS NOT NULL;
  END IF;

  IF v_price_changed AND NOT v_price_authorized THEN
    RAISE EXCEPTION 'price verification must be recorded by the server'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_execution_changed AND NOT v_signing_authorized THEN
    RAISE EXCEPTION 'customer signing must be recorded through the signing service'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.status = 'signed'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'signed') THEN
    IF NULLIF(btrim(NEW.customer_signature_data), '') IS NULL
       OR NEW.customer_signed_at IS NULL
       OR NULLIF(btrim(NEW.content_hash), '') IS NULL
       OR NEW.esign_consent IS NULL
       OR jsonb_typeof(NEW.esign_consent) <> 'object' THEN
      RAISE EXCEPTION 'customer signature and consent evidence are required'
        USING ERRCODE = 'check_violation';
    END IF;

    IF public.tenant_price_verification_on(NEW.tenant_id)
       AND (
         COALESCE(NEW.price_verified, false) IS NOT TRUE
         OR NEW.price_verification_status IS DISTINCT FROM 'verified'
         OR NEW.price_verified_at IS NULL
         OR NEW.price_verification_method IS NULL
       ) THEN
      RAISE EXCEPTION 'price not verified: addendum cannot be signed (status=%)',
        COALESCE(NEW.price_verification_status, 'pending')
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;