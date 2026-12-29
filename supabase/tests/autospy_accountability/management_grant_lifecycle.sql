-- Disposable PostgreSQL 16/17 only. Run AFTER the original authority fixtures,
-- combined dashboard fixture, baseline fixture, and proposed lifecycle package.
-- dblink exercises competing real transactions in the same scratch database.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database()<>'autospy_test' OR current_user<>'postgres' THEN
  RAISE EXCEPTION 'management lifecycle fixture requires disposable autospy_test as postgres';
 END IF;
END $$;
CREATE EXTENSION IF NOT EXISTS dblink;

CREATE TEMP TABLE lc_context AS SELECT
 'c7000000-0000-4000-8000-000000000001'::uuid AS tenant,
 'c7000000-0000-4000-8000-000000000002'::uuid AS other_tenant,
 'c7000000-0000-4000-8000-000000000011'::uuid AS store,
 'c7000000-0000-4000-8000-000000000012'::uuid AS sibling,
 'c7000000-0000-4000-8000-000000000013'::uuid AS foreign_store,
 'c7000000-0000-4000-8000-000000000021'::uuid AS actor_member,
 'c7000000-0000-4000-8000-000000000022'::uuid AS target_member,
 'c7000000-0000-4000-8000-000000000031'::uuid AS actor,
 'c7000000-0000-4000-8000-000000000032'::uuid AS target,
 'c7000000-0000-4000-8000-000000000033'::uuid AS alternate_user,
 clock_timestamp()-interval '1 day' AS accepted,
 clock_timestamp()+interval '2 days' AS expires;
