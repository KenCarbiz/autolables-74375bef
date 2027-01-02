-- Who may read and save which rooftop. Two stores in one tenant (A, B) and one in another tenant (C). Rolled back.
\set ON_ERROR_STOP 1
\ir 02_helpers.sql
BEGIN;
SELECT pg_temp.make('a','used');
SELECT pg_temp.make('b','used','a');
SELECT pg_temp.make('c','new');
CREATE FUNCTION pg_temp.barred(p_name text,p_sql text,p_state text,p_edits text[],p_text text DEFAULT '') RETURNS void LANGUAGE sql AS
 $$ SELECT pg_temp.plant(p_name,'',format('pg_temp.raises_like(%L,%L,%L)',p_sql,p_state,p_text),p_edits) $$;
-- The change must leave p_holds true. It is then run again, from the same state, with the named protection removed
-- first, and p_holds must stop being true.
CREATE FUNCTION pg_temp.guard(p_name text,p_change text,p_holds text,p_edits text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got boolean; without boolean; def text; i integer; who text:=current_setting('request.jwt.claims',true);
BEGIN
 BEGIN
  IF p_change<>'' THEN EXECUTE p_change; END IF;
  got:=pg_temp.yes(p_holds);
  RAISE EXCEPTION 'undo' USING ERRCODE='MPRB1';
 EXCEPTION WHEN SQLSTATE 'MPRB1' THEN NULL; END;
 PERFORM set_config('request.jwt.claims',coalesce(who,''),false);
 BEGIN
  FOR i IN 1..array_length(p_edits,1) LOOP
   def:=pg_get_functiondef(p_edits[i][1]::regprocedure);
   IF length(def)-length(replace(def,p_edits[i][2],''))<>length(p_edits[i][2]) THEN RAISE EXCEPTION 'FAILED: guard text not found exactly once: %',p_edits[i][2]; END IF;
   EXECUTE replace(def,p_edits[i][2],p_edits[i][3]);
  END LOOP;
  IF p_change<>'' THEN EXECUTE p_change; END IF;
  without:=pg_temp.yes(p_holds);
  RAISE EXCEPTION 'undo' USING ERRCODE='MPRB1';
 EXCEPTION WHEN SQLSTATE 'MPRB1' THEN NULL; END;
 PERFORM set_config('request.jwt.claims',coalesce(who,''),false);
 PERFORM pg_temp.ok(got,p_name);
 PERFORM pg_temp.ok(without IS NOT TRUE,p_name||' [protection removed: no longer holds]');
END $$;
-- A Dealer Image Studio save that changes nothing about what is delivered: no channel, no named composition.
CREATE FUNCTION pg_temp.doc() RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$ SELECT '{"newMode":"factory","usedMode":"actual-enhanced","cpoMode":"actual-enhanced","channels":[],"families":{"cinematic":true,"retailInventory":false},
 "season":{"selection":"year-round","manualSeason":null},"branding":{"signage":"none","showroomUltrawide":false},"facades":{"marketpass":"default","retailInventory":"default"},"compositions":{"marketpass":"default","retailInventory":"default"},"vinOverrides":[]}'::jsonb $$;
CREATE FUNCTION pg_temp.save(p_store uuid) RETURNS text LANGUAGE sql AS $$ SELECT format('SELECT public.mp_dealer_image_studio_save(%L,3,%L,''synthetic'')',p_store,pg_temp.doc()) $$;
-- Whether this account's save goes through, leaving nothing behind.
CREATE FUNCTION pg_temp.saves(p_store uuid) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 EXECUTE pg_temp.save(p_store); RAISE EXCEPTION 'undo' USING ERRCODE='MPRB1';
EXCEPTION WHEN SQLSTATE 'MPRB1' THEN RETURN true; WHEN insufficient_privilege THEN RETURN false;
END $$;
DO $$
DECLARE a cw%ROWTYPE; b cw%ROWTYPE; c cw%ROWTYPE; own text:='66000000-0000-4000-8000-000000000001';
 owner uuid:=gen_random_uuid(); mga uuid:=gen_random_uuid(); mgb uuid:=gen_random_uuid(); loose uuid:=gen_random_uuid(); grp uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); stranger uuid:=gen_random_uuid();
 r text; f text; bad text:=''; asg uuid;
 sc text:='public.mp_admin_member_scope(uuid,uuid,uuid)'; cand text:='public.mp_dealer_admin_member_candidate(uuid,uuid,uuid)';
 acc text:='public.mp_dealer_studio_access(uuid)'; cr text:='{"imagery":"original","composition":null}';
