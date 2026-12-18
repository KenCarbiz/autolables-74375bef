-- PROPOSED, NOT APPLIED. Database owner runs this in the SQL editor right after
-- 20261213210000_marketpass_manual_artwork_intake.sql (the Lovable migration tool
-- refuses SQL that names the sandbox role). Idempotent; changes privileges only.
DO $$
DECLARE rel text; fn text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN RETURN; END IF;
 FOREACH rel IN ARRAY ARRAY['mp_manual_bg_evidence','mp_manual_bg_ticket','mp_manual_bg_ticket_revocation','mp_manual_bg_storage_intent','mp_manual_bg_admission'] LOOP
  EXECUTE format('REVOKE ALL ON TABLE public.%I FROM sandbox_exec',rel);
 END LOOP;
 FOREACH fn IN ARRAY ARRAY['mp_manual_bg_evidence_change()','mp_manual_bg_blocked(uuid,text)',
   'mp_manual_bg_evidence_ok(public.mp_manual_bg_evidence,timestamptz)','mp_manual_bg_session_ok(uuid,uuid)',
   'mp_manual_bg_ticket_live(public.mp_manual_bg_ticket,uuid,uuid)','mp_manual_bg_lock(uuid,uuid,uuid,text,bigint)',
   'mp_manual_bg_issue(uuid,bigint,uuid,uuid)','mp_manual_bg_revoke(uuid,uuid,uuid,text)','mp_manual_bg_current(uuid,uuid,uuid)',
   'mp_manual_bg_begin(uuid,uuid,uuid,text,bigint)','mp_manual_bg_admit(uuid,uuid,uuid,text,bigint)','mp_manual_bg_unadmitted(integer)'] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM sandbox_exec',fn);
 END LOOP;
END $$;
