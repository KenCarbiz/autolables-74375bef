-- PROPOSED rollback for 20261213210000_marketpass_manual_artwork_intake.sql.
-- Refuses once any storage intent or admission exists: those rows are the audit
-- of private objects and catalog candidates and must not be dropped. Idempotent.
DO $$ BEGIN
 IF to_regclass('public.mp_manual_bg_storage_intent') IS NOT NULL
 AND (EXISTS(SELECT 1 FROM public.mp_manual_bg_storage_intent) OR EXISTS(SELECT 1 FROM public.mp_manual_bg_admission)) THEN
  RAISE EXCEPTION 'manual intake audit rows exist; rollback refused';
 END IF;
END $$;
DROP FUNCTION IF EXISTS public.mp_manual_bg_unadmitted(integer);
DROP FUNCTION IF EXISTS public.mp_manual_bg_admit(uuid,uuid,uuid,text,bigint);
DROP FUNCTION IF EXISTS public.mp_manual_bg_begin(uuid,uuid,uuid,text,bigint);
DROP FUNCTION IF EXISTS public.mp_manual_bg_current(uuid,uuid,uuid);
DROP FUNCTION IF EXISTS public.mp_manual_bg_revoke(uuid,uuid,uuid,text);
DROP FUNCTION IF EXISTS public.mp_manual_bg_issue(uuid,bigint,uuid,uuid);
DROP FUNCTION IF EXISTS public.mp_manual_bg_lock(uuid,uuid,uuid,text,bigint);
DROP TABLE IF EXISTS public.mp_manual_bg_admission;
DROP TABLE IF EXISTS public.mp_manual_bg_storage_intent;
DROP TABLE IF EXISTS public.mp_manual_bg_ticket_revocation;
DROP FUNCTION IF EXISTS public.mp_manual_bg_ticket_live(public.mp_manual_bg_ticket,uuid,uuid);
DROP TABLE IF EXISTS public.mp_manual_bg_ticket;
DROP FUNCTION IF EXISTS public.mp_manual_bg_evidence_ok(public.mp_manual_bg_evidence,timestamptz);
DROP TABLE IF EXISTS public.mp_manual_bg_evidence;
DROP FUNCTION IF EXISTS public.mp_manual_bg_evidence_change();
DROP FUNCTION IF EXISTS public.mp_manual_bg_session_ok(uuid,uuid);
DROP FUNCTION IF EXISTS public.mp_manual_bg_blocked(uuid,text);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mp_manual_intake_login') THEN
  EXECUTE 'REVOKE mp_manual_intake_worker FROM mp_manual_intake_login';
 END IF;
END $$;
NOTIFY pgrst, 'reload schema';
