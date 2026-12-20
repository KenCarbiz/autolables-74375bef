-- Super Admin command center (20261211105000, 105100): Super Admin only,
-- expected-revision concurrency, append-only audit, activation locks, emergency
-- shutdown, rooftop privileges and family fences, cross-family refusal, and
-- projections where Unknown stays NULL.
\set ON_ERROR_STOP 1
\ir 79_admin_helpers.sql
BEGIN;
DO $$
DECLARE w record; w2 record; admin text:='66000000-0000-4000-8000-000000000001'; dealer uuid:=gen_random_uuid();
 r jsonb; pv bigint; g bigint; rv bigint; n bigint; row jsonb; o uuid; m uuid; bgr uuid;
BEGIN
 SELECT * INTO w FROM alx_test.world();
 SELECT * INTO w2 FROM alx_test.world();
 INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES(w.tenant,dealer,'owner',now());

 -- Refusals for anonymous and non-admin callers, including a dealer owner.
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_command_center()','42501'),'anonymous caller cannot read the command center');
 PERFORM pg_temp.act(dealer::text);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_set_platform_controls(11,''{"enabled":false,"preparation":false,"paid_generation":false,"delivery":false}'',''t'')','42501')
  AND pg_temp.raises('SELECT public.mp_admin_rooftops()','42501') AND pg_temp.raises('SELECT public.mp_admin_image_diagnostics()','42501')
  AND pg_temp.raises(format('SELECT public.mp_admin_set_rooftop_privilege(%L,%L,0,''grant'',''t'')',w.tenant,w.store),'42501')
  AND pg_temp.raises('SELECT public.mp_admin_set_platform_policy(0,''{"channels":[],"conditions":{"new":true,"used":true,"cpo":true},"defaults":{"newMode":"original","usedMode":"original","cpoMode":"original","seasonMode":"year-round"}}'',''t'')','42501')
  AND pg_temp.raises('SELECT public.mp_admin_emergency_shutdown(0,true,''SHUTDOWN'',''t'')','42501'),
  'a dealer owner is refused by every Super Admin read and write');
 PERFORM pg_temp.ok((SELECT enabled AND NOT paid_generation AND revision=11 FROM public.mp_media_platform_control WHERE singleton),'refused writes changed nothing');
 PERFORM pg_temp.ok(NOT has_table_privilege('authenticated','public.mp_media_platform_policy','UPDATE') AND NOT has_table_privilege('authenticated','public.mp_media_admin_audit','SELECT')
  AND NOT has_table_privilege('service_role','public.mp_media_admin_audit','INSERT') AND NOT has_function_privilege('anon','public.mp_admin_set_platform_controls(bigint,jsonb,text)','EXECUTE')
  AND has_function_privilege('authenticated','public.mp_admin_set_platform_controls(bigint,jsonb,text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_admin_zero_rooftop(uuid,uuid,text)','EXECUTE'),'no direct table access; anon cannot call; helpers are not callable');

 PERFORM pg_temp.act(admin);
 r:=public.mp_admin_command_center();
 PERFORM pg_temp.ok(r#>>'{platform,revision}'='11' AND (r#>>'{platform,locks,paidGeneration}')::boolean AND (r#>>'{platform,locks,delivery}')::boolean
  AND r->>'publicationGate'='closed' AND jsonb_array_length(r->'channels')=8 AND jsonb_array_length(r->'families')=2,'command center reads controls, locks, families and channels');

 -- Platform controls: stale, locks, audited change through the 116800 transaction.
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_set_platform_controls(10,''{"enabled":true,"preparation":true,"paid_generation":false,"delivery":true}'',''t'')','40001'),'a stale platform revision is refused');
 PERFORM pg_temp.ok(pg_temp.raises_like('SELECT public.mp_admin_set_platform_controls(11,''{"enabled":true,"preparation":true,"paid_generation":true,"delivery":true}'',''t'')','42501','locked in this build'),
  'paid generation cannot be turned on: activation lock');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_set_platform_controls(11,''{"enabled":true,"preparation":true,"delivery":true}'',''t'')','22023'),'an incomplete flag object is refused');
 n:=(SELECT count(*) FROM public.mp_media_control_audit WHERE scope='platform');
 r:=public.mp_admin_set_platform_controls(11,'{"enabled":true,"preparation":true,"paid_generation":false,"delivery":false}','pause delivery');
 PERFORM pg_temp.ok(r->>'revision'='12' AND (r->>'changed')::boolean AND (SELECT count(*) FROM public.mp_media_control_audit WHERE scope='platform')=n+1,'turning delivery off advances the revision and appends one audit row');
 PERFORM pg_temp.ok(pg_temp.raises_like('SELECT public.mp_admin_set_platform_controls(12,''{"enabled":true,"preparation":true,"paid_generation":false,"delivery":true}'',''t'')','42501','locked in this build'),
  'delivery cannot be turned back on: activation lock (the hero-null gate stays closed)');
 r:=public.mp_admin_set_platform_controls(12,'{"enabled":true,"preparation":true,"paid_generation":false,"delivery":false}','no-op');
 PERFORM pg_temp.ok(NOT (r->>'changed')::boolean AND r->>'revision'='12','a no-op neither advances the revision nor audits');
 UPDATE public.mp_media_platform_control SET delivery=true WHERE singleton;  -- owner fixture: restore the world's delivery grant

 -- Platform policy.
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_set_platform_policy(0,''{"channels":["marketpass","teleport"],"conditions":{"new":true,"used":true,"cpo":true},"defaults":{"newMode":"original","usedMode":"original","cpoMode":"original","seasonMode":"year-round"}}'',''t'')','22023'),'an unknown channel is refused');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_set_platform_policy(0,''{"channels":[],"conditions":{"new":true,"used":false,"cpo":true},"defaults":{"newMode":"original","usedMode":"actual-enhanced","cpoMode":"original","seasonMode":"year-round"}}'',''t'')','22023'),'a default cannot exceed the condition policy');
 r:=public.mp_admin_set_platform_policy(0,'{"channels":["marketpass","website-vdp"],"conditions":{"new":true,"used":true,"cpo":false},"defaults":{"newMode":"factory","usedMode":"original","cpoMode":"original","seasonMode":"year-round"}}','initial policy');
 PERFORM pg_temp.ok(r->>'revision'='1' AND EXISTS(SELECT 1 FROM public.mp_media_admin_audit WHERE scope='platform-policy' AND revision=1 AND reason='initial policy'),'policy saved at revision 1 with an audit row');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_set_platform_policy(0,''{"channels":[],"conditions":{"new":true,"used":true,"cpo":true},"defaults":{"newMode":"original","usedMode":"original","cpoMode":"original","seasonMode":"year-round"}}'',''t'')','40001'),'a stale policy revision is refused');
 PERFORM pg_temp.ok(pg_temp.raises('UPDATE public.mp_media_admin_audit SET reason=''x''','42501') AND pg_temp.raises('DELETE FROM public.mp_media_admin_audit','42501'),'the admin audit is append-only');

 -- Rooftop privileges and family fences.
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_set_rooftop_privilege(%L,%L,0,''grant'',''t'')',w.tenant,w2.store),'22023'),'cross-rooftop isolation: another tenant''s store is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_set_rooftop_privilege(%L,%L,1,''grant'',''t'')',w.tenant,w.store),'40001'),'a privilege created with a non-zero expected revision is stale');
 r:=public.mp_admin_set_rooftop_privilege(w.tenant,w.store,0,'grant','pilot rooftop');
 PERFORM pg_temp.ok(r->>'revision'='1' AND r->>'status'='granted','rooftop granted at revision 1');
 SELECT revision INTO g FROM public.mp_media_platform_control WHERE singleton;
 SELECT revision INTO rv FROM public.mp_media_rooftop_control WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_set_rooftop_controls(%L,%L,%s,%s,%L,''t'')',w.tenant,w.store,g,rv,
   pg_temp.flags('{"enabled":true,"preparation":true,"marketpass":true,"website_inventory":true}')),'42501','family'),'a retail channel is refused while the retail family is off');
 r:=public.mp_admin_set_rooftop_families(w.tenant,w.store,1,true,true,'both families');
 PERFORM pg_temp.ok(r->>'revision'='2','families enabled at privilege revision 2');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_set_rooftop_controls(%L,%L,%s,%s,%L,''t'')',w.tenant,w.store,g,rv,
   pg_temp.flags('{"enabled":true,"preparation":true,"marketpass":true,"customer_room":true}')),'42501','platform policy'),'customer room is refused: not authorized by the global channel policy');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_set_rooftop_controls(%L,%L,%s,%s,%L,''t'')',w.tenant,w.store,g,rv,
   pg_temp.flags('{"enabled":true,"preparation":true,"marketpass":true,"paid_generation":true}')),'42501','locked'),'rooftop paid generation is refused: activation lock');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_set_rooftop_controls(%L,%L,%s,%s,%L,''t'')',w.tenant,w.store,g,rv,
   pg_temp.flags('{"enabled":true,"preparation":true,"marketpass":true,"cpo":true}')),'42501','condition'),'CPO is refused: not authorized by the condition policy');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_set_rooftop_controls(%L,%L,%s,%s,%L,''t'')',w.tenant,w.store,g,rv+5,
   pg_temp.flags('{"enabled":true,"preparation":true,"marketpass":true,"website_inventory":true}')),'40001'),'a stale rooftop revision is refused');
 r:=public.mp_admin_set_rooftop_controls(w.tenant,w.store,g,rv,pg_temp.flags('{"enabled":true,"preparation":true,"marketpass":true,"website_inventory":true}'),'website inventory');
 PERFORM pg_temp.ok((r->>'changed')::boolean AND public.mp_rooftop_allowed_channels(w.tenant,w.store)=ARRAY['marketpass','website-vdp'],'allowed channels: rooftop flag AND family AND global policy');

 -- Suspension: controls zeroed (audited), held state kept, nothing re-enables.
 r:=public.mp_admin_set_rooftop_privilege(w.tenant,w.store,2,'suspend','billing review');
 PERFORM pg_temp.ok(r->>'status'='suspended' AND (SELECT NOT enabled AND NOT marketpass FROM public.mp_media_rooftop_control WHERE tenant_id=w.tenant AND store_id=w.store)
  AND (SELECT (held_flags->>'marketpass')::boolean AND (held_flags->>'cinematic')::boolean FROM public.mp_media_rooftop_privilege WHERE store_id=w.store),
  'suspension turns the rooftop controls off and holds the previous state for review');
 PERFORM pg_temp.ok(cardinality(public.mp_rooftop_allowed_channels(w.tenant,w.store))=0 AND public.mp_effective_dealer_media_preferences(w.tenant,w.store)->>'reason'='disabled',
  'a suspended rooftop has no channel and its dealer preferences degrade to original');
 SELECT revision INTO rv FROM public.mp_media_rooftop_control WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_set_rooftop_controls(%L,%L,%s,%s,%L,''t'')',w.tenant,w.store,g,rv,pg_temp.flags('{"enabled":true}')),'42501','suspended'),
  'controls cannot be turned on while suspended');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_set_rooftop_families(%L,%L,3,true,false,''t'')',w.tenant,w.store),'42501'),'families cannot be enabled while suspended');
 r:=public.mp_admin_set_rooftop_privilege(w.tenant,w.store,3,'revoke','contract ended');
 PERFORM pg_temp.ok(r->>'status'='revoked' AND (SELECT held_flags IS NULL FROM public.mp_media_rooftop_privilege WHERE store_id=w.store),'revocation clears the held state');
 r:=public.mp_admin_set_rooftop_privilege(w.tenant,w.store,4,'grant','renewed');
 PERFORM pg_temp.ok(r->>'status'='granted' AND (SELECT NOT enabled FROM public.mp_media_rooftop_control WHERE tenant_id=w.tenant AND store_id=w.store)
  AND (SELECT NOT cinematic AND NOT retail_inventory FROM public.mp_media_rooftop_privilege WHERE store_id=w.store),'re-granting never re-enables controls or families automatically');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_media_admin_audit WHERE store_id=w.store AND scope IN ('rooftop-privilege','rooftop-families'))=5,'every privilege and family change is audited');

 -- Emergency shutdown.
 PERFORM pg_temp.ok(pg_temp.raises_like('SELECT public.mp_admin_emergency_shutdown(1,true,''yes'',''t'')','22023','SHUTDOWN'),'engaging needs the typed confirmation');
 r:=public.mp_admin_emergency_shutdown(1,true,'SHUTDOWN','incident 42');
 PERFORM pg_temp.ok((r->>'engaged')::boolean AND (SELECT NOT enabled AND NOT preparation AND NOT delivery FROM public.mp_media_platform_control WHERE singleton)
  AND EXISTS(SELECT 1 FROM public.mp_media_control_audit WHERE scope='platform' AND reason LIKE 'Emergency shutdown:%'),'shutdown turns every platform control off through the audited transaction');
 SELECT revision INTO g FROM public.mp_media_platform_control WHERE singleton;
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_set_platform_controls(%s,''{"enabled":true,"preparation":false,"paid_generation":false,"delivery":false}'',''t'')',g),'42501','emergency'),
  'nothing turns on while the shutdown is engaged');
 r:=public.mp_admin_emergency_shutdown(2,false,NULL,'incident closed');
 PERFORM pg_temp.ok(NOT (r->>'engaged')::boolean AND (SELECT NOT enabled FROM public.mp_media_platform_control WHERE singleton),'releasing the shutdown re-enables nothing');

 -- Projections: Unknown stays NULL, real zero stays zero.
 r:=public.mp_admin_rooftops();
 SELECT e INTO row FROM jsonb_array_elements(r) e WHERE e->>'storeId'=w2.store::text;
 PERFORM pg_temp.ok(row ? 'oem' AND jsonb_typeof(row->'oem')='null' AND jsonb_typeof(row#>'{climate,region}')='null' AND row#>>'{climate,status}'='unverified'
  AND jsonb_typeof(row->'lastVerifiedAt')='null','Unknown stays NULL: no OEM source, no verified climate, no verification time');
 PERFORM pg_temp.ok((row->>'activeInventory')::int=1 AND (row->>'activeDelivery')::int=0 AND row#>>'{privilege,status}'='none' AND row->>'entitlementStatus'='active',
  'measured figures: one vehicle in stock, zero delivering behind the hero-null gate, no privilege row');
 PERFORM pg_temp.ok(row->'conflicts' ? 'controls-without-privilege','an enabled rooftop control without a privilege is reported as a conflict');
 r:=public.mp_admin_image_diagnostics();
 SELECT e INTO row FROM jsonb_array_elements(r->'rooftops') e WHERE e->>'storeId'=w2.store::text;
 PERFORM pg_temp.ok(jsonb_typeof(row->'generationCostCents')='null' AND row->>'status'='Configured' AND r->'statuses'=jsonb_build_array('Configured','Authorized','Artwork approved','Ready','Delivering','Restricted','Failed','Unknown'),
  'diagnostics: no budget row means Unknown cost, not zero; configured-only rooftop is Configured');
 SELECT e INTO row FROM jsonb_array_elements(r->'rooftops') e WHERE e->>'storeId'=w.store::text;
 PERFORM pg_temp.ok(row->>'status'='Configured','the re-granted rooftop with controls off is Configured, not Authorized');
 UPDATE public.dealer_stores SET subscription_status='suspended' WHERE id=w2.store;
 SELECT e INTO row FROM jsonb_array_elements(public.mp_admin_image_diagnostics()->'rooftops') e WHERE e->>'storeId'=w2.store::text;
 PERFORM pg_temp.ok(row->>'status'='Restricted' AND (row->>'subscriptionRestricted')::boolean,'a suspended subscription is Restricted');

 -- Cross-family substitution.
 o:=pg_temp.obj(w.tenant,repeat('4',64));
 PERFORM pg_temp.ok(pg_temp.raises_like(format($q$INSERT INTO public.mp_media_renditions(tenant_id,store_id,stay_id,vin,master_id,master_sha,background_id,background_sha,object_id,object_sha,family,channel,profile,source_revision,publication_revision,media_revision,sign_revision,compositor_revision,identity_sha)
   SELECT r.tenant_id,r.store_id,r.stay_id,r.vin,r.master_id,r.master_sha,r.background_id,r.background_sha,%L,%L,'signature-v1','website-vdp','wide-16x9','s1','p1','m1','sign','comp',repeat('5',64)
   FROM public.mp_media_renditions r WHERE r.id=%L$q$,o,repeat('4',64),w.rendition),'23514','cross-family'),'a cinematic composition cannot serve a retail channel');
 PERFORM pg_temp.ok(pg_temp.raises_like(format($q$INSERT INTO public.mp_media_renditions(tenant_id,store_id,stay_id,vin,master_id,master_sha,background_id,background_sha,object_id,object_sha,family,channel,profile,source_revision,publication_revision,media_revision,sign_revision,compositor_revision,identity_sha)
   SELECT r.tenant_id,r.store_id,r.stay_id,r.vin,r.master_id,r.master_sha,r.background_id,r.background_sha,%L,%L,'retail-inventory-v1','website-vdp','wide-16x9','s1','p1','m1','sign','comp',repeat('5',64)
   FROM public.mp_media_renditions r WHERE r.id=%L$q$,o,repeat('4',64),w.rendition),'23514','background'),'a retail composition cannot use a cinematic background');
 bgr:=pg_temp.bg(w.tenant,'retail-inventory-v1','master',repeat('6',64));
 PERFORM pg_temp.ok(pg_temp.raises_like(format($q$INSERT INTO public.mp_media_renditions(tenant_id,store_id,stay_id,vin,master_id,master_sha,background_id,background_sha,object_id,object_sha,family,channel,profile,source_revision,publication_revision,media_revision,sign_revision,compositor_revision,identity_sha)
   SELECT r.tenant_id,r.store_id,r.stay_id,r.vin,r.master_id,r.master_sha,%L,%L,%L,%L,'retail-inventory-v1','website-vdp','wide-16x9','s1','p1','m1','sign','comp',repeat('5',64)
   FROM public.mp_media_renditions r WHERE r.id=%L$q$,bgr,repeat('6',64),o,repeat('4',64),w.rendition),'23514','vehicle master belongs to the cinematic'),
  'a vehicle master bound to the cinematic family cannot be composed into retail inventory');
 PERFORM pg_temp.ok((SELECT x.family FROM public.mp_image_family_masters x JOIN public.mp_media_renditions r ON r.master_id=x.master_id WHERE r.id=w.rendition)='cinematic'
  AND pg_temp.raises('UPDATE public.mp_image_family_masters SET family=''retail-inventory''','42501'),'a master is bound to one family by its first composition, permanently');
 PERFORM pg_temp.act(NULL);
END $$;
ROLLBACK;
