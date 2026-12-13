-- Scratch-only synthetic receipt certification. Requires the AutoSpy scratch
-- foundation, accountability ledger foundation, live inventory bridge, and
-- proposed autospy_own_price_receipt_admission.sql. No capture is performed.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'autospy_test' OR current_user<>'postgres' THEN
  RAISE EXCEPTION 'own_price_receipt_fixture_requires_scratch_database';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.require(ok boolean, message text)
RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',message; END IF;
 RAISE NOTICE 'ok  %',message;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.refuses(statement text, message text)
RETURNS void LANGUAGE plpgsql AS $$ DECLARE failed boolean:=false; BEGIN
 BEGIN EXECUTE statement; EXCEPTION WHEN OTHERS THEN failed:=true; END;
 PERFORM pg_temp.require(failed,message);
END $$;

INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES
 ('10000000-0000-4000-8000-000000000091','a0000000-0000-4000-8000-000000000001','active'),
 ('10000000-0000-4000-8000-000000000092','a0000000-0000-4000-8000-000000000001','active'),
 ('10000000-0000-4000-8000-000000000093','b0000000-0000-4000-8000-000000000002','active');
INSERT INTO public.vehicle_listings(id,tenant_id,owning_store_id,vin,price,condition,status,ymm) VALUES
 ('20000000-0000-4000-8000-000000000091','a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000091','1GCZZZZ00TF990091',50000,'new','active','2026 Chevrolet Silverado 1500'),
 ('20000000-0000-4000-8000-000000000092','a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000091','1GCZZZZ00TF990092',50000,'new','active','2026 Chevrolet Silverado 1500');

CREATE OR REPLACE FUNCTION pg_temp.policy(p_enabled boolean, p_store uuid DEFAULT '10000000-0000-4000-8000-000000000091',p_tenant uuid DEFAULT 'a0000000-0000-4000-8000-000000000001',p_valid_seconds integer DEFAULT 3600)
RETURNS bigint LANGUAGE plpgsql AS $$ DECLARE revision bigint; BEGIN
 INSERT INTO public.autospy_own_price_source_policy_candidate(tenant_id,store_id,enabled,source_origin,extractor_revision,origin_auth_revision,max_age_seconds,valid_until,certification_ref,actor_id,reason)
 VALUES(p_tenant,p_store,p_enabled,'https://synthetic-dealer.example','fixture-extractor/1','fixture-origin-verifier/1',900,
  statement_timestamp()+make_interval(secs=>p_valid_seconds),'fixture-only: synthetic source certification; not a real provider',
  '40000000-0000-4000-8000-000000000091','Scratch-only explicit source policy decision') RETURNING version INTO revision;
 RETURN revision;
END $$;