CREATE FUNCTION pg_temp.lc_assert(p_condition boolean,p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF p_condition IS DISTINCT FROM true THEN RAISE EXCEPTION 'failed: %',p_label; END IF;
 RAISE NOTICE 'passed: %',p_label;
END $$;
CREATE FUNCTION pg_temp.lc_failure(p_sql text,p_error text,p_label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_failed boolean:=false;
BEGIN
 BEGIN
  EXECUTE p_sql;
 EXCEPTION WHEN OTHERS THEN
  IF position(p_error IN SQLERRM)=0 THEN RAISE EXCEPTION 'wrong failure for %: %',p_label,SQLERRM; END IF;
  v_failed:=true;
 END;
 PERFORM pg_temp.lc_assert(v_failed,p_label);
END $$;
CREATE FUNCTION pg_temp.lc_command(p_number integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
 SELECT ('c7700000-0000-4000-8000-'||lpad(p_number::text,12,'0'))::uuid
$$;
CREATE FUNCTION pg_temp.lc_provision(p_number integer,p_revision bigint,p_action text DEFAULT 'read_management',
 p_member uuid DEFAULT NULL,p_expires timestamptz DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c pg_temp.lc_context%ROWTYPE;
BEGIN
 SELECT * INTO c FROM pg_temp.lc_context;
 RETURN public.autospy_management_grant_provision_candidate(c.tenant,c.store,'CHEVROLET',COALESCE(p_member,c.target_member),
  p_action,COALESCE(p_expires,c.expires),p_revision,pg_temp.lc_command(p_number),'Explicit fixture grant');
END $$;
CREATE FUNCTION pg_temp.lc_revoke(p_number integer,p_revision bigint,p_action text DEFAULT 'read_management')
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c pg_temp.lc_context%ROWTYPE;
BEGIN
 SELECT * INTO c FROM pg_temp.lc_context;
 RETURN public.autospy_management_grant_revoke_candidate(c.tenant,c.store,c.target,p_action,p_revision,
  pg_temp.lc_command(p_number),'Explicit fixture revocation');
END $$;
CREATE FUNCTION pg_temp.lc_allowed(p_expected boolean,p_label text,p_action text DEFAULT 'read_management')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE c pg_temp.lc_context%ROWTYPE;
BEGIN
 SELECT * INTO c FROM pg_temp.lc_context;
 PERFORM pg_temp.lc_assert(public.autospy_accountability_authorized_candidate(c.target,c.tenant,c.store,'CHEVROLET',p_action)
  IS NOT DISTINCT FROM p_expected,p_label);
END $$;

-- Keep each mutation and dependent read in separate SQL statements. In
-- particular, the authorization predicate intentionally uses statement time;
-- enclosing issuance and its read/expiry assertions in one DO would freeze it.
BEGIN;
INSERT INTO public.tenants SELECT tenant FROM lc_context UNION ALL SELECT other_tenant FROM lc_context;
INSERT INTO public.dealer_stores SELECT store,tenant,'active' FROM lc_context
 UNION ALL SELECT sibling,tenant,'active' FROM lc_context
 UNION ALL SELECT foreign_store,other_tenant,'active' FROM lc_context;
INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at)
 SELECT actor_member,tenant,actor,'owner',accepted FROM lc_context
 UNION ALL SELECT target_member,tenant,target,'general_manager',accepted FROM lc_context;
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source)
 SELECT tenant,store::text,'CHEVROLET','autospy','active',expires,'operator_pilot' FROM lc_context;
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true) FROM lc_context;
INSERT INTO public.autospy_accountability_grants(tenant_id,store_id,member_id,user_id,member_accepted_at,member_role,
 action,enabled,granted_by,expires_at)
 SELECT tenant,store,target_member,target,accepted,'general_manager','read_management',true,actor,expires FROM lc_context;
SELECT pg_temp.lc_allowed(false,'legacy enabled grant has no generation or recorded command');
SELECT pg_temp.lc_assert((SELECT membership_generation IS NULL AND lifecycle_revision=0 AND lifecycle_command_id IS NULL
 FROM public.autospy_accountability_grants WHERE user_id=(SELECT target FROM lc_context)),'legacy grant was not silently backfilled');
SELECT pg_temp.lc_provision(1,0);
SELECT pg_temp.lc_allowed(true,'fresh explicit grant authorizes current accepted member');
SELECT pg_temp.lc_assert((SELECT h.actor_id=c.actor AND h.reason='Explicit fixture grant' AND h.operation='provision'
 AND h.actor_member_id=c.actor_member AND h.prior_grant->>'lifecycle_revision'='0'
 AND h.result_grant=to_jsonb(g) FROM public.autospy_management_grant_history h
 JOIN public.autospy_accountability_grants g ON g.lifecycle_command_id=h.command_id CROSS JOIN lc_context c
 WHERE h.command_id=pg_temp.lc_command(1)),'immutable receipt records authenticated actor, reason and exact before/after');
SELECT pg_temp.lc_assert(pg_temp.lc_provision(1,0)->>'replayed'='true','exact command replay is idempotent');
SET LOCAL TimeZone='Pacific/Honolulu';
SELECT pg_temp.lc_assert(pg_temp.lc_provision(1,0)->>'replayed'='true','command identity is stable in another session timezone');
SELECT pg_temp.lc_allowed(true,'canonical history agreement is independent of reader timezone');
SET LOCAL TimeZone='UTC';
SELECT pg_temp.lc_assert((SELECT count(*)=1 FROM public.autospy_management_grant_history WHERE tenant_id=(SELECT tenant FROM lc_context)),
 'idempotent replay has one audit event');
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_provision(1,1)','command id conflicts','changed command reuse rejected');
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_provision(2,0)','revision is stale','stale expected revision rejected');

-- Every authority-relevant transition invalidates permanently, even if the
-- previous user/tenant/role/acceptance values are subsequently restored.
CREATE TEMP TABLE lc_old_generation AS SELECT autospy_authority_generation AS generation
 FROM public.tenant_members WHERE id=(SELECT target_member FROM lc_context);
UPDATE public.tenant_members SET role='salesperson' WHERE id=(SELECT target_member FROM lc_context);
SELECT pg_temp.lc_allowed(false,'role change invalidates old management grant');
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_provision(3,1)','eligible member','role ceiling prevents regrant');
UPDATE public.tenant_members SET role='general_manager',autospy_authority_generation=(SELECT generation FROM lc_old_generation)
 WHERE id=(SELECT target_member FROM lc_context);
SELECT pg_temp.lc_allowed(false,'restored role and supplied old generation cannot revive grant');
SELECT pg_temp.lc_assert((SELECT m.autospy_authority_generation<>o.generation FROM public.tenant_members m CROSS JOIN lc_old_generation o
 WHERE m.id=(SELECT target_member FROM lc_context)),'database controls membership generation');
SET LOCAL TimeZone='America/New_York';
SELECT pg_temp.lc_provision(4,1);
SELECT pg_temp.lc_allowed(true,'explicit regrant after role restoration');
SET LOCAL TimeZone='UTC';
UPDATE public.tenant_members SET accepted_at=NULL WHERE id=(SELECT target_member FROM lc_context);
UPDATE public.tenant_members SET accepted_at=(SELECT accepted FROM lc_context) WHERE id=(SELECT target_member FROM lc_context);
SELECT pg_temp.lc_allowed(false,'acceptance revoke and restore permanently invalidate grant');
SELECT pg_temp.lc_provision(5,2);
UPDATE public.tenant_members SET user_id=(SELECT alternate_user FROM lc_context) WHERE id=(SELECT target_member FROM lc_context);
UPDATE public.tenant_members SET user_id=(SELECT target FROM lc_context) WHERE id=(SELECT target_member FROM lc_context);
SELECT pg_temp.lc_allowed(false,'user reassignment and restore permanently invalidate grant');
SELECT pg_temp.lc_provision(6,3);
UPDATE public.tenant_members SET tenant_id=(SELECT other_tenant FROM lc_context) WHERE id=(SELECT target_member FROM lc_context);
UPDATE public.tenant_members SET tenant_id=(SELECT tenant FROM lc_context) WHERE id=(SELECT target_member FROM lc_context);
SELECT pg_temp.lc_allowed(false,'tenant reassignment and restore permanently invalidate grant');
SELECT pg_temp.lc_provision(7,4);
UPDATE public.tenant_members SET id='c7000000-0000-4000-8000-000000000099' WHERE id=(SELECT target_member FROM lc_context);
UPDATE public.tenant_members SET id=(SELECT target_member FROM lc_context) WHERE id='c7000000-0000-4000-8000-000000000099';
SELECT pg_temp.lc_allowed(false,'membership identity and restore permanently invalidate grant');
SELECT pg_temp.lc_provision(8,5);
DELETE FROM public.tenant_members WHERE id=(SELECT target_member FROM lc_context);
SELECT pg_temp.lc_allowed(false,'deleted member has no authority');
INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at,autospy_authority_generation)
 SELECT target_member,tenant,target,'general_manager',accepted,(SELECT generation FROM lc_old_generation) FROM lc_context;
