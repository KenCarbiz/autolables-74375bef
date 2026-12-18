-- Real PostgreSQL contract tests. The f810 publication, source, grants and
-- delivery control were created through their real candidate APIs. Every
-- mutation below rolls back; the final adapter starts with one unseen item.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database()<>'autospy_test' OR current_user<>'postgres' THEN
  RAISE EXCEPTION 'inbox contract requires disposable autospy_test as postgres';
 END IF;
END $$;
CREATE FUNCTION pg_temp.mi_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; RAISE NOTICE 'passed: %',label; END $$;
CREATE FUNCTION pg_temp.mi_failure(statement text,expected text,label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE failed boolean:=false; BEGIN
 BEGIN EXECUTE statement; EXCEPTION WHEN OTHERS THEN
  IF position(expected IN SQLERRM)=0 THEN RAISE EXCEPTION 'wrong failure for %: %',label,SQLERRM; END IF;
  failed:=true;
 END;
 PERFORM pg_temp.mi_assert(failed,label);
END $$;
CREATE TEMP TABLE mi_original AS SELECT r.* FROM public.autospy_morning_reports_v2_candidate r
 WHERE watchlist_id='f8100000-0000-4000-8000-000000000041';
CREATE TEMP TABLE mi_legacy AS SELECT (SELECT count(*) FROM public.autospy_reports) AS reports,
 (SELECT count(*) FROM public.autospy_outbox) AS outbox;
CREATE FUNCTION pg_temp.mi_list(p_user uuid DEFAULT 'f8100000-0000-4000-8000-000000000033')
RETURNS jsonb LANGUAGE sql VOLATILE AS $$
 SELECT public.autospy_morning_inbox_list_candidate(p_user,'f8100000-0000-4000-8000-000000000001',
  'f8100000-0000-4000-8000-000000000011','CHEVROLET','inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder')
$$;
CREATE TEMP TABLE mi_initial AS SELECT pg_temp.mi_list() AS value;
CREATE FUNCTION pg_temp.mi_lease(p_fingerprint text DEFAULT NULL) RETURNS jsonb LANGUAGE sql VOLATILE AS $$
 SELECT public.autospy_morning_inbox_lease_candidate('f8100000-0000-4000-8000-000000000033',
  'f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000011','CHEVROLET',
  'inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder',
  coalesce(p_fingerprint,(SELECT value->>'catalogFingerprint' FROM pg_temp.mi_initial)))
$$;
CREATE FUNCTION pg_temp.mi_seen(p_command integer,p_report uuid DEFAULT NULL,p_version text DEFAULT NULL,
 p_user uuid DEFAULT 'f8100000-0000-4000-8000-000000000033') RETURNS jsonb LANGUAGE sql VOLATILE AS $$
 SELECT public.autospy_morning_inbox_seen_candidate(p_user,'f8100000-0000-4000-8000-000000000001',
  'f8100000-0000-4000-8000-000000000011','CHEVROLET','inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder',
  coalesce(p_report,(SELECT report_id FROM pg_temp.mi_original)),
  coalesce(p_version,(SELECT value#>>'{items,0,itemVersion}' FROM pg_temp.mi_initial)),
  ('f8150000-0000-4000-8000-'||lpad(p_command::text,12,'0'))::uuid)
$$;
CREATE FUNCTION pg_temp.mi_delivery(p_command integer,p_expected bigint,p_patch jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE d public.autospy_morning_delivery_controls_v2_candidate%ROWTYPE; BEGIN
 SELECT * INTO d FROM public.autospy_morning_delivery_controls_v2_candidate
  WHERE watchlist_id='f8100000-0000-4000-8000-000000000041' AND revision=1;
 RETURN public.autospy_morning_delivery_configure_candidate(d.watchlist_id,
  coalesce((p_patch->>'enabled')::boolean,d.enabled),coalesce((p_patch->>'policyRevision')::bigint,d.policy_revision),
  coalesce((p_patch->>'windowSeconds')::integer,d.window_seconds),
  coalesce((p_patch->>'validUntil')::timestamptz,d.valid_until),p_expected,
  ('f8120000-0000-4000-8000-'||lpad(p_command::text,12,'0'))::uuid,'Synthetic inbox delivery command');
END $$;
CREATE FUNCTION pg_temp.mi_policy(p_command integer,p_expected bigint,p_patch jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE p public.autospy_morning_policies_v2_candidate%ROWTYPE; BEGIN
 SELECT * INTO p FROM public.autospy_morning_policies_v2_candidate
 WHERE watchlist_id='f8100000-0000-4000-8000-000000000041' AND revision=1;
 RETURN public.autospy_morning_policy_configure_candidate(p.watchlist_id,
  coalesce((p_patch->>'enabled')::boolean,p.enabled),p.contract_ref,p.decoder_revision,p.publisher_user_id,
  p.recipient_user_ids,coalesce(p_patch->>'timezone',p.timezone),
  coalesce(p_patch->>'time',to_char(date '2000-01-01'+p.delivery_local_time,'HH24:MI')),
  CASE WHEN p_patch?'weekdays' THEN ARRAY(SELECT value::integer FROM jsonb_array_elements_text(p_patch->'weekdays')) ELSE p.weekdays END,
  coalesce((p_patch->>'validUntil')::timestamptz,p.valid_until),p_expected,
  ('f8160000-0000-4000-8000-'||lpad(p_command::text,12,'0'))::uuid,'Synthetic inbox morning policy command');
END $$;
CREATE FUNCTION pg_temp.mi_publish() RETURNS jsonb LANGUAGE sql VOLATILE AS $$
 SELECT public.autospy_morning_report_publish_candidate('f8100000-0000-4000-8000-000000000041',
 'inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder')
$$;
CREATE FUNCTION pg_temp.mi_revoke(p_user uuid,p_revision bigint,p_command integer) RETURNS jsonb LANGUAGE sql VOLATILE AS $$
 SELECT public.autospy_management_grant_revoke_candidate('f8100000-0000-4000-8000-000000000001',
 'f8100000-0000-4000-8000-000000000011',p_user,'read_management',p_revision,
 ('f8130000-0000-4000-8000-'||lpad(p_command::text,12,'0'))::uuid,'Synthetic inbox grant revocation')
$$;
CREATE FUNCTION pg_temp.mi_grant(p_member uuid,p_revision bigint,p_command integer) RETURNS jsonb LANGUAGE sql VOLATILE AS $$
 SELECT public.autospy_management_grant_provision_candidate('f8100000-0000-4000-8000-000000000001',
 'f8100000-0000-4000-8000-000000000011','CHEVROLET',p_member,'read_management',clock_timestamp()+interval '1 day',p_revision,
 ('f8140000-0000-4000-8000-'||lpad(p_command::text,12,'0'))::uuid,'Synthetic inbox explicit regrant')
$$;

BEGIN;
SET LOCAL TimeZone='UTC';
SELECT set_config('request.jwt.claims','{"sub":"f8100000-0000-4000-8000-000000000031"}',true);
SELECT pg_temp.mi_assert((SELECT count(*)=1 FROM mi_original),'setup uses one real immutable publication');
SELECT pg_temp.mi_assert((SELECT r.published_at>=d.created_at AND d.enabled AND d.window_seconds=3600
 AND r.policy_revision=d.policy_revision AND r.timezone='UTC' AND r.due_at<=r.published_at
 FROM mi_original r JOIN public.autospy_morning_delivery_controls_v2_candidate d USING(watchlist_id)),
 'explicit current control precedes a real already-due publication');
SELECT pg_temp.mi_assert((SELECT i.condition='late' AND i.state='held' FROM mi_original r
 JOIN public.autospy_morning_notification_intents_v2_candidate i USING(report_id)),
 'late within an explicit delivery window is eligible without rewriting the held intent');
SELECT pg_temp.mi_assert((SELECT value->>'state'='ready' AND jsonb_array_length(value->'items')=1
 AND value#>>'{items,0,seenAt}' IS NULL AND (SELECT count(*) FROM jsonb_object_keys(value))=5
 AND (SELECT count(*) FROM jsonb_object_keys(value#>'{items,0}'))=8
 AND value#>>'{items,0,itemVersion}' ~ '^[0-9a-f]{64}$' AND value->>'catalogFingerprint' ~ '^[0-9a-f]{64}$'
 FROM mi_initial),'strict inbox and item envelope contains no raw source/authority metadata');
SELECT pg_temp.mi_assert((SELECT (value#>>'{items,0,expiresAt}')::timestamptz=
 least(r.expires_at,d.valid_until,r.due_at+make_interval(secs=>d.window_seconds))
 AND (value->>'validUntil')::timestamptz<=clock_timestamp()+interval '15 seconds'
 FROM mi_initial CROSS JOIN mi_original r JOIN public.autospy_morning_delivery_controls_v2_candidate d USING(watchlist_id)),
 'notification expiry is the absolute report/control/due-window boundary');
SELECT pg_temp.mi_assert(jsonb_array_length(pg_temp.mi_list('f8100000-0000-4000-8000-000000000032')->'items')=0,
 'authorized nonrecipient receives a valid empty inbox');
SELECT pg_temp.mi_assert(pg_temp.mi_list('f8100000-0000-4000-8000-000000000034') IS NULL,
 'configured recipient without current explicit grant is denied');
SELECT pg_temp.mi_assert(public.autospy_morning_inbox_list_candidate('f8100000-0000-4000-8000-000000000033',
 'f8100000-0000-4000-8000-000000000002','f8100000-0000-4000-8000-000000000011','CHEVROLET',
 'inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder') IS NULL
 AND public.autospy_morning_inbox_list_candidate('f8100000-0000-4000-8000-000000000033',
 'f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000012','CHEVROLET',
 'inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder') IS NULL
 AND public.autospy_morning_inbox_list_candidate('f8100000-0000-4000-8000-000000000033',
 'f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000011','GMC',
 'inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder') IS NULL,
 'tenant, physical store and OEM are exact authority boundaries');
SELECT pg_temp.mi_assert(public.autospy_morning_inbox_list_candidate('f8100000-0000-4000-8000-000000000033',
 'f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000011','CHEVROLET',
 'changed-contract','inbox-v2-synthetic-decoder') IS NULL
 AND public.autospy_morning_inbox_list_candidate('f8100000-0000-4000-8000-000000000033',
 'f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000011','CHEVROLET',
 'inbox-v2-synthetic-contract','changed-decoder') IS NULL,'exact certified source configuration is required');
SELECT pg_sleep(0.02);
SELECT pg_temp.mi_assert((SELECT pg_temp.mi_list()->>'catalogFingerprint'=value->>'catalogFingerprint' FROM mi_initial)
 AND pg_temp.mi_lease() IS NOT NULL,'catalog excludes its moving lease clock');
SELECT pg_temp.mi_assert(pg_temp.mi_lease(repeat('0',64)) IS NULL AND pg_temp.mi_lease('bad') IS NULL,
 'unknown or malformed catalog lease is denied');
SELECT pg_temp.mi_assert(NOT EXISTS(SELECT 1 FROM public.autospy_morning_seen_commands_v2_candidate),
 'reading and leasing never acknowledge a notification');

SAVEPOINT no_control;
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES
 ('f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000012','CHEVROLET','autospy','active',
 clock_timestamp()+interval '1 day','operator_pilot');
INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES
 ('f8110000-0000-4000-8000-000000000041','f8100000-0000-4000-8000-000000000001',
 'f8100000-0000-4000-8000-000000000012','CHEVROLET','active');
SELECT public.autospy_management_grant_provision_candidate('f8100000-0000-4000-8000-000000000001',
 'f8100000-0000-4000-8000-000000000012','CHEVROLET','f8100000-0000-4000-8000-000000000023','read_management',
 clock_timestamp()+interval '1 day',0,'f8110000-0000-4000-8000-000000000099','Synthetic no-control authority check');
SELECT pg_temp.mi_assert(public.autospy_morning_authority_until_candidate('f8100000-0000-4000-8000-000000000033',
 'f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000012','CHEVROLET') IS NOT NULL
 AND public.autospy_morning_inbox_list_candidate('f8100000-0000-4000-8000-000000000033',
 'f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000012','CHEVROLET',
 'inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder') IS NULL,
 'valid employee authority never substitutes for an absent delivery control');
ROLLBACK TO no_control;

SAVEPOINT seen_cases;
CREATE TEMP TABLE mi_first_seen AS SELECT pg_temp.mi_seen(1) AS value;
CREATE TEMP TABLE mi_replay_seen AS SELECT pg_temp.mi_seen(1) AS value;
CREATE TEMP TABLE mi_second_seen AS SELECT pg_temp.mi_seen(2) AS value;
SELECT pg_temp.mi_assert((SELECT a.value->>'state'='seen' AND a.value->>'replayed'='false'
 AND b.value->>'replayed'='true' AND c.value->>'replayed'='false'
 AND a.value->>'seenAt'=b.value->>'seenAt' AND a.value->>'seenAt'=c.value->>'seenAt'
 AND a.value->>'catalogFingerprint'=b.value->>'catalogFingerprint'
 AND a.value->>'catalogFingerprint'=c.value->>'catalogFingerprint'
 FROM mi_first_seen a CROSS JOIN mi_replay_seen b CROSS JOIN mi_second_seen c),
 'same-command replay and a different valid command keep the first seen time');
SELECT pg_temp.mi_assert((SELECT count(*)=2 AND count(DISTINCT seen_at)=1
 FROM public.autospy_morning_seen_commands_v2_candidate),'two explicit actions append two audit receipts; replay appends none');
SELECT pg_temp.mi_assert((SELECT s.recipient_user_id=i.recipient_user_id AND s.recipient_member_id=i.recipient_member_id
 AND s.recipient_membership_generation=i.recipient_membership_generation
 AND s.recipient_grant_command_id=i.recipient_grant_command_id AND s.recipient_grant_revision=i.recipient_grant_revision
 AND s.delivery_command_id=d.command_id AND s.delivery_revision=d.revision AND s.recorded_at>=s.seen_at
 AND s.database_actor='postgres'
 FROM public.autospy_morning_seen_commands_v2_candidate s
 JOIN public.autospy_morning_notification_intents_v2_candidate i USING(report_id,recipient_user_id)
 JOIN public.autospy_morning_delivery_controls_v2_candidate d ON d.watchlist_id=s.watchlist_id AND d.revision=s.delivery_revision
 ORDER BY s.recorded_at LIMIT 1),'audit binds the exact original recipient generation/grant/control and database actor');
SELECT pg_temp.mi_assert((SELECT pg_temp.mi_list()#>>'{items,0,itemVersion}'=value#>>'{items,0,itemVersion}'
 AND pg_temp.mi_list()->>'catalogFingerprint'<>value->>'catalogFingerprint' FROM mi_initial)
 AND pg_temp.mi_lease() IS NULL,'seen state changes the catalog, never the concurrency item version');
SELECT pg_temp.mi_assert(pg_temp.mi_seen(1,p_version=>repeat('0',64)) IS NULL
 AND pg_temp.mi_seen(1,p_user=>'f8100000-0000-4000-8000-000000000032') IS NULL
 AND pg_temp.mi_seen(1,p_report=>'ffffffff-ffff-4fff-8fff-ffffffffffff') IS NULL,
 'changed, foreign and unknown command requests cannot reuse a receipt');
SELECT pg_temp.mi_revoke('f8100000-0000-4000-8000-000000000033',1,1);
SELECT pg_temp.mi_assert(pg_temp.mi_seen(1) IS NULL AND pg_temp.mi_list() IS NULL,
 'a recorded receipt supplies no replay authority after recipient revocation');
SELECT pg_temp.mi_grant('f8100000-0000-4000-8000-000000000023',2,1);
SELECT pg_temp.mi_assert(jsonb_array_length(pg_temp.mi_list()->'items')=0 AND pg_temp.mi_seen(1) IS NULL,
 'explicit regrant does not revive an intent from a previous grant command');
ROLLBACK TO seen_cases;

SAVEPOINT controls;
SELECT pg_temp.mi_delivery(1,1,'{"enabled":false}');
SELECT pg_temp.mi_assert(pg_temp.mi_list() IS NULL AND pg_temp.mi_lease() IS NULL AND pg_temp.mi_seen(1) IS NULL,
 'current delivery stop closes list, lease and seen');
SELECT pg_temp.mi_delivery(2,2);
SELECT pg_temp.mi_assert(jsonb_array_length(pg_temp.mi_list()->'items')=0,
 'reenabling cannot release an existing held backlog');
SELECT pg_temp.mi_assert(pg_temp.mi_publish()->>'state'='replayed' AND jsonb_array_length(pg_temp.mi_list()->'items')=0,
 'replaying publication never refreshes its original publication time');
SELECT pg_temp.mi_assert(pg_temp.mi_delivery(1,1,'{"enabled":false}')->>'replayed'='true'
 AND (SELECT max(revision)=3 FROM public.autospy_morning_delivery_controls_v2_candidate
 WHERE watchlist_id='f8100000-0000-4000-8000-000000000041'),'old control replay acknowledges history without restoring it');
SELECT pg_temp.mi_failure('SELECT pg_temp.mi_delivery(3,1)','revision is stale','stale expected delivery revision rejected');
SELECT pg_temp.mi_failure('SELECT pg_temp.mi_delivery(1,1)','command id conflicts','changed delivery command replay rejected');
UPDATE public.vehicle_listings SET price=51000 WHERE id='f8100000-0000-4000-8000-000000000051';
CREATE TEMP TABLE mi_fresh_publication AS SELECT pg_temp.mi_publish() AS value;
SELECT pg_temp.mi_assert((SELECT value->>'state'='published' AND value->>'reportId'=pg_temp.mi_list()#>>'{items,0,reportId}'
 FROM mi_fresh_publication),'new source publication after explicit reenabling becomes eligible');
SELECT pg_temp.mi_policy(1,1);
SELECT pg_temp.mi_assert(pg_temp.mi_list() IS NULL,'a new morning policy requires a new explicit delivery-control revision');
SELECT pg_temp.mi_failure('SELECT pg_temp.mi_delivery(4,3)','exact current policy','delivery cannot bind an old morning policy');
SELECT pg_temp.mi_delivery(4,3,'{"policyRevision":2}');
SELECT pg_temp.mi_assert(jsonb_array_length(pg_temp.mi_list()->'items')=0,'new control has no implicit publication');
SELECT pg_temp.mi_publish();
SELECT pg_temp.mi_assert(jsonb_array_length(pg_temp.mi_list()->'items')=1,'new policy and control allow only a subsequent publication');
ROLLBACK TO controls;

SAVEPOINT bad_commands;
SELECT pg_temp.mi_failure('SELECT pg_temp.mi_delivery(1,1,''{"windowSeconds":0}'')','invalid morning delivery','zero window rejected');
SELECT pg_temp.mi_failure('SELECT pg_temp.mi_delivery(1,1,''{"windowSeconds":86401}'')','invalid morning delivery','unbounded window rejected');
SELECT pg_temp.mi_failure('SELECT pg_temp.mi_delivery(1,1,''{"validUntil":"infinity"}'')','invalid morning delivery','infinite control expiry rejected');
SELECT pg_temp.mi_failure('SELECT pg_temp.mi_delivery(1,1,''{"validUntil":"2000-01-01T00:00:00Z"}'')','finite future validity','past control expiry rejected');
SELECT pg_temp.mi_failure('SELECT pg_temp.mi_delivery(1,1,''{"policyRevision":100}'')','exact current policy','unknown policy revision rejected');
SELECT set_config('request.jwt.claims','{"sub":"f8100000-0000-4000-8000-000000000033"}',true);
SELECT pg_temp.mi_failure('SELECT pg_temp.mi_delivery(1,1)','unique accepted tenant administrator','ordinary recipient cannot configure delivery');
SELECT set_config('request.jwt.claims','{}',true);
SELECT pg_temp.mi_failure('SELECT pg_temp.mi_delivery(1,1)','unique accepted tenant administrator','missing authenticated management actor denied');
ROLLBACK TO bad_commands;

SAVEPOINT authority;
UPDATE public.tenant_members SET role='salesperson' WHERE id='f8100000-0000-4000-8000-000000000023';
SELECT pg_temp.mi_assert(pg_temp.mi_list() IS NULL AND pg_temp.mi_seen(1) IS NULL,'recipient role change invalidates membership generation');
UPDATE public.tenant_members SET role='sales_manager' WHERE id='f8100000-0000-4000-8000-000000000023';
SELECT pg_temp.mi_assert(pg_temp.mi_list() IS NULL,'restoring role text cannot restore the old grant generation');
ROLLBACK TO authority;
DELETE FROM public.tenant_members WHERE id='f8100000-0000-4000-8000-000000000023';
INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES
 ('f8100000-0000-4000-8000-000000000023','f8100000-0000-4000-8000-000000000001',
 'f8100000-0000-4000-8000-000000000033','sales_manager',now()-interval '1 day');
SELECT pg_temp.mi_assert(pg_temp.mi_list() IS NULL,'delete/rejoin with the same IDs cannot recover notification authority');
ROLLBACK TO authority;
INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES
 ('f8100000-0000-4000-8000-000000000025','f8100000-0000-4000-8000-000000000001',
 'f8100000-0000-4000-8000-000000000033','sales_manager',now()-interval '1 day');
SELECT pg_temp.mi_assert(pg_temp.mi_list() IS NULL,'duplicate membership is denied');
DELETE FROM public.tenant_members WHERE id='f8100000-0000-4000-8000-000000000025';
SELECT pg_temp.mi_assert(pg_temp.mi_list() IS NULL,'removing a duplicate does not revive the previous generation');
ROLLBACK TO authority;
SELECT pg_temp.mi_revoke('f8100000-0000-4000-8000-000000000031',1,1);
SELECT pg_temp.mi_assert(pg_temp.mi_list() IS NULL AND pg_temp.mi_seen(1) IS NULL,'publisher explicit authority remains required');
ROLLBACK TO authority;
UPDATE public.autospy_entitlements SET paid_through=clock_timestamp()-interval '1 second'
 WHERE tenant_id='f8100000-0000-4000-8000-000000000001';
SELECT pg_temp.mi_assert(pg_temp.mi_list() IS NULL AND pg_temp.mi_lease() IS NULL,'paid access expiry closes inbox');
ROLLBACK TO authority;
UPDATE public.autospy_release_controls SET enabled=false WHERE scope='global';
SELECT pg_temp.mi_assert(pg_temp.mi_list() IS NULL AND pg_temp.mi_seen(1) IS NULL,'release kill switch closes inbox');
ROLLBACK TO authority;

SAVEPOINT sources;
UPDATE public.vehicle_listings SET price=51000 WHERE id='f8100000-0000-4000-8000-000000000051';
SELECT pg_temp.mi_assert(jsonb_array_length(pg_temp.mi_list()->'items')=0 AND pg_temp.mi_lease() IS NULL AND pg_temp.mi_seen(1) IS NULL,
 'changed own price hides the original source and denies its lease/acknowledgement');
ROLLBACK TO sources;
UPDATE public.autospy_watchlist_members SET state='paused'
 WHERE watchlist_id='f8100000-0000-4000-8000-000000000041' AND dealer_id='inbox-v2-dealer-1';
SELECT pg_temp.mi_assert(jsonb_array_length(pg_temp.mi_list()->'items')=0 AND pg_temp.mi_lease() IS NULL,
 'member pause invalidates source without a watchlist version increment');
ROLLBACK TO sources;
UPDATE public.autospy_v2_license SET retention_seconds=86399 WHERE provider='marketcheck';
SELECT pg_temp.mi_assert(jsonb_array_length(pg_temp.mi_list()->'items')=0,'full current license terms remain bound');
ROLLBACK TO sources;
UPDATE public.autospy_v2_factory_cache SET version='changed-build/2'
 WHERE vin='1GCZZZZ00TF910001' AND decoder_revision='inbox-v2-synthetic-decoder';
SELECT pg_temp.mi_assert(jsonb_array_length(pg_temp.mi_list()->'items')=0,'factory provenance changes hide old notifications');
ROLLBACK TO sources;
DELETE FROM public.autospy_v2_run_observations WHERE run_key='v2:inbox-v2-dealer-1:'||(now() AT TIME ZONE 'UTC')::date;
SELECT pg_temp.mi_assert(jsonb_array_length(pg_temp.mi_list()->'items')=0,'missing current manifest cannot reuse historical notification evidence');
ROLLBACK TO sources;

SAVEPOINT weekdays;
SELECT pg_temp.mi_policy(1,1,jsonb_build_object('weekdays',jsonb_build_array(extract(isodow FROM clock_timestamp())::integer%7+1)));
SELECT pg_temp.mi_delivery(1,1,'{"policyRevision":2}');
CREATE TEMP TABLE mi_excluded AS SELECT pg_temp.mi_publish() AS value;
SELECT pg_temp.mi_assert((SELECT i.condition='weekday_excluded' FROM mi_excluded e
 JOIN public.autospy_morning_notification_intents_v2_candidate i ON i.report_id=(e.value->>'reportId')::uuid)
 AND jsonb_array_length(pg_temp.mi_list()->'items')=0,'real excluded-weekday publication never enters the inbox');
ROLLBACK TO weekdays;

-- At the last two UTC minutes the source itself expires at midnight. Other
-- runs exercise a real future due time without waiting for a minute boundary.
SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date=
 ((clock_timestamp()+interval '2 minutes') AT TIME ZONE 'UTC')::date AS inbox_future_same_day \gset
\if :inbox_future_same_day
SAVEPOINT future_due;
SELECT pg_temp.mi_policy(1,1,jsonb_build_object('time',to_char(clock_timestamp()+interval '2 minutes','HH24:MI')));
SELECT pg_temp.mi_delivery(1,1,'{"policyRevision":2}');
CREATE TEMP TABLE mi_future AS SELECT pg_temp.mi_publish() AS value;
SELECT pg_temp.mi_assert((SELECT i.condition='scheduled' AND r.due_at>clock_timestamp()
 FROM mi_future f JOIN public.autospy_morning_reports_v2_candidate r ON r.report_id=(f.value->>'reportId')::uuid
 JOIN public.autospy_morning_notification_intents_v2_candidate i USING(report_id))
 AND jsonb_array_length(pg_temp.mi_list()->'items')=0,'real future scheduled notification waits until its due time');
ROLLBACK TO future_due;
SAVEPOINT expires_before_due;
SELECT pg_temp.mi_policy(1,1,jsonb_build_object('time',to_char(clock_timestamp()+interval '2 minutes','HH24:MI'),
 'validUntil',clock_timestamp()+interval '30 seconds'));
SELECT pg_temp.mi_delivery(1,1,'{"policyRevision":2}');
CREATE TEMP TABLE mi_before_due AS SELECT pg_temp.mi_publish() AS value;
SELECT pg_temp.mi_assert((SELECT i.condition='expires_before_due' FROM mi_before_due f
 JOIN public.autospy_morning_notification_intents_v2_candidate i ON i.report_id=(f.value->>'reportId')::uuid)
 AND jsonb_array_length(pg_temp.mi_list()->'items')=0,'real expiry before due remains held and unavailable');
ROLLBACK TO expires_before_due;
\endif
SELECT pg_temp.mi_assert(public.autospy_morning_due_candidate('2026-03-08','America/New_York','02:30') IS NULL
 AND public.autospy_morning_intent_condition_candidate('2026-03-08',ARRAY[7],NULL,
 '2026-03-08T08:00:00Z','2026-03-08T06:00:00Z')='local_time_unavailable',
 'nonexistent local time is explicitly held rather than shifted');

SAVEPOINT window_expiry;
SELECT pg_temp.mi_policy(1,1);
SELECT pg_temp.mi_delivery(1,1,'{"policyRevision":2,"windowSeconds":1}');
CREATE TEMP TABLE mi_window AS SELECT pg_temp.mi_publish() AS value;
SELECT pg_sleep(greatest(0,extract(epoch FROM (SELECT r.due_at+interval '1 second' FROM mi_window f
 JOIN public.autospy_morning_reports_v2_candidate r ON r.report_id=(f.value->>'reportId')::uuid)-clock_timestamp()))+0.05);
SELECT pg_temp.mi_assert(pg_temp.mi_list()->>'state'='ready' AND jsonb_array_length(pg_temp.mi_list()->'items')=0
 AND (SELECT r.expires_at>clock_timestamp() AND d.valid_until>clock_timestamp() FROM mi_window f
 JOIN public.autospy_morning_reports_v2_candidate r ON r.report_id=(f.value->>'reportId')::uuid
 JOIN public.autospy_morning_delivery_controls_v2_candidate d ON d.watchlist_id=r.watchlist_id AND d.revision=2),
 'due-window expiry removes a late item while its report and delivery control remain valid');
ROLLBACK TO window_expiry;

SAVEPOINT expiry;
SELECT pg_temp.mi_policy(1,1);
SELECT pg_temp.mi_delivery(1,1,jsonb_build_object('policyRevision',2,'validUntil',clock_timestamp()+interval '2 seconds'));
CREATE TEMP TABLE mi_short AS SELECT pg_temp.mi_publish() AS value;
CREATE TEMP TABLE mi_short_catalog AS SELECT pg_temp.mi_list() AS value;
SELECT pg_temp.mi_assert((SELECT jsonb_array_length(value->'items')=1
 AND (value->>'validUntil')::timestamptz<clock_timestamp()+interval '3 seconds' FROM mi_short_catalog),
 'short control bounds the actual display lease');
SELECT pg_sleep(greatest(0,extract(epoch FROM (SELECT (value#>>'{items,0,expiresAt}')::timestamptz FROM mi_short_catalog)-clock_timestamp()))+0.05);
SELECT pg_temp.mi_assert(pg_temp.mi_list() IS NULL
 AND pg_temp.mi_lease((SELECT value->>'catalogFingerprint' FROM mi_short_catalog)) IS NULL,
 'actual control expiry closes reads and leases without refreshing availability');
ROLLBACK TO expiry;

SAVEPOINT immutable;
SELECT pg_temp.mi_seen(1);
SELECT pg_temp.mi_failure('UPDATE public.autospy_morning_delivery_controls_v2_candidate SET reason=''rewritten''','append-only','delivery history is immutable');
SELECT pg_temp.mi_failure('DELETE FROM public.autospy_morning_delivery_controls_v2_candidate','append-only','delivery history cannot be deleted');
SELECT pg_temp.mi_failure('TRUNCATE public.autospy_morning_delivery_controls_v2_candidate CASCADE','append-only','delivery history cannot be truncated');
SELECT pg_temp.mi_failure('UPDATE public.autospy_morning_seen_commands_v2_candidate SET seen_at=clock_timestamp()','append-only','first seen time cannot be overwritten');
SELECT pg_temp.mi_failure('DELETE FROM public.autospy_morning_seen_commands_v2_candidate','append-only','acknowledgement receipts cannot be deleted');
SELECT pg_temp.mi_failure('TRUNCATE public.autospy_morning_seen_commands_v2_candidate','append-only','acknowledgement receipts cannot be truncated');
ROLLBACK TO immutable;
SELECT pg_temp.mi_assert((SELECT reports=(SELECT count(*) FROM public.autospy_reports)
 AND outbox=(SELECT count(*) FROM public.autospy_outbox) FROM mi_legacy),'inbox never writes legacy reports or transport outbox');
SELECT pg_temp.mi_assert(NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 CROSS JOIN (SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','sandbox_exec')) roles
 WHERE n.nspname='public' AND (p.proname LIKE 'autospy_morning_inbox_%' OR p.proname LIKE 'autospy_morning_delivery_%')
 AND has_function_privilege(roles.rolname,p.oid,'EXECUTE')),'all inbox/control RPC execution remains owner-only');
SELECT pg_temp.mi_assert(NOT EXISTS(SELECT 1 FROM (VALUES('public.autospy_morning_delivery_controls_v2_candidate'),
 ('public.autospy_morning_seen_commands_v2_candidate')) t(name)
 CROSS JOIN (SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','sandbox_exec')) roles
 WHERE has_table_privilege(roles.rolname,t.name,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'all application table privileges remain withheld');
SELECT pg_temp.mi_assert((SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN
 ('public.autospy_morning_delivery_controls_v2_candidate'::regclass,'public.autospy_morning_seen_commands_v2_candidate'::regclass))
 AND NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename IN
 ('autospy_morning_delivery_controls_v2_candidate','autospy_morning_seen_commands_v2_candidate')),
 'RLS is enabled without installing access policies');
SELECT pg_temp.mi_assert((SELECT pg_get_expr(adbin,adrelid)='false' FROM pg_attrdef d JOIN pg_attribute a
 ON a.attrelid=d.adrelid AND a.attnum=d.adnum WHERE d.adrelid='public.autospy_morning_delivery_controls_v2_candidate'::regclass
 AND a.attname='enabled'),'delivery control defaults off');
ROLLBACK;
SELECT pg_temp.mi_assert(jsonb_array_length(pg_temp.mi_list()->'items')=1 AND pg_temp.mi_list()#>>'{items,0,seenAt}' IS NULL
 AND NOT EXISTS(SELECT 1 FROM public.autospy_morning_seen_commands_v2_candidate),
 'contract mutations rolled back; committed f810 adapter scene stays current and unseen');
