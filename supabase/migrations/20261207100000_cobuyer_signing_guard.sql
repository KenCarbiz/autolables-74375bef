-- Co-buyer signature after the buyer signed.
--
-- The hosted guard block_signed_addendum_update refuses every update to an
-- addendum once the buyer has signed, which also refused the co-buyer's own
-- signature on the electronic path (record_customer_signing, 20261206220000)
-- and the paper path (fi_record_paper_signing, 20261207090000). Found on
-- staging Dec 7; scratch stubs did not carry the hosted trigger.
--
-- Re-runnable: CREATE OR REPLACE only, skipped where the guard is absent.
-- Rollback: the previous body is in 00_stub.sql of the fi_deal_records suite
-- and in the staging backup schema; restoring it re-breaks co-buyer signing.

DO $$
BEGIN
  IF to_regprocedure('public.block_signed_addendum_update()') IS NOT NULL THEN
    EXECUTE $f$
      CREATE OR REPLACE FUNCTION public.block_signed_addendum_update()
      RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $g$
      DECLARE v_cobuyer_cols text[] := ARRAY['cobuyer_name', 'cobuyer_signature_data', 'cobuyer_signature_type', 'cobuyer_signed_at', 'updated_at'];
      BEGIN
        IF current_setting('app.allow_lifecycle_update', true) = 'on' THEN RETURN NEW; END IF;
        IF public.has_role(auth.uid(), 'admin'::public.app_role) THEN RETURN NEW; END IF;
        IF (OLD.status = 'signed' OR OLD.customer_signed_at IS NOT NULL) THEN
          IF OLD.cobuyer_signed_at IS NULL AND NEW.cobuyer_signed_at IS NOT NULL
             AND (to_jsonb(NEW) - v_cobuyer_cols) = (to_jsonb(OLD) - v_cobuyer_cols) THEN
            RETURN NEW;
          END IF;
          RAISE EXCEPTION 'Signed addendum is immutable (id %)', OLD.id USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END; $g$;
    $f$;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