SELECT pg_temp.lc_allowed(false,'delete and exact reinsert cannot revive historical grant');
SELECT pg_temp.lc_provision(9,6);
SELECT pg_temp.lc_allowed(true,'explicit command can provision a newly accepted membership incarnation');

-- The scratch foundation intentionally has no tenant/user uniqueness index;
-- the predicate and issuance both reject ambiguous membership sets.
INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at)
 SELECT 'c7000000-0000-4000-8000-000000000098',tenant,target,'general_manager',accepted FROM lc_context;
SELECT pg_temp.lc_allowed(false,'duplicate membership fails closed');
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_provision(10,7)','eligible member','ambiguous target cannot be provisioned');
DELETE FROM public.tenant_members WHERE id='c7000000-0000-4000-8000-000000000098';
SELECT pg_temp.lc_allowed(false,'removing duplicate cannot revive a previous grant');
SELECT pg_temp.lc_provision(11,7);
CREATE TEMP TABLE lc_unchanged AS SELECT autospy_authority_generation AS generation,
 (SELECT count(*) FROM public.autospy_membership_generation_history) AS events
 FROM public.tenant_members WHERE id=(SELECT target_member FROM lc_context);
UPDATE public.tenant_members SET autospy_authority_generation=gen_random_uuid(),role=role
 WHERE id=(SELECT target_member FROM lc_context);
SELECT pg_temp.lc_allowed(true,'generation-only tampering is ignored without changing valid authority');
SELECT pg_temp.lc_assert((SELECT m.autospy_authority_generation=u.generation AND u.events=
 (SELECT count(*) FROM public.autospy_membership_generation_history) FROM public.tenant_members m CROSS JOIN lc_unchanged u
 WHERE m.id=(SELECT target_member FROM lc_context)),'unchanged authority fields produce no fabricated invalidation event');

SELECT pg_temp.lc_revoke(12,8);
SELECT pg_temp.lc_allowed(false,'explicit revocation removes authority');
UPDATE public.tenant_members SET role='salesperson' WHERE id=(SELECT actor_member FROM lc_context);
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_provision(11,7)','management actor','revoked administrator cannot replay an old grant command');
UPDATE public.tenant_members SET role='owner' WHERE id=(SELECT actor_member FROM lc_context);
SELECT pg_temp.lc_assert(pg_temp.lc_provision(11,7)->>'replayed'='true','old provision replay returns historical receipt');
SELECT pg_temp.lc_allowed(false,'old provision replay cannot undo later revocation');
SELECT pg_temp.lc_assert(pg_temp.lc_revoke(12,8)->>'replayed'='true','revocation replay is idempotent');
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_revoke(13,8)','revision is stale','stale revocation cannot overwrite newer state');
SELECT pg_temp.lc_provision(14,9);
SELECT pg_temp.lc_allowed(true,'new explicit command restores revoked authority at next revision');

