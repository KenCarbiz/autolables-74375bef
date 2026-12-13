-- Proposed owner-only, pull-based V2 morning inbox. NOT a production migration.
-- Apply after autospy_morning_reports_v2.sql. No policy/control rows, application
-- grants, schedules, provider calls, sends or production activation are added.
BEGIN;

CREATE TABLE IF NOT EXISTS public.autospy_morning_delivery_controls_v2_candidate (
 watchlist_id uuid NOT NULL,
 revision bigint NOT NULL CHECK(revision>0),
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 oem text NOT NULL CHECK(oem IN ('CHEVROLET','INFINITI')),
 enabled boolean NOT NULL DEFAULT false,
 policy_revision bigint NOT NULL CHECK(policy_revision>0),
 window_seconds integer NOT NULL CHECK(window_seconds BETWEEN 1 AND 86400),
 valid_until timestamptz NOT NULL CHECK(isfinite(valid_until)),
 expected_revision bigint NOT NULL CHECK(expected_revision>=0 AND revision=expected_revision+1),
 command_id uuid NOT NULL UNIQUE,
 actor_id uuid NOT NULL,
 actor_member_id uuid NOT NULL,
 actor_membership_generation uuid NOT NULL,
 database_actor text NOT NULL,
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 1000),
 request jsonb NOT NULL CHECK(jsonb_typeof(request)='object'),
 created_at timestamptz NOT NULL CHECK(isfinite(created_at) AND valid_until>created_at),
 PRIMARY KEY(watchlist_id,revision),
 FOREIGN KEY(watchlist_id,policy_revision)
  REFERENCES public.autospy_morning_policies_v2_candidate(watchlist_id,revision)
);
CREATE INDEX IF NOT EXISTS autospy_morning_delivery_scope_v2_candidate
 ON public.autospy_morning_delivery_controls_v2_candidate(tenant_id,store_id,oem,created_at DESC);

-- One append-only receipt per explicit command. No mutable seen projection is
-- necessary: every later command for this exact item carries the first seen_at.
CREATE TABLE IF NOT EXISTS public.autospy_morning_seen_commands_v2_candidate (
 command_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 oem text NOT NULL CHECK(oem IN ('CHEVROLET','INFINITI')),
 watchlist_id uuid NOT NULL,
 delivery_revision bigint NOT NULL CHECK(delivery_revision>0),
 delivery_command_id uuid NOT NULL,
 policy_revision bigint NOT NULL CHECK(policy_revision>0),
 report_id uuid NOT NULL REFERENCES public.autospy_morning_reports_v2_candidate(report_id),
 recipient_user_id uuid NOT NULL,
 recipient_member_id uuid NOT NULL,
 recipient_membership_generation uuid NOT NULL,
 recipient_grant_command_id uuid NOT NULL,
 recipient_grant_revision bigint NOT NULL CHECK(recipient_grant_revision>0),
 item_version text NOT NULL CHECK(item_version ~ '^[0-9a-f]{64}$'),
 request jsonb NOT NULL CHECK(jsonb_typeof(request)='object'),
 database_actor text NOT NULL,
 seen_at timestamptz NOT NULL CHECK(isfinite(seen_at)),
 recorded_at timestamptz NOT NULL CHECK(isfinite(recorded_at) AND recorded_at>=seen_at),
 FOREIGN KEY(watchlist_id,delivery_revision)
  REFERENCES public.autospy_morning_delivery_controls_v2_candidate(watchlist_id,revision)
);
CREATE INDEX IF NOT EXISTS autospy_morning_seen_item_v2_candidate
 ON public.autospy_morning_seen_commands_v2_candidate
 (report_id,recipient_user_id,delivery_revision,item_version,seen_at);

