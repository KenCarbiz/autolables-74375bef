\set ON_ERROR_STOP 1
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.ok(v boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF v IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',msg; END IF; RAISE NOTICE 'ok  %',msg; END $$;
CREATE OR REPLACE FUNCTION pg_temp.refused(p_sql text,p_code text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RETURN false;
EXCEPTION WHEN raise_exception THEN RETURN SQLERRM=p_code; END $$;
-- The base chain has no dealer_stores; a minimal stand-in lives only in this
-- rolled-back transaction.
CREATE TABLE IF NOT EXISTS public.dealer_stores(id uuid PRIMARY KEY, tenant_id uuid NOT NULL, status text NOT NULL);
INSERT INTO public.tenants(id) VALUES ('d0000000-0000-4000-8000-000000000001'),('d0000000-0000-4000-8000-000000000002');
INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES
 ('d1000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001','active'),
 ('d1000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000001','inactive'),
 ('d1000000-0000-4000-8000-000000000003','d0000000-0000-4000-8000-000000000002','active'),
 ('d1000000-0000-4000-8000-000000000004','d0000000-0000-4000-8000-000000000001','active');
DO $$
DECLARE t uuid:='d0000000-0000-4000-8000-000000000001';
DECLARE store text:='d1000000-0000-4000-8000-000000000001';
DECLARE paid text:='d1000000-0000-4000-8000-000000000004';
DECLARE op uuid:='d2000000-0000-4000-8000-000000000001';
DECLARE r jsonb; e public.autospy_entitlements%ROWTYPE; audits int;
BEGIN
 audits:=(SELECT count(*) FROM public.autospy_audit);
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_operator_pilot_start(%L,%L,%L,''INFINITI'',366,''Harte demo'')',op,t,store),'pilot_days_invalid'),'a review date more than 365 days out is refused');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_operator_pilot_start(%L,%L,%L,''INFINITI'',0,''Harte pilot'')',op,t,store),'pilot_days_invalid'),'a zero-day pilot is refused');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_operator_pilot_start(%L,%L,%L,''INFINITI'',7,'' '')',op,t,store),'reason_required'),'a pilot needs a reason');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_operator_pilot_start(%L,%L,%L,''INFINITI'',7,''Harte pilot'')',op,t,'d1000000-0000-4000-8000-000000000003'),'pilot_store_not_active'),'another tenant''s store is refused');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_operator_pilot_start(%L,%L,%L,''INFINITI'',7,''Harte pilot'')',op,t,'d1000000-0000-4000-8000-000000000002'),'pilot_store_not_active'),'an inactive store is refused');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_operator_pilot_start(%L,%L,%L,''INFINITI'',7,''Harte pilot'')',op,t,t::text),'pilot_store_not_active'),'a tenant id is not a store');
 r:=public.autospy_operator_pilot_start(op,t,store,'infiniti',7,'Harte INFINITI Hartford complimentary pilot');
 SELECT * INTO e FROM public.autospy_entitlements WHERE tenant_id=t AND rooftop_id=store AND oem='INFINITI';
 PERFORM pg_temp.ok(e.source='operator_pilot' AND e.status='active' AND e.plan='autospy' AND e.billing_ref IS NULL AND NOT e.cancel_at_period_end,'complimentary pilot entitlement written without billing');
 PERFORM pg_temp.ok(e.paid_through=now()+interval '7 days' AND (r->>'reviewAt')::timestamptz=e.paid_through,'access review date is exactly what the operator chose');
 r:=public.autospy_operator_pilot_start(op,t,store,'INFINITI',90,'Ongoing complimentary demo, renewed');
 PERFORM pg_temp.ok((SELECT paid_through=now()+interval '90 days' AND status='active' AND source='operator_pilot' AND billing_ref IS NULL FROM public.autospy_entitlements WHERE id=e.id),'complimentary access renews to a new explicit review date, still without billing');
 PERFORM pg_temp.ok(public.autospy_operator_pilot_end(op,t,store,'INFINITI','Owner ended the pilot')='ended','pilot end reports ended');
 PERFORM pg_temp.ok((SELECT status FROM public.autospy_entitlements WHERE id=e.id)='revoked','ending a pilot revokes access at once');
 PERFORM pg_temp.ok(public.autospy_operator_pilot_end(op,t,store,'INFINITI','again')='already_ended','ending twice is harmless');
 r:=public.autospy_operator_pilot_start(op,t,store,'INFINITI',3,'Second explicit pilot window');
 PERFORM pg_temp.ok((SELECT paid_through=now()+interval '3 days' AND status='active' FROM public.autospy_entitlements WHERE id=e.id),'revoked access returns only by an explicit new grant');
 INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source,billing_ref)
 VALUES (t,paid,'INFINITI','autospy','active',now()+interval '20 days','billing','sub_x');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_operator_pilot_start(%L,%L,%L,''INFINITI'',7,''pilot over paid'')',op,t,paid),'billing_entitlement_exists'),'a paid subscription is never replaced by a pilot');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_operator_pilot_end(%L,%L,%L,''INFINITI'',''end paid'')',op,t,paid),'pilot_not_found'),'pilot end cannot revoke a paid subscription');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.autospy_entitlements WHERE tenant_id=t AND rooftop_id NOT IN (store,paid))=0,'no other store of the tenant inherits access');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_operator_release_stop(%L,''global'',true,''turn on'')',op),'global_release_is_owner_only'),'the stop control cannot turn the global release on');
 PERFORM pg_temp.ok(public.autospy_operator_release_stop(op,'tenant:'||t::text,false,'Emergency stop for Harte')='stopped','tenant stop reports stopped');
 PERFORM pg_temp.ok((SELECT NOT enabled FROM public.autospy_release_controls WHERE scope='tenant:'||t::text),'tenant emergency stop recorded');
 PERFORM pg_temp.ok(public.autospy_operator_release_stop(op,'tenant:'||t::text,true,'Stop cleared')='cleared','a tenant stop can be cleared');
 PERFORM pg_temp.ok(public.autospy_operator_release_stop(op,'global',false,'Global emergency stop')='stopped','global stop reports stopped');
 PERFORM pg_temp.ok((SELECT NOT enabled FROM public.autospy_release_controls WHERE scope='global'),'global emergency stop recorded');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.autospy_audit)-audits=7
  AND (SELECT count(*) FROM public.autospy_audit WHERE actor_id=op AND actor_kind='operator')=7,'every pilot and stop change is audited once');
 PERFORM pg_temp.ok(NOT has_function_privilege('authenticated','public.autospy_operator_pilot_start(uuid,uuid,text,text,integer,text)','EXECUTE')
  AND NOT has_function_privilege('anon','public.autospy_operator_release_stop(uuid,text,boolean,text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.autospy_competitor_reserve(integer,uuid,text,text,text,numeric,bigint,jsonb)','EXECUTE')
  AND has_function_privilege('service_role','public.autospy_operator_pilot_end(uuid,uuid,text,text,text)','EXECUTE'),'service role only');
END $$;
ROLLBACK;
