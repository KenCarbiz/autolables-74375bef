DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_generation_control,public.mp_generation_owners,public.mp_generation_price_book,public.mp_generation_budget,public.mp_generation_authorizations,public.mp_generation_jobs,public.mp_generation_chain_head,public.mp_generation_events FROM sandbox_exec';
END IF; END $$;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_generation_native_profiles,public.mp_generation_composition_matrix,public.mp_generation_oem_facades,public.mp_generation_reviewers,public.mp_generation_calibrations,public.mp_generation_slots,public.mp_generation_oem_catalogs,public.mp_generation_configuration_evidence,public.mp_generation_excluded_digests,public.mp_generation_outputs FROM sandbox_exec';
END IF; END $$;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_generation_oem_backgrounds,public.mp_customer_room_settings,public.mp_customer_room_settings_history,public.mp_composition_camera_evidence FROM sandbox_exec';
END IF; END $$;
