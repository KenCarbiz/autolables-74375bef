-- Who may read and save which rooftop. Two stores in one tenant (A, B) and one in another tenant (C). Rolled back.
\set ON_ERROR_STOP 1
\ir 02_helpers.sql
BEGIN;
SELECT pg_temp.make('a','used');
SELECT pg_temp.make('b','used','a');
SELECT pg_temp.make('c','new');
DO $$
DECLARE a cw%ROWTYPE; b cw%ROWTYPE; c cw%ROWTYPE; own text:='66000000-0000-4000-8000-000000000001';
 owner uuid:=gen_random_uuid(); mga uuid:=gen_random_uuid(); mgb uuid:=gen_random_uuid(); loose uuid:=gen_random_uuid(); grp uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid(); other uuid:=gen_random_uuid();
 r text; f text; bad text:=''; denied boolean; asg uuid; n integer; before bigint;
 sc text:='public.mp_admin_member_scope(uuid,uuid,uuid)'; cand text:='public.mp_dealer_admin_member_candidate(uuid,uuid,uuid)';
 acc text:='public.mp_dealer_studio_access(uuid)'; ssave text:='public.mp_save_store_media_settings(uuid,bigint,jsonb,text)'; gsave text:='public.mp_save_group_media_settings(uuid,bigint,jsonb,text)';
 studio text; cr text;
