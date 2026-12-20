-- Run after fixture_setup.sql in disposable autospy_test. Every behavior
-- mutation rolls back so the committed scene remains usable by the TS adapter.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database()<>'autospy_test' OR current_user<>'postgres' THEN
  RAISE EXCEPTION 'morning contract requires disposable autospy_test as postgres';
 END IF;
END $$;
CREATE FUNCTION pg_temp.mr_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; RAISE NOTICE 'passed: %',label; END $$;
CREATE FUNCTION pg_temp.mr_failure(statement text,expected text,label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE failed boolean:=false; BEGIN
 BEGIN EXECUTE statement; EXCEPTION WHEN OTHERS THEN
  IF position(expected IN SQLERRM)=0 THEN RAISE EXCEPTION 'wrong failure for %: %',label,SQLERRM; END IF;
  failed:=true;
 END;
 PERFORM pg_temp.mr_assert(failed,label);
END $$;
CREATE TEMP TABLE mr_original AS SELECT r.* FROM public.autospy_morning_reports_v2_candidate r
 WHERE watchlist_id='e8100000-0000-4000-8000-000000000041';
CREATE TEMP TABLE mr_legacy AS SELECT (SELECT count(*) FROM public.autospy_reports) AS reports,
 (SELECT count(*) FROM public.autospy_outbox) AS outbox;
CREATE FUNCTION pg_temp.mr_read(p_user uuid DEFAULT 'e8100000-0000-4000-8000-000000000032',p_report uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT public.autospy_morning_report_read_candidate(p_user,'e8100000-0000-4000-8000-000000000001',
  'e8100000-0000-4000-8000-000000000011','CHEVROLET','morning-v2-synthetic-contract','morning-v2-synthetic-decoder',
  coalesce(p_report,(SELECT report_id FROM pg_temp.mr_original)))
$$;
CREATE FUNCTION pg_temp.mr_list(p_user uuid DEFAULT 'e8100000-0000-4000-8000-000000000032')
RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT public.autospy_morning_report_list_candidate(p_user,'e8100000-0000-4000-8000-000000000001',
  'e8100000-0000-4000-8000-000000000011','CHEVROLET','morning-v2-synthetic-contract','morning-v2-synthetic-decoder')
$$;
CREATE FUNCTION pg_temp.mr_notify(p_user uuid DEFAULT 'e8100000-0000-4000-8000-000000000033')
RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT public.autospy_morning_notification_list_candidate(p_user,'e8100000-0000-4000-8000-000000000001',
  'e8100000-0000-4000-8000-000000000011','CHEVROLET','morning-v2-synthetic-contract','morning-v2-synthetic-decoder')
$$;
CREATE FUNCTION pg_temp.mr_publish() RETURNS jsonb LANGUAGE sql VOLATILE AS $$
 SELECT public.autospy_morning_report_publish_candidate('e8100000-0000-4000-8000-000000000041',
 'morning-v2-synthetic-contract','morning-v2-synthetic-decoder')
$$;
CREATE FUNCTION pg_temp.mr_policy(p_command integer,p_expected bigint,p_patch jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p public.autospy_morning_policies_v2_candidate%ROWTYPE; BEGIN
 SELECT * INTO p FROM public.autospy_morning_policies_v2_candidate
 WHERE watchlist_id='e8100000-0000-4000-8000-000000000041' AND revision=1;
 RETURN public.autospy_morning_policy_configure_candidate(p.watchlist_id,
  coalesce((p_patch->>'enabled')::boolean,p.enabled),coalesce(p_patch->>'contract',p.contract_ref),
  coalesce(p_patch->>'decoder',p.decoder_revision),p.publisher_user_id,p.recipient_user_ids,
  coalesce(p_patch->>'timezone',p.timezone),coalesce(p_patch->>'time',to_char(date '2000-01-01'+p.delivery_local_time,'HH24:MI')),
  CASE WHEN p_patch?'weekdays' THEN ARRAY(SELECT value::integer FROM jsonb_array_elements_text(p_patch->'weekdays')) ELSE p.weekdays END,
  coalesce((p_patch->>'validUntil')::timestamptz,p.valid_until),p_expected,
  ('e8120000-0000-4000-8000-'||lpad(p_command::text,12,'0'))::uuid,'Synthetic morning policy command');
END $$;
CREATE FUNCTION pg_temp.mr_revoke(p_user uuid,p_revision bigint,p_command integer) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.autospy_management_grant_revoke_candidate('e8100000-0000-4000-8000-000000000001',
 'e8100000-0000-4000-8000-000000000011',p_user,'read_management',p_revision,
 ('e8130000-0000-4000-8000-'||lpad(p_command::text,12,'0'))::uuid,'Synthetic morning grant revocation')
$$;
CREATE FUNCTION pg_temp.mr_grant(p_member uuid,p_revision bigint,p_command integer) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.autospy_management_grant_provision_candidate('e8100000-0000-4000-8000-000000000001',
 'e8100000-0000-4000-8000-000000000011','CHEVROLET',p_member,'read_management',statement_timestamp()+interval '1 day',p_revision,
 ('e8140000-0000-4000-8000-'||lpad(p_command::text,12,'0'))::uuid,'Synthetic morning explicit regrant')
$$;

BEGIN;
SET LOCAL TimeZone='UTC';
SELECT set_config('request.jwt.claims','{"sub":"e8100000-0000-4000-8000-000000000031"}',true);
SELECT pg_temp.mr_assert((SELECT count(*)=1 FROM mr_original),'setup has one immutable publication');
CREATE TEMP TABLE mr_packet AS SELECT pg_temp.mr_read() AS value;
SELECT pg_temp.mr_assert((SELECT value->>'state'='ready' AND jsonb_array_length(value#>'{packet,own}')=4
 AND jsonb_array_length(value#>'{packet,selectedDealers}')=5 AND jsonb_array_length(value#>'{packet,competitors}')=1
 FROM mr_packet),'full inventory materializes despite zero change events and partial competitor coverage');
SELECT pg_temp.mr_assert((SELECT count(*)=0 FROM public.autospy_change_events WHERE dealer_id LIKE 'morning-v2-dealer-%'),
 'fixture has no price-change event prerequisite');
SELECT pg_temp.mr_assert((SELECT count(*)=1 FROM jsonb_array_elements((SELECT value#>'{packet,own}' FROM mr_packet)) x
 WHERE x->>'priceObservedAt' IS NULL),'unadmitted own VIN remains in full inventory');
SELECT pg_temp.mr_assert((SELECT r.source_fingerprint=public.autospy_morning_source_fingerprint_candidate(p.value->'packet')
 AND r.report_as_of<=r.published_at AND r.expires_at<=((p.value#>>'{packet,licenseExpiresAt}')::timestamptz)
 FROM mr_original r CROSS JOIN mr_packet p),'publication records original source identity and bounded expiry');
SELECT pg_temp.mr_assert((SELECT public.autospy_morning_source_fingerprint_candidate(value->'packet')=
 public.autospy_morning_source_fingerprint_candidate(jsonb_set(value->'packet','{asOf}','"2000-01-01T00:00:00Z"'))
 FROM mr_packet),'canonical source excludes only changing asOf');
SELECT pg_temp.mr_assert((SELECT public.autospy_morning_source_fingerprint_candidate(value->'packet')<>
 public.autospy_morning_source_fingerprint_candidate((value->'packet')||'{"extraSourceField":true}') FROM mr_packet),
 'all other packet fields remain fingerprinted');
CREATE TEMP TABLE mr_replay AS SELECT pg_temp.mr_publish() AS value;
SELECT pg_temp.mr_assert((SELECT value->>'state'='replayed' AND (value->>'reportId')::uuid=r.report_id
 AND (value->>'expiresAt')::timestamptz=r.expires_at AND (value->>'publishedAt')::timestamptz=r.published_at
 AND value->>'notificationsHeld'='1' FROM mr_replay CROSS JOIN mr_original r),'same source and local day replay exact immutable receipt');
SELECT pg_temp.mr_assert((SELECT count(*)=1 FROM public.autospy_morning_notification_intents_v2_candidate i
 JOIN mr_original r USING(report_id)),'replay creates no duplicate notification authority');
SELECT pg_temp.mr_assert(jsonb_array_length(pg_temp.mr_notify()->'intents')=1
 AND jsonb_array_length(pg_temp.mr_notify('e8100000-0000-4000-8000-000000000032')->'intents')=0,
 'recipient preference is distinct from portal read authority');
SELECT pg_temp.mr_assert(pg_temp.mr_read('e8100000-0000-4000-8000-000000000034') IS NULL
 AND pg_temp.mr_notify('e8100000-0000-4000-8000-000000000034') IS NULL,
 'configured recipient without explicit grant gets neither access nor intent');
SELECT pg_temp.mr_assert((SELECT bool_and(i.state='held' AND i.channel='in_app'
 AND i.recipient_membership_generation=g.membership_generation AND i.recipient_grant_command_id=g.lifecycle_command_id
 AND i.recipient_grant_revision=g.lifecycle_revision) FROM public.autospy_morning_notification_intents_v2_candidate i
 JOIN mr_original r USING(report_id) JOIN public.autospy_accountability_grants g ON g.tenant_id=r.tenant_id
 AND g.store_id=r.store_id AND g.user_id=i.recipient_user_id AND g.action='read_management'),
 'held intent binds actual membership generation and explicit grant receipt');
CREATE TEMP TABLE mr_catalog AS SELECT pg_temp.mr_list() AS value;
SELECT pg_temp.mr_assert((SELECT value->>'state'='ready' AND jsonb_array_length(value->'reports')=1
 AND value#>>'{reports,0,status}'='ready' FROM mr_catalog),'catalog lists current metadata');
SELECT pg_temp.mr_assert(public.autospy_morning_report_list_lease_candidate(
 'e8100000-0000-4000-8000-000000000032','e8100000-0000-4000-8000-000000000001',
 'e8100000-0000-4000-8000-000000000011','CHEVROLET','morning-v2-synthetic-contract','morning-v2-synthetic-decoder',
 (SELECT value->>'catalogFingerprint' FROM mr_catalog)) IS NOT NULL,'catalog lease rechecks exact fresh catalog');
SELECT pg_temp.mr_assert((public.autospy_morning_report_lease_candidate(
 'e8100000-0000-4000-8000-000000000032','e8100000-0000-4000-8000-000000000001',
 'e8100000-0000-4000-8000-000000000011','CHEVROLET','morning-v2-synthetic-contract','morning-v2-synthetic-decoder',
 (SELECT report_id FROM mr_original),(SELECT source_fingerprint FROM mr_original))->>'validUntil')::timestamptz
 <=statement_timestamp()+interval '15 seconds','report lease never exceeds fifteen seconds');
SET LOCAL TimeZone='Pacific/Honolulu';
SELECT pg_temp.mr_assert(pg_temp.mr_read() IS NOT NULL AND pg_temp.mr_list()->>'catalogFingerprint'=
 (SELECT value->>'catalogFingerprint' FROM mr_catalog),'source and catalog canonicalization ignore connection timezone');
SET LOCAL TimeZone='UTC';

-- Exact server configuration and physical-scope arguments are mandatory.
SELECT pg_temp.mr_assert(public.autospy_morning_report_publish_candidate('e8100000-0000-4000-8000-000000000041',
 'wrong-contract','morning-v2-synthetic-decoder') IS NULL AND
 public.autospy_morning_report_publish_candidate('e8100000-0000-4000-8000-000000000041',
 'morning-v2-synthetic-contract','wrong-decoder') IS NULL,'wrong certified config cannot publish');
SELECT pg_temp.mr_assert(public.autospy_morning_report_read_candidate('e8100000-0000-4000-8000-000000000032',
 'e8100000-0000-4000-8000-000000000001','e8100000-0000-4000-8000-000000000012','CHEVROLET',
 'morning-v2-synthetic-contract','morning-v2-synthetic-decoder',(SELECT report_id FROM mr_original)) IS NULL,
 'sibling physical rooftop cannot read the report');
SELECT pg_temp.mr_assert(public.autospy_morning_report_read_candidate('e8100000-0000-4000-8000-000000000032',
 'e8100000-0000-4000-8000-000000000002','e8100000-0000-4000-8000-000000000013','CHEVROLET',
 'morning-v2-synthetic-contract','morning-v2-synthetic-decoder',(SELECT report_id FROM mr_original)) IS NULL,
 'foreign tenant cannot read metadata or packet');
SELECT pg_temp.mr_assert(public.autospy_morning_report_list_candidate('e8100000-0000-4000-8000-000000000032',
 'e8100000-0000-4000-8000-000000000001','e8100000-0000-4000-8000-000000000011','CHEVROLET',
 'morning-v2-synthetic-contract','wrong-decoder') IS NULL,'list also binds certified decoder');

SAVEPOINT auth_cases;
SELECT pg_temp.mr_revoke('e8100000-0000-4000-8000-000000000032',1,1);
SELECT pg_temp.mr_assert(pg_temp.mr_read() IS NULL AND pg_temp.mr_list() IS NULL,'reader revocation removes both payload and metadata access');
SELECT pg_temp.mr_grant('e8100000-0000-4000-8000-000000000022',2,1);
SELECT pg_temp.mr_assert(pg_temp.mr_read() IS NOT NULL,'new explicit reader grant authorizes the current report');
UPDATE public.tenant_members SET role='salesperson' WHERE id='e8100000-0000-4000-8000-000000000022';
UPDATE public.tenant_members SET role='general_manager' WHERE id='e8100000-0000-4000-8000-000000000022';
SELECT pg_temp.mr_assert(pg_temp.mr_read() IS NULL,'restored role does not revive the previous explicit grant');
ROLLBACK TO auth_cases;
SELECT pg_temp.mr_revoke('e8100000-0000-4000-8000-000000000033',1,2);
SELECT pg_temp.mr_assert(pg_temp.mr_notify() IS NULL,'recipient revocation removes notification visibility');
SELECT pg_temp.mr_grant('e8100000-0000-4000-8000-000000000023',2,2);
SELECT pg_temp.mr_assert(pg_temp.mr_read('e8100000-0000-4000-8000-000000000033') IS NOT NULL
 AND jsonb_array_length(pg_temp.mr_notify()->'intents')=0,'regrant permits portal read but never revives the old held intent');
SELECT pg_temp.mr_publish();
SELECT pg_temp.mr_assert(jsonb_array_length(pg_temp.mr_notify()->'intents')=0,'report replay cannot silently rewrite notification authority');
ROLLBACK TO auth_cases;
SELECT pg_temp.mr_revoke('e8100000-0000-4000-8000-000000000031',1,3);
SELECT pg_temp.mr_assert(pg_temp.mr_read() IS NULL AND pg_temp.mr_list()#>>'{reports,0,status}'='unavailable',
 'publisher revocation removes materialization while preserving authorized historical metadata');
ROLLBACK TO auth_cases;
UPDATE public.autospy_entitlements SET paid_through=statement_timestamp()-interval '1 second'
 WHERE tenant_id='e8100000-0000-4000-8000-000000000001' AND rooftop_id='e8100000-0000-4000-8000-000000000011';
SELECT pg_temp.mr_assert(pg_temp.mr_read() IS NULL AND pg_temp.mr_list() IS NULL,'paid-period expiry removes all scoped access');
ROLLBACK TO auth_cases;

SAVEPOINT source_cases;
UPDATE public.vehicle_listings SET price=51000 WHERE id='e8100000-0000-4000-8000-000000000051';
SELECT pg_temp.mr_assert(pg_temp.mr_read() IS NULL AND pg_temp.mr_list()#>>'{reports,0,status}'='unavailable',
 'changed mutable own price cannot reuse a published source fingerprint');
SELECT pg_temp.mr_assert(public.autospy_morning_report_list_lease_candidate(
 'e8100000-0000-4000-8000-000000000032','e8100000-0000-4000-8000-000000000001',
 'e8100000-0000-4000-8000-000000000011','CHEVROLET','morning-v2-synthetic-contract','morning-v2-synthetic-decoder',
 (SELECT value->>'catalogFingerprint' FROM mr_catalog)) IS NULL,'stale catalog lease rejects source change');
CREATE TEMP TABLE mr_new_source AS SELECT pg_temp.mr_publish() AS value;
SELECT pg_temp.mr_assert((SELECT value->>'state'='published' AND (value->>'reportId')::uuid<>o.report_id
 FROM mr_new_source CROSS JOIN mr_original o),'new source on same local day publishes a distinct full inventory report');
SELECT pg_temp.mr_assert((SELECT jsonb_array_length(pg_temp.mr_read(p_report=>(value->>'reportId')::uuid)#>'{packet,own}')=4
 FROM mr_new_source),'new unranked price does not remove the own VIN from the report');
ROLLBACK TO source_cases;
UPDATE public.autospy_watchlist_members SET state='paused' WHERE watchlist_id='e8100000-0000-4000-8000-000000000041'
 AND dealer_id='morning-v2-dealer-1';
SELECT pg_temp.mr_assert(pg_temp.mr_read() IS NULL,'member pause invalidates source without requiring version increment');
ROLLBACK TO source_cases;
UPDATE public.autospy_v2_license SET retention_seconds=86399 WHERE provider='marketcheck';
SELECT pg_temp.mr_assert(pg_temp.mr_read() IS NULL,'complete current license terms are part of report source identity');
ROLLBACK TO source_cases;
UPDATE public.autospy_v2_factory_cache SET version='changed-build/2' WHERE vin='1GCZZZZ00TF810001'
 AND decoder_revision='morning-v2-synthetic-decoder';
SELECT pg_temp.mr_assert(pg_temp.mr_read() IS NULL,'factory provenance changes invalidate the old report');
ROLLBACK TO source_cases;
DELETE FROM public.autospy_v2_run_observations WHERE run_key='v2:morning-v2-dealer-1:'||(now() AT TIME ZONE 'UTC')::date;
SELECT pg_temp.mr_assert(pg_temp.mr_read() IS NULL,'incomplete current manifest cannot be replaced by historical inventory');
ROLLBACK TO source_cases;
UPDATE public.autospy_release_controls SET enabled=false WHERE scope='global';
SELECT pg_temp.mr_assert(pg_temp.mr_read() IS NULL AND pg_temp.mr_list() IS NULL,'release kill switch closes report access');
ROLLBACK TO source_cases;

SAVEPOINT policy_cases;
SELECT pg_temp.mr_policy(1,1,'{"enabled":false}');
SELECT pg_temp.mr_assert(pg_temp.mr_read() IS NULL AND pg_temp.mr_list()#>>'{reports,0,status}'='superseded',
 'new disabled policy supersedes prior materialization but retains historical metadata');
SELECT pg_temp.mr_assert(pg_temp.mr_publish() IS NULL,'disabled policy cannot publish');
SELECT pg_temp.mr_policy(2,2);
SELECT pg_temp.mr_assert(pg_temp.mr_read() IS NULL,'reenabling via a new policy cannot revive an old policy revision');
SELECT pg_temp.mr_policy(1,1,'{"enabled":false}');
SELECT pg_temp.mr_assert((SELECT max(revision)=3 FROM public.autospy_morning_policies_v2_candidate
 WHERE watchlist_id='e8100000-0000-4000-8000-000000000041'),'old command replay records acknowledgement only');
SELECT pg_temp.mr_failure('SELECT pg_temp.mr_policy(3,1)','revision is stale','stale policy revision cannot overwrite current plan');
SELECT pg_temp.mr_failure('SELECT pg_temp.mr_policy(1,1)','command id conflicts','changed command replay is rejected');
SELECT pg_temp.mr_failure('SELECT pg_temp.mr_policy(4,3,''{"timezone":"Bad/Zone"}'')','invalid morning policy','unknown timezone rejected');
SELECT pg_temp.mr_failure('SELECT pg_temp.mr_policy(4,3,''{"time":"25:00"}'')','invalid morning policy','invalid delivery wall time rejected');
SELECT pg_temp.mr_failure('SELECT pg_temp.mr_policy(4,3,''{"weekdays":[1,1]}'')','duplicate morning policy','duplicate weekdays rejected');
SELECT pg_temp.mr_failure('SELECT pg_temp.mr_policy(4,3,''{"validUntil":"infinity"}'')','invalid morning policy','unbounded policy validity rejected');
SELECT pg_temp.mr_failure('UPDATE public.autospy_morning_policies_v2_candidate SET reason=''rewritten''','append-only','policy actor/reason/history are immutable');
SELECT pg_temp.mr_failure('DELETE FROM public.autospy_morning_reports_v2_candidate','append-only','report metadata survives deletion attempts');
SELECT pg_temp.mr_failure('UPDATE public.autospy_morning_notification_intents_v2_candidate SET state=''held''','append-only','held intent receipt cannot be rewritten');
SELECT pg_temp.mr_failure('TRUNCATE public.autospy_morning_notification_intents_v2_candidate','append-only','held intent history cannot be truncated');
ROLLBACK TO policy_cases;

-- Explicit local-time behavior at both daylight-saving boundaries. A gap is
-- held unavailable; the fold chooses the later standard-time occurrence.
SELECT pg_temp.mr_assert(public.autospy_morning_due_candidate('2026-03-08','America/New_York','02:30') IS NULL,
 'DST spring gap is not silently shifted');
SELECT pg_temp.mr_assert(public.autospy_morning_due_candidate('2026-11-01','America/New_York','01:30')='2026-11-01 06:30:00+00'::timestamptz,
 'DST fold chooses the documented later occurrence');
SELECT pg_temp.mr_assert(public.autospy_morning_due_candidate('2026-03-08','America/New_York','07:00')='2026-03-08 11:00:00+00'::timestamptz
 AND public.autospy_morning_due_candidate('2026-11-01','America/New_York','07:00')='2026-11-01 12:00:00+00'::timestamptz,
 'local morning time follows daylight-saving offset');
SELECT pg_temp.mr_assert(public.autospy_morning_intent_condition_candidate('2026-12-14',ARRAY[1],
 '2026-12-14 12:00:00+00','2026-12-14 13:00:00+00','2026-12-14 12:01:00+00')='late',
 'late notification condition does not imply sending or suppress portal access');
SELECT pg_temp.mr_assert(public.autospy_morning_intent_condition_candidate('2026-12-14',ARRAY[1],
 '2026-12-14 12:00:00+00','2026-12-14 11:59:00+00','2026-12-14 11:00:00+00')='expires_before_due',
 'expiry before local due time remains held without extension');
SELECT pg_temp.mr_assert(public.autospy_morning_intent_condition_candidate('2026-12-14',ARRAY[2],
 '2026-12-14 12:00:00+00','2026-12-14 13:00:00+00','2026-12-14 11:00:00+00')='weekday_excluded',
 'weekday preference controls intent eligibility only');

SAVEPOINT clock_case;
-- Long enough to establish a real report, then wait on the stored deadline.
UPDATE public.autospy_own_price_admission_candidate SET expires_at=clock_timestamp()+interval '5 seconds'
 WHERE listing_id='e8100000-0000-4000-8000-000000000051';
CREATE TEMP TABLE mr_short AS SELECT pg_temp.mr_publish() AS value;
SELECT pg_temp.mr_assert((SELECT value->>'state'='published' AND (value->>'expiresAt')::timestamptz=a.expires_at
 FROM mr_short CROSS JOIN public.autospy_own_price_admission_candidate a
 WHERE a.listing_id='e8100000-0000-4000-8000-000000000051'),'report cannot outlive shortest admitted positive evidence');
SELECT pg_sleep(greatest(0,extract(epoch FROM (SELECT (value->>'expiresAt')::timestamptz FROM mr_short)-clock_timestamp()))+0.05);
SELECT pg_temp.mr_assert((SELECT pg_temp.mr_read(p_report=>(value->>'reportId')::uuid) IS NULL FROM mr_short),
 'actual expiry denies materialization rather than refreshing the report');
SELECT pg_temp.mr_assert(EXISTS(SELECT 1 FROM jsonb_array_elements(pg_temp.mr_list()->'reports') r
 WHERE r->>'reportId'=(SELECT value->>'reportId' FROM mr_short) AND r->>'status'='expired'),
 'expired metadata remains visible to current scope authority');
ROLLBACK TO clock_case;

-- No raw licensed data is made durable by this feature, and all external
-- application roles remain denied despite permissive foundation defaults.
SELECT pg_temp.mr_assert(NOT EXISTS(SELECT 1 FROM pg_attribute a
 WHERE a.attrelid IN ('public.autospy_morning_reports_v2_candidate'::regclass,
 'public.autospy_morning_notification_intents_v2_candidate'::regclass)
 AND a.attnum>0 AND NOT a.attisdropped AND a.atttypid IN ('json'::regtype,'jsonb'::regtype)),
 'durable report and intent tables have no evidence payload column');
SELECT pg_temp.mr_assert((SELECT reports=(SELECT count(*) FROM public.autospy_reports)
 AND outbox=(SELECT count(*) FROM public.autospy_outbox) FROM mr_legacy),'no legacy report or transport outbox writes');
SELECT pg_temp.mr_assert(NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 CROSS JOIN (VALUES('anon'),('authenticated'),('service_role')) roles(name)
 WHERE n.nspname='public' AND p.proname LIKE 'autospy_morning_%'
 AND has_function_privilege(roles.name,p.oid,'EXECUTE')),'all morning RPCs remain owner-only');
SELECT pg_temp.mr_assert(NOT EXISTS(SELECT 1 FROM (VALUES('public.autospy_morning_policies_v2_candidate'),
 ('public.autospy_morning_reports_v2_candidate'),('public.autospy_morning_notification_intents_v2_candidate')) t(name)
 CROSS JOIN (VALUES('anon'),('authenticated'),('service_role')) roles(name)
 WHERE has_table_privilege(roles.name,t.name,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'no browser/service table privilege exists');
SELECT pg_temp.mr_assert((SELECT pg_get_expr(adbin,adrelid)='false' FROM pg_attrdef d JOIN pg_attribute a
 ON a.attrelid=d.adrelid AND a.attnum=d.adnum WHERE d.adrelid='public.autospy_morning_policies_v2_candidate'::regclass
 AND a.attname='enabled'),'policy table defaults off');
ROLLBACK;
SELECT pg_temp.mr_assert(pg_temp.mr_read() IS NOT NULL AND jsonb_array_length(pg_temp.mr_notify()->'intents')=1,
 'all contract mutations rolled back; committed adapter scene remains current');