-- Provisioning actor comes from the verified identity context and must still
-- be exactly one accepted tenant administrator. Employee targets cannot grant.
SELECT set_config('request.jwt.claims','{}',true);
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_provision(20,10)','management actor','missing authenticated actor rejected');
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',alternate_user)::text,true) FROM lc_context;
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_provision(20,10)','management actor','foreign/unregistered actor rejected');
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true) FROM lc_context;
UPDATE public.tenant_members SET role='salesperson' WHERE id=(SELECT actor_member FROM lc_context);
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_provision(20,10)','management actor','nonadministrator actor rejected');
UPDATE public.tenant_members SET role='owner',accepted_at=NULL WHERE id=(SELECT actor_member FROM lc_context);
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_provision(20,10)','management actor','unaccepted actor rejected');
UPDATE public.tenant_members SET accepted_at=(SELECT accepted FROM lc_context) WHERE id=(SELECT actor_member FROM lc_context);
INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at)
 SELECT 'c7000000-0000-4000-8000-000000000097',tenant,actor,'owner',accepted FROM lc_context;
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_provision(20,10)','management actor','duplicate actor membership rejected');
DELETE FROM public.tenant_members WHERE id='c7000000-0000-4000-8000-000000000097';
SELECT pg_temp.lc_allowed(true,'unrelated administrator membership changes do not rewrite target grant');

SELECT pg_temp.lc_assert(NOT public.autospy_accountability_authorized_candidate(target,tenant,sibling,'CHEVROLET','read_management')
 AND NOT public.autospy_accountability_authorized_candidate(target,tenant,foreign_store,'CHEVROLET','read_management')
 AND NOT public.autospy_accountability_authorized_candidate(target,other_tenant,foreign_store,'CHEVROLET','read_management')
 AND NOT public.autospy_accountability_authorized_candidate(target,tenant,store,'FORD','read_management')
 AND NOT public.autospy_accountability_authorized_candidate(target,tenant,store,'CHEVROLET','approve'),
 'physical rooftop, tenant, OEM and action remain exact') FROM lc_context;
SELECT pg_temp.lc_failure(format('SELECT public.autospy_management_grant_provision_candidate(%L,%L,%L,%L,%L,%L,0,%L,%L)',
 tenant,foreign_store,'CHEVROLET',target_member,'approve',expires,pg_temp.lc_command(21),'Foreign store test'),
 'active physical store','foreign physical store cannot be provisioned') FROM lc_context;
SELECT pg_temp.lc_failure(format('SELECT public.autospy_management_grant_provision_candidate(%L,%L,%L,%L,%L,%L,0,%L,%L)',
 tenant,store,'FORD',target_member,'approve',expires,pg_temp.lc_command(22),'Wrong OEM test'),
 'current paid access','missing exact OEM entitlement prevents provisioning') FROM lc_context;
UPDATE public.dealer_stores SET status='inactive' WHERE id=(SELECT store FROM lc_context);
SELECT pg_temp.lc_allowed(false,'inactive physical store denies existing grant');
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_provision(23,10)','active physical store','inactive physical store prevents provisioning');
UPDATE public.dealer_stores SET status='active' WHERE id=(SELECT store FROM lc_context);
UPDATE public.autospy_entitlements SET paid_through=clock_timestamp()-interval '1 second' WHERE tenant_id=(SELECT tenant FROM lc_context);
SELECT pg_temp.lc_allowed(false,'paid period expiry denies existing grant');
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_provision(24,10)','current paid access','expired paid period prevents provisioning');
UPDATE public.autospy_entitlements SET paid_through=(SELECT expires FROM lc_context),status='canceled',cancel_at_period_end=true
 WHERE tenant_id=(SELECT tenant FROM lc_context);
