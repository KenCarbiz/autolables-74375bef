\set ON_ERROR_STOP 1
-- Behaviour checks for supabase/proposed/autospy_v2_syndication_economics.sql.
-- Committed fixture (the concurrency script reuses it); scratch database only.
CREATE OR REPLACE FUNCTION pg_temp.ok(v boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF v IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',msg; END IF; RAISE NOTICE 'ok  %',msg; END $$;
CREATE OR REPLACE FUNCTION pg_temp.fails(sql text,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN BEGIN EXECUTE sql; EXCEPTION WHEN check_violation OR not_null_violation THEN RAISE NOTICE 'ok  %',msg; RETURN; END; RAISE EXCEPTION 'FAILED: %',msg; END $$;
INSERT INTO public.autospy_directory(id,provider,provider_dealer_id,name,franchises) VALUES
 ('econ-a','marketcheck','econ-pa','Econ A','{INFINITI}'),('econ-b','marketcheck','econ-pb','Econ B','{INFINITI}'),
 ('econ-c','marketcheck','econ-pc','Econ C','{INFINITI}'),('econ-own','marketcheck','econ-pown','Econ Own','{INFINITI}');
INSERT INTO public.autospy_v2_license(provider,contract_ref,shared_cache_allowed,valid_until,retention_seconds)
VALUES('marketcheck','econ-contract',true,now()+interval '30 days',86400)
ON CONFLICT(provider) DO UPDATE SET contract_ref=excluded.contract_ref,shared_cache_allowed=true,valid_until=excluded.valid_until,retention_seconds=86400,
 cross_tenant_reuse='unknown',terms_evidence_ref=NULL,terms_verified_by=NULL,terms_verified_at=NULL;
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES
 ('a0000000-0000-4000-8000-000000000001','econ-own-a','INFINITI','autospy','active',now()+interval '30 days','operator_pilot'),
 ('b0000000-0000-4000-8000-000000000002','econ-own-b','INFINITI','autospy','active',now()+interval '30 days','operator_pilot')
ON CONFLICT DO NOTHING;
INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES
 ('60000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','econ-own-a','INFINITI','active'),
 ('60000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000002','econ-own-b','INFINITI','active');
INSERT INTO public.autospy_watchlist_members(watchlist_id,dealer_id,state) VALUES
 ('60000000-0000-4000-8000-000000000001','econ-a','active'),('60000000-0000-4000-8000-000000000001','econ-b','active'),
 ('60000000-0000-4000-8000-000000000001','econ-own','active'),
 ('60000000-0000-4000-8000-000000000002','econ-a','active'),('60000000-0000-4000-8000-000000000002','econ-c','active');
INSERT INTO public.autospy_v2_budget(tenant_id,rooftop_id,month_start,limit_microusd,enabled) VALUES
 ('a0000000-0000-4000-8000-000000000001','econ-own-a',date_trunc('month',now() AT TIME ZONE 'UTC')::date,3000000,true),
 ('b0000000-0000-4000-8000-000000000002','econ-own-b',date_trunc('month',now() AT TIME ZONE 'UTC')::date,3000000,true);

SELECT pg_temp.fails($$INSERT INTO public.autospy_v2_contract_rate VALUES('econ-contract','dealer_inventory_syndication','/v2/dealerships/inventory',1000000,1500,10,'list_price','x','owner',now(),now()-interval '1 day',now()+interval '30 days',NULL)$$,'public list price cannot be recorded as a contract rate');
SELECT pg_temp.fails($$INSERT INTO public.autospy_v2_contract_rate VALUES('econ-contract','dealer_inventory_syndication','/v2/dealerships/inventory',1000001,1500,10,'contract','x','owner',now(),now()-interval '1 day',now()+interval '30 days',NULL)$$,'rate above the $1.00 planning ceiling refused');
SELECT pg_temp.fails($$INSERT INTO public.autospy_v2_contract_rate VALUES('econ-contract','dealer_inventory_syndication','/v2/dealerships/inventory',900000,1501,10,'contract','x','owner',now(),now()-interval '1 day',now()+interval '30 days',NULL)$$,'more than 1,500 rows per request refused');
SELECT pg_temp.fails($$INSERT INTO public.autospy_v2_contract_rate VALUES('econ-contract','dealer_inventory_syndication','/v2/dealerships/inventory',900000,1500,10,'contract','','owner',now(),now()-interval '1 day',now()+interval '30 days',NULL)$$,'contract rate without evidence refused');
SELECT pg_temp.fails($$UPDATE public.autospy_directory SET provider_id_type='mc_rooftop_id' WHERE id='econ-a'$$,'rooftop identifier type without verification evidence refused');
SELECT pg_temp.ok(public.autospy_v2_claim_collection('60000000-0000-4000-8000-000000000001','econ-contract',gen_random_uuid(),(now() AT TIME ZONE 'UTC')::date)->'members'='[]'::jsonb,'unverified identifier types are never claimed or sent as rooftop IDs');
UPDATE public.autospy_directory SET provider_id_type='mc_dealer_id',provider_id_evidence_ref='dealer-search',provider_id_verified_by='ops',provider_id_verified_at=now() WHERE id LIKE 'econ-%';
SELECT pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.autospy_v2_collection_scope('econ-contract') WHERE dealer_id LIKE 'econ-%'),'a dealer identifier is never substituted for a rooftop identifier');
UPDATE public.autospy_directory SET provider_id_type='mc_rooftop_id',provider_id_evidence_ref='mc-rooftop-lookup',provider_id_verified_by='ops',provider_id_verified_at=now() WHERE id LIKE 'econ-%';
INSERT INTO public.autospy_v2_own_inventory_source(dealer_id,store_id,authorization_ref,authorized_by,valid_until) VALUES('econ-own','store-own','feed-authorization','owner',now()+interval '30 days');

