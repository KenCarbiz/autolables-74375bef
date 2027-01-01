-- The three records: what can be written, by whom, and what can never be undone.
\set ON_ERROR_STOP 1
\ir 02_helpers.sql
BEGIN;
SELECT pg_temp.make('new','new');
DO $$
DECLARE w cw%ROWTYPE; mgr uuid:=gen_random_uuid(); a text:=nd_test.sha('fresh-a'); b text:=nd_test.sha('fresh-b'); hist text; r text;
BEGIN
 SELECT * INTO w FROM cw WHERE k='new';
 INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES(w.tenant,mgr,'owner',now());
 -- A rooftop owner is not Super Admin.
 PERFORM pg_temp.act(mgr::text);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_set_marketpass_layouts(''new'',1,ARRAY[''02-advisor''],''widen'')','42501') AND (SELECT layouts FROM public.mp_marketpass_layout_policy WHERE condition='new')=ARRAY['01-overview','07-dealership'],'a rooftop cannot widen the layouts');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_digest_provenance(%L,false,''synthetic'')',a),'42501') AND pg_temp.raises('SELECT public.mp_admin_record_configuration_codes(nd_test.sha(''configuration''),''infiniti'',''X'',''X'',''X'',''X'')','42501'),'a rooftop cannot record provenance or codes');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_digest_provenance(%L,false,''synthetic'')',a),'42501'),'nor can an unauthenticated caller');
 PERFORM pg_temp.act('66000000-0000-4000-8000-000000000001');

 -- Calibration has to be answered.
 PERFORM pg_temp.ok((SELECT is_nullable='NO' AND column_default IS NULL FROM information_schema.columns WHERE table_schema='public' AND table_name='mp_artwork_digest_provenance' AND column_name='calibration'),'calibration is NOT NULL with no default');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_digest_provenance(%L,NULL,''synthetic'')',a),'22023') AND pg_temp.raises(format('INSERT INTO public.mp_artwork_digest_provenance(sha256,evidence_ref,recorded_by) VALUES(%L,''synthetic'',gen_random_uuid())',a),'23502'),'an unanswered calibration flag is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_digest_provenance(%L,false,''synthetic'',NULL,NULL,NULL,2560,1440)',a),'23514') AND public.mp_admin_record_digest_provenance(b,true,'synthetic',NULL,NULL,NULL,2560,1440)='recorded','the calibration canvas can only be recorded as a calibration render');
 PERFORM pg_temp.ok(public.mp_admin_record_digest_provenance(a,false,'synthetic')='recorded' AND public.mp_admin_record_digest_provenance(a,false,'synthetic')='unchanged','recording twice is a no-op');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_digest_provenance(%L,false,''synthetic'',''original-provider-generation'',%L)',a,b),'23505'),'a different second record is refused');
 r:=public.mp_admin_record_digest_provenance(a,true,'synthetic');
 PERFORM pg_temp.ok(r='flagged-calibration' AND (SELECT calibration AND flagged_by IS NOT NULL FROM public.mp_artwork_digest_provenance WHERE sha256=a),'an ordinary digest can be flagged as a calibration render');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_digest_provenance(%L,false,''synthetic'')',a),'23505') AND pg_temp.raises(format('UPDATE public.mp_artwork_digest_provenance SET calibration=false,flagged_by=NULL,flagged_at=NULL WHERE sha256=%L',a),'42501')
  AND pg_temp.raises(format('UPDATE public.mp_artwork_digest_provenance SET calibration=false WHERE sha256=%L',b),'42501'),'a calibration flag is never cleared, even by the table owner');
 PERFORM pg_temp.ok(pg_temp.raises('DELETE FROM public.mp_artwork_digest_provenance','42501') AND pg_temp.raises('TRUNCATE public.mp_artwork_digest_provenance','42501'),'provenance is never deleted');
 PERFORM pg_temp.ok(pg_temp.raises(format('INSERT INTO public.mp_artwork_digest_provenance(sha256,calibration,origin,evidence_ref,recorded_by) VALUES(%L,false,''original-provider-generation'',''synthetic'',gen_random_uuid())',nd_test.sha('c')),'23514')
  AND pg_temp.raises(format('INSERT INTO public.mp_artwork_digest_provenance(sha256,calibration,origin,registry_id,registry_sha256,evidence_ref,recorded_by) VALUES(%L,false,''owner-supplied-reference'',''r1'',%L,''synthetic'',gen_random_uuid())',nd_test.sha('c'),b),'23514')
  AND public.mp_admin_record_digest_provenance(nd_test.sha('c'),false,'synthetic','owner-supplied-reference',NULL,'r1')='recorded','an origin needs its own receipt or its own registry entry');
 SELECT sha256 INTO hist FROM public.mp_historical_artwork_digests ORDER BY 1 LIMIT 1;
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_digest_provenance(%L,false,''synthetic'')',hist),'42501'),'a historical digest cannot be given a provenance');

 -- Layouts.
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_set_marketpass_layouts(''new'',1,ARRAY[''09-new''],''synthetic'')','23514') AND pg_temp.raises('SELECT public.mp_admin_set_marketpass_layouts(''new'',1,ARRAY[NULL]::text[],''synthetic'')','23514') AND pg_temp.raises('SELECT public.mp_admin_set_marketpass_layouts(''demo'',0,ARRAY[''01-overview''],''synthetic'')','23514'),'only the eight registered layouts and three conditions');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_set_marketpass_layouts(''new'',0,ARRAY[''01-overview''],''synthetic'')','40001') AND pg_temp.raises('SELECT public.mp_admin_set_marketpass_layouts(''new'',1,ARRAY[''01-overview''],'' '')','22023'),'a stale revision or a missing reason is refused');
 r:=public.mp_admin_set_marketpass_layouts('new',1,ARRAY['01-overview'],'narrow it')::text;
 PERFORM pg_temp.ok(r='2' AND (SELECT count(*) FROM public.mp_media_admin_audit WHERE subject='marketpass-layouts:new' AND revision=2 AND reason='narrow it' AND before_state->'layouts'='["01-overview","07-dealership"]')=1,'a change is revisioned and audited');

 -- Codes.
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_configuration_codes(%L,''infiniti'',''X'',''X'',''X'',''X'')',a),'23503') AND pg_temp.raises('SELECT public.mp_admin_record_configuration_codes(nd_test.sha(''configuration''),''infiniti'',''X'',''X'',''X'',''X'')','23505')
  AND pg_temp.raises('UPDATE public.mp_artwork_configuration_codes SET paint_code=''X''','42501') AND pg_temp.raises('DELETE FROM public.mp_artwork_configuration_codes','42501'),'codes need registered evidence and are written once');
 PERFORM pg_temp.act(NULL);
END $$;
ROLLBACK;