-- Builds an explicitly synthetic owner-attested envelope. The production
-- code has no helper that turns generic price/feed/browser fields into this.
CREATE OR REPLACE FUNCTION pg_temp.receipt(p_patch jsonb DEFAULT '{}'::jsonb)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE stamp timestamptz; revision bigint; row_data jsonb; receipt_id uuid;
BEGIN
 SELECT coalesce(max(event_at)+interval '1 second',statement_timestamp()-interval '10 minutes') INTO stamp
 FROM public.autospy_own_price_receipt_candidate
 WHERE listing_id=coalesce(p_patch->>'listing_id','20000000-0000-4000-8000-000000000091')::uuid;
 SELECT max(version) INTO revision FROM public.autospy_own_price_source_policy_candidate
 WHERE tenant_id='a0000000-0000-4000-8000-000000000001' AND store_id='10000000-0000-4000-8000-000000000091';
 row_data:=jsonb_build_object(
  'id',gen_random_uuid(),'tenant_id','a0000000-0000-4000-8000-000000000001','store_id','10000000-0000-4000-8000-000000000091',
  'policy_version',revision,'listing_id','20000000-0000-4000-8000-000000000091','vin','1GCZZZZ00TF990091',
  'source_event_id',gen_random_uuid(),'outcome','observed','event_at',stamp,'observed_at',stamp,
  'source_expires_at',stamp+interval '1 hour','source_url','https://synthetic-dealer.example/vin/1GCZZZZ00TF990091',
  'extractor_revision','fixture-extractor/1','origin_auth_revision','fixture-origin-verifier/1',
  'artifact_ref','fixture-only://retained-synthetic-capture','artifact_sha256',repeat('1',64),
  'origin_proof_sha256',repeat('2',64),'identity_proof_sha256',repeat('3',64),'cash_proof_sha256',repeat('4',64),'time_proof_sha256',repeat('5',64),
  'origin_verified',true,'identity_verified',true,'cash_terms_verified',true,'observation_time_verified',true,
  'observed_vin','1GCZZZZ00TF990091','currency','USD','advertised_cents',5000000,'price_basis','advertised_cash',
  'conditional_discount_cents',0,'finance_required',false,'trade_required',false,'membership_required',false,
  'actor_id','40000000-0000-4000-8000-000000000091','reason','Scratch-only certified synthetic receipt verification')||p_patch;
 INSERT INTO public.autospy_own_price_receipt_candidate(id,sequence,tenant_id,store_id,policy_version,listing_id,vin,source_event_id,outcome,event_at,
  source_url,extractor_revision,origin_auth_revision,artifact_ref,artifact_sha256,origin_proof_sha256,identity_proof_sha256,cash_proof_sha256,time_proof_sha256,
  origin_verified,identity_verified,cash_terms_verified,observation_time_verified,observed_vin,currency,advertised_cents,observed_at,source_expires_at,
  price_basis,conditional_discount_cents,finance_required,trade_required,membership_required,actor_id,reason) OVERRIDING SYSTEM VALUE
 SELECT x.id,coalesce(x.sequence,nextval('public.autospy_own_price_receipt_candidate_sequence_seq')),x.tenant_id,x.store_id,x.policy_version,x.listing_id,x.vin,x.source_event_id,x.outcome,x.event_at,
  x.source_url,x.extractor_revision,x.origin_auth_revision,x.artifact_ref,x.artifact_sha256,x.origin_proof_sha256,x.identity_proof_sha256,x.cash_proof_sha256,x.time_proof_sha256,
  x.origin_verified,x.identity_verified,x.cash_terms_verified,x.observation_time_verified,x.observed_vin,x.currency,x.advertised_cents,x.observed_at,x.source_expires_at,
  x.price_basis,x.conditional_discount_cents,x.finance_required,x.trade_required,x.membership_required,x.actor_id,x.reason
 FROM jsonb_populate_record(NULL::public.autospy_own_price_receipt_candidate,row_data) x RETURNING id INTO receipt_id;
 RETURN receipt_id;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.admit(receipt uuid)
RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.autospy_admit_own_price_receipt_candidate(receipt,'40000000-0000-4000-8000-000000000091','Scratch-only review of certified source receipt');
$$;

DO $$
DECLARE first_id uuid; second_id uuid; receipt_id uuid; first_expiry timestamptz; first_observed timestamptz;
 previous_event uuid; patch jsonb; expected text; decision jsonb; revision bigint; high_sequence bigint;
