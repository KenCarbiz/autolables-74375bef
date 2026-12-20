-- Actual-role contract tests. All fixture records and helpers roll back.
\set ON_ERROR_STOP on
DO $guard$
BEGIN
  IF current_database() <> 'autospy_studio_onboarding_test' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Studio onboarding tests require disposable autospy_studio_onboarding_test as postgres';
  END IF;
END $guard$;
BEGIN;
CREATE SCHEMA studio_onboarding_test;
GRANT USAGE ON SCHEMA studio_onboarding_test TO anon, authenticated, service_role;
CREATE FUNCTION studio_onboarding_test.assert_true(ok boolean, label text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $assert$
BEGIN
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %', label; END IF;
  RAISE NOTICE 'passed: %', label;
END $assert$;
CREATE FUNCTION studio_onboarding_test.assert_denied(statement text, label text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $assert$
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'passed: %', label;
    RETURN;
  END;
  RAISE EXCEPTION 'FAILED (operation was allowed): %', label;
END $assert$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA studio_onboarding_test TO anon, authenticated, service_role;

INSERT INTO public.autospy_studio_snapshots(id, fingerprint, body)
VALUES
 ('contract-snapshot-1', 'synthetic-contract-1', '{"schema":"autospy-studio/1","id":"contract-snapshot-1","sample":true,"dealer":{"id":"source-chevrolet","name":"Contract Chevrolet","oem":"CHEVROLET"},"competitors":[{"id":"source-rival-b"},{"id":"source-rival-a"}],"tenantId":"untrusted-snapshot-tenant"}'),
 ('contract-snapshot-2', 'synthetic-contract-2', '{"schema":"autospy-studio/1","id":"contract-snapshot-2","sample":false,"dealer":{"id":"source-infiniti","name":"Contract INFINITI","oem":"INFINITI"},"competitors":[{"id":"source-infiniti-rival"}]}');
INSERT INTO public.autospy_studio_links(id, snapshot_id, demo_id, token_hash, created_at, expires_at, revoked_at)
VALUES
 ('a9020000-0000-4000-8000-000000000001','contract-snapshot-1','contract-demo-1',repeat('a',64),clock_timestamp(),clock_timestamp()+interval '1 day',NULL),
 ('a9020000-0000-4000-8000-000000000002','contract-snapshot-2','contract-demo-2',repeat('b',64),clock_timestamp(),clock_timestamp()+interval '1 day',NULL),
 ('a9020000-0000-4000-8000-000000000003','contract-snapshot-1','contract-expired',repeat('c',64),clock_timestamp()-interval '2 days',clock_timestamp()-interval '1 day',NULL),
 ('a9020000-0000-4000-8000-000000000004','contract-snapshot-1','contract-revoked',repeat('d',64),clock_timestamp(),clock_timestamp()+interval '1 day',clock_timestamp()),
 ('a9020000-0000-4000-8000-000000000006','contract-snapshot-1','contract-quota',repeat('f',64),clock_timestamp(),clock_timestamp()+interval '1 day',NULL);

-- Malformed stored snapshots are separate immutable fixtures.
DO $fixtures$
DECLARE n integer; s jsonb;
BEGIN
  FOR n IN 1..9 LOOP
    s := jsonb_build_object('schema','autospy-studio/1','id','contract-invalid-'||n,'sample',true,
      'dealer',jsonb_build_object('id','invalid-dealer','name','Invalid Chevrolet','oem','CHEVROLET'),
      'competitors',jsonb_build_array(jsonb_build_object('id','rival')));
    s := CASE n
      WHEN 1 THEN jsonb_set(s,'{dealer,id}','123'::jsonb)
      WHEN 2 THEN jsonb_set(s,'{dealer,name}','123'::jsonb)
      WHEN 3 THEN jsonb_set(s,'{dealer,oem}','123'::jsonb)
      WHEN 4 THEN jsonb_set(s,'{sample}','"true"'::jsonb)
      WHEN 5 THEN jsonb_set(s,'{id}','"wrong-snapshot"'::jsonb)
      WHEN 6 THEN jsonb_set(s,'{schema}','"different-schema"'::jsonb)
      WHEN 7 THEN jsonb_set(s,'{competitors}','{}'::jsonb)
      WHEN 8 THEN jsonb_set(s,'{competitors}','[{"id":123}]'::jsonb)
      ELSE jsonb_set(s,'{competitors}',(SELECT jsonb_agg(jsonb_build_object('id','rival-'||g)) FROM generate_series(1,11) g))
    END;
    INSERT INTO public.autospy_studio_snapshots(id,fingerprint,body)
      VALUES('contract-invalid-'||n,'synthetic-invalid-'||n,s);
    INSERT INTO public.autospy_studio_links(snapshot_id,demo_id,token_hash,created_at,expires_at)
      VALUES('contract-invalid-'||n,'contract-invalid',md5('invalid-'||n)||md5('invalid-'||n),
        clock_timestamp(),clock_timestamp()+interval '1 day');
  END LOOP;
END $fixtures$;

SET ROLE service_role;
SELECT studio_onboarding_test.assert_true(current_user='service_role','contract calls run as the actual server role');
SELECT studio_onboarding_test.assert_true(
  NOT has_table_privilege(current_user,'public.autospy_studio_onboarding_requests_candidate','SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
  'server role has no direct contact-table privileges despite BYPASSRLS');
SELECT studio_onboarding_test.assert_denied(
  'SELECT contact_email FROM public.autospy_studio_onboarding_requests_candidate LIMIT 1','server role cannot read contact table');
SELECT studio_onboarding_test.assert_denied(
  'DELETE FROM public.autospy_studio_onboarding_requests_candidate','server role cannot delete contact records');
SELECT studio_onboarding_test.assert_denied(
  'SELECT public.autospy_studio_onboarding_purge_candidate()','server role cannot call owner-only purge');
DO $server$
DECLARE first_result jsonb; replay_result jsonb; r jsonb; n integer;
BEGIN
  first_result := public.autospy_studio_onboarding_request_candidate(
    repeat('a',64),'a9040000-0000-4000-8000-000000000001','Alex Dealer','alex@example.com','General Manager',true);
  PERFORM studio_onboarding_test.assert_true(first_result->>'state'='verification_pending'
    AND first_result->>'replayed'='false' AND (first_result->>'requestId')::uuid IS NOT NULL
    AND (SELECT count(*)=3 FROM jsonb_object_keys(first_result)),
    'server RPC creates only the narrow pending-verification receipt');
  replay_result := public.autospy_studio_onboarding_request_candidate(
    repeat('a',64),'a9040000-0000-4000-8000-000000000001','Alex Dealer','alex@example.com','General Manager',true);
  PERFORM studio_onboarding_test.assert_true(replay_result->>'requestId'=first_result->>'requestId'
    AND replay_result->>'replayed'='true','identical command replays the same receipt');
  r := public.autospy_studio_onboarding_request_candidate(
    repeat('a',64),'a9040000-0000-4000-8000-000000000001','Changed Name','alex@example.com','General Manager',true);
  PERFORM studio_onboarding_test.assert_true(r='{"error":"command_conflict"}'::jsonb,'changed contact conflicts with the original command');
  r := public.autospy_studio_onboarding_request_candidate(
    repeat('b',64),'a9040000-0000-4000-8000-000000000001','Alex Dealer','alex@example.com','General Manager',true);
  PERFORM studio_onboarding_test.assert_true(r='{"error":"command_conflict"}'::jsonb,'same command cannot cross private links');
  r := public.autospy_studio_onboarding_request_candidate(
    repeat('b',64),'a9040000-0000-4000-8000-000000000002','Morgan Dealer','morgan@example.com','Owner',true);
  PERFORM studio_onboarding_test.assert_true(r->>'replayed'='false','second demo accepts its own distinct command');
  PERFORM studio_onboarding_test.assert_true(public.autospy_studio_onboarding_request_candidate(
    repeat('c',64),'a9040000-0000-4000-8000-000000000003','Alex Dealer','alex@example.com','Manager',true) IS NULL,'expired link cannot insert');
  PERFORM studio_onboarding_test.assert_true(public.autospy_studio_onboarding_request_candidate(
    repeat('d',64),'a9040000-0000-4000-8000-000000000004','Alex Dealer','alex@example.com','Manager',true) IS NULL,'revoked link cannot insert');
  PERFORM studio_onboarding_test.assert_true(public.autospy_studio_onboarding_request_candidate(
    repeat('e',64),'a9040000-0000-4000-8000-000000000005','Alex Dealer','alex@example.com','Manager',true) IS NULL,'unknown link cannot insert');
  PERFORM studio_onboarding_test.assert_true(public.autospy_studio_onboarding_request_candidate(
    repeat('a',64),'a9040000-0000-4000-8000-000000000006','Alex Dealer','alex@example.com','Manager',false) IS NULL,'false consent cannot insert');
  PERFORM studio_onboarding_test.assert_true(public.autospy_studio_onboarding_request_candidate(
    repeat('a',64),'a9040000-0000-4000-8000-000000000007','Alex Dealer','alex@example.com','Manager',NULL) IS NULL,'missing consent cannot insert');
  PERFORM studio_onboarding_test.assert_true(public.autospy_studio_onboarding_request_candidate(
    repeat('a',64),'a9040000-0000-4000-8000-000000000008',E'Alex\nInjected','alex@example.com','Manager',true) IS NULL,'contact control characters cannot insert');
  PERFORM studio_onboarding_test.assert_true(public.autospy_studio_onboarding_request_candidate(
    repeat('a',64),'a9040000-0000-4000-8000-000000000009','Alex Dealer','ALEX@example.com','Manager',true) IS NULL,'SQL requires canonical normalized email');
  FOR n IN 1..9 LOOP
    r := public.autospy_studio_onboarding_request_candidate(md5('invalid-'||n)||md5('invalid-'||n),
      ('a9060000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Alex Dealer','alex@example.com','Manager',true);
    PERFORM studio_onboarding_test.assert_true(r IS NULL,'malformed snapshot is denied: case '||n);
  END LOOP;
  FOR n IN 1..20 LOOP
    r := public.autospy_studio_onboarding_request_candidate(repeat('f',64),
      ('a9050000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Quota Dealer','quota@example.com','Manager',true);
    PERFORM studio_onboarding_test.assert_true(r->>'replayed'='false','quota admits request '||n);
  END LOOP;
  r := public.autospy_studio_onboarding_request_candidate(repeat('f',64),
    'a9050000-0000-4000-8000-000000000021','Quota Dealer','quota@example.com','Manager',true);
  PERFORM studio_onboarding_test.assert_true(r='{"error":"request_limit"}'::jsonb,'twenty-first retained request is refused');
  r := public.autospy_studio_onboarding_request_candidate(repeat('f',64),
    'a9050000-0000-4000-8000-000000000001','Quota Dealer','quota@example.com','Manager',true);
  PERFORM studio_onboarding_test.assert_true(r->>'replayed'='true','existing command still replays at the quota');
END $server$;
RESET ROLE;

SELECT studio_onboarding_test.assert_true((SELECT count(*)=22 FROM public.autospy_studio_onboarding_requests_candidate),
  'all refused and replayed requests leave the row count unchanged');
SELECT studio_onboarding_test.assert_true((SELECT prospect_dealer_id='source-chevrolet'
  AND dealer_name='Contract Chevrolet' AND oem='CHEVROLET' AND sample
  AND competitor_ids='["source-rival-b","source-rival-a"]'::jsonb
  AND snapshot_id='contract-snapshot-1' AND demo_id='contract-demo-1'
  AND NOT (canonical_request ? 'tenantId') AND NOT (canonical_request ? 'token')
  AND state='verification_pending'
  AND retain_until-created_at=interval '30 days'
  FROM public.autospy_studio_onboarding_requests_candidate
  WHERE command_id='a9040000-0000-4000-8000-000000000001'),
  'request preserves source dealer, competitors, provenance and sample status without conferring tenancy');
SELECT studio_onboarding_test.assert_true(to_regclass('public.tenants') IS NULL
  AND to_regclass('public.autospy_entitlements') IS NULL,
  'intake succeeds without creating or depending on tenants and paid entitlements');

SET ROLE service_role;
DO $queue$
DECLARE rows jsonb;
BEGIN
  rows := public.autospy_studio_onboarding_list_candidate('a9010000-0000-4000-8000-000000000001',NULL);
  PERFORM studio_onboarding_test.assert_true(jsonb_array_length(rows)=22,'verified platform admin can read the global queue');
  PERFORM studio_onboarding_test.assert_true(NOT EXISTS(SELECT 1 FROM jsonb_array_elements(rows) r
    WHERE (SELECT count(*) FROM jsonb_object_keys(r))<>8
      OR NOT (r ?& ARRAY['requestId','submittedAt','dealerName','contactName','email','role','sample','state'])),
    'administrator queue is the exact minimized eight-field projection');
  PERFORM studio_onboarding_test.assert_true(jsonb_array_length(
    public.autospy_studio_onboarding_list_candidate('a9010000-0000-4000-8000-000000000001','contract-demo-1'))=1,
    'per-demo queue excludes other demonstrations');
  PERFORM studio_onboarding_test.assert_true(public.autospy_studio_onboarding_list_candidate(
    'a9010000-0000-4000-8000-000000000001','contract-empty')='[]'::jsonb,'empty queue is a valid empty result');
  PERFORM studio_onboarding_test.assert_true(public.autospy_studio_onboarding_list_candidate(
    'a9010000-0000-4000-8000-000000000002',NULL) IS NULL,'non-administrator actor cannot read contact queue');
  PERFORM studio_onboarding_test.assert_true(public.autospy_studio_onboarding_list_candidate(NULL,NULL) IS NULL,
    'missing actor cannot read contact queue');
  PERFORM studio_onboarding_test.assert_true(public.autospy_studio_onboarding_list_candidate(
    'a9010000-0000-4000-8000-000000000001','') IS NULL,'empty demo identifier is refused');
END $queue$;
RESET ROLE;

SET ROLE anon;
SELECT studio_onboarding_test.assert_denied(
  'SELECT public.autospy_studio_onboarding_request_candidate(repeat(''a'',64),gen_random_uuid(),''A'',''a@example.com'',''Manager'',true)',
  'anonymous SQL role cannot bypass the public edge request boundary');
SELECT studio_onboarding_test.assert_denied(
  'SELECT public.autospy_studio_onboarding_list_candidate(''a9010000-0000-4000-8000-000000000001'',NULL)',
  'anonymous SQL role cannot impersonate an administrator');
SELECT studio_onboarding_test.assert_denied(
  'SELECT contact_email FROM public.autospy_studio_onboarding_requests_candidate','anonymous SQL role cannot read PII');
SELECT studio_onboarding_test.assert_denied(
  'SELECT public.autospy_studio_onboarding_purge_candidate()','anonymous SQL role cannot purge PII');
RESET ROLE;
SET ROLE authenticated;
SELECT studio_onboarding_test.assert_denied(
  'SELECT public.autospy_studio_onboarding_request_candidate(repeat(''a'',64),gen_random_uuid(),''A'',''a@example.com'',''Manager'',true)',
  'authenticated browser SQL role cannot invoke server intake RPC');
SELECT studio_onboarding_test.assert_denied(
  'SELECT public.autospy_studio_onboarding_list_candidate(''a9010000-0000-4000-8000-000000000001'',NULL)',
  'authenticated browser SQL role cannot assert an administrator actor');
SELECT studio_onboarding_test.assert_denied(
  'SELECT contact_email FROM public.autospy_studio_onboarding_requests_candidate','authenticated browser SQL role cannot read PII');
SELECT studio_onboarding_test.assert_denied(
  'SELECT public.autospy_studio_onboarding_purge_candidate()','authenticated browser SQL role cannot purge PII');
RESET ROLE;

UPDATE public.autospy_studio_onboarding_requests_candidate
  SET retain_until=clock_timestamp()-interval '1 second'
  WHERE command_id='a9040000-0000-4000-8000-000000000001';
SET ROLE service_role;
SELECT studio_onboarding_test.assert_true(public.autospy_studio_onboarding_list_candidate(
  'a9010000-0000-4000-8000-000000000001','contract-demo-1')='[]'::jsonb,'retention deadline hides contact data before purge');
SELECT studio_onboarding_test.assert_true(public.autospy_studio_onboarding_request_candidate(
  repeat('a',64),'a9040000-0000-4000-8000-000000000001','Alex Dealer','alex@example.com','General Manager',true)
  ='{"error":"command_conflict"}'::jsonb,'expired receipt cannot be revived by command replay');
RESET ROLE;
SELECT studio_onboarding_test.assert_true(public.autospy_studio_onboarding_purge_candidate()=1,
  'database owner can purge the expired request');
SELECT studio_onboarding_test.assert_true((SELECT count(*)=21 FROM public.autospy_studio_onboarding_requests_candidate),
  'purge preserves all current requests');

-- Large synthetic retention backlog proves the bounded batch contract.
INSERT INTO public.autospy_studio_onboarding_requests_candidate
  (command_id,link_id,snapshot_id,demo_id,prospect_dealer_id,dealer_name,oem,competitor_ids,sample,
    contact_name,contact_email,contact_role,consent,canonical_request,created_at,retain_until)
SELECT gen_random_uuid(),'a9020000-0000-4000-8000-000000000001','contract-snapshot-1','contract-retention',
  'source-chevrolet','Contract Chevrolet','CHEVROLET','[]'::jsonb,true,
  'Retention Fixture','retention@example.com','Manager',true,'{}'::jsonb,
  clock_timestamp()-interval '31 days',clock_timestamp()-interval '1 day'
FROM generate_series(1,1001);
SELECT studio_onboarding_test.assert_true(public.autospy_studio_onboarding_purge_candidate()=1000,
  'owner purge caps a retention batch at 1000');
SELECT studio_onboarding_test.assert_true(public.autospy_studio_onboarding_purge_candidate()=1,
  'second purge drains the remaining expired request');
SELECT studio_onboarding_test.assert_true(public.autospy_studio_onboarding_purge_candidate()=0,
  'purge is idempotent once expired requests are drained');
SELECT studio_onboarding_test.assert_true((SELECT count(*)=21 FROM public.autospy_studio_onboarding_requests_candidate),
  'batch purge never removes unexpired contacts');

ROLLBACK;
\echo Studio onboarding actual-role contract assertions completed.