SELECT pg_temp.lc_allowed(true,'paid canceled period retains original entitlement behavior');
UPDATE public.autospy_entitlements SET cancel_at_period_end=false WHERE tenant_id=(SELECT tenant FROM lc_context);
SELECT pg_temp.lc_allowed(false,'canceled without paid-period permission denied');
UPDATE public.autospy_entitlements SET status='active' WHERE tenant_id=(SELECT tenant FROM lc_context);
INSERT INTO public.autospy_release_controls(scope,enabled) SELECT 'tenant:'||tenant::text,false FROM lc_context;
SELECT pg_temp.lc_allowed(false,'tenant switch denies grant');
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_provision(25,10)','current paid access','tenant switch prevents provisioning');
DELETE FROM public.autospy_release_controls WHERE scope='tenant:'||(SELECT tenant::text FROM lc_context);
UPDATE public.autospy_release_controls SET enabled=false WHERE scope='global';
SELECT pg_temp.lc_allowed(false,'global switch denies an otherwise valid grant');
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_provision(25,10)','current paid access','global switch prevents provisioning');
UPDATE public.dealer_stores SET status='inactive' WHERE id=(SELECT store FROM lc_context);
UPDATE public.autospy_entitlements SET status='past_due' WHERE tenant_id=(SELECT tenant FROM lc_context);
SELECT pg_temp.lc_revoke(26,10);
SELECT pg_temp.lc_assert((SELECT NOT enabled AND lifecycle_revision=11 FROM public.autospy_accountability_grants
 WHERE user_id=(SELECT target FROM lc_context)),'revocation remains available with disabled release, inactive store and unpaid entitlement');
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
UPDATE public.dealer_stores SET status='active' WHERE id=(SELECT store FROM lc_context);
UPDATE public.autospy_entitlements SET status='active' WHERE tenant_id=(SELECT tenant FROM lc_context);
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_provision(27,11,''read_management'',NULL,clock_timestamp()-interval ''1 second'')',
 'current paid access','already expired grant cannot be issued');
SELECT pg_temp.lc_provision(28,11,'read_management',NULL,clock_timestamp()+interval '1 second');
SELECT pg_temp.lc_allowed(true,'short finite grant works before expiry');
SELECT pg_sleep(1.05);
SELECT pg_temp.lc_allowed(false,'expired grant fails without a mutation or refresh');
SELECT pg_temp.lc_provision(29,12);

-- Immutable history and guarded projection make direct enable/expiry replay
-- impossible, and failures in either audit path roll back the actual mutation.
SELECT pg_temp.lc_failure('UPDATE public.autospy_management_grant_history SET reason=''changed''','append-only','grant audit cannot be rewritten');
SELECT pg_temp.lc_failure('DELETE FROM public.autospy_management_grant_history','append-only','grant audit cannot be deleted');
SELECT pg_temp.lc_failure('TRUNCATE public.autospy_management_grant_history','append-only','grant audit cannot be truncated');
SELECT pg_temp.lc_failure('UPDATE public.autospy_membership_generation_history SET reason=''changed''','append-only','membership audit cannot be rewritten');
SELECT pg_temp.lc_failure('DELETE FROM public.autospy_membership_generation_history','append-only','membership audit cannot be deleted');
SELECT pg_temp.lc_failure('TRUNCATE public.autospy_membership_generation_history','append-only','membership audit cannot be truncated');
SELECT pg_temp.lc_failure(format('UPDATE public.autospy_accountability_grants SET enabled=false WHERE user_id=%L',target),
 'matching immutable history','direct grant mutation rejected') FROM lc_context;
SELECT pg_temp.lc_failure(format('DELETE FROM public.autospy_accountability_grants WHERE user_id=%L',target),
 'recorded revocation','direct grant deletion rejected') FROM lc_context;
SELECT pg_temp.lc_failure('TRUNCATE public.autospy_accountability_grants','recorded revocation','direct grant truncate rejected');
CREATE FUNCTION pg_temp.lc_reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture audit unavailable'; END $$;
CREATE TRIGGER lc_fixture_grant_audit_unavailable BEFORE INSERT ON public.autospy_management_grant_history
 FOR EACH ROW EXECUTE FUNCTION pg_temp.lc_reject_audit();
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_revoke(30,13)','fixture audit unavailable','audit failure aborts revocation');
DROP TRIGGER lc_fixture_grant_audit_unavailable ON public.autospy_management_grant_history;
SELECT pg_temp.lc_allowed(true,'failed audit did not mutate enabled grant');
SELECT pg_temp.lc_assert((SELECT lifecycle_revision=13 FROM public.autospy_accountability_grants WHERE user_id=(SELECT target FROM lc_context))
 AND NOT EXISTS(SELECT 1 FROM public.autospy_management_grant_history WHERE command_id=pg_temp.lc_command(30)),
 'failed revocation has neither revision advancement nor partial event');
CREATE TRIGGER lc_fixture_member_audit_unavailable BEFORE INSERT ON public.autospy_membership_generation_history
 FOR EACH ROW EXECUTE FUNCTION pg_temp.lc_reject_audit();