ALTER TABLE public.autospy_morning_delivery_controls_v2_candidate ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_morning_seen_commands_v2_candidate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_morning_delivery_controls_v2_candidate,
 public.autospy_morning_seen_commands_v2_candidate FROM PUBLIC,anon,authenticated,service_role;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['autospy_morning_delivery_controls_v2_candidate','autospy_morning_seen_commands_v2_candidate'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS morning_inbox_no_change ON public.%I',t);
  EXECUTE format('CREATE TRIGGER morning_inbox_no_change BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.autospy_morning_immutable_candidate()',t);
  EXECUTE format('DROP TRIGGER IF EXISTS morning_inbox_no_truncate ON public.%I',t);
  EXECUTE format('CREATE TRIGGER morning_inbox_no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.autospy_morning_immutable_candidate()',t);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_morning_delivery_configure_candidate(
 p_watchlist uuid,p_enabled boolean,p_policy_revision bigint,p_window_seconds integer,
 p_valid_until timestamptz,p_expected_revision bigint,p_command uuid,p_reason text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE w public.autospy_watchlists%ROWTYPE; a public.tenant_members%ROWTYPE;
 policy public.autospy_morning_policies_v2_candidate%ROWTYPE;
 prior public.autospy_morning_delivery_controls_v2_candidate%ROWTYPE;
 replay public.autospy_morning_delivery_controls_v2_candidate%ROWTYPE;
 request jsonb; stamp timestamptz; revision bigint;
BEGIN
 IF p_watchlist IS NULL OR p_enabled IS NULL OR p_policy_revision IS NULL OR p_policy_revision<=0
 OR p_window_seconds IS NULL OR p_window_seconds NOT BETWEEN 1 AND 86400
 OR p_valid_until IS NULL OR NOT isfinite(p_valid_until)
 OR p_expected_revision IS NULL OR p_expected_revision<0 OR p_command IS NULL
 OR coalesce(length(trim(p_reason)),0) NOT BETWEEN 3 AND 1000
 THEN RAISE EXCEPTION 'invalid morning delivery command'; END IF;
 LOCK TABLE public.tenant_members IN SHARE MODE;
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy-morning-delivery-command:'||p_command::text,0));
 -- Share the publication/policy lock: a committed stop is observed by queued
 -- acknowledgement/publication commands, and publication follows its control.
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy-morning-watchlist:'||p_watchlist::text,0));
 SELECT * INTO w FROM public.autospy_watchlists WHERE id=p_watchlist FOR SHARE;
 IF NOT FOUND OR w.oem NOT IN ('CHEVROLET','INFINITI') OR NOT EXISTS(SELECT 1 FROM public.dealer_stores s
  WHERE s.id::text=w.rooftop_id AND s.tenant_id=w.tenant_id AND s.status='active')
 THEN RAISE EXCEPTION 'morning delivery physical watchlist unavailable'; END IF;
 a:=public.autospy_management_actor_candidate(w.tenant_id);
 request:=jsonb_build_object('watchlistId',p_watchlist,'tenantId',w.tenant_id,'rooftopId',w.rooftop_id,
  'oem',w.oem,'enabled',p_enabled,'policyRevision',p_policy_revision,'windowSeconds',p_window_seconds,
  'validUntil',p_valid_until,'expectedRevision',p_expected_revision,'reason',trim(p_reason));
 SELECT * INTO replay FROM public.autospy_morning_delivery_controls_v2_candidate WHERE command_id=p_command;
 IF FOUND THEN
  IF replay.request IS DISTINCT FROM request OR replay.actor_id IS DISTINCT FROM a.user_id
   OR replay.actor_member_id IS DISTINCT FROM a.id
   OR replay.actor_membership_generation IS DISTINCT FROM a.autospy_authority_generation
  THEN RAISE EXCEPTION 'morning delivery command id conflicts'; END IF;
  RETURN jsonb_build_object('commandId',p_command,'revision',replay.revision,'replayed',true);
 END IF;
 SELECT d.* INTO prior FROM public.autospy_morning_delivery_controls_v2_candidate d
  WHERE d.watchlist_id=p_watchlist ORDER BY d.revision DESC LIMIT 1;
 revision:=coalesce(prior.revision,0);
 IF revision<>p_expected_revision THEN RAISE EXCEPTION 'morning delivery revision is stale'; END IF;
 SELECT p.* INTO policy FROM public.autospy_morning_policies_v2_candidate p
  WHERE p.watchlist_id=p_watchlist ORDER BY p.revision DESC LIMIT 1;
 IF NOT FOUND OR policy.revision<>p_policy_revision OR policy.tenant_id<>w.tenant_id
 OR policy.store_id::text<>w.rooftop_id OR policy.oem<>w.oem
 THEN RAISE EXCEPTION 'morning delivery requires exact current policy'; END IF;
 stamp:=clock_timestamp();
 IF p_valid_until<=stamp THEN RAISE EXCEPTION 'morning delivery must have finite future validity'; END IF;
 IF p_enabled AND (w.status<>'active' OR NOT policy.enabled OR policy.valid_until<=stamp
  OR coalesce(public.autospy_morning_authority_until_candidate(policy.publisher_user_id,
   w.tenant_id,w.rooftop_id::uuid,w.oem)<=stamp,true))
 THEN RAISE EXCEPTION 'morning delivery current policy authority unavailable'; END IF;
 INSERT INTO public.autospy_morning_delivery_controls_v2_candidate(watchlist_id,revision,tenant_id,store_id,oem,
  enabled,policy_revision,window_seconds,valid_until,expected_revision,command_id,actor_id,actor_member_id,
  actor_membership_generation,database_actor,reason,request,created_at)
 VALUES(w.id,revision+1,w.tenant_id,w.rooftop_id::uuid,w.oem,p_enabled,p_policy_revision,p_window_seconds,
  p_valid_until,p_expected_revision,p_command,a.user_id,a.id,a.autospy_authority_generation,
  session_user::text,trim(p_reason),request,stamp);
 RETURN jsonb_build_object('commandId',p_command,'revision',revision+1,'replayed',false);
END $$;

CREATE OR REPLACE FUNCTION public.autospy_morning_inbox_item_version_candidate(
 p_report public.autospy_morning_reports_v2_candidate,
 p_intent public.autospy_morning_notification_intents_v2_candidate,
 p_delivery public.autospy_morning_delivery_controls_v2_candidate
) RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
 SELECT encode(sha256(convert_to(jsonb_build_object('report',to_jsonb(p_report),
  'intent',to_jsonb(p_intent),'delivery',to_jsonb(p_delivery))::text,'UTF8')),'hex')
$$;

-- VOLATILE obtains fresh statement snapshots when invoked after command locks
-- and sees its own newly appended seen receipt. All moving clocks are excluded
-- from the opaque digest; the returned display lease is at most 15 seconds.
CREATE OR REPLACE FUNCTION public.autospy_morning_inbox_list_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_contract text,p_decoder text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE delivery public.autospy_morning_delivery_controls_v2_candidate%ROWTYPE;
 policy public.autospy_morning_policies_v2_candidate%ROWTYPE;
 report public.autospy_morning_reports_v2_candidate%ROWTYPE;
 intent public.autospy_morning_notification_intents_v2_candidate%ROWTYPE;
 recipient_grant public.autospy_accountability_grants%ROWTYPE;
 publisher_grant public.autospy_accountability_grants%ROWTYPE;
 watchlist uuid; packet jsonb; fingerprint text; item record; v_item_version text; first_seen timestamptz;
 scope jsonb; rows jsonb:='[]'::jsonb; catalog text; stamp timestamptz:=clock_timestamp();
 deadline timestamptz; publisher_until timestamptz; next_due timestamptz;
BEGIN
 IF p_user IS NULL OR p_tenant IS NULL OR p_store IS NULL
 OR public.autospy_v2_oem_runtime_candidate(p_oem,p_contract,p_decoder) IS NULL
 OR coalesce(length(trim(p_contract)),0) NOT BETWEEN 1 AND 300
 OR coalesce(length(trim(p_decoder)),0) NOT BETWEEN 1 AND 300 THEN RETURN NULL; END IF;
 deadline:=public.autospy_morning_authority_until_candidate(p_user,p_tenant,p_store,p_oem);
 IF deadline IS NULL OR deadline<=stamp THEN RETURN NULL; END IF;
 deadline:=least(deadline,stamp+interval '15 seconds');
 SELECT id INTO watchlist FROM public.autospy_watchlists
  WHERE tenant_id=p_tenant AND rooftop_id=p_store::text AND oem=p_oem AND status='active';
 IF NOT FOUND OR (SELECT count(*) FROM public.autospy_watchlists
  WHERE tenant_id=p_tenant AND rooftop_id=p_store::text AND oem=p_oem AND status='active')<>1 THEN RETURN NULL; END IF;
 SELECT * INTO delivery FROM public.autospy_morning_delivery_controls_v2_candidate
  WHERE watchlist_id=watchlist ORDER BY revision DESC LIMIT 1;
 IF NOT FOUND OR NOT delivery.enabled OR delivery.tenant_id<>p_tenant OR delivery.store_id<>p_store
 OR delivery.oem<>p_oem OR delivery.created_at>stamp OR delivery.valid_until<=stamp THEN RETURN NULL; END IF;
 SELECT * INTO policy FROM public.autospy_morning_policies_v2_candidate
  WHERE watchlist_id=watchlist ORDER BY revision DESC LIMIT 1;
 IF NOT FOUND OR policy.revision<>delivery.policy_revision OR NOT policy.enabled
 OR policy.tenant_id<>p_tenant OR policy.store_id<>p_store OR policy.oem<>p_oem
 OR policy.created_at>stamp OR policy.valid_until<=stamp
 OR policy.contract_ref IS DISTINCT FROM p_contract OR policy.decoder_revision IS DISTINCT FROM p_decoder
 THEN RETURN NULL; END IF;
 publisher_until:=public.autospy_morning_authority_until_candidate(policy.publisher_user_id,p_tenant,p_store,p_oem);
 IF publisher_until IS NULL OR publisher_until<=stamp THEN RETURN NULL; END IF;
 packet:=public.autospy_morning_current_packet_candidate(policy);
 fingerprint:=public.autospy_morning_source_fingerprint_candidate(packet);
 IF fingerprint IS NULL OR public.autospy_morning_packet_expiry_candidate(packet)<=stamp THEN RETURN NULL; END IF;
 deadline:=least(deadline,delivery.valid_until,policy.valid_until,publisher_until,
  public.autospy_morning_packet_expiry_candidate(packet));
 SELECT * INTO recipient_grant FROM public.autospy_accountability_grants
  WHERE tenant_id=p_tenant AND store_id=p_store AND user_id=p_user AND action='read_management';
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO publisher_grant FROM public.autospy_accountability_grants
  WHERE tenant_id=p_tenant AND store_id=p_store AND user_id=policy.publisher_user_id AND action='read_management';
 IF NOT FOUND THEN RETURN NULL; END IF;
 FOR item IN
  SELECT r AS report_row,i AS intent_row,
   least(r.expires_at,delivery.valid_until,r.due_at+make_interval(secs=>delivery.window_seconds)) AS available_until
  FROM public.autospy_morning_reports_v2_candidate r
  JOIN public.autospy_morning_notification_intents_v2_candidate i ON i.report_id=r.report_id
  WHERE r.tenant_id=p_tenant AND r.store_id=p_store AND r.oem=p_oem AND r.watchlist_id=watchlist
   AND r.policy_revision=policy.revision AND r.publisher_user_id=policy.publisher_user_id
   AND r.source_fingerprint=fingerprint AND r.published_at>=delivery.created_at AND r.published_at<=stamp
   AND i.recipient_user_id=p_user AND i.channel='in_app' AND i.state='held'
   AND i.recipient_member_id=recipient_grant.member_id
   AND i.recipient_membership_generation=recipient_grant.membership_generation
   AND i.recipient_grant_command_id=recipient_grant.lifecycle_command_id
   AND i.recipient_grant_revision=recipient_grant.lifecycle_revision
   AND i.condition IN ('scheduled','late') AND i.created_at<=stamp
   AND extract(isodow FROM r.local_date)::integer=ANY(policy.weekdays)
   AND r.due_at IS NOT NULL AND r.due_at<=stamp
   AND least(r.expires_at,delivery.valid_until,r.due_at+make_interval(secs=>delivery.window_seconds))>stamp
  ORDER BY r.published_at DESC,r.report_id DESC LIMIT 50 LOOP
  report:=item.report_row; intent:=item.intent_row;
  v_item_version:=public.autospy_morning_inbox_item_version_candidate(report,intent,delivery);
  SELECT min(s.seen_at) INTO first_seen FROM public.autospy_morning_seen_commands_v2_candidate s
   WHERE s.report_id=report.report_id AND s.recipient_user_id=p_user AND s.watchlist_id=watchlist
    AND s.delivery_revision=delivery.revision AND s.item_version=v_item_version;
  rows:=rows||jsonb_build_array(jsonb_build_object('reportId',report.report_id,'itemVersion',v_item_version,
   'reportDate',report.local_date,'timezone',report.timezone,'publishedAt',report.published_at,
   'dueAt',report.due_at,'expiresAt',item.available_until,'seenAt',first_seen));
  deadline:=least(deadline,item.available_until);
 END LOOP;
 -- An empty inbox may acquire a due item before its 15-second renewal. Bound
 -- that lease by the next already-published eligible due boundary as well.
 SELECT min(r.due_at) INTO next_due
 FROM public.autospy_morning_reports_v2_candidate r
 JOIN public.autospy_morning_notification_intents_v2_candidate i ON i.report_id=r.report_id
 WHERE r.tenant_id=p_tenant AND r.store_id=p_store AND r.oem=p_oem AND r.watchlist_id=watchlist
  AND r.policy_revision=policy.revision AND r.publisher_user_id=policy.publisher_user_id
  AND r.source_fingerprint=fingerprint AND r.published_at>=delivery.created_at AND r.published_at<=stamp
  AND i.recipient_user_id=p_user AND i.channel='in_app' AND i.state='held' AND i.condition IN ('scheduled','late')
  AND i.recipient_member_id=recipient_grant.member_id
  AND i.recipient_membership_generation=recipient_grant.membership_generation
  AND i.recipient_grant_command_id=recipient_grant.lifecycle_command_id
  AND i.recipient_grant_revision=recipient_grant.lifecycle_revision
  AND extract(isodow FROM r.local_date)::integer=ANY(policy.weekdays)
  AND r.due_at>stamp AND r.due_at<least(r.expires_at,delivery.valid_until);
 deadline:=least(deadline,next_due);
 IF deadline IS NULL OR deadline<=clock_timestamp() THEN RETURN NULL; END IF;
 scope:=jsonb_build_object('tenantId',p_tenant,'rooftopId',p_store,'oem',p_oem);
 catalog:=encode(sha256(convert_to(jsonb_build_object('scope',scope,'delivery',to_jsonb(delivery),
  'policy',to_jsonb(policy),'recipientGrant',to_jsonb(recipient_grant),'publisherGrant',to_jsonb(publisher_grant),
  'sourceFingerprint',fingerprint,'items',rows)::text,'UTF8')),'hex');
 RETURN jsonb_build_object('state','ready','scope',scope,'items',rows,'catalogFingerprint',catalog,'validUntil',deadline);
END $$;

CREATE OR REPLACE FUNCTION public.autospy_morning_inbox_lease_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_contract text,p_decoder text,p_catalog_fingerprint text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE result jsonb;
BEGIN
 IF p_catalog_fingerprint IS NULL OR p_catalog_fingerprint !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
 result:=public.autospy_morning_inbox_list_candidate(p_user,p_tenant,p_store,p_oem,p_contract,p_decoder);
 IF result IS NULL OR result->>'catalogFingerprint' IS DISTINCT FROM p_catalog_fingerprint
 OR (result->>'validUntil')::timestamptz<=clock_timestamp() THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('validUntil',(result->>'validUntil')::timestamptz);
END $$;

-- SHARE MODE locks need UPDATE, DELETE or TRUNCATE on the table. Taking them
-- here, as the table owner, lets a read-only runtime role hold the same
-- snapshot locks without being granted any write privilege. Fixed tables
-- only; the locks last until the caller's transaction ends.
CREATE OR REPLACE FUNCTION public.autospy_morning_inbox_seen_lock_candidate(p_stage integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_stage=1 THEN
  LOCK TABLE public.tenant_members IN SHARE MODE;
  LOCK TABLE public.autospy_release_controls IN SHARE MODE;
 ELSIF p_stage=2 THEN
  LOCK TABLE public.autospy_accountability_grants,public.dealer_stores,public.autospy_entitlements,
   public.autospy_watchlists,public.autospy_watchlist_members,public.autospy_directory,
   public.autospy_v2_license,public.vehicle_listings,public.autospy_own_price_admission_candidate,
   public.autospy_v2_factory_cache,public.autospy_v2_daily_claim,public.autospy_collection_runs,
   public.autospy_v2_run_observations,public.autospy_observations IN SHARE MODE;
 ELSE RAISE EXCEPTION 'invalid lock stage';
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.autospy_morning_inbox_seen_lock_candidate(integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.autospy_morning_inbox_seen_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_contract text,p_decoder text,
 p_report uuid,p_item_version text,p_command uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE report public.autospy_morning_reports_v2_candidate%ROWTYPE;
 intent public.autospy_morning_notification_intents_v2_candidate%ROWTYPE;
 delivery public.autospy_morning_delivery_controls_v2_candidate%ROWTYPE;
 replay public.autospy_morning_seen_commands_v2_candidate%ROWTYPE;
 request jsonb; catalog jsonb; item jsonb; first_seen timestamptz; stamp timestamptz; replayed boolean;
BEGIN
 IF p_user IS NULL OR p_tenant IS NULL OR p_store IS NULL
 OR public.autospy_v2_oem_runtime_candidate(p_oem,p_contract,p_decoder) IS NULL
 OR coalesce(length(trim(p_contract)),0) NOT BETWEEN 1 AND 300
 OR coalesce(length(trim(p_decoder)),0) NOT BETWEEN 1 AND 300 OR p_report IS NULL OR p_command IS NULL
 OR p_item_version IS NULL OR p_item_version !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
 -- Match the lifecycle command lock order. These short owner-only commands
 -- hold authority and source tables until commit, so a receipt describes one
 -- current source/authority snapshot, including insertion/deletion phantoms.
 PERFORM public.autospy_morning_inbox_seen_lock_candidate(1);
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy-morning-inbox-command:'||p_command::text,0));
 SELECT * INTO report FROM public.autospy_morning_reports_v2_candidate
  WHERE report_id=p_report AND tenant_id=p_tenant AND store_id=p_store AND oem=p_oem;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy-morning-watchlist:'||report.watchlist_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy-morning-inbox-item:'||p_user::text||':'||p_report::text,0));
 PERFORM public.autospy_morning_inbox_seen_lock_candidate(2);
 request:=jsonb_build_object('userId',p_user,'tenantId',p_tenant,'rooftopId',p_store,'oem',p_oem,
  'contract',p_contract,'decoder',p_decoder,'reportId',p_report,'itemVersion',p_item_version);
 SELECT * INTO replay FROM public.autospy_morning_seen_commands_v2_candidate WHERE command_id=p_command;
 replayed:=FOUND;
 IF replayed AND replay.request IS DISTINCT FROM request THEN RETURN NULL; END IF;
 -- Never authorize a replay from its receipt. Recompute after every lock wait
 -- and compare the current opaque item/version, binding and actual wall clock.
 catalog:=public.autospy_morning_inbox_list_candidate(p_user,p_tenant,p_store,p_oem,p_contract,p_decoder);
 IF catalog IS NULL THEN RETURN NULL; END IF;
 SELECT x INTO item FROM jsonb_array_elements(catalog->'items') x
  WHERE x->>'reportId'=p_report::text AND x->>'itemVersion'=p_item_version;
 IF item IS NULL OR (catalog->>'validUntil')::timestamptz<=clock_timestamp() THEN RETURN NULL; END IF;
 SELECT * INTO delivery FROM public.autospy_morning_delivery_controls_v2_candidate
  WHERE watchlist_id=report.watchlist_id ORDER BY revision DESC LIMIT 1;
 SELECT * INTO intent FROM public.autospy_morning_notification_intents_v2_candidate
  WHERE report_id=p_report AND recipient_user_id=p_user AND channel='in_app';
 IF NOT FOUND OR public.autospy_morning_inbox_item_version_candidate(report,intent,delivery) IS DISTINCT FROM p_item_version
 THEN RETURN NULL; END IF;
 IF replayed AND ROW(replay.recipient_member_id,replay.recipient_membership_generation,
  replay.recipient_grant_command_id,replay.recipient_grant_revision,replay.delivery_revision,replay.delivery_command_id)
  IS DISTINCT FROM ROW(intent.recipient_member_id,intent.recipient_membership_generation,
   intent.recipient_grant_command_id,intent.recipient_grant_revision,delivery.revision,delivery.command_id)
 THEN RETURN NULL; END IF;
 -- A post-write expiry fails inside a subtransaction so it cannot leave an
 -- acknowledgement behind when this function returns null. Unexpected errors
 -- still abort the entire command and are never treated as a replay request.
 BEGIN
  stamp:=clock_timestamp();
  IF (catalog->>'validUntil')::timestamptz<=stamp THEN RETURN NULL; END IF;
  first_seen:=(item->>'seenAt')::timestamptz;
  IF replayed THEN
   first_seen:=replay.seen_at;
  ELSE
   first_seen:=coalesce(first_seen,stamp);
   INSERT INTO public.autospy_morning_seen_commands_v2_candidate(command_id,tenant_id,store_id,oem,
    watchlist_id,delivery_revision,delivery_command_id,policy_revision,report_id,recipient_user_id,
    recipient_member_id,recipient_membership_generation,recipient_grant_command_id,recipient_grant_revision,
    item_version,request,database_actor,seen_at,recorded_at)
   VALUES(p_command,p_tenant,p_store,p_oem,report.watchlist_id,delivery.revision,delivery.command_id,
    report.policy_revision,p_report,p_user,intent.recipient_member_id,intent.recipient_membership_generation,
    intent.recipient_grant_command_id,intent.recipient_grant_revision,p_item_version,request,
    session_user::text,first_seen,clock_timestamp());
  END IF;
  catalog:=public.autospy_morning_inbox_list_candidate(p_user,p_tenant,p_store,p_oem,p_contract,p_decoder);
  IF catalog IS NULL OR (catalog->>'validUntil')::timestamptz<=clock_timestamp()
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(catalog->'items') x WHERE x->>'reportId'=p_report::text
    AND x->>'itemVersion'=p_item_version AND (x->>'seenAt')::timestamptz=first_seen)
  THEN RAISE no_data_found; END IF;
  RETURN jsonb_build_object('state','seen','scope',catalog->'scope','reportId',p_report,'seenAt',first_seen,
   'commandId',p_command,'replayed',replayed,'catalogFingerprint',catalog->>'catalogFingerprint',
   'validUntil',(catalog->>'validUntil')::timestamptz);
 EXCEPTION WHEN no_data_found THEN RETURN NULL;
 END;
END $$;

-- This proposal deliberately withholds every browser/service/preview privilege
-- even in a disposable database with permissive foundation default privileges.
DO $$ DECLARE f regprocedure; t text; BEGIN
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND (p.proname LIKE 'autospy_morning_inbox_%' OR p.proname LIKE 'autospy_morning_delivery_%') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f);
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
   EXECUTE format('REVOKE ALL ON FUNCTION %s FROM sandbox_exec',f);
  END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  FOREACH t IN ARRAY ARRAY['autospy_morning_delivery_controls_v2_candidate','autospy_morning_seen_commands_v2_candidate'] LOOP
   EXECUTE format('REVOKE ALL ON public.%I FROM sandbox_exec',t);
  END LOOP;
 END IF;
END $$;
COMMIT;
