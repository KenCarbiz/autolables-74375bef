\set ON_ERROR_STOP 1
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.ok(v boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF v IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',msg; END IF; RAISE NOTICE 'ok  %',msg; END $$;
INSERT INTO public.autospy_directory(id,provider,provider_dealer_id,name,franchises)
SELECT 'cap-d'||i,'marketcheck','cap-p'||i,'Capacity fixture '||i,ARRAY['INFINITI','HYUNDAI'] FROM generate_series(1,11) i;
INSERT INTO public.autospy_v2_license(provider,contract_ref,shared_cache_allowed,valid_until,retention_seconds)
VALUES('marketcheck','capacity-fixture',true,now()+interval '2 days',86400)
ON CONFLICT(provider) DO UPDATE SET contract_ref=excluded.contract_ref,shared_cache_allowed=true,valid_until=excluded.valid_until,retention_seconds=86400;
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES
 ('a0000000-0000-4000-8000-000000000001','cap-own','INFINITI','autospy','active',now()+interval '1 day','operator_pilot'),
 ('a0000000-0000-4000-8000-000000000001','cap-own','HYUNDAI','autospy','active',now()+interval '1 day','operator_pilot'),
 ('a0000000-0000-4000-8000-000000000001','cap-other','INFINITI','autospy','active',now()+interval '1 day','operator_pilot'),
 ('b0000000-0000-4000-8000-000000000002','cap-own','INFINITI','autospy','active',now()+interval '1 day','operator_pilot');
INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES
 ('40000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','cap-own','INFINITI','active'),
 ('40000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','cap-own','HYUNDAI','active'),
 ('40000000-0000-4000-8000-000000000003','b0000000-0000-4000-8000-000000000002','cap-own','INFINITI','active');
INSERT INTO public.autospy_watchlist_members(watchlist_id,dealer_id,state)
SELECT '40000000-0000-4000-8000-000000000001','cap-d'||i,'active' FROM generate_series(1,5) i;
DO $$
DECLARE a uuid:='a0000000-0000-4000-8000-000000000001';
DECLARE b uuid:='b0000000-0000-4000-8000-000000000002';
DECLARE w uuid:='40000000-0000-4000-8000-000000000001';
DECLARE h uuid:='40000000-0000-4000-8000-000000000002';
DECLARE actor uuid:='a1000000-0000-4000-8000-000000000001';
DECLARE c jsonb;
DECLARE result jsonb;
BEGIN
 c:=public.autospy_v2_competitor_capacity(a,'cap-own','INFINITI');
 PERFORM pg_temp.ok((c->>'effectiveAllowance')::int=5 AND (c->>'selectedCount')::int=5 AND (c->>'overLimit')::boolean=false,'standard five selected');
 PERFORM pg_temp.ok((SELECT count(*)=5 FROM public.autospy_v2_collection_scope('capacity-fixture') s WHERE s.watchlist_id=w),'five competitors in scope');
 INSERT INTO public.autospy_watchlist_members VALUES(h,'cap-d1','active',NULL,now(),NULL,now());
 PERFORM pg_temp.ok((public.autospy_v2_competitor_capacity(a,'cap-own','HYUNDAI')->>'selectedCount')::int=5,'shared competitor counted once across OEMs');
 INSERT INTO public.autospy_watchlist_members VALUES(h,'cap-d6','paused',NULL,now(),NULL,now());
 PERFORM pg_temp.ok((public.autospy_v2_competitor_capacity(a,'cap-own','INFINITI')->>'overLimit')::boolean,'paused sixth selection exceeds standard');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.autospy_v2_collection_scope('capacity-fixture') s WHERE s.watchlist_id IN (w,h)),'over-limit rooftop denied across OEMs');
 result:=public.autospy_v2_claim_collection(w,'capacity-fixture',gen_random_uuid(),(now() AT TIME ZONE 'UTC')::date);
 PERFORM pg_temp.ok((result->>'selected')::int=0 AND jsonb_array_length(result->'members')=0,'over-limit collection claims nothing');
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_inventory_page(w,'capacity-fixture',gen_random_uuid(),100000,ARRAY['cap-p1']),'over-limit scope cannot reserve');
 PERFORM pg_temp.ok(public.autospy_set_rooftop_competitor_capacity(a,'cap-own','expansion',NULL,0,actor,'Test approved expansion')=1,'expansion configuration created');
 PERFORM pg_temp.ok((public.autospy_v2_competitor_capacity(a,'cap-own','INFINITI')->>'effectiveAllowance')::int=10,'expansion effective ten');
 INSERT INTO public.autospy_watchlist_members(watchlist_id,dealer_id,state) SELECT w,'cap-d'||i,'active' FROM generate_series(7,10) i;
 PERFORM pg_temp.ok((public.autospy_v2_competitor_capacity(a,'cap-own','INFINITI')->>'selectedCount')::int=10,'ten selected across OEMs');
 PERFORM pg_temp.ok((SELECT count(*)=9 FROM public.autospy_v2_collection_scope('capacity-fixture') s WHERE s.watchlist_id=w),'ten-slot capacity retains active exact scope');
 INSERT INTO public.autospy_watchlist_members(watchlist_id,dealer_id,state) VALUES(w,'cap-d11','active');
 PERFORM pg_temp.ok((public.autospy_v2_competitor_capacity(a,'cap-own','INFINITI')->>'overLimit')::boolean,'eleventh selection denied for collection');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.autospy_v2_collection_scope('capacity-fixture') s WHERE s.watchlist_id=w),'eleven does not silently truncate');
 PERFORM pg_temp.ok(public.autospy_set_competitor_tier('enterprise_fixture',50,true,0,actor,'Synthetic larger commercial tier')=1,'custom tier configurable');
 PERFORM pg_temp.ok(public.autospy_set_rooftop_competitor_capacity(a,'cap-own','enterprise_fixture',20,1,actor,'Synthetic override')=2,'rooftop override versioned');
 c:=public.autospy_v2_competitor_capacity(a,'cap-own','INFINITI');
 PERFORM pg_temp.ok((c->>'commercialAllowance')::int=20 AND (c->>'effectiveAllowance')::int=10 AND (c->>'overLimit')::boolean,'commercial allowance cannot raise certified maximum');
 PERFORM pg_temp.ok((public.autospy_v2_competitor_capacity(b,'cap-own','INFINITI')->>'effectiveAllowance')::int=5,'same rooftop key in other tenant isolated');
 PERFORM pg_temp.ok((public.autospy_v2_competitor_capacity(a,'cap-other','INFINITI')->>'effectiveAllowance')::int=5,'other rooftop isolated');
 PERFORM pg_temp.ok(public.autospy_v2_competitor_capacity(b,'cap-other','INFINITI') IS NULL,'foreign rooftop denied');
 BEGIN
  PERFORM public.autospy_set_rooftop_competitor_capacity(b,'cap-other','expansion',NULL,0,actor,'Foreign');
  RAISE EXCEPTION 'FAILED: foreign capacity accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAILED:%' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.autospy_set_rooftop_competitor_capacity(a,'cap-own','expansion',NULL,1,actor,'Stale edit');
  RAISE EXCEPTION 'FAILED: stale capacity accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAILED:%' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.autospy_set_rooftop_competitor_capacity(a,'cap-own','expansion',0,2,actor,'Invalid override');
  RAISE EXCEPTION 'FAILED: invalid override accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAILED:%' THEN RAISE; END IF; END;
 PERFORM pg_temp.ok(public.autospy_set_competitor_tier('enterprise_fixture',50,false,1,actor,'Disable tier')=2,'tier disable versioned');
 PERFORM pg_temp.ok(public.autospy_v2_competitor_capacity(a,'cap-own','INFINITI') IS NULL,'disabled tier fails closed');
 PERFORM pg_temp.ok(public.autospy_set_rooftop_competitor_capacity(a,'cap-own','standard',NULL,2,actor,'Downgrade')=3,'downgrade is explicit');
 PERFORM pg_temp.ok((public.autospy_v2_competitor_capacity(a,'cap-own','INFINITI')->>'overLimit')::boolean,'downgrade retains selections but blocks collection');
 UPDATE public.autospy_watchlist_members SET state='removed' WHERE watchlist_id IN(w,h) AND dealer_id NOT IN('cap-d1','cap-d2','cap-d3','cap-d4','cap-d5');
 PERFORM pg_temp.ok((public.autospy_v2_competitor_capacity(a,'cap-own','INFINITI')->>'selectedCount')::int=5 AND (SELECT count(*)=5 FROM public.autospy_v2_collection_scope('capacity-fixture') s WHERE s.watchlist_id=w),'explicit removal restores allowed scope');
 UPDATE public.autospy_entitlements SET status='revoked' WHERE tenant_id=a AND rooftop_id='cap-own' AND oem='INFINITI';
 PERFORM pg_temp.ok(public.autospy_v2_competitor_capacity(a,'cap-own','INFINITI') IS NULL,'revoked paid entitlement denies capacity');
 UPDATE public.autospy_entitlements SET status='active',paid_through=now()-interval '1 minute' WHERE tenant_id=a AND rooftop_id='cap-own' AND oem='INFINITI';
 PERFORM pg_temp.ok(public.autospy_v2_competitor_capacity(a,'cap-own','INFINITI') IS NULL,'expired entitlement denies capacity');
 PERFORM pg_temp.ok((SELECT count(*)=3 FROM public.autospy_audit WHERE tenant_id=a AND rooftop_id='cap-own' AND action='rooftop_competitor_capacity_configured'),'only successful edits create audit history');
END $$;
SELECT pg_temp.ok(NOT has_table_privilege('authenticated','public.autospy_rooftop_competitor_capacity','SELECT'),'staff cannot read capacity directly');
SELECT pg_temp.ok(NOT has_table_privilege('service_role','public.autospy_rooftop_competitor_capacity','UPDATE'),'service role cannot bypass audited setter');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated','public.autospy_set_competitor_tier(text,integer,boolean,bigint,uuid,text)','EXECUTE'),'staff cannot change tiers');
SELECT pg_temp.ok(NOT has_function_privilege('anon','public.autospy_v2_competitor_capacity(uuid,text,text)','EXECUTE'),'anonymous cannot read capacity');
SELECT pg_temp.ok(has_function_privilege('service_role','public.autospy_v2_competitor_capacity(uuid,text,text)','EXECUTE'),'authorized service can resolve capacity');
ROLLBACK;