SELECT pg_temp.lc_failure(format('UPDATE public.tenant_members SET role=''salesperson'' WHERE id=%L',target_member),
 'fixture audit unavailable','membership audit failure aborts role mutation') FROM lc_context;
DROP TRIGGER lc_fixture_member_audit_unavailable ON public.autospy_membership_generation_history;
SELECT pg_temp.lc_allowed(true,'failed membership audit retained exact original generation and grant');
CREATE FUNCTION pg_temp.lc_reject_projection() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture projection unavailable'; END $$;
CREATE TRIGGER zz_lc_fixture_projection_unavailable BEFORE UPDATE ON public.autospy_accountability_grants
 FOR EACH ROW EXECUTE FUNCTION pg_temp.lc_reject_projection();
SELECT pg_temp.lc_failure('SELECT pg_temp.lc_revoke(31,13)','fixture projection unavailable','projection failure rolls back previously inserted event');
DROP TRIGGER zz_lc_fixture_projection_unavailable ON public.autospy_accountability_grants;
SELECT pg_temp.lc_assert(NOT EXISTS(SELECT 1 FROM public.autospy_management_grant_history WHERE command_id=pg_temp.lc_command(31)),
 'projection failure leaves no orphan event');
SELECT pg_temp.lc_allowed(true,'projection failure retained original grant');

-- A vanished target can still be explicitly revoked, preserving its receipts.
DELETE FROM public.tenant_members WHERE id=(SELECT target_member FROM lc_context);
SELECT pg_temp.lc_revoke(32,13);
SELECT pg_temp.lc_assert((SELECT operation='revoke' AND actor_id=(SELECT actor FROM lc_context)
 FROM public.autospy_management_grant_history WHERE command_id=pg_temp.lc_command(32)),
 'revocation survives deleted target with immutable authenticated actor');
SELECT pg_temp.lc_assert(NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r
 CROSS JOIN unnest(ARRAY['public.autospy_accountability_grants','public.autospy_membership_generation_history','public.autospy_management_grant_history']) t
 WHERE has_table_privilege(r,t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),
 'no application table privileges introduced');
SELECT pg_temp.lc_assert(NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r
 CROSS JOIN unnest(ARRAY[
 'public.autospy_management_grant_provision_candidate(uuid,uuid,text,uuid,text,timestamptz,bigint,uuid,text)',
 'public.autospy_management_grant_revoke_candidate(uuid,uuid,uuid,text,bigint,uuid,text)',
 'public.autospy_management_actor_candidate(uuid)',
 'public.autospy_membership_generation_candidate()',
 'public.autospy_accountability_authorized_candidate(uuid,uuid,uuid,text,text)']) f
 WHERE has_function_privilege(r,f,'EXECUTE')),'no application function privileges introduced');
SELECT pg_temp.lc_assert(NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r
 WHERE has_sequence_privilege(r,'public.autospy_membership_generation_history_sequence_seq','USAGE,SELECT,UPDATE')),
 'no application membership-sequence privileges introduced');
ROLLBACK;

-- Commit an independent scratch scope so real connections can observe it.
-- No fixed sleep is used to assume a race: each case observes the losing
-- session blocked on a PostgreSQL lock before releasing the winning session.
CREATE TEMP TABLE lc_release_before AS SELECT enabled FROM public.autospy_release_controls WHERE scope='global';
INSERT INTO public.tenants VALUES('c7100000-0000-4000-8000-000000000001');
INSERT INTO public.dealer_stores VALUES('c7100000-0000-4000-8000-000000000011','c7100000-0000-4000-8000-000000000001','active');
INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES
 ('c7100000-0000-4000-8000-000000000021','c7100000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000031','owner',clock_timestamp()-interval '1 day'),
 ('c7100000-0000-4000-8000-000000000022','c7100000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000032','general_manager',clock_timestamp()-interval '1 day');
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES
 ('c7100000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000011','CHEVROLET','autospy','active',clock_timestamp()+interval '1 day','operator_pilot');
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
SELECT dblink_connect('lc_one','dbname=autospy_test application_name=autospy_lifecycle_one');
SELECT dblink_connect('lc_two','dbname=autospy_test application_name=autospy_lifecycle_two');
SELECT dblink_exec('lc_one',$q$SET request.jwt.claims='{"sub":"c7100000-0000-4000-8000-000000000031"}'$q$);
SELECT dblink_exec('lc_two',$q$SET request.jwt.claims='{"sub":"c7100000-0000-4000-8000-000000000031"}'$q$);
CREATE FUNCTION pg_temp.lc_wait_for_lock(p_application text,p_label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_blocked boolean:=false;
BEGIN
 FOR i IN 1..100 LOOP
  PERFORM pg_stat_clear_snapshot();
  SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name=p_application AND wait_event_type='Lock') INTO v_blocked;
  EXIT WHEN v_blocked;
  PERFORM pg_sleep(0.02);
 END LOOP;
 PERFORM pg_temp.lc_assert(v_blocked,p_label);
