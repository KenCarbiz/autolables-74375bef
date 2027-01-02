-- Rooftop override, else dealer-group setting, else platform default, clamped by the platform and the grants.
-- Nothing resolved here approves, delivers or generates. Rolled back.
\set ON_ERROR_STOP 1
\ir 02_helpers.sql
BEGIN;
SELECT pg_temp.make('used','used');
SELECT pg_temp.make('cpo','cpo');
-- What one rooftop's settings come to, as "value/source/effective".
CREATE FUNCTION pg_temp.f(p_store uuid,p_field text) RETURNS text LANGUAGE sql STABLE AS
 $$ SELECT concat_ws('/',s#>>ARRAY['settings',p_field,'value'],s#>>ARRAY['settings',p_field,'source'],s#>>ARRAY['settings',p_field,'effective']) FROM (SELECT public.mp_effective_media_settings(p_store) AS s) q $$;
-- The older delivery lane's control read.
CREATE FUNCTION pg_temp.ctx(p_k text) RETURNS jsonb LANGUAGE sql STABLE AS
 $$ SELECT to_jsonb(c) FROM cw w CROSS JOIN LATERAL public.mp_media_control_context_candidate(w.tenant,w.store,w.stay,'marketpass') c WHERE w.k=p_k $$;
CREATE FUNCTION pg_temp.footprint() RETURNS text LANGUAGE sql STABLE AS $$
 SELECT concat_ws(',',(SELECT count(*) FROM public.mp_artwork_delivery_approvals),(SELECT count(*) FROM public.mp_media_review_decisions),(SELECT count(*) FROM public.mp_media_delivery_versions),
  (SELECT count(*) FROM public.mp_generation_jobs),(SELECT count(*) FROM public.mp_media_jobs),(SELECT count(*) FROM public.mp_generation_authorizations),(SELECT count(*) FROM public.mp_dealer_media_preferences),
  (SELECT md5(coalesce(string_agg(channels::text,';' ORDER BY store_id),'')) FROM public.mp_dealer_media_preferences),(SELECT md5(to_jsonb(g)::text) FROM public.mp_media_platform_control g)) $$;
DO $$
DECLARE u cw%ROWTYPE; p cw%ROWTYPE; own text:='66000000-0000-4000-8000-000000000001'; boss uuid:=gen_random_uuid(); fresh uuid:=gen_random_uuid(); other uuid:=gen_random_uuid();
 res text:='public.mp_media_resolved_settings(uuid,uuid)'; cl text:='public.mp_media_clamped_settings(uuid,uuid)'; chk text:='public.mp_media_settings_check(jsonb)';
 ctxf text:='public.mp_media_control_context_candidate(uuid,uuid,uuid,text)'; eff text:='public.mp_effective_dealer_media_preferences(uuid,uuid)'; lim text:='public.mp_dealer_studio_limits(uuid,uuid)';
 ssave text:='public.mp_save_store_media_settings(uuid,bigint,jsonb,text)'; j jsonb; mark text;
BEGIN
 SELECT * INTO u FROM cw WHERE k='used'; SELECT * INTO p FROM cw WHERE k='cpo';
 INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES(u.tenant,boss,'owner',now()),(p.tenant,boss,'owner',now());
 -- A second rooftop of the same group that never saved anything, granted by Super Admin.
 INSERT INTO public.dealer_stores(id,group_id,tenant_id,display_name,status,subscription_status) SELECT fresh,d.group_id,d.tenant_id,'Synthetic new store','active','subscribed' FROM public.dealer_stores d WHERE d.id=u.store;
 INSERT INTO public.mp_media_rooftop_control(tenant_id,store_id,revision,enabled,preparation,marketpass,used_enhancement,cpo) VALUES(u.tenant,fresh,1,true,true,true,true,true);
 PERFORM pg_temp.act(boss::text);

 -- 1. The three layers, on a rooftop that saved nothing.
 PERFORM pg_temp.ok(pg_temp.f(fresh,'usedMode')='original/platform/original','nothing set: the platform default');
 PERFORM pg_temp.guard('the platform default reaches a new rooftop','UPDATE public.mp_media_platform_policy SET default_used_mode=''actual-enhanced'' WHERE singleton',
  format('pg_temp.f(%L,''usedMode'')=''actual-enhanced/platform/actual-enhanced''',fresh),ARRAY[[res,'coalesce(o.used_mode,g.used_mode,y.default_used_mode)','coalesce(o.used_mode,g.used_mode,''original'')']]);
 EXECUTE pg_temp.group_save(u.tenant,0,'{"usedMode":"actual-enhanced"}');
 PERFORM pg_temp.guard('the dealer group overrides the platform default','',format('pg_temp.f(%L,''usedMode'')=''actual-enhanced/group/actual-enhanced''',fresh),
  ARRAY[[res,'coalesce(o.used_mode,g.used_mode,y.default_used_mode)','coalesce(o.used_mode,y.default_used_mode)']]);
 EXECUTE pg_temp.store_save(fresh,0,'{"usedMode":"original"}');
 PERFORM pg_temp.guard('the rooftop overrides its group','',format('pg_temp.f(%L,''usedMode'')=''original/rooftop/original''',fresh),
  ARRAY[[res,'coalesce(o.used_mode,g.used_mode,y.default_used_mode)','coalesce(g.used_mode,y.default_used_mode)']]);
 EXECUTE pg_temp.store_save(fresh,1,'{"usedMode":null}');
 PERFORM pg_temp.ok(pg_temp.f(fresh,'usedMode')='actual-enhanced/group/actual-enhanced','a cleared override inherits again');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.store_save(fresh,1),'40001') AND pg_temp.raises(pg_temp.group_save(u.tenant,0),'40001'),'a stale revision is refused');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.store_save(fresh,2,'{"channels":["marketpass"]}'),'22023','document'),'channels are not part of the document');
 PERFORM pg_temp.ok((SELECT count(*)=2 AND bool_and(actor_id=boss AND reason='synthetic') FROM public.mp_media_settings_history WHERE store_id=fresh) AND (SELECT count(*)=1 FROM public.mp_media_settings_history WHERE level='group' AND tenant_id=u.tenant),'every change has a history row with its actor');
 PERFORM pg_temp.ok(pg_temp.raises('UPDATE public.mp_media_settings_history SET reason=''x''','42501') AND pg_temp.raises('DELETE FROM public.mp_media_settings_history','42501'),'history is append-only');
 PERFORM pg_temp.ok(public.mp_effective_media_settings(fresh)#>>'{history,0,after,usedMode}' IS NULL AND public.mp_effective_media_settings(fresh)#>>'{history,1,after,usedMode}'='original','the read returns that history');
 j:=public.mp_effective_dealer_media_preferences(u.tenant,fresh);
 PERFORM pg_temp.ok(j->>'reason'='inherited' AND j->>'usedMode'='actual-enhanced' AND j->'channels'='[]' AND j->>'fenceCurrent'='false','the older read inherits too, with no channel and no delivery fence');
 PERFORM pg_temp.guard('an inherited setting never reads as a resolved preference','',format('public.mp_effective_dealer_media_preferences(%L,%L)->>''reason''<>''resolved''',u.tenant,fresh),
  ARRAY[[eff,'''fenceCurrent'', false, ''reason'', ''inherited''','''fenceCurrent'', true, ''reason'', ''resolved''']]);

 -- 2. A condition the platform closes is closed everywhere, whatever any layer says.
 PERFORM pg_temp.ok(pg_temp.eff('used')->>'usedMode'='actual-enhanced' AND pg_temp.ctx('used')->>'allow_actual'='true','the used rooftop''s own saved choice is in effect, in both older reads');
 PERFORM pg_temp.guard('a closed condition: the studio read','UPDATE public.mp_media_platform_policy SET condition_used=false WHERE singleton','pg_temp.eff(''used'')->>''usedMode''=''original''',
  ARRAY[[res,'y.condition_used AND coalesce(o.used_eligible,g.used_eligible,true),','coalesce(o.used_eligible,g.used_eligible,true),']]);
 PERFORM pg_temp.guard('a closed condition: the delivery lane control','UPDATE public.mp_media_platform_policy SET condition_used=false WHERE singleton','pg_temp.ctx(''used'')->>''allow_actual''=''false'' AND pg_temp.ctx(''used'')->>''allow_delivery''=''false''',
  ARRAY[[res,'y.condition_used AND coalesce(o.used_eligible,g.used_eligible,true),','coalesce(o.used_eligible,g.used_eligible,true),']]);
 PERFORM pg_temp.guard('a closed condition: the effective settings','UPDATE public.mp_media_platform_policy SET condition_used=false WHERE singleton',format('pg_temp.f(%L,''usedMode'')=''actual-enhanced/group/original''',fresh),
  ARRAY[[cl,' AND s.used_eligible AND r.used_enhancement THEN',' AND r.used_enhancement THEN']]);
 PERFORM pg_temp.guard('a condition switched off for the group: the Image Studio offers nothing for it',pg_temp.group_save(u.tenant,1,'{"usedEligible":false}'),format('public.mp_dealer_image_studio(%L)#>''{limits,usedModes}''=''["original"]''',u.store),
  ARRAY[[lim,'CASE WHEN coalesce(s.used_eligible,false) THEN (b.l->''usedModes'')-''representative''-''intelligent'' ELSE ''["original"]''::jsonb END','b.l->''usedModes''']]);
 PERFORM pg_temp.guard('a group cannot open what the platform closed','UPDATE public.mp_media_platform_policy SET condition_used=false WHERE singleton',
  format('pg_temp.raises(%L,''42501'')',pg_temp.group_save(u.tenant,1,'{"usedEligible":true}')),
  ARRAY[[chk,'IF NOT y.condition_used AND','IF false AND']]);
 PERFORM pg_temp.guard('nor can a rooftop','UPDATE public.mp_media_platform_policy SET condition_used=false WHERE singleton',
  format('pg_temp.raises(%L,''42501'')',pg_temp.store_save(fresh,2,'{"usedMode":"actual-enhanced"}')),ARRAY[[chk,'IF NOT y.condition_used AND','IF false AND']]);
 UPDATE public.mp_media_rooftop_control SET cpo=false WHERE store_id=fresh;
 PERFORM pg_temp.barred('a rooftop may not take what Super Admin did not grant it',pg_temp.store_save(fresh,2,'{"cpoEligible":true}'),'42501',
  ARRAY[[ssave,'OR ((p_document->>''cpoEligible'') IS NOT DISTINCT FROM ''true'' AND r.cpo IS NOT TRUE)','']],'not granted');

 -- 3. Eligibility switches: group, then rooftop over group.
 PERFORM pg_temp.plant('the group switches used artwork off for its rooftops',pg_temp.group_save(u.tenant,1,'{"usedEligible":false}'),
  format('pg_temp.eff(''used'')->>''usedMode''=''original'' AND pg_temp.ctx(''used'')->>''allow_actual''=''false'' AND public.mp_effective_media_settings(%L)#>>''{eligibility,used,source}''=''group''',u.store));
 PERFORM pg_temp.plant('a rooftop override beats its group, inside the platform',pg_temp.group_save(u.tenant,1,'{"usedEligible":false}')||';'||pg_temp.store_save(u.store,1,'{"usedMode":"actual-enhanced","usedEligible":true}'),
  'pg_temp.eff(''used'')->>''usedMode''=''actual-enhanced''');
 PERFORM pg_temp.plant('a CPO switch leaves used alone',pg_temp.store_save(p.store,1,'{"cpoEligible":false,"cpoMode":"actual-enhanced","usedMode":"actual-enhanced"}'),
  'pg_temp.eff(''cpo'')->>''cpoMode''=''original'' AND pg_temp.eff(''cpo'')->>''usedMode''=''actual-enhanced'' AND pg_temp.ctx(''cpo'')->>''allow_actual''=''false''');

 -- 4. Used and CPO keep their own photographs. A representative choice resolves nowhere.
 UPDATE public.mp_media_rooftop_control SET representative_used=true WHERE tenant_id=u.tenant;
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.group_save(u.tenant,1,'{"usedMode":"representative"}'),'42501') AND pg_temp.raises(pg_temp.store_save(u.store,1,'{"cpoMode":"intelligent"}'),'42501'),'no group or rooftop can choose it');
 PERFORM pg_temp.act(own);
 PERFORM pg_temp.barred('the platform default cannot name it',format('SELECT public.mp_admin_set_platform_policy((SELECT revision FROM public.mp_media_platform_policy),%L,''synthetic'')',
   '{"channels":["marketpass"],"conditions":{"new":true,"used":true,"cpo":true},"defaults":{"newMode":"original","usedMode":"representative","cpoMode":"original","seasonMode":"year-round"}}'),'42501',
  ARRAY[['public.mp_media_platform_policy_guard()','RAISE EXCEPTION','RETURN NEW; RAISE EXCEPTION']],'actual VIN photography');
 PERFORM pg_temp.guard('a platform default stored before the guard still resolves to original photography',
  'ALTER TABLE public.mp_media_platform_policy DISABLE TRIGGER mp_media_platform_policy_guard;UPDATE public.mp_media_platform_policy SET default_used_mode=''representative'' WHERE singleton;UPDATE public.mp_group_media_settings SET used_mode=NULL',
  format('public.mp_effective_dealer_media_preferences(%L,%L)->>''usedMode''=''original''',u.tenant,fresh),
  ARRAY[[cl,'THEN ''actual-enhanced'' ELSE ''original'' END,'||chr(10)||'  CASE WHEN on_ AND s.cpo_mode','THEN ''actual-enhanced'' ELSE s.used_mode END,'||chr(10)||'  CASE WHEN on_ AND s.cpo_mode']]);
 PERFORM pg_temp.act(boss::text);
 PERFORM pg_temp.guard('a saved representative choice: the delivery lane never allows representative artwork',
  'ALTER TABLE public.mp_dealer_media_preferences DISABLE TRIGGER mp_dealer_media_preferences_guard;UPDATE public.mp_dealer_media_preferences SET used_mode=''representative'' WHERE store_id=(SELECT store FROM cw WHERE k=''used'')',
  'pg_temp.ctx(''used'')->>''allow_representative''=''false'' AND pg_temp.ctx(''used'')->>''allow_actual''=''false''',
  ARRAY[[ctxf,E'\n false,\n g.preparation',E'\n r.representative_used AND p.used_mode=''representative'',\n g.preparation']]);

 -- 5. Saving settings, at every level, creates no approval, delivery, job or channel and changes no platform control.
 mark:=pg_temp.footprint();
 PERFORM pg_temp.guard('inheritance and settings saves create no approval, delivery, job or channel',pg_temp.group_save(u.tenant,1,'{"newMode":"factory","usedMode":"actual-enhanced","seasonMode":"automatic","newEligible":true}')||';'||pg_temp.store_save(fresh,2,'{"newMode":"factory","newEligible":true}'),
  format('pg_temp.footprint()=%L AND public.mp_effective_dealer_media_preferences(%L,%L)->''channels''=''[]''',mark,u.tenant,fresh),
  ARRAY[[ssave,'RETURN jsonb_build_object(''changed'',true','INSERT INTO public.mp_media_review_decisions(tenant_id,rendition_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until) SELECT x.tenant_id,x.id,x.object_sha,99,''approved'',v_actor,''planted'',''policy'',clock_timestamp()+interval ''1 day'' FROM public.mp_media_renditions x LIMIT 1; RETURN jsonb_build_object(''changed'',true']]);
 PERFORM pg_temp.act(NULL);
END $$;
ROLLBACK;
