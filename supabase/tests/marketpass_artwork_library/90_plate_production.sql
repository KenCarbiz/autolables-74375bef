-- Background plate production authority (proposed 20261215240000). Scratch only; rolls back.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.ok(p boolean,p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p IS TRUE THEN RAISE NOTICE 'ok %',p_name; ELSE RAISE EXCEPTION 'FAILED %',p_name; END IF; END $$;
CREATE FUNCTION pg_temp.raises(p_sql text,p_state text,p_text text DEFAULT '') RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RAISE NOTICE 'expected % but the statement succeeded: %',p_state,left(p_sql,160); RETURN false;
EXCEPTION WHEN others THEN
 IF NOT (SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%') THEN RAISE NOTICE 'expected % %, got % %',p_state,p_text,SQLSTATE,SQLERRM; END IF;
 RETURN SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%'; END $$;
CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claims',json_build_object('sub',p_user)::text,true) $$;
CREATE FUNCTION pg_temp.plate(p_sha text,p_oem text,p_ver text) RETURNS text LANGUAGE sql AS $f$
 SELECT format($q$INSERT INTO public.mp_generation_oem_backgrounds(oem,device_profile,facade_family,background_version,width,height,background_sha,evidence_ref,recorded_by)
  VALUES (%L,'inventory-oem-signature-3x2','inventory-oem-signature',%L,1920,1280,%L,'plate test','90000000-0000-4000-8000-00000000000a')$q$,p_oem,p_ver,p_sha) $f$;
DO $$
DECLARE a text:='90000000-0000-4000-8000-00000000000a'; b text:='90000000-0000-4000-8000-00000000000b'; au uuid; specs jsonb; jobs_before bigint; acts_before bigint;
 sp text:='infiniti-inventory-straight-on-inventory-oem-signature-3x2';
BEGIN
 INSERT INTO public.mp_test_global_admins(id) VALUES (a::uuid),(b::uuid) ON CONFLICT DO NOTHING;
 PERFORM pg_temp.act(a);
 PERFORM public.mp_admin_deactivate_destination('inventory','plates are produced with every destination inactive');
 PERFORM pg_temp.ok(NOT public.mp_generation_destination_active('inventory') AND NOT public.mp_generation_destination_active('marketpass'),'every destination is inactive for this suite');
 SELECT count(*) INTO jobs_before FROM public.mp_generation_jobs; SELECT count(*) INTO acts_before FROM public.mp_generation_destination_activations;
 specs:=jsonb_build_object(sp,repeat('5c',32),'hyundai-inventory-angled-inventory-oem-signature-3x2',repeat('5d',32));
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.plate(repeat('71',32),'infiniti','straight-on'),'42501','no recorded provenance'),'an Inventory plate without provenance cannot be registered');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_request_plate_production(ARRAY[''infiniti''],''bfl'',''flux-2-pro'',''r1'',%L,2,500,1000,clock_timestamp()+interval ''7 days'',''t'')',
  jsonb_build_object('marketpass-mp-ref02-desktop',repeat('5c',32))),'22023','invalid master'),'a plate authorization names Inventory master specifications only');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_request_plate_production(ARRAY[''infiniti''],''bfl'',''flux-2-pro'',''r1'',%L,2,500,1000,clock_timestamp()+interval ''7 days'',''t'')',specs),'22023','invalid master'),
  'every master specification must belong to an authorized OEM');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_request_plate_production(ARRAY[''infiniti'',''hyundai''],''bfl'',''flux-2-pro'',''r1'',%L,2,600,1000,clock_timestamp()+interval ''7 days'',''t'')',specs),'23514',''),
  'the per-plate ceiling cannot exceed 500 cents');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_request_plate_production(ARRAY[''infiniti'',''hyundai''],''bfl'',''flux-2-pro'',''r1'',%L,7,500,1000,clock_timestamp()+interval ''7 days'',''t'')',specs),'22023','three attempts'),
  'at most three attempts per master specification');
 au:=public.mp_admin_request_plate_production(ARRAY['infiniti','hyundai'],'bfl','flux-2-pro','r1',specs,2,500,600,clock_timestamp()+interval '7 days','pilot plates');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_decide_plate_production(%L,''approved'')',au),'42501','different Super Admin'),'the requester cannot approve plate production');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_plate_provenance(%L,''produced'',%L,''infiniti'',''inventory-oem-signature-3x2'',''straight-on'',%L,%L,''rcpt-1'',90,NULL)',repeat('71',32),au,sp,repeat('5c',32)),'42501','no approved'),
  'nothing is recorded under a pending authorization');
 PERFORM pg_temp.act(b);
 PERFORM pg_temp.ok(public.mp_admin_decide_plate_production(au,'approved')='approved','a second Super Admin approves plate production');
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_plate_production_authorizations SET max_total_cents=9000 WHERE id=%L',au),'42501','immutable')
  AND pg_temp.raises(format('DELETE FROM public.mp_plate_production_authorizations WHERE id=%L',au),'42501','')
  AND pg_temp.raises(format('UPDATE public.mp_plate_production_authorizations SET used_plates=0,spent_cents=0,status=''approved'' WHERE id=%L',au),'42501',''),
  'authorization terms and counters cannot be edited directly');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_plate_provenance(%L,''produced'',%L,''infiniti'',''inventory-oem-signature-3x2'',''straight-on'',%L,%L,''rcpt-1'',90,NULL)',repeat('71',32),au,sp,repeat('aa',32)),'42501','master specification'),
  'a plate must be produced to the exact authorized master specification');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_plate_provenance(%L,''produced'',%L,''infiniti'',''inventory-oem-signature-3x2'',''angled'',%L,%L,''rcpt-1'',90,NULL)',repeat('71',32),au,sp,repeat('5c',32)),'22023','does not describe'),
  'the master specification must describe this OEM, version and profile');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_plate_provenance(%L,''produced'',%L,''infiniti'',''inventory-oem-signature-3x2'',''straight-on'',%L,%L,''rcpt-1'',501,NULL)',repeat('71',32),au,sp,repeat('5c',32)),'54000','per-plate'),
  'a charge above the per-plate ceiling is refused');
 PERFORM pg_temp.ok(public.mp_admin_record_plate_provenance(repeat('71',32),'produced',au,'infiniti','inventory-oem-signature-3x2','straight-on',sp,repeat('5c',32),'rcpt-1',400,NULL)='produced','a produced plate is recorded and counted');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_plate_provenance(%L,''produced'',%L,''hyundai'',''inventory-oem-signature-3x2'',''angled'',''hyundai-inventory-angled-inventory-oem-signature-3x2'',%L,''rcpt-1'',100,NULL)',repeat('72',32),au,repeat('5d',32)),'23505',''),
  'one provider receipt pays for one plate');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_plate_provenance(%L,''produced'',%L,''hyundai'',''inventory-oem-signature-3x2'',''angled'',''hyundai-inventory-angled-inventory-oem-signature-3x2'',%L,''rcpt-2'',300,NULL)',repeat('72',32),au,repeat('5d',32)),'54000','ceiling'),
  'the authorization total cannot be exceeded');
 PERFORM public.mp_admin_record_plate_provenance(repeat('72',32),'produced',au,'hyundai','inventory-oem-signature-3x2','angled','hyundai-inventory-angled-inventory-oem-signature-3x2',repeat('5d',32),'rcpt-2',200,NULL);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_plate_provenance(%L,''produced'',%L,''hyundai'',''inventory-oem-signature-3x2'',''angled'',''hyundai-inventory-angled-inventory-oem-signature-3x2'',%L,''rcpt-3'',0,NULL)',repeat('73',32),au,repeat('5d',32)),'54000','ceiling'),
  'the plate count cannot be exceeded');
 PERFORM pg_temp.ok((SELECT used_plates=2 AND spent_cents=600 FROM public.mp_plate_production_authorizations WHERE id=au),'usage is counted against the authorization');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_plate_provenance(%L,''produced'',%L,''infiniti'',''inventory-oem-signature-3x2'',''straight-on'',%L,%L,''rcpt-9'',1,NULL)',repeat('71',32),au,sp,repeat('5c',32)),'54000',''),
  'a plate digest is recorded once');
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_plate_provenance SET charged_cents=0 WHERE background_sha=%L',repeat('71',32)),'42501','')
  AND pg_temp.raises('TRUNCATE public.mp_plate_provenance','42501',''),'provenance is immutable');
 EXECUTE pg_temp.plate(repeat('71',32),'infiniti','straight-on');
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_generation_oem_backgrounds SET oem=''hyundai'',background_version=''angled'' WHERE background_sha=%L',repeat('71',32)),'42501','keeps its identity'),
  'a registered plate cannot be re-pointed to another OEM, version or profile');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.plate(repeat('72',32),'hyundai','straight-on'),'42501','no recorded provenance'),'provenance must match the plate''s version, not just its digest');
 PERFORM pg_temp.ok(public.mp_admin_record_plate_provenance(repeat('74',32),'supplied',NULL,'hyundai','inventory-oem-signature-3x2','straight-on','hyundai-inventory-straight-on-inventory-oem-signature-3x2',repeat('5e',32),NULL,NULL,repeat('6e',32))='supplied',
  'a licensed supplied plate is recorded with its licence evidence and no authorization');
 PERFORM public.mp_admin_decide_plate_production(au,'revoked');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_plate_provenance(%L,''produced'',%L,''infiniti'',''inventory-oem-signature-3x2'',''straight-on'',%L,%L,''rcpt-4'',1,NULL)',repeat('75',32),au,sp,repeat('5c',32)),'42501','no approved'),
  'a revoked authorization records nothing further');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_generation_jobs)=jobs_before AND (SELECT count(*) FROM public.mp_generation_destination_activations)=acts_before
  AND NOT public.mp_generation_destination_active('inventory') AND NOT public.mp_generation_destination_active('marketpass'),
  'plate production created no generation job and activated no destination');
 PERFORM pg_temp.ok(NOT has_table_privilege('authenticated','public.mp_plate_production_authorizations','INSERT') AND NOT has_table_privilege('authenticated','public.mp_plate_provenance','SELECT')
  AND NOT has_function_privilege('anon','public.mp_admin_record_plate_provenance(text,text,uuid,text,text,text,text,text,text,integer,text)','EXECUTE'),'direct and anonymous access are refused');
 PERFORM pg_temp.act('90000000-0000-4000-8000-00000000000d');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_decide_plate_production(%L,''approved'')',au),'42501',''),'a non-admin cannot decide plate production');
END $$;
ROLLBACK;
