-- A generated column (install_proofs.is_verified) is NULL in NEW inside a
-- BEFORE trigger, so the guard must not read it as a change (20261207040000).
DO $$
BEGIN
  UPDATE public.install_proofs SET vehicle_instance_id = gen_random_uuid(), vehicle_instance_link = 'backfill'
   WHERE id = '40000000-0000-4000-8000-000000000004';
  IF (SELECT vehicle_instance_link FROM public.install_proofs WHERE id = '40000000-0000-4000-8000-000000000004') <> 'backfill' THEN
    RAISE EXCEPTION 'FAILED episode link did not move';
  END IF;
  BEGIN
    UPDATE public.install_proofs SET product_name = 'Something else' WHERE id = '40000000-0000-4000-8000-000000000004';
    RAISE EXCEPTION 'FAILED a real change to a proof was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.install_proofs SET photo_path = NULL WHERE id = '40000000-0000-4000-8000-000000000004';
    RAISE EXCEPTION 'FAILED clearing the photo (which flips is_verified) was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE NOTICE 'ok  generated columns are ignored by the guard; real changes are still refused';
END $$;