BEGIN
 -- Complete every admission mutation before a separate assertion reads its
 -- result. SQL does not order AND operands; a scalar read in the same SQL
 -- expression can run as an InitPlan before the volatile admission call.
 -- The table default is off, independently of any application rollout flag.
 INSERT INTO public.autospy_own_price_source_policy_candidate(tenant_id,store_id,source_origin,extractor_revision,origin_auth_revision,max_age_seconds,valid_until,certification_ref,actor_id,reason)
 VALUES('a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000091','https://synthetic-dealer.example',
  'fixture-extractor/1','fixture-origin-verifier/1',900,statement_timestamp()+interval '1 hour','fixture-only: initial unactivated source policy',
  '40000000-0000-4000-8000-000000000091','Scratch policy deliberately omits enabled');
 PERFORM pg_temp.require((SELECT NOT enabled AND version=1 FROM public.autospy_own_price_source_policy_candidate
  WHERE store_id='10000000-0000-4000-8000-000000000091'),'source policy defaults off');
 PERFORM pg_temp.refuses('SELECT pg_temp.receipt()','disabled policy cannot record an admitted-source receipt');
 revision:=pg_temp.policy(true);
 PERFORM pg_temp.require(revision=2,'policy publication appends a database-controlled revision');
 PERFORM pg_temp.policy(true,'10000000-0000-4000-8000-000000000092');
 PERFORM pg_temp.policy(true,'10000000-0000-4000-8000-000000000093','b0000000-0000-4000-8000-000000000002');
 PERFORM pg_temp.refuses($q$SELECT pg_temp.receipt('{"store_id":"10000000-0000-4000-8000-000000000092","policy_version":1}')$q$,'sibling physical store cannot attest the listing');
 PERFORM pg_temp.refuses($q$SELECT pg_temp.receipt('{"tenant_id":"b0000000-0000-4000-8000-000000000002","store_id":"10000000-0000-4000-8000-000000000093","policy_version":1}')$q$,'foreign tenant cannot attest the listing');
 PERFORM pg_temp.refuses($q$SELECT pg_temp.receipt('{"vin":"1GCZZZZ00TF990092"}')$q$,'wrong target VIN cannot create a receipt for the listing');
 PERFORM pg_temp.refuses($q$SELECT pg_temp.receipt('{"source_url":"https://synthetic-dealer.example.attacker.example/vin"}')$q$,'lookalike origin does not match the exact certified source');
 PERFORM pg_temp.refuses($q$SELECT pg_temp.receipt('{"extractor_revision":"uncertified"}')$q$,'uncertified extractor revision is refused');
 PERFORM pg_temp.refuses($q$SELECT pg_temp.receipt('{"origin_auth_revision":"uncertified"}')$q$,'uncertified origin verifier is refused');
 PERFORM pg_temp.refuses($q$SELECT pg_temp.receipt('{"policy_version":1}')$q$,'superseded policy cannot receive a new receipt');
 PERFORM pg_temp.refuses($q$SELECT pg_temp.receipt('{"currency":"CAD"}')$q$,'foreign currency is not relabeled as USD');
 PERFORM pg_temp.refuses($q$SELECT pg_temp.receipt('{"observed_at":null}')$q$,'missing observation time cannot pass a nullable SQL check');
 PERFORM pg_temp.refuses('SELECT pg_temp.receipt(jsonb_build_object(''event_at'',statement_timestamp()+interval ''1 second'',''observed_at'',statement_timestamp()+interval ''1 second''))','future source time is refused');
 decision:=pg_temp.admit(gen_random_uuid());
 PERFORM pg_temp.require(decision->>'reason'='trusted_receipt_missing','arbitrary legacy/export receipt UUID is not trusted capture evidence');

 first_id:=pg_temp.receipt(); decision:=pg_temp.admit(first_id);
 PERFORM pg_temp.require((decision->>'admitted')::boolean,'certified exact-scope cash receipt produces an admission');
 SELECT observed_at,expires_at INTO first_observed,first_expiry FROM public.autospy_own_price_admission_candidate
 WHERE listing_id='20000000-0000-4000-8000-000000000091';
 PERFORM pg_temp.require(first_expiry=first_observed+interval '900 seconds','expiry starts at actual observation time, not admission/import time');
 decision:=pg_temp.admit(first_id);
 PERFORM pg_temp.require((decision->>'admitted')::boolean AND (SELECT observed_at=first_observed AND expires_at=first_expiry FROM public.autospy_own_price_admission_candidate
  WHERE listing_id='20000000-0000-4000-8000-000000000091'),'replaying a receipt cannot refresh observation time or expiry');
 SELECT source_event_id INTO previous_event FROM public.autospy_own_price_receipt_candidate WHERE id=first_id;
 PERFORM pg_temp.refuses(format('SELECT pg_temp.receipt(%L::jsonb)',jsonb_build_object('source_event_id',previous_event)),'same source event cannot create a second freshness receipt');
 PERFORM pg_temp.require(EXISTS(SELECT 1 FROM public.autospy_own_price_admission_candidate WHERE listing_id='20000000-0000-4000-8000-000000000091'),'failed duplicate insert does not partially clear the valid admission');
 second_id:=pg_temp.receipt();
 PERFORM pg_temp.require(NOT EXISTS(SELECT 1 FROM public.autospy_own_price_admission_candidate WHERE listing_id='20000000-0000-4000-8000-000000000091'),'new receipt atomically supersedes the old admission');
 PERFORM pg_temp.require((SELECT observed_at=first_observed+interval '1 second' AND advertised_cents=5000000
  FROM public.autospy_own_price_receipt_candidate WHERE id=second_id),'unchanged price fixture carries a genuinely newer source observation');
 decision:=pg_temp.admit(second_id);
 PERFORM pg_temp.require((decision->>'admitted')::boolean AND
  (SELECT observed_at>first_observed AND expires_at>first_expiry AND advertised_cents=5000000 FROM public.autospy_own_price_admission_candidate WHERE listing_id='20000000-0000-4000-8000-000000000091'),
  'unchanged advertised amount refreshes only with a genuinely newer observed receipt');
 decision:=pg_temp.admit(first_id);
 PERFORM pg_temp.require(decision->>'reason'='receipt_superseded','a superseded success cannot be readmitted');
 PERFORM pg_temp.require((SELECT source_receipt='autospy-own-price-receipt/'||second_id::text FROM public.autospy_own_price_admission_candidate
  WHERE listing_id='20000000-0000-4000-8000-000000000091'),'rejecting an old receipt leaves the newer admission intact');
 -- Identity sequences are allocated before the advisory lock. Simulate two
 -- concurrent writers that obtain them in the opposite order from their
 -- source events/lock completion; allocation order must not win freshness.
 SELECT max(sequence)+1000 INTO high_sequence FROM public.autospy_own_price_receipt_candidate;
 first_id:=pg_temp.receipt(jsonb_build_object('sequence',high_sequence));
 second_id:=pg_temp.receipt(jsonb_build_object('sequence',high_sequence-1));
 decision:=pg_temp.admit(second_id);
 PERFORM pg_temp.require((decision->>'admitted')::boolean,'newest source event is admitted despite its lower allocated sequence');
 decision:=pg_temp.admit(first_id);
 PERFORM pg_temp.require(decision->>'reason'='receipt_superseded',
  'source event order wins when concurrent sequence allocation order is inverted');
 PERFORM pg_temp.require((SELECT source_receipt='autospy-own-price-receipt/'||second_id::text FROM public.autospy_own_price_admission_candidate
  WHERE listing_id='20000000-0000-4000-8000-000000000091'),'inverted older sequence cannot restore a stale receipt');
 PERFORM pg_temp.refuses(format('UPDATE public.autospy_own_price_receipt_candidate SET advertised_cents=1 WHERE id=%L',second_id),'captured receipt is immutable');
 PERFORM pg_temp.refuses(format('DELETE FROM public.autospy_own_price_receipt_candidate WHERE id=%L',second_id),'captured receipt cannot be deleted');
 PERFORM pg_temp.refuses('TRUNCATE public.autospy_own_price_admission_history_candidate','decision history cannot be truncated');
 PERFORM pg_temp.refuses('UPDATE public.autospy_own_price_source_policy_candidate SET enabled=false','policy changes must append a revision');

 FOR patch,expected IN SELECT * FROM (VALUES
  ('{"origin_verified":false}'::jsonb,'source_origin_unverified'),
  ('{"origin_proof_sha256":null}'::jsonb,'source_origin_unverified'),
  ('{"identity_verified":false}'::jsonb,'vehicle_identity_unverified'),
  ('{"observed_vin":"1GCZZZZ00TF990092"}'::jsonb,'vehicle_identity_unverified'),
  ('{"observation_time_verified":false}'::jsonb,'observation_time_unverified'),
  ('{"time_proof_sha256":null}'::jsonb,'observation_time_unverified'),
  ('{"price_basis":"unknown"}'::jsonb,'cash_basis_unverified'),
  ('{"price_basis":"conditional"}'::jsonb,'cash_basis_unverified'),
  ('{"cash_terms_verified":false}'::jsonb,'cash_basis_unverified'),
  ('{"cash_proof_sha256":null}'::jsonb,'cash_basis_unverified'),
  ('{"conditional_discount_cents":1000}'::jsonb,'cash_basis_unverified'),
  ('{"finance_required":true}'::jsonb,'cash_basis_unverified'),
  ('{"trade_required":true}'::jsonb,'cash_basis_unverified'),
  ('{"membership_required":null}'::jsonb,'cash_basis_unverified')
 ) AS failures(patch,reason) LOOP
  receipt_id:=pg_temp.receipt(patch);
  decision:=pg_temp.admit(receipt_id);
  PERFORM pg_temp.require(decision->>'reason'=expected,'unverified receipt withheld: '||patch::text);
  PERFORM pg_temp.require(NOT EXISTS(SELECT 1 FROM public.autospy_own_price_admission_candidate WHERE listing_id='20000000-0000-4000-8000-000000000091'),'unverified source cannot fall back to earlier admitted cash');
 END LOOP;

 second_id:=pg_temp.receipt(); PERFORM pg_temp.admit(second_id);
 BEGIN
  PERFORM pg_temp.receipt('{"outcome":"failed","advertised_cents":null,"observed_at":null,"source_expires_at":null,"price_basis":"unknown"}');
  RAISE EXCEPTION 'synthetic_outer_transaction_failure';
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM<>'synthetic_outer_transaction_failure' THEN RAISE; END IF;
 END;
 PERFORM pg_temp.require((SELECT source_receipt='autospy-own-price-receipt/'||second_id::text FROM public.autospy_own_price_admission_candidate
  WHERE listing_id='20000000-0000-4000-8000-000000000091'),'receipt failure and admission invalidation roll back atomically');
 receipt_id:=pg_temp.receipt('{"outcome":"failed","advertised_cents":null,"observed_at":null,"source_expires_at":null,"price_basis":"unknown"}');
 PERFORM pg_temp.require(NOT EXISTS(SELECT 1 FROM public.autospy_own_price_admission_candidate WHERE listing_id='20000000-0000-4000-8000-000000000091'),
  'a source failure removes the last success before any further admission call');
 decision:=pg_temp.admit(receipt_id);
 PERFORM pg_temp.require(decision->>'reason'='source_not_observed','failed source receipt cannot produce an admission');
 decision:=pg_temp.admit(second_id);
 PERFORM pg_temp.require(decision->>'reason'='receipt_superseded','failed source never revives a preceding success');
 PERFORM pg_temp.require(NOT EXISTS(SELECT 1 FROM public.autospy_own_price_admission_candidate WHERE listing_id='20000000-0000-4000-8000-000000000091'),
  'failed source and superseded success attempts leave the admission cleared');

 receipt_id:=pg_temp.receipt(jsonb_build_object('listing_id','20000000-0000-4000-8000-000000000092','vin','1GCZZZZ00TF990092','observed_vin','1GCZZZZ00TF990092',
  'event_at',statement_timestamp()-interval '20 minutes','observed_at',statement_timestamp()-interval '20 minutes','source_expires_at',statement_timestamp()+interval '1 hour'));
 decision:=pg_temp.admit(receipt_id);
 PERFORM pg_temp.require(decision->>'reason'='observation_expired','old observed evidence cannot inherit the current insertion time');
 receipt_id:=pg_temp.receipt();
 UPDATE public.vehicle_listings SET price=49999 WHERE id='20000000-0000-4000-8000-000000000091';
 decision:=pg_temp.admit(receipt_id);
 PERFORM pg_temp.require(decision->>'reason'='listing_price_mismatch','changed listing price cannot inherit the receipt timestamp');
 UPDATE public.vehicle_listings SET price=50000,owning_store_id='10000000-0000-4000-8000-000000000092' WHERE id='20000000-0000-4000-8000-000000000091';
 decision:=pg_temp.admit(receipt_id);
 PERFORM pg_temp.require(decision->>'reason'='listing_scope_unavailable','listing transfer after capture cannot inherit the prior rooftop receipt');
 UPDATE public.vehicle_listings SET owning_store_id='10000000-0000-4000-8000-000000000091',status='sold' WHERE id='20000000-0000-4000-8000-000000000091';
 decision:=pg_temp.admit(receipt_id);
 PERFORM pg_temp.require(decision->>'reason'='listing_scope_unavailable','sold listing cannot receive a current price admission');
 UPDATE public.vehicle_listings SET status='active' WHERE id='20000000-0000-4000-8000-000000000091';
 PERFORM pg_temp.admit(receipt_id);
 PERFORM pg_temp.policy(false);
 PERFORM pg_temp.require(NOT EXISTS(SELECT 1 FROM public.autospy_own_price_admission_candidate WHERE store_id='10000000-0000-4000-8000-000000000091'),
  'policy revocation clears current admissions atomically before another admission call');
 decision:=pg_temp.admit(receipt_id);
 PERFORM pg_temp.require(decision->>'reason'='source_policy_unavailable','revoked source policy cannot produce an admission');
 PERFORM pg_temp.policy(p_enabled=>true,p_valid_seconds=>120);
 decision:=pg_temp.admit(receipt_id);
 PERFORM pg_temp.require(decision->>'reason'='source_policy_unavailable','reenabling a source requires a receipt bound to the new policy version');
 receipt_id:=pg_temp.receipt(); PERFORM pg_temp.admit(receipt_id);
 PERFORM pg_temp.require((SELECT a.expires_at=p.valid_until FROM public.autospy_own_price_admission_candidate a
  JOIN public.autospy_own_price_receipt_candidate r ON a.source_receipt='autospy-own-price-receipt/'||r.id::text
  JOIN public.autospy_own_price_source_policy_candidate p ON p.tenant_id=r.tenant_id AND p.store_id=r.store_id AND p.version=r.policy_version
  WHERE r.id=receipt_id),'admission cannot outlive source certification');
 receipt_id:=pg_temp.receipt(jsonb_build_object('source_expires_at',statement_timestamp()+interval '30 seconds')); PERFORM pg_temp.admit(receipt_id);
 PERFORM pg_temp.require((SELECT a.expires_at=r.source_expires_at FROM public.autospy_own_price_admission_candidate a
  JOIN public.autospy_own_price_receipt_candidate r ON a.source_receipt='autospy-own-price-receipt/'||r.id::text WHERE r.id=receipt_id),
  'admission cannot outlive its source receipt expiry');
 receipt_id:=pg_temp.receipt(jsonb_build_object('source_expires_at',statement_timestamp()-interval '1 second'));
 decision:=pg_temp.admit(receipt_id);
 PERFORM pg_temp.require(decision->>'reason'='observation_expired' AND
  NOT EXISTS(SELECT 1 FROM public.autospy_own_price_admission_candidate WHERE listing_id='20000000-0000-4000-8000-000000000091'),
  'an expired latest receipt clears the prior admission and cannot be refreshed');
 PERFORM pg_temp.require((SELECT count(*)>=4 AND bool_and(h.actor_id IS NOT NULL AND length(h.reason)>=10 AND h.database_actor=current_user)
  FROM public.autospy_own_price_admission_history_candidate h WHERE h.decision='admitted'),'admissions retain asserted operator, authenticated database principal, reason, policy version and receipt identity history');
 PERFORM pg_temp.require(NOT has_function_privilege('authenticated','public.autospy_admit_own_price_receipt_candidate(uuid,uuid,text)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.autospy_admit_own_price_receipt_candidate(uuid,uuid,text)','EXECUTE')
  AND NOT has_function_privilege('anon','public.autospy_admit_own_price_receipt_candidate(uuid,uuid,text)','EXECUTE'),'no browser or service publication grant exists');
 PERFORM pg_temp.require(NOT has_table_privilege('authenticated','public.autospy_own_price_receipt_candidate','INSERT')
  AND NOT has_table_privilege('service_role','public.autospy_own_price_source_policy_candidate','INSERT')
  AND NOT has_table_privilege('authenticated','public.autospy_own_price_admission_history_candidate','UPDATE'),'application roles cannot invent receipts, activate sources or alter history');
END $$;
ROLLBACK;