DO $$
DECLARE wa uuid:='60000000-0000-4000-8000-000000000001'; wb uuid:='60000000-0000-4000-8000-000000000002';
DECLARE claim uuid:='61000000-0000-4000-8000-000000000001'; other uuid:='61000000-0000-4000-8000-000000000002';
DECLARE d date:=(now() AT TIME ZONE 'UTC')::date; r jsonb; ok boolean; req uuid;
BEGIN
 r:=public.autospy_v2_claim_collection(wa,'econ-contract',claim,d);
 PERFORM pg_temp.ok(r->'members' @> '[{"rooftopId":"econ-a","providerIdType":"mc_rooftop_id"},{"rooftopId":"econ-b"}]'::jsonb AND jsonb_array_length(r->'members')=2,'claim names the verified rooftop identifier type');
 PERFORM pg_temp.ok(r->'reused'='["econ-own"]'::jsonb,'authorized own-inventory dealer reused, never claimed for a paid pull');
 r:=public.autospy_v2_claim_collection(wb,'econ-contract',claim,d);
 PERFORM pg_temp.ok(r->'members'='[{"rooftopId":"econ-c","providerIdType":"mc_rooftop_id","state":"active","providerDealerId":"econ-pc"}]'::jsonb,'second watchlist does not re-claim the shared competitor');
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_syndication_page(ARRAY[wa,wb],'econ-contract',gen_random_uuid(),1000000,ARRAY['econ-pa','econ-pb','econ-pc'],claim,0),'no certified contract rate: zero paid requests');
 INSERT INTO public.autospy_v2_contract_rate VALUES('econ-contract','dealer_inventory_syndication','/v2/dealerships/inventory',1000000,1500,10,'contract','contract-ref','owner',now(),now()-interval '1 day',now()+interval '30 days',NULL);
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_syndication_page(ARRAY[wa,wb],'econ-contract',gen_random_uuid(),1000000,ARRAY['econ-pa','econ-pb','econ-pc'],claim,0),'unverified licensing terms: zero paid requests');
 UPDATE public.autospy_v2_license SET cross_tenant_reuse='prohibited',terms_evidence_ref='msa',terms_verified_by='owner',terms_verified_at=now();
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_syndication_page(ARRAY[wa,wb],'econ-contract',gen_random_uuid(),1000000,ARRAY['econ-pa','econ-pb','econ-pc'],claim,0),'cross-tenant reuse prohibited: shared collection refused');
 UPDATE public.autospy_v2_license SET cross_tenant_reuse='permitted';
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_syndication_page(ARRAY[wa,wb],'econ-contract',gen_random_uuid(),100000,ARRAY['econ-pa','econ-pb','econ-pc'],claim,0),'caller estimate below the contract rate cannot under-reserve');
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_syndication_page(ARRAY[wa,wb],'econ-contract',gen_random_uuid(),1000001,ARRAY['econ-pa','econ-pb','econ-pc'],claim,0),'caller total that differs from the contract rate refused');
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_syndication_page(ARRAY[wa,wb],'econ-contract',gen_random_uuid(),1000000,ARRAY['econ-pa','econ-pb','econ-pc'],other,0),'a request without this invocation''s daily claim refused');
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_syndication_page(ARRAY[wa,wb],'econ-contract',gen_random_uuid(),1000000,ARRAY['econ-pa','econ-pown'],claim,0),'own-inventory dealer cannot be bought again');
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_syndication_page(ARRAY[wa,wb],'econ-contract',gen_random_uuid(),1000000,ARRAY['econ-pa','econ-pb','econ-pc'],claim,1),'page 1 refused before page 0 is settled');
 req:=gen_random_uuid();
 PERFORM pg_temp.ok(public.autospy_v2_reserve_syndication_page(ARRAY[wa,wb],'econ-contract',req,1000000,ARRAY['econ-pc','econ-pa','econ-pb'],claim,0),'one combined request for three rooftops across two watchlists');
 PERFORM pg_temp.ok((SELECT batch_key='econ-pa,econ-pb,econ-pc' AND state='reserved' AND rate_microusd=1000000 FROM public.autospy_v2_page_ledger WHERE request_id=req),'ledger records the reserved page at the certified rate');
 PERFORM pg_temp.ok((SELECT sum(reserved_microusd)=1000000 AND count(*)=2 FROM public.autospy_v2_shared_allocation WHERE request_id=req),'both subscribing tenants share the one request''s cost');
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_syndication_page(ARRAY[wa,wb],'econ-contract',gen_random_uuid(),1000000,ARRAY['econ-pa','econ-pb','econ-pc'],claim,0),'duplicate page refused for the day');
 PERFORM pg_temp.ok(public.autospy_v2_page_settle(req,200,1501,1500)='not_dispatched','cannot settle before the durable dispatch mark');
 PERFORM pg_temp.ok(public.autospy_v2_page_dispatched(req),'durable pre-transport mark');
 PERFORM pg_temp.ok(NOT public.autospy_v2_page_dispatched(req),'a request is dispatched once');
 PERFORM pg_temp.ok(public.autospy_v2_page_settle(req,200,1500,1500)='settled','2xx with total and page settles');
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_syndication_page(ARRAY[wa,wb],'econ-contract',gen_random_uuid(),1000000,ARRAY['econ-pa','econ-pb','econ-pc'],claim,1),'1,500 of 1,500 listings: no extra empty page');
 UPDATE public.autospy_v2_page_ledger SET num_found=1501 WHERE request_id=req;
 req:=gen_random_uuid();
 PERFORM pg_temp.ok(public.autospy_v2_reserve_syndication_page(ARRAY[wa,wb],'econ-contract',req,1000000,ARRAY['econ-pa','econ-pb','econ-pc'],claim,1),'1,501 listings: exactly one more page');
 PERFORM pg_temp.ok(public.autospy_v2_page_dispatched(req) AND public.autospy_v2_page_settle(req,429,NULL,NULL)='billing_uncertain','HTTP 429 is billing-uncertain, never settled as free');
 PERFORM pg_temp.ok((SELECT reserved_microusd FROM public.autospy_v2_budget WHERE rooftop_id='econ-own-a')+(SELECT reserved_microusd FROM public.autospy_v2_budget WHERE rooftop_id='econ-own-b')=2000000,'uncertain request stays charged');
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_syndication_page(ARRAY[wa,wb],'econ-contract',gen_random_uuid(),1000000,ARRAY['econ-pa','econ-pb','econ-pc'],claim,2),'no page after an uncertain page');
END $$;

