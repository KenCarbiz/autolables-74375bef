-- PROPOSED rollback for 20270101110000_marketpass_native_delivery_evidence.sql. Run after the rollback of 20270101120000.
-- Refuses once a person has recorded anything or any calibration flag is set: that evidence must not be lost. Records
-- the triggers derived can be dropped, because applying the migration and the next write derive them again.
-- One statement, so that a refusal or an error changes nothing however the file is run.
DO $$ DECLARE t text; n boolean; BEGIN
 IF to_regprocedure('public.mp_native_delivery_vehicle(uuid,uuid,uuid)') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101120000 first' USING ERRCODE='55000'; END IF;
 FOREACH t IN ARRAY ARRAY['mp_artwork_configuration_documents','mp_vehicle_decode_records','mp_vehicle_photographs','mp_marketpass_layout_policy','mp_artwork_delivery_approvals','mp_artwork_digest_verifications'] LOOP
  CONTINUE WHEN to_regclass('public.'||t) IS NULL;
  EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I)',t) INTO n;
  IF n THEN RAISE EXCEPTION 'native delivery records exist in %; rollback refused',t USING ERRCODE='55000'; END IF;
 END LOOP;
 IF to_regclass('public.mp_artwork_digest_provenance') IS NOT NULL THEN
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_artwork_digest_provenance WHERE calibration)' INTO n;
  IF n THEN RAISE EXCEPTION 'calibration flags exist; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 FOREACH t IN ARRAY ARRAY['mp_generation_outputs','mp_generation_lineage_edges','mp_media_renditions','mp_media_objects','mp_library_assets','mp_generation_slots','mp_plate_provenance','mp_generation_configuration_evidence'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS mp_artwork_record_digests ON public.%I',t);
 END LOOP;
 DROP FUNCTION IF EXISTS public.mp_admin_revoke_artwork_delivery(uuid,text);
 DROP FUNCTION IF EXISTS public.mp_admin_approve_artwork_delivery(uuid,uuid,text,text,text,text[],text);
 DROP FUNCTION IF EXISTS public.mp_admin_set_marketpass_layouts(text,bigint,text[],text);
 DROP FUNCTION IF EXISTS public.mp_admin_revoke_vehicle_photograph(uuid,text);
 DROP FUNCTION IF EXISTS public.mp_reviewer_decide_vehicle_photograph(uuid,text,text,text);
 DROP FUNCTION IF EXISTS public.mp_admin_intake_vehicle_photograph(uuid,text,text,bigint,integer,integer,text,text);
 DROP FUNCTION IF EXISTS public.mp_admin_record_vehicle_decode(uuid);
 DROP FUNCTION IF EXISTS public.mp_admin_record_configuration_document(jsonb);
 DROP FUNCTION IF EXISTS public.mp_admin_flag_calibration_digest(text,text);
 DROP FUNCTION IF EXISTS public.mp_reviewer_verify_digest(text,boolean,integer,integer,text);
 DROP FUNCTION IF EXISTS public.mp_artwork_digest_standing(text);
 DROP TABLE IF EXISTS public.mp_artwork_digest_verifications;
 DROP TABLE IF EXISTS public.mp_artwork_digest_provenance;
 DROP TABLE IF EXISTS public.mp_artwork_delivery_approvals;
 DROP TABLE IF EXISTS public.mp_marketpass_layout_policy;
 DROP TABLE IF EXISTS public.mp_vehicle_photograph_decisions;
 DROP TABLE IF EXISTS public.mp_vehicle_photographs;
 DROP TABLE IF EXISTS public.mp_vehicle_photograph_subjects;
 DROP TABLE IF EXISTS public.mp_vehicle_decode_records;
 DROP TABLE IF EXISTS public.mp_artwork_configuration_documents;
 DROP FUNCTION IF EXISTS public.mp_artwork_record_digests();
 DROP FUNCTION IF EXISTS public.mp_artwork_record_digest(text,text);
 DROP FUNCTION IF EXISTS public.mp_artwork_digest_facts(text);
 DROP FUNCTION IF EXISTS public.mp_vehicle_photograph_approved(uuid);
 DROP FUNCTION IF EXISTS public.mp_native_evidence_guard();
 DROP FUNCTION IF EXISTS public.mp_vin_model_year(text);
 DROP FUNCTION IF EXISTS public.mp_artwork_configuration_digest(jsonb);
 DROP FUNCTION IF EXISTS public.mp_artwork_canonical_json(jsonb);
END $$;
