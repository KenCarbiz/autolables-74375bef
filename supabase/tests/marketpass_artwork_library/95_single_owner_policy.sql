-- Single-owner approval policy (proposed 20261215225000). Scratch only; rolls back.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.ok(p boolean,p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p IS TRUE THEN RAISE NOTICE 'ok %',p_name; ELSE RAISE EXCEPTION 'FAILED %',p_name; END IF; END $$;
CREATE FUNCTION pg_temp.raises(p_sql text,p_state text,p_text text DEFAULT '') RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RAISE NOTICE 'expected % but the statement succeeded: %',p_state,left(p_sql,160); RETURN false;
EXCEPTION WHEN others THEN
 IF NOT (SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%') THEN RAISE NOTICE 'expected % %, got % %',p_state,p_text,SQLSTATE,SQLERRM; END IF;
 RETURN SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%'; END $$;
CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claims',CASE WHEN p_user IS NULL THEN '{}' ELSE json_build_object('sub',p_user)::text END,true) $$;
CREATE FUNCTION pg_temp.targets(p_h numeric) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('contractRepository','KenCarbiz/marketpass-artwork','contractCommit','9fa920f588501a066151f4467d9970898c1a6c1a',
  'contractSha256','6565f821c9d845a8686f59705a39fa870e14a1b9df57bc5e5974e13973201de1','sceneContractSha256',repeat('5c',32),
  'orientation','driver-side-front-three-quarter-nose-left','yawDegFromHeadOn',25.5,'cameraHeightM',p_h,'lensEquivalentMm',70,'rollDeg',0,'wheelSteeringDeg',15) $$;
DO $$
DECLARE k text:='95000000-0000-4000-8000-00000000000a'; x text:='95000000-0000-4000-8000-00000000000b'; rv text:='95000000-0000-4000-8000-00000000000c';
 au uuid; aid bigint; r jsonb; specs jsonb; rev integer; tsha text; pc jsonb;
BEGIN
 INSERT INTO public.mp_test_global_admins(id) VALUES (k::uuid),(x::uuid) ON CONFLICT DO NOTHING;
 INSERT INTO public.mp_generation_reviewers(user_id) VALUES (rv::uuid) ON CONFLICT DO NOTHING;
 PERFORM pg_temp.ok(public.mp_approval_mode()='two-admin','with no designated owner the policy is two-admin');
 INSERT INTO public.mp_generation_owners(user_id) VALUES (k::uuid) ON CONFLICT DO NOTHING;
 INSERT INTO public.mp_generation_authorizations(id,owner_id,oems,max_jobs,max_job_cents,max_total_cents,expires_at,reason)
  VALUES ('95000000-0000-4000-8000-0000000000b0',k::uuid,ARRAY['infiniti'],1,100,100,clock_timestamp()+interval '1 day','before any owner');
 PERFORM pg_temp.ok((SELECT status='frozen' FROM public.mp_generation_authorizations WHERE id='95000000-0000-4000-8000-0000000000b0'),'with no owner a new budget is born frozen too');

 -- designation is out of band only
 PERFORM pg_temp.act(k);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_platform_designate_owner(%L,''self'')',k),'42501','out of band'),'a signed-in user cannot designate the owner, not even himself');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_platform_designate_owner(%L,''not an admin'')',rv),'22023','Super Admin'),'only a Super Admin can be the platform owner');
 PERFORM public.mp_platform_designate_owner(k::uuid,'Ken: sole Super Admin and platform owner (directive 2026-12-15 16:22)');
 PERFORM pg_temp.ok(public.mp_platform_owner()=k::uuid AND public.mp_approval_mode()='single-owner','the designated owner puts the platform in single-owner mode');
 PERFORM pg_temp.ok(NOT has_function_privilege('authenticated','public.mp_platform_designate_owner(uuid,text)','EXECUTE')
  AND pg_temp.raises('DELETE FROM public.mp_platform_owner_designations','42501','') AND pg_temp.raises('UPDATE public.mp_platform_owner_designations SET user_id=gen_random_uuid()','42501',''),
  'owner designations are append-only and not client-callable');

 -- business decision: plate production, authorized by the owner alone
 specs:=jsonb_build_object('infiniti-inventory-straight-on-inventory-oem-signature-3x2',repeat('5c',32));
 PERFORM pg_temp.act(k);
 au:=public.mp_admin_request_plate_production(ARRAY['infiniti'],'bfl','flux-2-pro','r1',specs,3,500,2000,clock_timestamp()+interval '30 days','Ken: four background masters, max $20');
 PERFORM pg_temp.ok(public.mp_admin_decide_plate_production(au,'approved')='approved','the owner approves his own plate authorization');
 PERFORM pg_temp.ok((SELECT approval_mode='single-owner' AND decided_by=k::uuid AND requested_by=k::uuid FROM public.mp_plate_production_authorizations WHERE id=au),
  'the owner authorizes background production alone, recorded as a single-owner decision');
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_plate_production_authorizations SET max_total_cents=9000 WHERE id=%L',au),'42501','immutable'),
  'the owner''s authorization terms and ceilings stay immutable');
 au:=public.mp_admin_request_plate_production(ARRAY['infiniti'],'bfl','flux-2-pro','r1',specs,3,500,2000,clock_timestamp()+interval '30 days','second');
 PERFORM pg_temp.act(x);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_decide_plate_production(%L,''approved'')',au),'42501','only the platform owner'),
  'under single-owner no other Super Admin can approve a business decision');
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_plate_production_authorizations SET status=''approved'',decided_by=%L,decided_at=now(),approval_mode=''single-owner'' WHERE id=%L',x,au),'42501','platform owner'),
  'a single-owner decision cannot be recorded for anyone but the owner, even by direct write');

 -- production activation: explicit, typed, owner only, still gated by readiness
 PERFORM pg_temp.act(k);
 aid:=public.mp_admin_request_destination_activation('inventory',true,'owner request');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_decide_destination_activation(%s,''approved'')',aid),'55000','mp_owner_activate_destination'),
  'under single-owner, activation is never a plain approval');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_owner_activate_destination(''inventory'',''pilot'',''yes'')','22023','ACTIVATE INVENTORY GENERATION'),'activation needs the typed confirmation');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_owner_activate_destination(''marketpass'',''x'',''ACTIVATE INVENTORY GENERATION'')','55000','only Inventory')
  AND pg_temp.raises('SELECT public.mp_owner_activate_destination(''customer-room'',''x'',''ACTIVATE INVENTORY GENERATION'')','55000','only Inventory'),
  'the owner cannot activate MarketPASS or Customer Room');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_owner_activate_destination(''inventory'',''pilot'',''ACTIVATE INVENTORY GENERATION'')','22023','code'),
  'the bare phrase is not enough: activation needs a fresh one-time code');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_owner_activate_destination(''inventory'',''pilot'',''ACTIVATE INVENTORY GENERATION 0123456789ab'')','22023','unknown, used or expired'),
  'a made-up code is refused');
 r:=public.mp_owner_activation_challenge('inventory');
 PERFORM pg_temp.ok(r->'readiness' ? 'blockers' AND r->>'confirmation' ~ '^ACTIVATE INVENTORY GENERATION [a-f0-9]{12}$','the owner receives a one-time code with the current readiness');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_owner_activate_destination(''inventory'',''pilot'',%L)',r->>'confirmation'),'55000','not ready'),
  'owner activation with a valid code is still refused while any release gate is open');
 UPDATE public.mp_owner_activation_challenges SET issued_at=issued_at-interval '11 minutes' WHERE nonce=right(r->>'confirmation',12);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_owner_activate_destination(''inventory'',''pilot'',%L)',r->>'confirmation'),'22023','expired'),'an expired code is refused');
 PERFORM pg_temp.act(x);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_owner_activate_destination(''inventory'',''pilot'',''ACTIVATE INVENTORY GENERATION'')','42501','platform owner'),'no other Super Admin can use owner activation');
 PERFORM pg_temp.act(k);
 PERFORM pg_temp.ok(public.mp_admin_deactivate_destination('inventory','owner stop')->>'status'='approved','the owner can always stop alone');

 -- technical certification stays independent of the owner
 SELECT coalesce(max(revision),0) INTO rev FROM public.mp_camera_design_targets WHERE camera_profile='ri-sport-turned';
 r:=public.mp_admin_propose_camera_targets('ri-sport-turned',rev,pg_temp.targets(1.24),'Ken: 25.5 / 1.24 / 70, Sport 15');
 tsha:=r->>'targetsSha256';
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_camera_targets(''ri-sport-turned'',%s,''certified'',%L,%L)',rev+1,tsha,repeat('e',64)),'42501','independent'),
  'the owner cannot certify his own technical proposal');
 PERFORM pg_temp.act('95000000-0000-4000-8000-00000000000d');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_camera_targets(''ri-sport-turned'',%s,''certified'',%L,%L)',rev+1,tsha,repeat('e',64)),'42501','not authorized'),
  'an account that is neither reviewer nor Super Admin cannot certify');
 PERFORM pg_temp.act(rv);
 PERFORM pg_temp.ok(public.mp_admin_certify_camera_targets('ri-sport-turned',rev+1,'certified',tsha,repeat('e',64))->>'status'='certified',
  'a separate technical reviewer (not a Super Admin) certifies the owner''s proposal');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_request_plate_production(ARRAY[''infiniti''],''bfl'',''m'',''r1'',%L,1,500,500,clock_timestamp()+interval ''1 day'',''x'')',specs),'42501','not authorized'),
  'a technical reviewer cannot make business decisions');
 PERFORM pg_temp.ok((SELECT prosrc LIKE '%mp_require_certifier%' FROM pg_proc WHERE oid='public.mp_admin_review_camera_evidence(text,bigint,text,text,text)'::regprocedure)
  AND (SELECT prosrc LIKE '%mp_require_certifier%' FROM pg_proc WHERE oid='public.mp_admin_certify_photo_design(text,text,integer,text,text,text)'::regprocedure)
  AND (SELECT prosrc LIKE '%mp_require_certifier%' FROM pg_proc WHERE oid='public.mp_admin_register_photo_evidence(jsonb)'::regprocedure),
  'camera evidence review, photo evidence registration and photo certification all use the independent certifier');

 -- the author may withdraw his own camera-target proposal; reviewers read what they certify
 PERFORM pg_temp.act(k);
 r:=public.mp_admin_propose_camera_targets('ri-sport-turned',rev+1,pg_temp.targets(1.25),'superseding draft');
 PERFORM pg_temp.ok(public.mp_admin_certify_camera_targets('ri-sport-turned',rev+2,'rejected',r->>'targetsSha256',NULL)->>'status'='rejected','the owner can withdraw his own proposal');
 PERFORM pg_temp.act(rv);
 PERFORM pg_temp.ok(jsonb_typeof(public.mp_admin_photographic_design_projection())='object' AND jsonb_typeof(public.mp_admin_camera_evidence())='array',
  'a technical reviewer reads the design and camera evidence projections');

 -- technical inputs to generation need an independent review
 PERFORM pg_temp.ok(public.mp_inventory_generation_readiness()->'blockers' ? 'oem-catalog-not-reviewed:infiniti','an unreviewed catalog blocks Inventory');
 UPDATE public.mp_generation_oem_catalogs SET pinned_by=k::uuid WHERE oem='infiniti' AND model='QX60';
 PERFORM pg_temp.act(k);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_review_generation_evidence(''catalog'',%L)',repeat('c0',32)),'42501','someone other'),'the owner cannot review the catalog he pinned');
 PERFORM pg_temp.act(rv);
 PERFORM pg_temp.ok(public.mp_review_generation_evidence('catalog',repeat('c0',32))='reviewed','the reviewer reviews the pinned catalog');
 PERFORM pg_temp.ok(NOT (public.mp_inventory_generation_readiness()->'blockers' ? 'oem-catalog-not-reviewed:infiniti'),'the reviewed catalog clears its blocker');
 PERFORM pg_temp.ok(pg_temp.raises('DELETE FROM public.mp_generation_evidence_reviews','42501',''),'evidence reviews are append-only');
 PERFORM pg_temp.ok((SELECT bool_or(c->>'catalogSha256'=repeat('c0',32) AND c->>'reviewedBy'=rv) FROM jsonb_array_elements(public.mp_review_generation_evidence_queue()->'catalogs') c),
  'the reviewer sees the catalogs to review, who pinned them and their review state');
 -- one digest pinned twice by different people: any of its pinners is excluded
 INSERT INTO public.mp_generation_oem_catalogs(oem,model_year,model,catalog_sha256,source_kind,evidence_ref,pinned_by) VALUES ('hyundai',2026,'Tucson',repeat('c7',32),'oem-order-guide','guide-a',k::uuid),('nissan',2026,'Rogue2',repeat('c7',32),'oem-order-guide','guide-b',rv::uuid);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_review_generation_evidence(''catalog'',%L)',repeat('c7',32)),'42501','someone other'),'a pinner of any row carrying the digest cannot review it');

 -- supplied plates under single-owner
 PERFORM pg_temp.act(x);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_record_plate_provenance(%L,''supplied'',NULL,''hyundai'',''inventory-oem-signature-3x2'',''straight-on'',''hyundai-inventory-straight-on-inventory-oem-signature-3x2'',%L,NULL,NULL,%L)',repeat('7a',32),repeat('5e',32),repeat('6e',32)),'42501','only the platform owner'),
  'under single-owner only the owner records a supplied plate');

 -- generation budgets follow the policy
 INSERT INTO public.mp_generation_owners(user_id) VALUES (k::uuid),(x::uuid) ON CONFLICT DO NOTHING;
 PERFORM pg_temp.ok(pg_temp.raises(format('INSERT INTO public.mp_generation_authorizations(owner_id,oems,max_jobs,max_job_cents,max_total_cents,expires_at,reason) VALUES (%L,ARRAY[''infiniti''],8,500,4000,clock_timestamp()+interval ''30 days'',''not the owner'')',x),'42501','platform owner'),
  'under single-owner only the platform owner authorizes a generation budget');
 INSERT INTO public.mp_generation_authorizations(id,owner_id,oems,max_jobs,max_job_cents,max_total_cents,expires_at,reason)
  VALUES ('95000000-0000-4000-8000-0000000000b1',k::uuid,ARRAY['infiniti','hyundai'],8,500,4000,clock_timestamp()+interval '30 days','Ken: 8 Inventory vehicle images, max $40');
 PERFORM pg_temp.ok((SELECT a.status='active' AND p.approval_mode='single-owner' AND p.approved_by=k::uuid FROM public.mp_generation_authorizations a JOIN public.mp_generation_authorization_approvals p ON p.authorization_id=a.id
  WHERE a.id='95000000-0000-4000-8000-0000000000b1'),'the owner''s $40 vehicle budget is active and recorded as a single-owner approval');

 -- optional two-admin enterprise policy: requested by the owner, confirmed by another Super Admin
 PERFORM pg_temp.act(x);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_owner_set_approval_policy(''two-admin'',''x'')','42501','only the platform owner'),'only the owner requests a policy change');
 PERFORM pg_temp.act(k);
 pc:=public.mp_owner_set_approval_policy('two-admin','enterprise requirement');
 PERFORM pg_temp.ok(pc->>'status'='pending','tightening is a request');
 PERFORM pg_temp.ok(public.mp_approval_mode()='single-owner','until confirmed the platform stays single-owner, so a sole admin can never lock himself out');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_decide_policy_change(%s,''effective'')',pc->>'id'),'42501','different Super Admin'),'the owner cannot confirm his own change');
 PERFORM pg_temp.act(x);
 PERFORM pg_temp.ok(public.mp_admin_decide_policy_change((pc->>'id')::bigint,'effective')='effective','a second Super Admin confirms the tightening');
 PERFORM pg_temp.ok(public.mp_approval_mode()='two-admin','two-admin is in force');
 PERFORM pg_temp.act(k);
 au:=public.mp_admin_request_plate_production(ARRAY['infiniti'],'bfl','flux-2-pro','r1',specs,3,500,2000,clock_timestamp()+interval '30 days','two-admin request');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_decide_plate_production(%L,''approved'')',au),'42501','different Super Admin'),'under two-admin the owner cannot approve his own request');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_owner_activate_destination(''inventory'',''x'',''ACTIVATE INVENTORY GENERATION'')','42501','single-owner'),'owner activation is unavailable under two-admin');
 INSERT INTO public.mp_generation_authorizations(id,owner_id,oems,max_jobs,max_job_cents,max_total_cents,expires_at,reason)
  VALUES ('95000000-0000-4000-8000-0000000000b2',k::uuid,ARRAY['infiniti'],8,500,4000,clock_timestamp()+interval '30 days','two-admin budget');
 PERFORM pg_temp.ok((SELECT status='frozen' FROM public.mp_generation_authorizations WHERE id='95000000-0000-4000-8000-0000000000b2'),'under two-admin a new budget is born frozen');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_release_generation_budget(''95000000-0000-4000-8000-0000000000b2'')','42501','different Super Admin'),'the budget owner cannot release it');
 PERFORM pg_temp.act(x);
 PERFORM pg_temp.ok(public.mp_admin_release_generation_budget('95000000-0000-4000-8000-0000000000b2')='active','a different Super Admin releases the budget');
 PERFORM pg_temp.act(k);
 pc:=public.mp_owner_set_approval_policy('single-owner','back to single owner');
 PERFORM pg_temp.act(x);
 PERFORM pg_temp.ok(public.mp_admin_decide_policy_change((pc->>'id')::bigint,'effective')='effective','loosening is confirmed by a second Super Admin');
 PERFORM pg_temp.ok(public.mp_approval_mode()='single-owner','single-owner is back in force');
 PERFORM pg_temp.ok(pg_temp.raises('UPDATE public.mp_approval_policy_changes SET mode=''single-owner''','42501','append-only')
  AND pg_temp.raises('INSERT INTO public.mp_approval_policy_changes(mode,reason,requested_by,status,decided_by,decided_at) VALUES (''two-admin'',''forged'',gen_random_uuid(),''effective'',gen_random_uuid(),now())','42501','request'),
  'policy history is append-only and starts every change as a request');
 PERFORM pg_temp.ok(NOT has_table_privilege('authenticated','public.mp_approval_policy_changes','INSERT') AND NOT has_function_privilege('anon','public.mp_owner_set_approval_policy(text,text)','EXECUTE'),
  'no direct or anonymous access to the policy');

 -- ownership handover needs the current owner's consent
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_platform_designate_owner(%L,''takeover'')',x),'42501','not consented'),'the owner cannot be replaced without his consent');
 PERFORM pg_temp.act(k);
 PERFORM public.mp_owner_consent_handover(x::uuid);
 PERFORM pg_temp.act(NULL);
 PERFORM public.mp_platform_designate_owner(x::uuid,'consented handover');
 PERFORM pg_temp.ok(public.mp_platform_owner()=x::uuid,'a consented handover designates the new owner');
END $$;
ROLLBACK;
