-- Who may do what with artwork, and what a rooftop can change, through the existing commands. Rolled back.
-- Section 5 pins the owner's rules that 20270102110000 enforces; the administration suite covers them in full.
\set ON_ERROR_STOP 1
\ir 02_helpers.sql
BEGIN;
SELECT pg_temp.make('new','new');
SELECT pg_temp.make('used','used');
SELECT pg_temp.make('sister','used','used');
CREATE FUNCTION pg_temp.barred(p_name text,p_sql text,p_state text,p_edits text[] DEFAULT NULL,p_text text DEFAULT '') RETURNS void LANGUAGE sql AS
 $$ SELECT pg_temp.plant(p_name,'',format('pg_temp.raises_like(%L,%L,%L)',p_sql,p_state,p_text),p_edits) $$;
CREATE FUNCTION pg_temp.eff(p_k text) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT public.mp_effective_dealer_media_preferences(w.tenant,w.store) FROM cw w WHERE w.k=p_k $$;
CREATE FUNCTION pg_temp.doc(p jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"newMode":"factory","usedMode":"actual-enhanced","cpoMode":"actual-enhanced","channels":["marketpass"],"families":{"cinematic":true,"retailInventory":false},
 "season":{"selection":"year-round","manualSeason":null},"branding":{"signage":"none","showroomUltrawide":false},"facades":{"marketpass":"angled","retailInventory":"default"},"compositions":{"marketpass":"MP-03","retailInventory":"default"},"vinOverrides":[]}'::jsonb||p $$;
CREATE FUNCTION pg_temp.save(p_store uuid,p_expected bigint,p jsonb DEFAULT '{}') RETURNS text LANGUAGE sql AS $$ SELECT format('SELECT public.mp_dealer_image_studio_save(%L,%s,%L,''synthetic'')',p_store,p_expected,pg_temp.doc(p)) $$;
DO $$
DECLARE n cw%ROWTYPE; u cw%ROWTYPE; s cw%ROWTYPE; own text:='66000000-0000-4000-8000-000000000001'; boss uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid(); alien uuid:=gen_random_uuid();
 c text; j jsonb; fresh uuid:=gen_random_uuid(); mgr uuid:=gen_random_uuid(); sup text; r text;
 sav text:='public.mp_dealer_image_studio_save(uuid,bigint,jsonb,text)'; eff text:='public.mp_effective_dealer_media_preferences(uuid,uuid)'; appr text:='public.mp_admin_artwork_approve(uuid,text,uuid,bigint,text,text,timestamptz,text,text)';