BEGIN
 SELECT * INTO a FROM cw WHERE k='a'; SELECT * INTO b FROM cw WHERE k='b'; SELECT * INTO c FROM cw WHERE k='c';
 PERFORM pg_temp.ok(a.tenant=b.tenant AND a.store<>b.store AND c.tenant<>a.tenant,'two sister stores and one store of another tenant exist');
 INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES(a.tenant,owner,'owner',now()),(a.tenant,mga,'manager',now()),(a.tenant,mgb,'manager',now()),
  (a.tenant,loose,'general_manager',now()),(a.tenant,grp,'gsm',now()),(a.tenant,rep,'sales',now()),(c.tenant,other,'owner',now());

 -- 1. Only Super Admin assigns, and only to an accepted member, for a store of that tenant.
 FOREACH r IN ARRAY ARRAY[owner::text,mga::text] LOOP
  PERFORM pg_temp.act(r);
  PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_assign_scope(%L,%L,''group'',NULL,''synthetic'')',a.tenant,mga),'42501'),'a dealership account cannot assign itself a scope');
 END LOOP;
 PERFORM pg_temp.act(own);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_assign_scope(%L,%L,''store'',%L,''synthetic'')',a.tenant,mga,c.store),'22023'),'a store of another tenant cannot be assigned');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_assign_scope(%L,%L,''store'',%L,''synthetic'')',a.tenant,other,a.store),'22023'),'an account of another tenant cannot be assigned');
 asg:=public.mp_admin_assign_scope(a.tenant,mga,'store',a.store,'synthetic');
 PERFORM public.mp_admin_assign_scope(a.tenant,mgb,'store',b.store,'synthetic');
 PERFORM public.mp_admin_assign_scope(a.tenant,grp,'group',NULL,'synthetic');
 PERFORM public.mp_admin_assign_scope(a.tenant,rep,'store',a.store,'synthetic');
 PERFORM pg_temp.ok(public.mp_admin_assign_scope(a.tenant,mga,'store',a.store,'again')=asg,'assigning twice is the same assignment');
 PERFORM pg_temp.ok((SELECT count(*)=4 AND bool_and(granted_by=own::uuid) FROM public.mp_admin_scope_assignments),'each assignment records who granted it');

 -- 2. The matrix: which of the three rooftops each account may read and save.
 FOR r,f IN SELECT * FROM (VALUES (own,'R:abc W:abc'),(owner::text,'R:ab W:ab'),(grp::text,'R:ab W:ab'),(mga::text,'R:a W:a'),(mgb::text,'R:b W:b'),(loose::text,'R: W:'),(rep::text,'R:a W:'),(other::text,'R:c W:c')) v(u,w) LOOP
  PERFORM pg_temp.act(r);
  PERFORM pg_temp.ok((SELECT 'R:'||coalesce(string_agg(w.k,'' ORDER BY w.k) FILTER (WHERE NOT pg_temp.raises(format('SELECT public.mp_effective_media_settings(%L)',w.store),'42501')),'')
      ||' W:'||coalesce(string_agg(w.k,'' ORDER BY w.k) FILTER (WHERE NOT pg_temp.raises(format('DO $p$ BEGIN PERFORM public.mp_save_store_media_settings(%L,0,%L,''synthetic''); RAISE EXCEPTION USING ERRCODE=''MPRB1''; END $p$',w.store,pg_temp.set_doc('{"seasonMode":"year-round"}')),'42501')),'') FROM cw w)=f,
    'settings matrix '||f||' for '||CASE r WHEN own THEN 'Super Admin' WHEN owner::text THEN 'owner' WHEN grp::text THEN 'group assignee' WHEN mga::text THEN 'manager of A' WHEN mgb::text THEN 'manager of B' WHEN loose::text THEN 'unassigned general manager' WHEN rep::text THEN 'salesperson of A' ELSE 'owner of the other tenant' END);
 END LOOP;
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_effective_media_settings(%L)',a.store),'42501') AND pg_temp.raises(pg_temp.store_save(a.store,0),'42501'),'no session: nothing');

 -- 3. Every existing dealership read and write takes the same scope.
 PERFORM pg_temp.act(mga::text);
 studio:='{"channels":[],"facades":{"marketpass":"default","retailInventory":"default"},"compositions":{"marketpass":"default","retailInventory":"default"}}';
 cr:='{"imagery":"original","composition":null}';
 PERFORM pg_temp.plant('a manager saves their own rooftop in the Image Studio','SELECT 1',format('NOT pg_temp.raises(%L,''42501'')',pg_temp.save(a.store,3,studio::jsonb)));
 FOREACH f IN ARRAY ARRAY[
  format('SELECT public.mp_dealer_image_studio(%L)',b.store),format('SELECT public.mp_dealer_image_studio_history(%L)',b.store),pg_temp.save(b.store,3,studio::jsonb),
  format('SELECT public.mp_dealer_customer_room(%L)',b.store),format('SELECT public.mp_dealer_customer_room_history(%L)',b.store),format('SELECT public.mp_dealer_customer_room_save(%L,0,%L,''synthetic'')',b.store,cr),
  format('SELECT * FROM public.mp_dealer_current_season(%L,%L)',a.tenant,b.store),format('SELECT public.mp_effective_media_settings(%L)',b.store),pg_temp.store_save(b.store,1)] LOOP
  PERFORM pg_temp.ok(pg_temp.raises(f,'42501'),'manager of A is refused on sister store B: '||substring(f FROM 'public\.(\w+)'));
 END LOOP;
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_image_studio_projection_candidate(mga,b.store) p WHERE p IS NOT NULL)=0 AND public.mp_image_studio_projection_candidate(mga,a.store) IS NOT NULL,'the studio projection has nothing for the sister store');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_admin_artwork_preview_grant_candidate(mga,b.version))=0 AND (SELECT count(*) FROM public.mp_admin_artwork_preview_grant_candidate(mga,a.version))=1,'nor a private artwork preview');
 PERFORM pg_temp.barred('the sister store is closed because the assignment names one store',format('SELECT public.mp_dealer_image_studio(%L)',b.store),'42501',ARRAY[[sc,' AND a.store_id=p_store','']]);
 PERFORM pg_temp.barred('the sister store''s save is closed the same way',pg_temp.store_save(b.store,1),'42501',ARRAY[[sc,' AND a.store_id=p_store','']]);
 PERFORM pg_temp.barred('the membership rule itself asks for the scope',pg_temp.save(b.store,3,studio::jsonb),'42501',
  ARRAY[[cand,' AND public.mp_admin_member_scope(p_user,p_tenant,p_store) IS NOT NULL',''],[acc,'IF public.mp_admin_member_scope(v_actor,tenant_id,p_store) IS NOT NULL THEN','IF true THEN']]);

 -- 4. Group settings: group scope or Super Admin only.
 FOR r IN SELECT x FROM unnest(ARRAY[mga::text,loose::text,rep::text,other::text]) x LOOP
  PERFORM pg_temp.act(r);
  PERFORM pg_temp.ok(pg_temp.raises(pg_temp.group_save(a.tenant,0),'42501') AND pg_temp.raises(format('SELECT public.mp_group_media_settings_read(%L)',a.tenant),'42501'),'no group access without group scope ('||CASE r WHEN mga::text THEN 'store manager' WHEN loose::text THEN 'unassigned' WHEN rep::text THEN 'salesperson' ELSE 'other tenant' END||')');
 END LOOP;
 PERFORM pg_temp.act(mga::text);
 PERFORM pg_temp.barred('a store assignment is not a group assignment',pg_temp.group_save(a.tenant,0),'42501',ARRAY[[sc,' AND a.scope=''group''','']]);
 PERFORM pg_temp.act(grp::text);
 PERFORM pg_temp.plant('a group assignee saves the group',pg_temp.group_save(a.tenant,0,'{"usedMode":"original"}'),format('public.mp_group_media_settings_read(%L)->>''revision''=''1''',a.tenant));
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.group_save(c.tenant,0),'42501'),'a group assignee cannot save another group');
 PERFORM pg_temp.act(rep::text);
 PERFORM pg_temp.barred('a salesperson with a store assignment reads but cannot save',pg_temp.store_save(a.store,1),'42501',ARRAY[[cand,'ARRAY[''owner'',''admin'',''general_manager'',''gsm'',''manager'']','ARRAY[''owner'',''admin'',''general_manager'',''gsm'',''manager'',''sales'']']]);

 -- 5. What the screens list.
 PERFORM pg_temp.act(mga::text);
 PERFORM pg_temp.ok((SELECT jsonb_array_length(s->'groups')=1 AND jsonb_array_length(s#>'{groups,0,stores}')=1 AND s#>>'{groups,0,stores,0,storeId}'=a.store::text AND s#>>'{groups,0,canEdit}'='false' AND s->>'superAdmin'='false' FROM (SELECT public.mp_media_scope() AS s) q),'a store manager lists one store and cannot edit the group');
 PERFORM pg_temp.act(loose::text);
 PERFORM pg_temp.ok(public.mp_media_scope()->'groups'='[]','an unassigned account lists nothing');
 PERFORM pg_temp.act(mga::text);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_scope_assignments_read()','42501'),'a dealership account cannot read the assignments');

 -- 6. Revoking an assignment closes the store at once; the record stays.
 PERFORM pg_temp.act(own);
 PERFORM pg_temp.ok(public.mp_admin_revoke_scope(asg,'synthetic') AND NOT public.mp_admin_revoke_scope(asg,'synthetic'),'revoked once');
 PERFORM pg_temp.act(mga::text);
 PERFORM pg_temp.guard('a revoked assignment gives nothing','',format('pg_temp.raises(%L,''42501'')',format('SELECT public.mp_effective_media_settings(%L)',a.store)),ARRAY[[sc,' AND a.scope=''store'' AND a.revoked_at IS NULL',' AND a.scope=''store''']]);
 PERFORM pg_temp.ok((SELECT revoked_by=own::uuid AND revoked_at IS NOT NULL AND revoked_reason='synthetic' FROM public.mp_admin_scope_assignments WHERE id=asg),'and records who revoked it');
 PERFORM pg_temp.ok(pg_temp.raises(format('DELETE FROM public.mp_admin_scope_assignments WHERE id=%L',asg),'42501') AND pg_temp.raises(format('UPDATE public.mp_admin_scope_assignments SET revoked_at=NULL,revoked_by=NULL,revoked_reason=NULL WHERE id=%L',asg),'42501'),'assignments are never deleted or reopened, even by the owner of the tables');
 PERFORM pg_temp.act(NULL);

 -- 7. Client roles hold nothing on the records and execute only the commands that check their caller.
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec','public'] LOOP
  FOREACH f IN ARRAY ARRAY['mp_admin_scope_assignments','mp_group_media_settings','mp_store_media_overrides','mp_media_settings_history'] LOOP
   IF has_table_privilege(r,('public.'||f)::regclass,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN bad:=bad||r||' '||f||'; '; END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[sc,cand,acc,'public.mp_media_resolved_settings(uuid,uuid)','public.mp_media_clamped_settings(uuid,uuid)','public.mp_media_settings_history_json(uuid,uuid)','public.mp_artwork_digest_revoked(uuid,text)','public.mp_artwork_asset_revoked(uuid,text,uuid,text)','public.mp_dealer_studio_limits(uuid,uuid)','public.mp_media_control_context_candidate(uuid,uuid,uuid,text)'] LOOP
   IF has_function_privilege(r,f::regprocedure,'EXECUTE') THEN bad:=bad||r||' executes '||f||'; '; END IF;
  END LOOP;
 END LOOP;
 PERFORM pg_temp.ok(bad='','no client role reads the records or runs a helper '||bad);
 FOREACH f IN ARRAY ARRAY['public.mp_admin_assign_scope(uuid,uuid,text,uuid,text)','public.mp_save_store_media_settings(uuid,bigint,jsonb,text)','public.mp_media_scope()','public.mp_admin_generation_history()','public.mp_reviewer_queue()'] LOOP
  IF NOT has_function_privilege('authenticated',f::regprocedure,'EXECUTE') OR has_function_privilege('anon',f::regprocedure,'EXECUTE') OR has_function_privilege('service_role',f::regprocedure,'EXECUTE') THEN bad:=bad||f; END IF;
 END LOOP;
 PERFORM pg_temp.ok(bad='','the commands and reads are for a signed-in account only');
END $$;
ROLLBACK;
