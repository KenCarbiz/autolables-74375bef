-- Per-destination activation (proposed 20261215230000). Scratch only; rolls back.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.ok(p boolean,p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p IS TRUE THEN RAISE NOTICE 'ok %',p_name; ELSE RAISE EXCEPTION 'FAILED %',p_name; END IF; END $$;
CREATE FUNCTION pg_temp.raises(p_sql text,p_state text,p_text text DEFAULT '') RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RAISE NOTICE 'expected % but the statement succeeded: %',p_state,left(p_sql,160); RETURN false;
EXCEPTION WHEN others THEN
 IF NOT (SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%') THEN RAISE NOTICE 'expected % %, got % %',p_state,p_text,SQLSTATE,SQLERRM; END IF;
 RETURN SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%'; END $$;
CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claims',json_build_object('sub',p_user)::text,true) $$;
CREATE FUNCTION pg_temp.job_sql(p_dest text,p_key text) RETURNS text LANGUAGE sql AS $f$
 SELECT format($q$INSERT INTO public.mp_generation_jobs(id,authorization_id,idempotency_key,identity_sha,spec,oem,period_start,provider,model,price_revision,estimate_cents,reserved_cents,state)
  VALUES (gen_random_uuid(),'72000000-0000-4000-8000-000000000001',%L,repeat('e1',32),
  jsonb_build_object('oem','infiniti','destination',%L,'backgroundVersion','angled','compositionCode','RI-03','deviceProfile','inventory-oem-classic-3x2',
   'width',1920,'height',1280,'configurationSha',repeat('a1',32),'manifestRevision','2026-12-11-r2'),
  'infiniti',date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date,'test-provider','test-model','p1',40,40,'queued')$q$,p_key,p_dest) $f$;
CREATE FUNCTION pg_temp.forge(p_dest text,p_status text,a text,b text) RETURNS text LANGUAGE sql AS $f$
 SELECT CASE WHEN p_status='pending'
  THEN format('INSERT INTO public.mp_generation_destination_activations(destination,active,reason,requested_by) VALUES (%L,true,%L,%L)',p_dest,'forged',a)
  ELSE format('INSERT INTO public.mp_generation_destination_activations(destination,active,reason,requested_by,status,decided_by) VALUES (%L,true,%L,%L,%L,%L)',p_dest,'forged',a,p_status,b) END $f$;
DO $$
DECLARE a text:='77000000-0000-4000-8000-00000000000a'; b text:='77000000-0000-4000-8000-00000000000b'; dealer text:='77000000-0000-4000-8000-00000000000d'; id bigint; pid bigint; r jsonb; rc integer; uj integer;
 dk text:='mpg:72000000-0000-4000-8000-0000000000a1';
BEGIN
 INSERT INTO public.mp_test_global_admins(id) VALUES (a::uuid),(b::uuid) ON CONFLICT DO NOTHING;
 PERFORM pg_temp.ok(public.mp_generation_destination_active('inventory') AND NOT public.mp_generation_destination_active('marketpass') AND NOT public.mp_generation_destination_active('customer-room'),
  'the scratch fixture activates Inventory only; MarketPASS and Customer Room stay inactive');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.job_sql('marketpass','dest-mp-1'),'55000','not active'),'a MarketPASS job is refused while only Inventory is active');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.job_sql('customer-room','dest-cr-1'),'55000','not active'),'a Customer Room job is refused');
 PERFORM pg_temp.act(dealer);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_request_destination_activation(''inventory'',true,''test'')','42501','not authorized'),'a rooftop user cannot request activation');
 PERFORM pg_temp.act(a);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_request_destination_activation(''customer-room'',true,''test'')','55000','Customer Room cannot'),'Customer Room cannot even be requested');
 id:=public.mp_admin_request_destination_activation('inventory',true,'pilot request');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_decide_destination_activation(%s,''approved'')',id),'42501','different Super Admin'),'the requester cannot approve their own activation');
 PERFORM pg_temp.act(b);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_decide_destination_activation(%s,''approved'')',id),'55000','Inventory is not ready'),'Inventory activation is refused while readiness has blockers');
 r:=public.mp_inventory_generation_readiness();
 PERFORM pg_temp.ok(NOT (r->>'ready')::boolean AND r->'blockers' ? 'no-live-mode-in-this-build' AND r->'blockers' ? 'camera-not-calibrated:ri-sport-turned'
  AND r->'blockers' ? 'oem-catalog-not-pinned:hyundai' AND r->'blockers' ? 'native-profile-not-certified:inventory-oem-signature-4x3'
  AND r->'blockers' ? 'master-plate-not-approved:hyundai:straight-on' AND r->'blockers' ? 'RI-02:composition-not-certified','readiness names every Inventory gate that is not met');
 PERFORM pg_temp.ok(public.mp_admin_decide_destination_activation(id,'rejected')->>'status'='rejected','an activation request can be rejected');
 PERFORM pg_temp.act(a);
 id:=public.mp_admin_request_destination_activation('marketpass',true,'try MarketPASS');
 PERFORM pg_temp.act(b);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_decide_destination_activation(%s,''approved'')',id),'55000','MarketPASS generation cannot'),'MarketPASS cannot be activated in this build');
 PERFORM public.mp_admin_decide_destination_activation(id,'rejected');
 PERFORM pg_temp.ok((SELECT prosrc LIKE '%mp_generation_destination_active%' FROM pg_proc WHERE oid='public.mp_generation_spec_admissible(jsonb)'::regprocedure)
  AND to_regprocedure('public.mp_generation_spec_admissible_core(jsonb)') IS NOT NULL,'admissibility (re-read at lease, dispatch and review) includes the destination');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(jsonb_build_object('destination','marketpass'))='destination-not-active:marketpass'
  AND public.mp_generation_spec_admissible(jsonb_build_object('destination','customer-room'))='destination-not-active:customer-room','inactive destinations are inadmissible before any other check');
 -- queued work exists when the deactivation lands
 UPDATE public.mp_generation_authorizations x SET reserved_cents=x.reserved_cents+40,used_jobs=x.used_jobs+1 WHERE x.id='72000000-0000-4000-8000-000000000001';
 UPDATE public.mp_generation_budget SET reserved_cents=reserved_cents+40 WHERE period_start=date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date;
 PERFORM pg_temp.act(a);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_drain_destination(''inventory'')','55000','stop the destination'),'an active destination cannot be drained');
 EXECUTE pg_temp.job_sql('inventory','dest-inv-queued-1');
 -- a second dispatched job whose request is recorded but whose charge never arrives
 EXECUTE replace(pg_temp.job_sql('inventory','dest-inv-unreconciled-1'),'repeat(''e1'',32)','repeat(''e3'',32)');
 UPDATE public.mp_generation_jobs SET state='dispatched',lease_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '1 hour',dispatch_key='mpg:72000000-0000-4000-8000-0000000000a3'
  WHERE idempotency_key='dest-inv-unreconciled-1';
 SELECT reserved_cents,used_jobs INTO rc,uj FROM public.mp_generation_authorizations x WHERE x.id='72000000-0000-4000-8000-000000000001';
 PERFORM public.mp_generation_record_provider_request(dk,repeat('5a',32),'r1',(SELECT jsonb_build_object('oem','infiniti','configurationSha',repeat('a1',32),'compositionSha',m.composition_sha,'backgroundSha',repeat('b3',32),
  'cameraFingerprint',public.mp_composition_camera_fingerprint('ri-signature-straight'),'deviceProfile','inventory-oem-classic-3x2','width',1920,'height',1280,
  'provider','test-provider','model','test-model','modelRevision','r1','seed',7,'output',jsonb_build_object('format','webp','lossless',true,'width',1920,'height',1280),'maxChargeCents',40)
  FROM public.mp_generation_composition_matrix m WHERE m.composition_code='RI-03' AND m.device_profile='inventory-oem-classic-3x2'));
 PERFORM public.mp_generation_record_provider_request('mpg:72000000-0000-4000-8000-0000000000a3',repeat('5a',32),'r1',(SELECT jsonb_build_object('oem','infiniti','configurationSha',repeat('a1',32),'compositionSha',m.composition_sha,'backgroundSha',repeat('b3',32),
  'cameraFingerprint',public.mp_composition_camera_fingerprint('ri-signature-straight'),'deviceProfile','inventory-oem-classic-3x2','width',1920,'height',1280,
  'provider','test-provider','model','test-model','modelRevision','r1','seed',7,'output',jsonb_build_object('format','webp','lossless',true,'width',1920,'height',1280),'maxChargeCents',40)
  FROM public.mp_generation_composition_matrix m WHERE m.composition_code='RI-03' AND m.device_profile='inventory-oem-classic-3x2'));
 PERFORM pg_temp.act(a);
 id:=public.mp_admin_request_destination_activation('inventory',false,'pause inventory');
 PERFORM pg_temp.act(b);
 r:=public.mp_admin_decide_destination_activation(id,'approved');
 PERFORM pg_temp.ok(r->>'status'='approved','deactivation needs no readiness');
 PERFORM pg_temp.ok((SELECT state='queued' FROM public.mp_generation_jobs WHERE idempotency_key='dest-inv-queued-1'),'the stop itself drains nothing, so it cannot lose a lock wait to a worker');
 r:=public.mp_admin_drain_destination('inventory');
 PERFORM pg_temp.ok((SELECT used_jobs FROM public.mp_generation_authorizations x WHERE x.id='72000000-0000-4000-8000-000000000001')=uj-1,
  'a drained job that was never dispatched returns its job slot to the authorization');
 PERFORM pg_temp.ok((r->>'queuedJobsCancelled')::int=1 AND (SELECT state='cancelled' AND reserved_cents=0 AND last_error LIKE 'destination deactivated%' FROM public.mp_generation_jobs WHERE idempotency_key='dest-inv-queued-1')
  AND (SELECT reserved_cents FROM public.mp_generation_authorizations x WHERE x.id='72000000-0000-4000-8000-000000000001')=rc-40,
  'queued Inventory jobs are cancelled at deactivation and their reservations released');
 PERFORM pg_temp.ok((SELECT state='dispatched' FROM public.mp_generation_jobs WHERE dispatch_key=dk),'an in-flight job is not cancelled: its provider work may already be charged');
 PERFORM pg_temp.ok(pg_temp.raises(format('INSERT INTO public.mp_generation_provider_requests SELECT (jsonb_populate_record(NULL::public.mp_generation_provider_requests,to_jsonb(r)||jsonb_build_object(''dispatch_key'',''mpg:forged-new-dispatch-0001'',''job_id'',%L))).* FROM public.mp_generation_provider_requests r WHERE dispatch_key=%L',
  (SELECT x.id FROM public.mp_generation_jobs x WHERE x.idempotency_key='dest-inv-queued-1'),dk),'55000','not active'),'no first request record (the step before any send) for an inactive destination');
 PERFORM pg_temp.ok(public.mp_generation_claim_provider_charge(dk,'ch_inflight',30)='recorded','the in-flight job still reconciles the charge it already incurred');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible((SELECT spec FROM public.mp_generation_jobs WHERE dispatch_key=dk))='destination-not-active:inventory',
  'its output cannot be approved, and a leased job cannot dispatch, while Inventory is inactive');
 PERFORM pg_temp.ok(NOT public.mp_generation_destination_active('inventory'),'deactivation takes effect immediately');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.job_sql('inventory','dest-inv-2'),'55000','not active'),'once deactivated, Inventory jobs are refused too');
 PERFORM pg_temp.ok(NOT public.mp_generation_destination_active('marketpass'),'deactivating or rejecting never changes another destination');
 PERFORM pg_temp.ok(pg_temp.raises('UPDATE public.mp_generation_destination_activations SET active=true','42501','immutable')
  AND pg_temp.raises('DELETE FROM public.mp_generation_destination_activations','42501','immutable')
  AND pg_temp.raises(pg_temp.forge('inventory','approved',a,b),'42501','starts as a request')
  AND pg_temp.raises(pg_temp.forge('customer-room','pending',a,b),'23514',''),
  'activation records cannot be forged, edited or deleted, and Customer Room cannot appear');
 -- the kill switch: one Super Admin, supersedes a pending activation, leaves charged retries to the claim path
 PERFORM pg_temp.act(a);
 pid:=public.mp_admin_request_destination_activation('inventory',true,'reactivate later');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_request_destination_activation(''inventory'',false,''stop'')','23505',''),'a second request queues behind a pending one');
 r:=public.mp_admin_deactivate_destination('inventory','emergency stop');
 PERFORM pg_temp.ok(r->>'status'='approved' AND (SELECT status='superseded' FROM public.mp_generation_destination_activations x WHERE x.id=pid)
  AND NOT public.mp_generation_destination_active('inventory'),'one Super Admin stops a destination alone and supersedes the pending activation');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_deactivate_destination(''customer-room'',''x'')','22023',''),'the kill switch only names real destinations');
 UPDATE public.mp_generation_jobs SET state='queued',lease_token=NULL,lease_until=NULL WHERE dispatch_key=dk;
 PERFORM public.mp_admin_deactivate_destination('inventory','again');
 PERFORM pg_temp.ok((public.mp_admin_drain_destination('inventory')->>'queuedJobsCancelled')::int=0
  AND (SELECT state='queued' FROM public.mp_generation_jobs WHERE dispatch_key=dk),'a queued retry holding a charge is not drained unsettled');
 -- the charged retry, when the claim path later cancels it, settles its charge exactly once
 SELECT settled_cents INTO rc FROM public.mp_generation_authorizations x WHERE x.id='72000000-0000-4000-8000-000000000001';
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_generation_jobs SET state=''succeeded'',reserved_cents=0,actual_cents=0,result_sha=repeat(''ab'',32) WHERE dispatch_key=%L',dk),'42501','recorded provider charge'),
  'a completion that under-reports the recorded charge is refused');
 UPDATE public.mp_generation_authorizations x SET reserved_cents=x.reserved_cents+(SELECT reserved_cents FROM public.mp_generation_jobs WHERE dispatch_key=dk) WHERE x.id='72000000-0000-4000-8000-000000000001';
 UPDATE public.mp_generation_budget SET reserved_cents=reserved_cents+(SELECT reserved_cents FROM public.mp_generation_jobs WHERE dispatch_key=dk) WHERE period_start=(SELECT period_start FROM public.mp_generation_jobs WHERE dispatch_key=dk);
 PERFORM public.mp_generation_release((SELECT x.id FROM public.mp_generation_jobs x WHERE x.dispatch_key=dk),'cancelled','destination deactivated');
 PERFORM pg_temp.ok((SELECT settled_cents FROM public.mp_generation_authorizations x WHERE x.id='72000000-0000-4000-8000-000000000001')=rc+30
  AND (SELECT cents=30 AND settled_via='release' FROM public.mp_generation_charge_settlements WHERE dispatch_key=dk),
  'a charged job released without completion settles its charge against the authorization');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_generation_charge_settlements WHERE dispatch_key=dk)=1,'the charge is settled once');
 PERFORM pg_temp.ok(pg_temp.raises('INSERT INTO public.mp_generation_destination_activations(destination,active,reason,requested_by) VALUES (''marketpass'',true,''owner path'',''77000000-0000-4000-8000-00000000000a'');'
  ||'UPDATE public.mp_generation_destination_activations SET status=''approved'',decided_by=''77000000-0000-4000-8000-00000000000b'',approval_mode=''two-admin'' WHERE destination=''marketpass'' AND status=''pending''','23514','marketpass_never_active'),
  'not even the table owner can approve MarketPASS active');
 -- a dispatch with a recorded request but no charge cannot complete, and ending it leaves a reconciliation blocker
 PERFORM pg_temp.ok(pg_temp.raises('UPDATE public.mp_generation_jobs SET state=''succeeded'',reserved_cents=0,actual_cents=0,result_sha=repeat(''ac'',32) WHERE idempotency_key=''dest-inv-unreconciled-1''','42501','charge is recorded'),
  'a dispatch with a recorded request completes only after its charge is recorded');
 UPDATE public.mp_generation_authorizations x SET reserved_cents=x.reserved_cents+40 WHERE x.id='72000000-0000-4000-8000-000000000001';
 UPDATE public.mp_generation_budget SET reserved_cents=reserved_cents+40 WHERE period_start=(SELECT period_start FROM public.mp_generation_jobs WHERE idempotency_key='dest-inv-unreconciled-1');
 PERFORM public.mp_generation_release((SELECT x.id FROM public.mp_generation_jobs x WHERE x.idempotency_key='dest-inv-unreconciled-1'),'failed','provider timeout');
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM public.mp_generation_unreconciled_dispatches WHERE dispatch_key='mpg:72000000-0000-4000-8000-0000000000a3' AND ended_state='failed')
  AND public.mp_inventory_generation_readiness()->'blockers' ? 'unreconciled-provider-requests','an ended dispatch with a request and no charge is kept for reconciliation and blocks activation');
 PERFORM pg_temp.ok(pg_temp.raises('DELETE FROM public.mp_generation_unreconciled_dispatches','42501',''),'the reconciliation list is append-only');
 PERFORM pg_temp.ok(NOT (public.mp_inventory_generation_readiness()->'blockers' ? 'admissibility-destination-gate-missing'),'the destination gate is present in admissibility');
 ALTER FUNCTION public.mp_generation_spec_admissible(jsonb) RENAME TO mp_generation_spec_admissible_wrapper_test;
 ALTER FUNCTION public.mp_generation_spec_admissible_core(jsonb) RENAME TO mp_generation_spec_admissible;
 PERFORM pg_temp.ok(public.mp_inventory_generation_readiness()->'blockers' ? 'admissibility-destination-gate-missing','if a later migration drops the destination gate, Inventory cannot be activated');
 ALTER FUNCTION public.mp_generation_spec_admissible(jsonb) RENAME TO mp_generation_spec_admissible_core;
 ALTER FUNCTION public.mp_generation_spec_admissible_wrapper_test(jsonb) RENAME TO mp_generation_spec_admissible;
 PERFORM pg_temp.ok(NOT has_function_privilege('anon','public.mp_generation_drain_destination(text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_generation_drain_destination(text)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.mp_generation_drain_destination(text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_inventory_generation_readiness()','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_generation_destination_active(text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_generation_request_destination_gate()','EXECUTE')
  AND NOT has_function_privilege('service_role','public.mp_dest_activation_guard()','EXECUTE')
  AND NOT has_table_privilege('service_role','public.mp_generation_provider_charges','INSERT')
  AND NOT has_table_privilege('service_role','public.mp_generation_provider_requests','INSERT'),'drain, readiness and trigger functions are not callable by clients');
 PERFORM pg_temp.ok(NOT has_function_privilege('anon','public.mp_admin_request_destination_activation(text,boolean,text)','EXECUTE')
  AND NOT has_table_privilege('authenticated','public.mp_generation_destination_activations','INSERT'),'anonymous and direct table access are refused');
END $$;
ROLLBACK;
