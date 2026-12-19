-- Authority read: each condition flipped alone, and only the matching booleans move.
\set ON_ERROR_STOP 1
\ir ../marketpass_media_integration/02_helpers.sql
BEGIN;
DO $$
DECLARE w record; w2 record; v text:='1HGCM82633A004352'; base text:='verified=1 entitled=1 placement=1 custody=1 stock=1 current=1';
 g uuid; inv uuid; vi2 uuid:=gen_random_uuid(); sy2 uuid; grp uuid; st2 uuid:=gen_random_uuid(); gx uuid; r record;
BEGIN
 SELECT * INTO w FROM alx_test.world();
 SELECT * INTO w2 FROM alx_test.world();
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)=base,'baseline: every boolean is true');
 SET LOCAL ROLE service_role;
 SELECT * INTO r FROM public.mp_artwork_exchange_authority(w.tenant,w.store,w.instance,v,'autofilm','marketpass','wide-16x9',w.grant_id);
 RESET ROLE;
 PERFORM pg_temp.ok(r.grant_revision='1' AND r.mapping_revision='1' AND r.stay_id=w.stay,'baseline: revision tokens and the stay come from the rows');
 PERFORM pg_temp.ok(r.grant_revision~'^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' AND r.mapping_revision~'^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$','tokens fit the exchange token pattern');
 PERFORM pg_temp.ok(r.expires_at>clock_timestamp()+interval '9 seconds' AND r.expires_at<=clock_timestamp()+interval '30 seconds' AND extract(epoch FROM r.expires_at)::bigint%20=0,'expiry is 10 to 30 seconds ahead and on a 20-second boundary');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_artwork_exchange_authority(w.tenant,w.store,w.instance,v,'autofilm','marketpass','wide-16x9',w.grant_id))=1,'exactly one row');

 -- Mapping (autofilm only; folded into entitled).
 UPDATE public.mp_autofilm_rooftop_stores SET enabled=false WHERE store_id=w.store;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)='verified=1 entitled=0 placement=1 custody=1 stock=1 current=0','mapping disabled: only entitled (and current) flip');
 PERFORM pg_temp.ok((SELECT mapping_revision IS NULL FROM public.mp_artwork_exchange_authority(w.tenant,w.store,w.instance,v,'autofilm','marketpass','wide-16x9',w.grant_id)),'a disabled mapping reports no mapping revision');
 UPDATE public.mp_autofilm_rooftop_stores SET enabled=true WHERE store_id=w.store;
 PERFORM pg_temp.ok((SELECT mapping_revision FROM public.mp_artwork_exchange_authority(w.tenant,w.store,w.instance,v,'autofilm','marketpass','wide-16x9',w.grant_id))='3','the mapping revision moves on every update (1 -> 3 after two updates)');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)=base,'mapping re-enabled: current again');
 DELETE FROM public.mp_autofilm_rooftop_stores WHERE store_id=w.store;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)='verified=1 entitled=0 placement=1 custody=1 stock=1 current=0','mapping missing: only entitled (and current) flip');
 INSERT INTO public.mp_autofilm_rooftop_stores(autofilm_rooftop_id,tenant_id,store_id,enabled) VALUES(gen_random_uuid(),w.tenant,w.store,true),(gen_random_uuid(),w.tenant,w.store,true);
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)='verified=0 entitled=0 placement=1 custody=1 stock=1 current=0','two enabled mappings for one store are ambiguous: verified and entitled are false');
 DELETE FROM public.mp_autofilm_rooftop_stores WHERE store_id=w.store;
 INSERT INTO public.mp_autofilm_rooftop_stores(autofilm_rooftop_id,tenant_id,store_id,enabled) VALUES(gen_random_uuid(),w.tenant,w.store,true);
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)=base,'a single re-created mapping restores current');
 -- A mapping for the same store under another tenant id is not this tenant's mapping.
 PERFORM pg_temp.ok((SELECT NOT entitled FROM public.mp_artwork_exchange_authority(w2.tenant,w.store,w.instance,v,'autofilm','marketpass','wide-16x9',w.grant_id)),'a store paired with another tenant has no mapping');

 -- Entitlement.
 DELETE FROM public.app_entitlements WHERE tenant_id=w.tenant AND app_slug='autofilm';
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)='verified=1 entitled=0 placement=1 custody=1 stock=1 current=0','entitlement missing: only entitled flips');
 INSERT INTO public.app_entitlements(tenant_id,app_slug,status) VALUES(w.tenant,'autofilm','active');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)=base,'entitlement restored');
 FOREACH v IN ARRAY ARRAY['trial','canceled','past_due','paused'] LOOP
  UPDATE public.app_entitlements SET status=v WHERE tenant_id=w.tenant AND app_slug='autofilm';
  PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)='verified=1 entitled=0 placement=1 custody=1 stock=1 current=0','entitlement status '||v||': only entitled flips');
 END LOOP;
 v:='1HGCM82633A004352';
 UPDATE public.app_entitlements SET status='active',expires_at=clock_timestamp()-interval '1 second' WHERE tenant_id=w.tenant AND app_slug='autofilm';
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)='verified=1 entitled=0 placement=1 custody=1 stock=1 current=0','an expired active entitlement is not entitled');
 UPDATE public.app_entitlements SET expires_at=NULL WHERE tenant_id=w.tenant AND app_slug='autofilm';
 -- The real table has UNIQUE(tenant_id,app_slug); drop it to reach the defensive branch.
 ALTER TABLE public.app_entitlements DROP CONSTRAINT app_entitlements_tenant_id_app_slug_key;
 INSERT INTO public.app_entitlements(tenant_id,app_slug,status) VALUES(w.tenant,'autofilm','active');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)='verified=0 entitled=0 placement=1 custody=1 stock=1 current=0','duplicate entitlement rows: verified and entitled are false');
 DELETE FROM public.app_entitlements WHERE id=(SELECT id FROM public.app_entitlements WHERE tenant_id=w.tenant AND app_slug='autofilm' LIMIT 1);
 -- Another app's entitlement never satisfies this app.
 DELETE FROM public.app_entitlements WHERE tenant_id=w.tenant AND app_slug='autofilm';
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)='verified=1 entitled=0 placement=1 custody=1 stock=1 current=0','an active autolabels entitlement does not stand in for autofilm');
 INSERT INTO public.app_entitlements(tenant_id,app_slug,status) VALUES(w.tenant,'autofilm','active');

 -- Grant state.
 g:=w.grant_id;
 PERFORM public.mp_set_artwork_placement_grant_status(g,1,'suspended','t');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','grant suspended: only placement flips');
 PERFORM public.mp_set_artwork_placement_grant_status(g,2,'revoked','t');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','grant revoked: only placement flips');
 g:=public.mp_issue_artwork_placement_grant(w.tenant,w.store,'autofilm','marketpass',clock_timestamp()+interval '1 hour','new');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)=base,'a new grant after a revoke authorizes again');
 UPDATE public.mp_artwork_placement_grants SET expires_at=clock_timestamp()-interval '1 second',revision=2 WHERE id=g;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','grant expired: only placement flips');
 UPDATE public.mp_artwork_placement_grants SET expires_at=clock_timestamp()+interval '5 seconds',revision=3 WHERE id=g;
 PERFORM pg_temp.ok((SELECT expires_at<=clock_timestamp()+interval '5 seconds' FROM public.mp_artwork_exchange_authority(w.tenant,w.store,w.instance,v,'autofilm','marketpass','wide-16x9',g)),'authority expiry is capped by the grant expiry');
 UPDATE public.mp_artwork_placement_grants SET expires_at=clock_timestamp()+interval '1 hour',revision=4 WHERE id=g;
 PERFORM pg_temp.ok((SELECT grant_revision='4' FROM public.mp_artwork_exchange_authority(w.tenant,w.store,w.instance,v,'autofilm','marketpass','wide-16x9',g)),'the grant revision is reported');

 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','customer-room',g)='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','a marketpass grant used for customer-room: only placement flips');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autolabels','marketpass',g)='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','an autofilm grant used for autolabels: only placement flips');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',w2.grant_id)='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','another tenant''s grant: only placement flips');
 grp:=(SELECT group_id FROM public.dealer_stores WHERE id=w.store);
 INSERT INTO public.dealer_stores(id,group_id,tenant_id,display_name) VALUES(st2,grp,w.tenant,'Second store');
 gx:=public.mp_issue_artwork_placement_grant(w.tenant,st2,'autofilm','marketpass',clock_timestamp()+interval '1 hour','other store');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',gx)='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','another store''s grant (same tenant): only placement flips');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',gen_random_uuid())='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','an unknown grant id: only placement flips');
 UPDATE public.mp_artwork_placement_grants SET status='suspended',revision=5 WHERE id=g; -- leave g live for the next block
 UPDATE public.mp_artwork_placement_grants SET status='active',revision=6 WHERE id=g;

 -- Platform, rooftop and pause controls.
 UPDATE public.mp_media_platform_control SET delivery=false WHERE singleton;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','platform delivery off: only placement flips');
 UPDATE public.mp_media_platform_control SET delivery=true WHERE singleton;
 UPDATE public.mp_media_platform_control SET enabled=false,preparation=false,paid_generation=false,delivery=false WHERE singleton;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','platform media off: only placement flips');
 UPDATE public.mp_media_platform_control SET enabled=true,preparation=true,delivery=true WHERE singleton;
 UPDATE public.mp_media_rooftop_control SET marketpass=false WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','rooftop marketpass flag off: only placement flips');
 UPDATE public.mp_media_rooftop_control SET enabled=false,preparation=false,marketpass=false,used_enhancement=false WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','rooftop media off: only placement flips');
 UPDATE public.mp_media_rooftop_control SET enabled=true,preparation=true,marketpass=true WHERE tenant_id=w.tenant AND store_id=w.store;
 UPDATE public.mp_snapshot_controls SET serving_paused=true WHERE id;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','serving paused: only placement flips');
 UPDATE public.mp_snapshot_controls SET serving_paused=false WHERE id;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)=base,'controls restored: current again');

 -- Channel independence: a marketpass grant never authorizes customer-room and the reverse.
 gx:=public.mp_issue_artwork_placement_grant(w.tenant,w.store,'autofilm','customer-room',clock_timestamp()+interval '1 hour','room');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','customer-room',gx)='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','customer-room grant with the rooftop customer_room flag still off: not authorized');
 UPDATE public.mp_media_rooftop_control SET customer_room=true WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','customer-room',gx)=base,'customer-room grant with the flag on: authorized');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',gx)='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','a customer-room grant never authorizes marketpass');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','customer-room',g)='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','a marketpass grant never authorizes customer-room');
 UPDATE public.mp_media_rooftop_control SET marketpass=false WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','customer-room',gx)=base AND alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)LIKE '%placement=0%','the marketpass flag off leaves customer-room authorized and marketpass denied');
 UPDATE public.mp_media_rooftop_control SET marketpass=true WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM public.mp_set_artwork_placement_grant_status(gx,1,'revoked','room off');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)=base AND alx_test.vec(w.tenant,w.store,w.instance,'autofilm','customer-room',gx)LIKE '%placement=0%','revoking customer-room leaves marketpass authorized');
 -- App independence.
 gx:=public.mp_issue_artwork_placement_grant(w.tenant,w.store,'autolabels','marketpass',clock_timestamp()+interval '1 hour','labels');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autolabels','marketpass',gx)=base,'the autolabels grant authorizes the autolabels app (its entitlement, no mapping needed)');
 PERFORM pg_temp.ok((SELECT mapping_revision='not-applicable' FROM public.mp_artwork_exchange_authority(w.tenant,w.store,w.instance,v,'autolabels','marketpass','wide-16x9',gx)),'the autolabels app reports mapping as not applicable');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',gx)='verified=1 entitled=1 placement=0 custody=1 stock=1 current=0','an autolabels grant never authorizes autofilm');
 DELETE FROM public.app_entitlements WHERE tenant_id=w.tenant AND app_slug='autolabels';
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autolabels','marketpass',gx)='verified=1 entitled=0 placement=1 custody=1 stock=1 current=0' AND alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)=base,'removing the autolabels entitlement leaves autofilm current');

 -- Custody and stock.
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)=base,'before the sale: current');
 SET LOCAL ROLE service_role;
 PERFORM public.vehicle_history_record_milestone(w.instance,'sold',clock_timestamp(),NULL,'integration',NULL,NULL);
 RESET ROLE;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)='verified=1 entitled=1 placement=1 custody=1 stock=0 current=0','sold car: only in_stock flips (the stay is still open and bound)');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,gen_random_uuid(),'autofilm','marketpass',g)='verified=1 entitled=1 placement=1 custody=0 stock=0 current=0','an instance the stay is not bound to: custody and stock are false');

 -- Custody state moved back to in_stock (direct fixture update; the milestone
 -- writer's void path needs an authenticated actor that this stub does not model).
 UPDATE public.vehicle_instances SET custody_state='in_stock' WHERE id=w.instance;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)=base,'custody back to in_stock: current');
 -- Closed stay (ended): no open stay at all.
 UPDATE public.mp_inventory_stays SET closed_at=clock_timestamp() WHERE id=w.stay;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)='verified=1 entitled=1 placement=1 custody=0 stock=0 current=0','ended stay: custody and stock are false');
 UPDATE public.mp_inventory_stays SET closed_at=NULL WHERE id=w.stay;
 UPDATE public.store_inventory SET presence='transferred' WHERE store_id=w.store AND vin=v;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)='verified=1 entitled=1 placement=1 custody=1 stock=0 current=0','inventory row transferred: only in_stock flips');
 UPDATE public.store_inventory SET presence='present' WHERE store_id=w.store AND vin=v;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)=base,'inventory present again: current');

 -- Sold, then re-acquired as a new custody instance.
 SET LOCAL ROLE service_role;
 PERFORM public.vehicle_history_record_milestone(w.instance,'sold',clock_timestamp(),NULL,'integration',NULL,NULL);
 PERFORM public.vehicle_history_record_milestone(w.instance,'delivered',clock_timestamp(),NULL,'integration',NULL,NULL);
 RESET ROLE;
 UPDATE public.vehicle_instances SET status='disposed',disposed_at=clock_timestamp(),disposition='sold' WHERE id=w.instance;
 INSERT INTO public.vehicle_instances(id,tenant_id,store_id,vin,opened_reason,previous_instance_id) VALUES(vi2,w.tenant,w.store,v,'reacquired',w.instance);
 inv:=(SELECT id FROM public.store_inventory WHERE store_id=w.store AND vin=v);
 sy2:=public.mp_open_stay(w.tenant,w.store,inv,vi2,'reacquired-'||w.tenant::text);
 PERFORM pg_temp.ok(sy2 IS NOT NULL AND sy2<>w.stay,'fixture: the reacquired car opens a new stay');
 PERFORM pg_temp.ok((SELECT closed_at IS NOT NULL FROM public.mp_inventory_stays WHERE id=w.stay),'fixture: the old stay was closed');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',g)='verified=1 entitled=1 placement=1 custody=0 stock=0 current=0','reacquired: the OLD instance fails custody and stock');
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,vi2,'autofilm','marketpass',g)=base,'reacquired: the NEW instance passes');
 PERFORM pg_temp.ok((SELECT stay_id=sy2 FROM public.mp_artwork_exchange_authority(w.tenant,w.store,vi2,v,'autofilm','marketpass','wide-16x9',g)),'reacquired: the new instance reports the new stay');

 -- Malformed input: verified is false and nothing is true.
 FOR r IN SELECT * FROM (VALUES
  ('null tenant',NULL::uuid,w.store,w.instance,v,'autofilm','marketpass','wide-16x9',g),
  ('null store',w.tenant,NULL,w.instance,v,'autofilm','marketpass','wide-16x9',g),
  ('null instance',w.tenant,w.store,NULL,v,'autofilm','marketpass','wide-16x9',g),
  ('null vin',w.tenant,w.store,w.instance,NULL,'autofilm','marketpass','wide-16x9',g),
  ('short vin',w.tenant,w.store,w.instance,'1HGCM82633A00435','autofilm','marketpass','wide-16x9',g),
  ('lower-case vin',w.tenant,w.store,w.instance,lower(v),'autofilm','marketpass','wide-16x9',g),
  ('unknown app',w.tenant,w.store,w.instance,v,'autocurb','marketpass','wide-16x9',g),
  ('unknown channel',w.tenant,w.store,w.instance,v,'autofilm','website-vdp','wide-16x9',g),
  ('unknown profile',w.tenant,w.store,w.instance,v,'autofilm','marketpass','huge',g),
  ('null grant',w.tenant,w.store,w.instance,v,'autofilm','marketpass','wide-16x9',NULL::uuid)) x(label,t,s,i,vin,app,ch,pr,gr) LOOP
  PERFORM pg_temp.ok((SELECT NOT a.verified AND NOT a.current AND NOT a.entitled AND NOT a.placement_authorized AND NOT a.custody_verified AND NOT a.in_stock
   FROM public.mp_artwork_exchange_authority(r.t,r.s,r.i,r.vin,r.app,r.ch,r.pr,r.gr) a),'malformed input ('||r.label||') yields one all-false row');
 END LOOP;
END $$;
ROLLBACK;