-- Timeout, 422 and stale release on a fresh batch.
DO $$
DECLARE wa uuid:='60000000-0000-4000-8000-000000000001'; claim uuid:='61000000-0000-4000-8000-000000000001'; req uuid; req2 uuid;
BEGIN
 req:=gen_random_uuid();
 PERFORM pg_temp.ok(public.autospy_v2_reserve_syndication_page(ARRAY[wa],'econ-contract',req,1000000,ARRAY['econ-pa'],claim,0),'single-rooftop batch reserved');
 PERFORM pg_temp.ok(public.autospy_v2_page_dispatched(req) AND public.autospy_v2_page_settle(req,NULL,NULL,NULL)='billing_uncertain','timeout with no answer is billing-uncertain');
 req2:=gen_random_uuid();
 PERFORM pg_temp.ok(public.autospy_v2_reserve_syndication_page(ARRAY[wa],'econ-contract',req2,1000000,ARRAY['econ-pb'],claim,0),'second single-rooftop batch reserved');
 UPDATE public.autospy_v2_budget SET limit_microusd=reserved_microusd+999999 WHERE rooftop_id='econ-own-b';
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_syndication_page(ARRAY['60000000-0000-4000-8000-000000000002'::uuid],'econ-contract',gen_random_uuid(),1000000,ARRAY['econ-pc'],claim,0),'budget insufficient for the next page: refused before dispatch');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.autospy_v2_page_ledger WHERE batch_key='econ-pc'),'refused page leaves no ledger row');
 UPDATE public.autospy_v2_budget SET limit_microusd=3000000 WHERE rooftop_id='econ-own-b';
 UPDATE public.autospy_v2_page_ledger SET reserved_at=now()-interval '11 minutes' WHERE request_id=req2;
 PERFORM pg_temp.ok(NOT public.autospy_v2_page_dispatched(req2),'stale reservation cannot be dispatched');
 PERFORM pg_temp.ok(public.autospy_v2_release_stale_pages()=1,'stale undispatched reservation released');
 PERFORM pg_temp.ok((SELECT reserved_microusd FROM public.autospy_v2_budget WHERE rooftop_id='econ-own-a')=1500000,'release refunds only the never-sent page');
 PERFORM pg_temp.ok((public.autospy_v2_ledger_summary('econ-contract',date_trunc('month',now() AT TIME ZONE 'UTC')::date)->'states')
   @> '{"settled":{"requests":1},"billing_uncertain":{"requests":2},"released":{"requests":1}}'::jsonb,'separate accounting per ledger state');