END $$;
CREATE TEMP TABLE lc_concurrent_commands AS SELECT
 $q$SELECT public.autospy_management_grant_provision_candidate('c7100000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000011','CHEVROLET','c7100000-0000-4000-8000-000000000022','read_management','2099-01-01T00:00:00Z',0,'c7100000-0000-4000-8000-000000000041','First concurrent grant')$q$::text AS first,
 $q$SELECT public.autospy_management_grant_provision_candidate('c7100000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000011','CHEVROLET','c7100000-0000-4000-8000-000000000022','read_management','2099-01-01T00:00:00Z',0,'c7100000-0000-4000-8000-000000000042','Second concurrent grant')$q$::text AS second,
 $q$SELECT public.autospy_management_grant_revoke_candidate('c7100000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000011','c7100000-0000-4000-8000-000000000032','read_management',1,'c7100000-0000-4000-8000-000000000043','Concurrent revocation')$q$::text AS revoke,
 $q$SELECT public.autospy_management_grant_provision_candidate('c7100000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000011','CHEVROLET','c7100000-0000-4000-8000-000000000022','read_management','2099-01-01T00:00:00Z',1,'c7100000-0000-4000-8000-000000000044','Stale concurrent regrant')$q$::text AS stale_regrant,
 $q$SELECT public.autospy_management_grant_provision_candidate('c7100000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000011','CHEVROLET','c7100000-0000-4000-8000-000000000022','read_management','2099-01-01T00:00:00Z',2,'c7100000-0000-4000-8000-000000000045','New current regrant')$q$::text AS current_regrant;

SELECT dblink_exec('lc_one','BEGIN');
SELECT * FROM dblink('lc_one',(SELECT first FROM lc_concurrent_commands)) AS r(receipt jsonb);
SELECT dblink_send_query('lc_two',(SELECT second FROM lc_concurrent_commands));
SELECT pg_temp.lc_wait_for_lock('autospy_lifecycle_two','concurrent absent-grant commands serialize on scope');
SELECT dblink_exec('lc_one','COMMIT');
SELECT * FROM dblink_get_result('lc_two',false) AS r(receipt jsonb);
SELECT pg_temp.lc_assert(position('revision is stale' IN dblink_error_message('lc_two'))>0,'losing concurrent provision sees committed revision');
SELECT * FROM dblink_get_result('lc_two',false) AS r(receipt jsonb);
SELECT pg_temp.lc_assert((SELECT lifecycle_revision=1 FROM public.autospy_accountability_grants WHERE tenant_id='c7100000-0000-4000-8000-000000000001')
 AND (SELECT count(*)=1 FROM public.autospy_management_grant_history WHERE tenant_id='c7100000-0000-4000-8000-000000000001'),
 'one competing provision commits one projection and one event');

SELECT dblink_exec('lc_one','BEGIN');
SELECT * FROM dblink('lc_one',(SELECT revoke FROM lc_concurrent_commands)) AS r(receipt jsonb);
SELECT dblink_send_query('lc_two',(SELECT stale_regrant FROM lc_concurrent_commands));
SELECT pg_temp.lc_wait_for_lock('autospy_lifecycle_two','regrant waits for concurrent revocation');
SELECT dblink_exec('lc_one','COMMIT');
SELECT * FROM dblink_get_result('lc_two',false) AS r(receipt jsonb);
SELECT pg_temp.lc_assert(position('revision is stale' IN dblink_error_message('lc_two'))>0,'stale regrant cannot undo committed revocation');
SELECT * FROM dblink_get_result('lc_two',false) AS r(receipt jsonb);
SELECT pg_temp.lc_assert((SELECT NOT enabled AND lifecycle_revision=2 FROM public.autospy_accountability_grants
 WHERE tenant_id='c7100000-0000-4000-8000-000000000001'),'concurrent revocation remains final');

