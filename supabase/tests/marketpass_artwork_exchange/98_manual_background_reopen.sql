\set ON_ERROR_STOP 1
\ir 79_admin_helpers.sql
BEGIN;
DO $$
DECLARE x alx_test.manual_bg_reopen%ROWTYPE; r jsonb; d jsonb;
BEGIN
 SELECT * INTO STRICT x FROM alx_test.manual_bg_reopen;
 PERFORM pg_temp.act(x.actor::text);
 d:=public.mp_admin_artwork_detail('background',x.candidate);
 PERFORM pg_temp.ok(d->>'assetId'=x.candidate::text AND d->>'sha256'=x.digest
  AND d#>>'{approval,state}'='unreviewed' AND d#>>'{approval,decisionRevision}'='0',
  'new database connection reopens exact committed pending background by candidate ID and hash');
 r:=public.mp_admin_artwork_approve(x.tenant,'background',x.candidate,0,x.digest,
  'synthetic-policy',clock_timestamp()+interval '1 hour','independent evidence fixture','approve only in disposable rollback test');
 PERFORM pg_temp.ok(r->>'decisionRevision'='1' AND public.mp_admin_artwork_detail('background',x.candidate)#>>'{approval,state}'='approved'
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_renditions WHERE background_id=x.candidate),
  'separate governance action can approve this exact background; approval still creates no rendition or binding');
END $$;
ROLLBACK;
