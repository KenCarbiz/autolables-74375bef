-- Server authority reads (20261211100100): ambiguity and fail-closed rows that the
-- Node integration test cannot reach without breaking a real constraint.
\set ON_ERROR_STOP 1
\ir ../marketpass_media_integration/02_helpers.sql
BEGIN;
DO $$
DECLARE w record; rooftop uuid; b record; n integer; g uuid;
BEGIN
 SELECT * INTO w FROM alx_test.world();
 SELECT autofilm_rooftop_id INTO rooftop FROM public.mp_autofilm_rooftop_stores WHERE store_id=w.store;
 SELECT * INTO b FROM public.mp_media_billing_authority(w.tenant::text,rooftop,'autolabels');
 PERFORM pg_temp.ok(b.authority='autocurb-billing-v1' AND b.current AND b.status='active' AND b.product_ids @> ARRAY['autolabels'] AND b.grant_expires_ms>0,'fixture: one active billing row');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_billing_authority(w.tenant::text,rooftop,'autofilm')),'only the autolabels app is an authority pin');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_billing_authority(upper(w.tenant::text),rooftop,'autolabels'))
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_billing_authority(w.tenant::text,gen_random_uuid(),'autolabels'))
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_billing_authority(NULL,rooftop,'autolabels')),'a malformed tenant, unknown rooftop or null returns no row');
 UPDATE public.app_entitlements SET status='trial' WHERE tenant_id=w.tenant AND app_slug='autolabels';
 SELECT * INTO b FROM public.mp_media_billing_authority(w.tenant::text,rooftop,'autolabels');
 PERFORM pg_temp.ok(b.status='trial' AND NOT b.current AND NOT (b.product_ids @> ARRAY['autolabels']),'a trial is reported as trial, never active');
 UPDATE public.app_entitlements SET status='active' WHERE tenant_id=w.tenant AND app_slug='autolabels';
 ALTER TABLE public.app_entitlements DROP CONSTRAINT app_entitlements_tenant_id_app_slug_key;
 INSERT INTO public.app_entitlements(tenant_id,app_slug,status) VALUES(w.tenant,'autolabels','active');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_billing_authority(w.tenant::text,rooftop,'autolabels')),'duplicate entitlement rows return no billing row');
 DELETE FROM public.app_entitlements WHERE tenant_id=w.tenant AND app_slug='autolabels';
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_billing_authority(w.tenant::text,rooftop,'autolabels')),'a missing entitlement returns no billing row');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_billing_mapping(w.tenant,w.store,w.stay,'marketpass','wide-16x9',gen_random_uuid())),'a mapping read for a version that is not the head returns no row');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_request_grant_current(gen_random_uuid(),'autolabels-server','autolabels-private-marketpass-media','ci-a',w.tenant,w.store,w.stay,'marketpass','wide-16x9',w.version,'1')),'an unknown grant returns no row');
 PERFORM pg_temp.ok(public.mp_issue_media_request_grant('ci-a',w.tenant,w.store,w.stay,'wide-16x9',gen_random_uuid(),clock_timestamp()+interval '1 minute') IS NULL
  AND public.mp_issue_media_request_grant('ci-a',w.tenant,w.store,w.stay,'wide-16x9',w.version,clock_timestamp()+interval '2 days') IS NULL,'grants are issued only for the current head and for at most a day');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_delivery_evidence(w.tenant,w.store,w.stay,'customer-room','wide-16x9',w.version)),'evidence is MarketPASS only');
 g:=public.mp_issue_media_request_grant('ci-a',w.tenant,w.store,w.stay,'wide-16x9',w.version,clock_timestamp()+interval '5 minutes');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_media_request_grant_current(g,'autolabels-server','autolabels-private-marketpass-media','ci-a',w.tenant,w.store,w.stay,'marketpass','wide-16x9',w.version,'1'))=1,'the grant reads current for its own claims');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_request_grant_current(g,'autolabels-server','autolabels-private-marketpass-media','ci-b',w.tenant,w.store,w.stay,'marketpass','wide-16x9',w.version,'1'))
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_request_grant_current(g,'autolabels-server','autolabels-private-marketpass-media','ci-a',w.tenant,w.store,w.stay,'marketpass','wide-16x9',w.version,'2'))
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_request_grant_current(g,'autolabels-server','other-audience','ci-a',w.tenant,w.store,w.stay,'marketpass','wide-16x9',w.version,'1')),
  'another environment, access revision or audience reads no grant');
 PERFORM pg_temp.ok(public.mp_revoke_media_request_grant(g,1)=2,'the grant is revoked at its expected revision');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_request_grant_current(g,'autolabels-server','autolabels-private-marketpass-media','ci-a',w.tenant,w.store,w.stay,'marketpass','wide-16x9',w.version,'1'))
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_request_grant_current(g,'autolabels-server','autolabels-private-marketpass-media','ci-a',w.tenant,w.store,w.stay,'marketpass','wide-16x9',w.version,'2')),'a revoked grant reads nothing');
 PERFORM pg_temp.ok(public.mp_revoke_media_request_grant(g,2) IS NULL,'a revoked grant stays revoked');
END $$;
ROLLBACK;