END $$;

-- Invoice reconciliation: 1 settled + 2 uncertain requests at $1.00.
INSERT INTO public.autospy_v2_provider_invoice VALUES
 ('inv-match','econ-contract',date_trunc('month',now() AT TIME ZONE 'UTC')::date,'dealer_inventory_syndication',2,2000000,'invoice.pdf','owner',now()),
 ('inv-over','econ-contract',date_trunc('month',now() AT TIME ZONE 'UTC')::date,'dealer_inventory_syndication',4,4000000,'invoice.pdf','owner',now()),
 ('inv-under','econ-contract',date_trunc('month',now() AT TIME ZONE 'UTC')::date,'dealer_inventory_syndication',0,0,'invoice.pdf','owner',now()),
 ('inv-rate','econ-contract',date_trunc('month',now() AT TIME ZONE 'UTC')::date,'dealer_inventory_syndication',2,2500000,'invoice.pdf','owner',now());
SELECT pg_temp.ok(public.autospy_v2_reconcile_invoice('inv-match')->>'status'='matched','invoice within settled..settled+uncertain matches');
SELECT pg_temp.ok(public.autospy_v2_reconcile_invoice('inv-over')->>'status'='over_billed','more billed requests than the ledger could have sent');
SELECT pg_temp.ok(public.autospy_v2_reconcile_invoice('inv-under')->>'status'='under_billed','fewer billed than certainly settled');
SELECT pg_temp.ok(public.autospy_v2_reconcile_invoice('inv-rate')->>'status'='rate_variance','billed amount differs from the certified rate');

-- Expired contract rate: zero paid requests and no dispatch.
UPDATE public.autospy_v2_contract_rate SET valid_until=now()-interval '1 second' WHERE contract_ref='econ-contract';
SELECT pg_temp.ok(NOT public.autospy_v2_reserve_syndication_page(ARRAY['60000000-0000-4000-8000-000000000002'::uuid],'econ-contract',gen_random_uuid(),1000000,ARRAY['econ-pc'],'61000000-0000-4000-8000-000000000001',0),'expired contract rate: zero paid requests');
SELECT pg_temp.ok(NOT public.autospy_v2_reserve_inventory_page('60000000-0000-4000-8000-000000000002','econ-contract',gen_random_uuid(),1000000,ARRAY['econ-pc']),'legacy reservation also refuses without a current certified rate');
UPDATE public.autospy_v2_contract_rate SET valid_until=now()+interval '30 days' WHERE contract_ref='econ-contract';
SELECT pg_temp.ok(NOT public.autospy_v2_reserve_inventory_page('60000000-0000-4000-8000-000000000002','econ-contract',gen_random_uuid(),100000,ARRAY['econ-pc']),'legacy reservation refuses a caller total below the contract rate');
INSERT INTO public.autospy_v2_contract_rate VALUES('econ-contract','dealer_inventory_syndication','/v2/dealerships/inventory',800000,1500,10,'contract','amendment','owner',now(),now()-interval '1 hour',now()+interval '30 days',NULL);
SELECT pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.autospy_v2_certified_rate('econ-contract')),'two overlapping current rates are ambiguous and price nothing');
DELETE FROM public.autospy_v2_contract_rate WHERE evidence_ref='amendment';

SELECT pg_temp.ok(NOT has_function_privilege('authenticated','public.autospy_v2_reserve_syndication_page(uuid[],text,uuid,bigint,text[],uuid,integer)','EXECUTE'),'staff cannot reserve paid pages');
SELECT pg_temp.ok(NOT has_function_privilege('anon','public.autospy_v2_page_settle(uuid,integer,integer,integer)','EXECUTE'),'anonymous cannot settle');
SELECT pg_temp.ok(NOT has_table_privilege('authenticated','public.autospy_v2_contract_rate','SELECT'),'contract rates are not readable by staff');
SELECT pg_temp.ok(NOT has_table_privilege('service_role','public.autospy_v2_contract_rate','INSERT'),'the edge runtime cannot write a contract rate');
SELECT pg_temp.ok(NOT has_table_privilege('service_role','public.autospy_v2_provider_invoice','INSERT'),'the edge runtime cannot write an invoice');