BEGIN
 SELECT * INTO n FROM cw WHERE k='new'; SELECT * INTO u FROM cw WHERE k='used'; SELECT * INTO s FROM cw WHERE k='sister';
 sup:=format('SELECT pg_temp.act(%L);',own);
 INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES(n.tenant,boss,'owner',now()),(u.tenant,boss,'owner',now()),(n.tenant,rep,'sales',now()),(s.tenant,alien,'viewer',now());
 -- The salesperson works at this one rooftop: they may read it, so only their role refuses their save.
 PERFORM pg_temp.act(own); PERFORM public.mp_admin_assign_scope(n.tenant,rep,'store',n.store,'synthetic'); PERFORM pg_temp.act(NULL);

 -- 1. Super Admin controls. A dealership owner is refused by every one of them.
 PERFORM pg_temp.act(boss::text);
 FOREACH c IN ARRAY ARRAY[
  format('SELECT public.mp_admin_artwork_approve(%L,''rendition'',%L,1,%L,''policy'',now()+interval ''1 day'',''synthetic'',''synthetic'')',n.tenant,n.rendition,n.object_sha),
  format('SELECT public.mp_admin_artwork_revoke(%L,''rendition'',%L,1,%L,''policy'',''synthetic'')',n.tenant,n.rendition,n.object_sha),
  format('SELECT public.mp_admin_approve_artwork_delivery(%L,%L,%L,%L,%L,ARRAY[''02-advisor''],''synthetic'')',n.tenant,n.rendition,n.object_sha,n.master_sha,n.background_sha),
  format('SELECT public.mp_admin_bind_composition(%L,%L,''MP-04'',''mp-ref02-desktop'',''synthetic'',''{}'')',n.tenant,n.rendition),
  'SELECT public.mp_admin_set_marketpass_layouts(''new'',1,ARRAY[''02-advisor''],''synthetic'')',
  'SELECT public.mp_admin_set_composition_enabled(''MP-04'',1,true,''synthetic'')',
  'SELECT public.mp_admin_set_platform_controls(11,''{"enabled":true,"preparation":true,"paid_generation":true,"delivery":true}'',''synthetic'')',
  'SELECT public.mp_admin_set_platform_policy(1,''{}'',''synthetic'')',
  'SELECT public.mp_admin_emergency_shutdown(1,false,NULL,''synthetic'')',
  format('SELECT public.mp_admin_set_rooftop_controls(%L,%L,11,7,''{}'',''synthetic'')',n.tenant,n.store),
  format('SELECT public.mp_admin_set_rooftop_privilege(%L,%L,1,''grant'',''synthetic'')',n.tenant,n.store),
  format('SELECT public.mp_admin_set_rooftop_families(%L,%L,1,true,true,''synthetic'')',n.tenant,n.store)] LOOP
  PERFORM pg_temp.ok(pg_temp.raises(c,'42501'),'a dealership owner is refused: '||substring(c FROM 'public\.(\w+)'));
 END LOOP;
 PERFORM pg_temp.barred('approval is Super Admin''s alone',format('SELECT public.mp_admin_artwork_approve(%L,''rendition'',%L,1,%L,''policy'',now()+interval ''1 day'',''synthetic'',''synthetic'')',n.tenant,n.rendition,n.object_sha),'42501',ARRAY[[appr,'v_actor uuid:=public.mp_admin_require_super()','v_actor uuid:=gen_random_uuid()']]);
 PERFORM pg_temp.act(own);
 PERFORM pg_temp.plant('Super Admin''s revocation of the artwork reaches delivery',format('SELECT public.mp_admin_artwork_revoke(%L,''rendition'',%L,1,%L,''policy'',''synthetic'')',n.tenant,n.rendition,n.object_sha),'pg_temp.reg(''new'')->>''object_status''=''not-approved'' AND pg_temp.dig(''new'',''object_sha'')->''revoked''=''true''');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_set_platform_controls(11,''{"enabled":true,"preparation":true,"paid_generation":true,"delivery":true}'',''synthetic'')','42501'),'even Super Admin cannot turn on paid generation in this build');

 -- 2. A rooftop chooses inside what it was given. The same save succeeds first, so each refusal is the limit's.
 PERFORM pg_temp.act(boss::text);
 PERFORM pg_temp.plant('the rooftop may choose another granted composition',pg_temp.save(n.store,3,'{"compositions":{"marketpass":"MP-04","retailInventory":"default"}}'),format('(SELECT marketpass_composition=''MP-04'' FROM public.mp_dealer_studio_settings WHERE store_id=%L) AND pg_temp.eff(''new'')->>''preferenceRevision''=''4''',n.store));
 PERFORM pg_temp.plant('the rooftop may turn MarketPASS off for itself',pg_temp.save(n.store,3,'{"channels":[],"facades":{"marketpass":"default","retailInventory":"default"},"compositions":{"marketpass":"default","retailInventory":"default"}}'),'pg_temp.eff(''new'')->''channels''=''[]''');
 PERFORM pg_temp.barred('the rooftop may not add a channel it was not given',pg_temp.save(n.store,3,'{"channels":["marketpass","inventory-feed"]}'),'42501',ARRAY[[sav,'IF k IS NOT NULL THEN PERFORM public.mp_dealer_studio_refuse(''channels''','IF false THEN PERFORM public.mp_dealer_studio_refuse(''channels''']],'channels');
 PERFORM pg_temp.barred('the rooftop may not choose representative used artwork',pg_temp.save(n.store,3,'{"usedMode":"representative"}'),'42501',ARRAY[[sav,'IF NOT (lim->''usedModes'') ? (doc->>''usedMode'')','IF false'],['public.mp_dealer_media_preferences_guard()','IF u OR c THEN','IF false THEN']],'usedMode');
 PERFORM pg_temp.barred('the rooftop may not turn on a family it was not given',pg_temp.save(n.store,3,'{"families":{"cinematic":true,"retailInventory":true}}'),'42501',ARRAY[[sav,'IF fam_r AND NOT (lim#>>''{families,retailInventory}'')::boolean','IF false']],'families');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(n.store,3,'{"paidGeneration":true}'),'22023','unknown field'),'the rooftop''s document has no field for a platform control');
 PERFORM pg_temp.plant('a composition Super Admin disabled cannot be chosen',sup||'SELECT public.mp_admin_set_composition_enabled(''MP-04'',(SELECT revision FROM public.mp_approved_compositions WHERE code=''MP-04''),false,''synthetic'');'||format('SELECT pg_temp.act(%L)',boss),
  format('pg_temp.raises(%L,''42501'')',pg_temp.save(n.store,3,'{"compositions":{"marketpass":"MP-04","retailInventory":"default"}}')));
 PERFORM pg_temp.plant('artwork of another vehicle cannot be chosen for a VIN','',format('pg_temp.raises_like(%L,''42501'',''vinOverrides'')',
  pg_temp.save(u.store,3,jsonb_build_object('vinOverrides',jsonb_build_array(jsonb_build_object('stayId',u.stay,'vin','TESTCAR12V4567890','channel','marketpass','choice','artwork','renditionId',s.rendition))))),
  ARRAY[[sav,'rr.stay_id=(e->>''stayId'')::uuid','true'],[sav,'rr.store_id=p_store','true'],[sav,'rr.vin=e->>''vin''','true']]);
 PERFORM pg_temp.act(rep::text);
 PERFORM pg_temp.barred('a salesperson cannot save',pg_temp.save(n.store,3,'{"channels":[],"facades":{"marketpass":"default","retailInventory":"default"},"compositions":{"marketpass":"default","retailInventory":"default"}}'),'42501',ARRAY[[sav,' OR a.access IS DISTINCT FROM ''edit''','']]);
 PERFORM pg_temp.act(NULL);

 -- 3. Inheritance. What Super Admin takes away is gone at once, whatever the rooftop saved.
 PERFORM pg_temp.plant('Super Admin turns MarketPASS off for the rooftop',format('UPDATE public.mp_media_rooftop_control SET marketpass=false WHERE store_id=%L',n.store),'pg_temp.eff(''new'')->''channels''=''[]''',ARRAY[[eff,'WHEN ''marketpass'' THEN r.marketpass','WHEN ''marketpass'' THEN true']]);
 PERFORM pg_temp.plant('Super Admin turns used enhancement off',format('UPDATE public.mp_media_rooftop_control SET used_enhancement=false WHERE store_id=%L',u.store),'pg_temp.eff(''used'')->>''usedMode''=''original''',ARRAY[['public.mp_media_clamped_settings(uuid,uuid)','AND s.used_eligible AND r.used_enhancement THEN','AND s.used_eligible THEN']]);
 PERFORM pg_temp.plant('Super Admin closes delivery for the platform','UPDATE public.mp_media_platform_control SET delivery=false WHERE singleton','pg_temp.eff(''new'')->''channels''=''[]'' AND pg_temp.eff(''new'')->>''newMode''=''original''',ARRAY[[eff,'WHERE g.delivery AND c = ANY','WHERE c = ANY'],['public.mp_media_clamped_settings(uuid,uuid)','AND s.new_eligible AND g.delivery THEN','AND s.new_eligible THEN']]);
 PERFORM pg_temp.plant('a platform change makes the saved preference stale','UPDATE public.mp_media_platform_control SET revision=revision+1 WHERE singleton','NOT (pg_temp.eff(''new'')->>''fenceCurrent'')::boolean',ARRAY[[eff,'stale := f.platform_revision <> g.revision OR','stale := ']]);
 PERFORM pg_temp.plant('Super Admin suspends the rooftop',sup||format('SELECT public.mp_admin_set_rooftop_privilege(%L,%L,2,''suspend'',''synthetic'');',n.tenant,n.store)||'SELECT pg_temp.act(NULL)','pg_temp.eff(''new'')->>''reason''=''disabled'' AND pg_temp.eff(''new'')->''channels''=''[]'' AND pg_temp.eff(''used'')->''channels''=''["marketpass"]''');
 INSERT INTO public.dealer_stores(id,group_id,tenant_id,display_name,status,subscription_status) SELECT fresh,d.group_id,d.tenant_id,'Synthetic new store','active','subscribed' FROM public.dealer_stores d WHERE d.id=u.store;
 j:=public.mp_effective_dealer_media_preferences(u.tenant,fresh);
 PERFORM pg_temp.ok(j->>'reason'='no-preference' AND j->'channels'='[]' AND j->>'newMode'='original','a new rooftop starts closed: no channel, original photographs');

 -- 4. Isolation.
 PERFORM pg_temp.act(boss::text);
 PERFORM pg_temp.plant('a rooftop''s save leaves its sister and another tenant alone',pg_temp.save(u.store,3,'{"channels":[],"facades":{"marketpass":"default","retailInventory":"default"},"compositions":{"marketpass":"default","retailInventory":"default"}}'),'pg_temp.eff(''used'')->''channels''=''[]'' AND pg_temp.eff(''sister'')->''channels''=''["marketpass"]'' AND pg_temp.eff(''sister'')->>''preferenceRevision''=''3'' AND pg_temp.eff(''new'')->''channels''=''["marketpass"]''');
 PERFORM pg_temp.act(alien::text);
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.save(n.store,3,'{"channels":[],"facades":{"marketpass":"default","retailInventory":"default"},"compositions":{"marketpass":"default","retailInventory":"default"}}'),'42501') AND public.mp_effective_dealer_media_preferences(u.tenant,n.store)->>'reason'='no-preference','a member of another tenant cannot save, and a store read under the wrong tenant has nothing');
 PERFORM pg_temp.act(NULL);

 -- 5. The owner's rules that the administration system enforces (findings 1, 2, 3 and 4 of PR #290, corrected).
 PERFORM pg_temp.ok((public.mp_effective_dealer_media_preferences(u.tenant,fresh)->>'reason')='no-preference','1: a new rooftop with no grant is still closed');
 INSERT INTO public.mp_media_rooftop_control(tenant_id,store_id,revision,enabled,preparation,marketpass,used_enhancement) VALUES(u.tenant,fresh,1,true,true,true,true);
 PERFORM pg_temp.plant('1: a granted rooftop that saved nothing inherits Super Admin''s default mode, with no channel and no delivery fence',
  'UPDATE public.mp_media_platform_policy SET default_used_mode=''actual-enhanced'' WHERE singleton',
  format('(SELECT e->>''usedMode''=''actual-enhanced'' AND e->>''reason''=''inherited'' AND e->''channels''=''[]'' AND e->>''fenceCurrent''=''false'' FROM (SELECT public.mp_effective_dealer_media_preferences(%L,%L) AS e) q)',u.tenant,fresh),
  ARRAY[['public.mp_media_resolved_settings(uuid,uuid)','coalesce(o.used_mode,g.used_mode,y.default_used_mode)','coalesce(o.used_mode,g.used_mode,''original'')']]);
 PERFORM pg_temp.act(boss::text);
 PERFORM pg_temp.plant('2: the tenant owner still acts for the whole group','SELECT 1',format('NOT pg_temp.raises(%L,''42501'')',pg_temp.save(u.store,3,'{"channels":[],"facades":{"marketpass":"default","retailInventory":"default"},"compositions":{"marketpass":"default","retailInventory":"default"}}')));
 PERFORM pg_temp.act(NULL);
 INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES(u.tenant,mgr,'manager',now());
 PERFORM pg_temp.act(own); PERFORM public.mp_admin_assign_scope(u.tenant,mgr,'store',u.store,'synthetic');
 PERFORM pg_temp.act(mgr::text);
 PERFORM pg_temp.plant('2: a manager saves the rooftop they are assigned to','SELECT 1',format('NOT pg_temp.raises(%L,''42501'')',pg_temp.save(u.store,3,'{"channels":[],"facades":{"marketpass":"default","retailInventory":"default"},"compositions":{"marketpass":"default","retailInventory":"default"}}')));
 PERFORM pg_temp.barred('2: a manager cannot save a sister store',pg_temp.save(s.store,3,'{"channels":[],"facades":{"marketpass":"default","retailInventory":"default"},"compositions":{"marketpass":"default","retailInventory":"default"}}'),'42501',
  ARRAY[['public.mp_admin_member_scope(uuid,uuid,uuid)',' AND a.store_id=p_store','']]);
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.plant('3: a condition Super Admin closed no longer resolves in the preferences either','UPDATE public.mp_media_platform_policy SET revision=revision+1,condition_used=false WHERE singleton',
  'pg_temp.eff(''used'')->>''usedMode''=''original'' AND pg_temp.lay(''used'',''used'') IS NULL',
  ARRAY[['public.mp_media_resolved_settings(uuid,uuid)','y.condition_used AND coalesce(o.used_eligible,g.used_eligible,true),','coalesce(o.used_eligible,g.used_eligible,true),']]);
 PERFORM pg_temp.act(boss::text);
 PERFORM pg_temp.plant('used vehicles stay on their own photographs even where Super Admin granted representative artwork',format('UPDATE public.mp_media_rooftop_control SET representative_used=true WHERE store_id=%L',u.store),
  format('pg_temp.raises(%L,''42501'')',pg_temp.save(u.store,3,'{"usedMode":"representative"}')),
  ARRAY[['public.mp_dealer_media_preferences_guard()','IF u OR c THEN','IF false THEN'],[sav,'IF NOT (lim->''usedModes'') ? (doc->>''usedMode'')','IF false']]);
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.plant('4: a representative choice saved before the guard no longer resolves',format('UPDATE public.mp_media_rooftop_control SET representative_used=true WHERE store_id=%1$L;ALTER TABLE public.mp_dealer_media_preferences DISABLE TRIGGER mp_dealer_media_preferences_guard;UPDATE public.mp_dealer_media_preferences SET used_mode=''representative'' WHERE store_id=%1$L',u.store),
  'pg_temp.eff(''used'')->>''usedMode''=''original''',
  ARRAY[['public.mp_effective_dealer_media_preferences(uuid,uuid)','''usedMode'', e.used_mode, ''cpoMode'', e.cpo_mode, ''seasonMode'', e.season_mode, ''channels'', to_jsonb(ch)','''usedMode'', f.used_mode, ''cpoMode'', e.cpo_mode, ''seasonMode'', e.season_mode, ''channels'', to_jsonb(ch)']]);

 -- 6. Native output dimensions, all eleven, as registered before this work.
 SELECT string_agg(p.device_profile||' '||p.width||'x'||p.height,', ' ORDER BY p.device_profile) INTO r FROM public.mp_generation_native_profiles p;
 PERFORM pg_temp.ok(r='inventory-oem-classic-3x2 1920x1280, inventory-oem-classic-4x3 1920x1440, inventory-oem-classic-square 1280x1280, inventory-oem-signature-3x2 1920x1280, inventory-oem-signature-4x3 1920x1440, inventory-oem-signature-square 1280x1280, mp-ref02-desktop 1920x1080, mp-ref02-desktop-hidpi 2560x1440, mp-ref02-mobile 1280x960, mp-ref02-tablet 1600x1200, mp-ref02-ultrawide 3440x1440','native dimensions are unchanged: '||coalesce(r,'none'));
END $$;
ROLLBACK;