BEGIN
 SELECT * INTO a FROM cw WHERE k='a'; SELECT * INTO b FROM cw WHERE k='b'; SELECT * INTO c FROM cw WHERE k='c';
 PERFORM pg_temp.ok(a.tenant=b.tenant AND a.store<>b.store AND c.tenant<>a.tenant,'two sister stores and one store of another tenant exist');
 PERFORM pg_temp.ok(to_regclass('public.mp_admin_scope_assignments') IS NOT NULL AND to_regprocedure(sc) IS NOT NULL AND to_regprocedure('public.mp_admin_assign_scope(uuid,uuid,text,uuid,text)') IS NOT NULL
  AND to_regprocedure('public.mp_admin_revoke_scope(uuid,text)') IS NOT NULL AND to_regprocedure('public.mp_admin_scope_assignments_read()') IS NOT NULL AND to_regprocedure('public.mp_media_scope()') IS NOT NULL
  AND (SELECT count(*) FROM public.mp_admin_scope_assignments)=0,'the store scope record and functions exist, and applying them assigned nobody');
 INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES(a.tenant,owner,'owner',now()),(a.tenant,mga,'manager',now()),(a.tenant,mgb,'manager',now()),
  (a.tenant,loose,'general_manager',now()),(a.tenant,grp,'gsm',now()),(a.tenant,rep,'sales',now()),(c.tenant,other,'manager',now());
 PERFORM pg_temp.ok((SELECT count(*)=7 FROM public.tenant_members WHERE user_id IN (owner,mga,mgb,loose,grp,rep,other)),'the seven accounts are members');

 -- 1. Before anyone is assigned, only the owner has a store.
 PERFORM pg_temp.act(mga::text);
 PERFORM pg_temp.ok(NOT pg_temp.saves(a.store) AND pg_temp.raises(format('SELECT public.mp_dealer_image_studio(%L)',a.store),'42501'),'an unassigned store manager has nothing, not even their own rooftop');
 PERFORM pg_temp.act(owner::text);
 PERFORM pg_temp.ok(pg_temp.saves(a.store) AND pg_temp.saves(b.store),'a tenant owner saves both stores without an assignment');

 -- 2. Only Super Admin assigns, and only to an accepted member, for a store of that tenant.
 FOREACH r IN ARRAY ARRAY[owner::text,mga::text,stranger::text] LOOP
  PERFORM pg_temp.act(r);
  PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_assign_scope(%L,%L,''group'',NULL,''synthetic'')',a.tenant,mga),'42501'),'only Super Admin assigns a scope: refused for '||CASE r WHEN owner::text THEN 'the owner' WHEN mga::text THEN 'the manager' ELSE 'a stranger' END);
 END LOOP;
 PERFORM pg_temp.act(own);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_assign_scope(%L,%L,''store'',%L,''synthetic'')',a.tenant,mga,c.store),'22023'),'a store of another tenant cannot be assigned');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_assign_scope(%L,%L,''store'',%L,''synthetic'')',a.tenant,other,a.store),'22023'),'an account of another tenant cannot be assigned');
 asg:=public.mp_admin_assign_scope(a.tenant,mga,'store',a.store,'synthetic');
 PERFORM public.mp_admin_assign_scope(a.tenant,mgb,'store',b.store,'synthetic');
 PERFORM public.mp_admin_assign_scope(a.tenant,grp,'group',NULL,'synthetic');
 PERFORM public.mp_admin_assign_scope(a.tenant,rep,'store',a.store,'synthetic');
 PERFORM public.mp_admin_assign_scope(c.tenant,other,'store',c.store,'synthetic');
 PERFORM pg_temp.ok(public.mp_admin_assign_scope(a.tenant,mga,'store',a.store,'again')=asg,'assigning twice is the same assignment');
 PERFORM pg_temp.ok((SELECT count(*)=5 AND bool_and(granted_by=own::uuid) FROM public.mp_admin_scope_assignments),'each assignment records who granted it');

 -- 3. The matrix: which of the three rooftops each account may read and save.
 FOR r,f IN SELECT * FROM (VALUES (own,'R:abc W:'),(owner::text,'R:ab W:ab'),(grp::text,'R:ab W:ab'),(mga::text,'R:a W:a'),(mgb::text,'R:b W:b'),(loose::text,'R: W:'),(rep::text,'R:a W:'),(other::text,'R:c W:c')) v(u,w) LOOP
  PERFORM pg_temp.act(r);
  PERFORM pg_temp.ok((SELECT 'R:'||coalesce(string_agg(w.k,'' ORDER BY w.k) FILTER (WHERE NOT pg_temp.raises(format('SELECT public.mp_dealer_image_studio(%L)',w.store),'42501')),'')
      ||' W:'||coalesce(string_agg(w.k,'' ORDER BY w.k) FILTER (WHERE pg_temp.saves(w.store)),'') FROM cw w)=f,
    'studio matrix '||f||' for '||CASE r WHEN own THEN 'Super Admin' WHEN owner::text THEN 'owner' WHEN grp::text THEN 'group assignee' WHEN mga::text THEN 'manager of A' WHEN mgb::text THEN 'manager of B' WHEN loose::text THEN 'unassigned general manager' WHEN rep::text THEN 'salesperson of A' ELSE 'manager of the other tenant' END);
 END LOOP;
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_dealer_image_studio(%L)',a.store),'42501') AND pg_temp.raises(pg_temp.save(a.store),'42501'),'no session: nothing');

 -- 4. Every existing dealership read and write takes the same scope.
 PERFORM pg_temp.act(mga::text);
 PERFORM pg_temp.plant('a manager saves their own rooftop in the Image Studio','SELECT 1',format('NOT pg_temp.raises(%L,''42501'')',pg_temp.save(a.store)));
 FOREACH f IN ARRAY ARRAY[
  format('SELECT public.mp_dealer_image_studio(%L)',b.store),format('SELECT public.mp_dealer_image_studio_history(%L)',b.store),pg_temp.save(b.store),
  format('SELECT public.mp_dealer_customer_room(%L)',b.store),format('SELECT public.mp_dealer_customer_room_history(%L)',b.store),format('SELECT public.mp_dealer_customer_room_save(%L,0,%L,''synthetic'')',b.store,cr),
  format('SELECT * FROM public.mp_dealer_current_season(%L,%L)',a.tenant,b.store)] LOOP
  PERFORM pg_temp.ok(pg_temp.raises(f,'42501'),'manager of A is refused on sister store B: '||substring(f FROM 'public\.(\w+)'));
 END LOOP;
 PERFORM pg_temp.ok(NOT pg_temp.raises(format('SELECT * FROM public.mp_dealer_current_season(%L,%L)',a.tenant,a.store),'42501') AND NOT pg_temp.raises(format('SELECT public.mp_dealer_customer_room(%L)',a.store),'42501'),'the same reads answer for their own store');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_image_studio_projection_candidate(mga,b.store) p WHERE p IS NOT NULL)=0 AND public.mp_image_studio_projection_candidate(mga,a.store) IS NOT NULL,'the studio projection has nothing for the sister store');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_admin_artwork_preview_grant_candidate(mga,b.version))=0 AND (SELECT count(*) FROM public.mp_admin_artwork_preview_grant_candidate(mga,a.version))=1,'nor a private artwork preview');
 PERFORM pg_temp.barred('the sister store is closed because the assignment names one store',format('SELECT public.mp_dealer_image_studio(%L)',b.store),'42501',ARRAY[[sc,' AND a.store_id=p_store','']]);
 PERFORM pg_temp.barred('the sister store''s save is closed the same way',pg_temp.save(b.store),'42501',ARRAY[[sc,' AND a.store_id=p_store','']]);
 PERFORM pg_temp.barred('the membership rule itself asks for the scope',pg_temp.save(b.store),'42501',
  ARRAY[[cand,' AND public.mp_admin_member_scope(p_user,p_tenant,p_store) IS NOT NULL',''],[acc,'IF public.mp_admin_member_scope(v_actor,tenant_id,p_store) IS NOT NULL THEN','IF true THEN']]);
 PERFORM pg_temp.barred('a store assignment is not a group assignment',format('SELECT public.mp_dealer_image_studio(%L)',b.store),'42501',ARRAY[[sc,' AND a.scope=''group''','']]);
 PERFORM pg_temp.act(rep::text);
 PERFORM pg_temp.barred('a salesperson with a store assignment reads but cannot save',pg_temp.save(a.store),'42501',ARRAY[[cand,'ARRAY[''owner'',''admin'',''general_manager'',''gsm'',''manager'']','ARRAY[''owner'',''admin'',''general_manager'',''gsm'',''manager'',''sales'']']]);

 -- 5. What the screens list.
 PERFORM pg_temp.act(mga::text);
 PERFORM pg_temp.ok((SELECT jsonb_array_length(s->'groups')=1 AND jsonb_array_length(s#>'{groups,0,stores}')=1 AND s#>>'{groups,0,stores,0,storeId}'=a.store::text AND s#>>'{groups,0,canEdit}'='false' AND s->>'superAdmin'='false' FROM (SELECT public.mp_media_scope() AS s) q),'a store manager lists one store and cannot edit the group');
 PERFORM pg_temp.act(grp::text);
 PERFORM pg_temp.ok((SELECT jsonb_array_length(s->'groups')=1 AND jsonb_array_length(s#>'{groups,0,stores}')=2 AND s#>>'{groups,0,canEdit}'='true' FROM (SELECT public.mp_media_scope() AS s) q),'a group assignee lists both stores');
 PERFORM pg_temp.act(loose::text);
 PERFORM pg_temp.ok(public.mp_media_scope()->'groups'='[]','an unassigned account lists nothing');
 PERFORM pg_temp.act(mga::text);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_scope_assignments_read()','42501'),'a dealership account cannot read the assignments');
 PERFORM pg_temp.act(own);
 PERFORM pg_temp.ok((SELECT jsonb_array_length(j->'assignments')=5 AND jsonb_array_length(j->'members')>=7 FROM (SELECT public.mp_admin_scope_assignments_read() AS j) q),'Super Admin reads the assignments and the accounts');

 -- 6. Revoking an assignment closes the store at once; the record stays.
 FOREACH r IN ARRAY ARRAY[owner::text,mga::text,grp::text] LOOP
  PERFORM pg_temp.act(r);
  PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_revoke_scope(%L,''synthetic'')',asg),'42501'),'only Super Admin revokes: refused for '||CASE r WHEN owner::text THEN 'the owner' WHEN mga::text THEN 'the assignee' ELSE 'the group assignee' END);
 END LOOP;
 PERFORM pg_temp.act(mga::text);
 PERFORM pg_temp.ok(pg_temp.saves(a.store),'the manager of A still saves before the revocation');
 PERFORM pg_temp.act(own);
 PERFORM pg_temp.ok(public.mp_admin_revoke_scope(asg,'synthetic') AND NOT public.mp_admin_revoke_scope(asg,'synthetic'),'revoked once');
 PERFORM pg_temp.act(mga::text);
 PERFORM pg_temp.ok(NOT pg_temp.saves(a.store),'the next save after a revocation is refused');
 PERFORM pg_temp.guard('a revoked assignment gives nothing','',format('pg_temp.raises(%L,''42501'')',format('SELECT public.mp_dealer_image_studio(%L)',a.store)),ARRAY[[sc,' AND a.scope=''store'' AND a.revoked_at IS NULL',' AND a.scope=''store''']]);
 PERFORM pg_temp.ok((SELECT revoked_by=own::uuid AND revoked_at IS NOT NULL AND revoked_reason='synthetic' FROM public.mp_admin_scope_assignments WHERE id=asg),'and records who revoked it');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('DELETE FROM public.mp_admin_scope_assignments WHERE id=%L',asg),'42501','append-only')
  AND pg_temp.raises_like(format('UPDATE public.mp_admin_scope_assignments SET revoked_at=NULL,revoked_by=NULL,revoked_reason=NULL WHERE id=%L',asg),'42501','append-only')
  AND pg_temp.raises_like(format('UPDATE public.mp_admin_scope_assignments SET store_id=%L WHERE store_id=%L AND revoked_at IS NULL',b.store,a.store),'42501','append-only'),'assignments are never deleted, reopened or moved, even by the owner of the table');
 PERFORM pg_temp.ok(pg_temp.raises_like('TRUNCATE public.mp_admin_scope_assignments','42501','append-only'),'and the table cannot be truncated');
 PERFORM pg_temp.act(NULL);

 -- 7. Client roles hold nothing on the record and execute only the commands that check their caller.
 PERFORM pg_temp.ok((SELECT relrowsecurity FROM pg_class WHERE oid='public.mp_admin_scope_assignments'::regclass),'row security is on');
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec','public','mp_native_delivery_runtime','mp_native_delivery_login'] LOOP
  IF has_table_privilege(r,'public.mp_admin_scope_assignments'::regclass,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   OR has_any_column_privilege(r,'public.mp_admin_scope_assignments'::regclass,'SELECT,INSERT,UPDATE,REFERENCES') THEN bad:=bad||r||' holds a table right; '; END IF;
  FOREACH f IN ARRAY ARRAY[sc,cand,acc,'public.mp_admin_system_guard()'] LOOP
   IF has_function_privilege(r,f::regprocedure,'EXECUTE') THEN bad:=bad||r||' executes '||f||'; '; END IF;
  END LOOP;
 END LOOP;
 PERFORM pg_temp.ok(bad='','no client or runtime role reads the record or runs a helper '||bad);
 FOREACH f IN ARRAY ARRAY['public.mp_admin_assign_scope(uuid,uuid,text,uuid,text)','public.mp_admin_revoke_scope(uuid,text)','public.mp_admin_scope_assignments_read()','public.mp_media_scope()'] LOOP
  IF NOT has_function_privilege('authenticated',f::regprocedure,'EXECUTE') THEN bad:=bad||'authenticated cannot '||f||'; '; END IF;
  FOREACH r IN ARRAY ARRAY['anon','service_role','sandbox_exec','public','mp_native_delivery_runtime','mp_native_delivery_login'] LOOP
   IF has_function_privilege(r,f::regprocedure,'EXECUTE') THEN bad:=bad||r||' executes '||f||'; '; END IF;
  END LOOP;
 END LOOP;
 PERFORM pg_temp.ok(bad='','the four commands and reads are for a signed-in account only '||bad);
END $$;
ROLLBACK;
