\set ON_ERROR_STOP 1
BEGIN;
INSERT INTO public.autospy_watchlists (id,tenant_id,rooftop_id,oem,radius_miles)
VALUES ('93000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','radius-test','CHEVROLET',500);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.autospy_watchlists WHERE rooftop_id='radius-test' AND radius_miles=500) THEN RAISE EXCEPTION '500-mile preference not saved'; END IF;
  UPDATE public.autospy_watchlists SET radius_miles=375 WHERE rooftop_id='radius-test';
  UPDATE public.autospy_watchlists SET radius_miles=1 WHERE rooftop_id='radius-test';
  BEGIN
    UPDATE public.autospy_watchlists SET radius_miles=501 WHERE rooftop_id='radius-test';
    RAISE EXCEPTION '501-mile radius accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.autospy_watchlists SET radius_miles=0 WHERE rooftop_id='radius-test';
    RAISE EXCEPTION 'zero radius accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  RAISE NOTICE '500-mile and custom preferences accepted; out-of-range values rejected';
END $$;
ROLLBACK;