SELECT dblink_exec('lc_one','BEGIN');
SELECT dblink_exec('lc_one',$q$UPDATE public.tenant_members SET role='salesperson' WHERE id='c7100000-0000-4000-8000-000000000022'$q$);
SELECT dblink_send_query('lc_two',(SELECT current_regrant FROM lc_concurrent_commands));
SELECT pg_temp.lc_wait_for_lock('autospy_lifecycle_two','provision waits for in-flight membership demotion');
SELECT dblink_exec('lc_one','COMMIT');
SELECT * FROM dblink_get_result('lc_two',false) AS r(receipt jsonb);
SELECT pg_temp.lc_assert(position('eligible member' IN dblink_error_message('lc_two'))>0,'provision observes committed role demotion');
SELECT * FROM dblink_get_result('lc_two',false) AS r(receipt jsonb);
UPDATE public.tenant_members SET role='general_manager' WHERE id='c7100000-0000-4000-8000-000000000022';
SELECT dblink_exec('lc_one','BEGIN');
SELECT * FROM dblink('lc_one',(SELECT current_regrant FROM lc_concurrent_commands)) AS r(receipt jsonb);
SELECT dblink_send_query('lc_two',$q$UPDATE public.tenant_members SET role='salesperson' WHERE id='c7100000-0000-4000-8000-000000000022' RETURNING id$q$);
SELECT pg_temp.lc_wait_for_lock('autospy_lifecycle_two','membership mutation waits for grant snapshot commit');
SELECT dblink_exec('lc_one','COMMIT');
SELECT * FROM dblink_get_result('lc_two') AS r(member_id uuid);
SELECT * FROM dblink_get_result('lc_two') AS r(member_id uuid);
UPDATE public.tenant_members SET role='general_manager' WHERE id='c7100000-0000-4000-8000-000000000022';
SELECT pg_temp.lc_assert(NOT public.autospy_accountability_authorized_candidate('c7100000-0000-4000-8000-000000000032',
 'c7100000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000011','CHEVROLET','read_management'),
 'post-commit concurrent demotion and restore permanently invalidate the granted snapshot');
SELECT pg_temp.lc_assert((SELECT count(*)=3 FROM public.autospy_management_grant_history WHERE tenant_id='c7100000-0000-4000-8000-000000000001'),
 'failed concurrent attempts produce no phantom grant events');

-- A row lock taken by another owner operation need not take the command's
-- advisory lock. Issuance must recheck expiry after waiting for that row too.
SELECT dblink_exec('lc_one','BEGIN');
SELECT * FROM dblink('lc_one',$q$SELECT user_id FROM public.autospy_accountability_grants
 WHERE tenant_id='c7100000-0000-4000-8000-000000000001' FOR UPDATE$q$) AS r(user_id uuid);
SELECT dblink_send_query('lc_two',format($q$SELECT public.autospy_management_grant_provision_candidate(
 'c7100000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000011','CHEVROLET',
 'c7100000-0000-4000-8000-000000000022','read_management',%L::timestamptz,3,
 'c7100000-0000-4000-8000-000000000046','Grant expires while final row lock waits')$q$,
 clock_timestamp()+interval '1 second'));
SELECT pg_temp.lc_wait_for_lock('autospy_lifecycle_two','provision waits for an independently held grant row');
SELECT pg_sleep(1.05);
SELECT dblink_exec('lc_one','COMMIT');
SELECT * FROM dblink_get_result('lc_two',false) AS r(receipt jsonb);
SELECT pg_temp.lc_assert(position('current paid access, release and expiry' IN dblink_error_message('lc_two'))>0,
 'grant expiry is rechecked after the final row-lock wait');
SELECT * FROM dblink_get_result('lc_two',false) AS r(receipt jsonb);
SELECT pg_temp.lc_assert((SELECT lifecycle_revision=3 FROM public.autospy_accountability_grants
 WHERE tenant_id='c7100000-0000-4000-8000-000000000001')
 AND (SELECT count(*)=3 FROM public.autospy_management_grant_history WHERE tenant_id='c7100000-0000-4000-8000-000000000001'),
 'expired waiting command changes neither projection nor immutable history');
SELECT dblink_disconnect('lc_one');
SELECT dblink_disconnect('lc_two');
INSERT INTO public.autospy_release_controls(scope,enabled,reason) VALUES
 ('tenant:c7100000-0000-4000-8000-000000000001',false,'Scratch lifecycle fixture complete');
UPDATE public.autospy_release_controls SET enabled=(SELECT enabled FROM lc_release_before) WHERE scope='global';
SELECT pg_temp.lc_assert((SELECT NOT enabled FROM public.autospy_release_controls WHERE scope='tenant:c7100000-0000-4000-8000-000000000001'),
 'committed concurrency scope closed after scratch certification');
