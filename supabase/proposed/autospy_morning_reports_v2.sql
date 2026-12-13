-- Proposed owner-only V2 morning publications. NOT a production migration.
-- Apply after the live bridge/lease and management-grant lifecycle proposals.
-- No licensed packet, VIN, price, offer, factory payload, legacy report/outbox,
-- application grant, transport, provider request, schedule or policy is created.
BEGIN;

-- Every row is both the policy and its immutable command/history receipt.
-- No FK to mutable watchlists/members: historical metadata survives removal.
CREATE TABLE IF NOT EXISTS public.autospy_morning_policies_v2_candidate (
 watchlist_id uuid NOT NULL,
 revision bigint NOT NULL CHECK(revision>0),
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 oem text NOT NULL CHECK(oem IN ('CHEVROLET','INFINITI')),
 enabled boolean NOT NULL DEFAULT false,
 contract_ref text NOT NULL CHECK(length(trim(contract_ref)) BETWEEN 1 AND 300),
 decoder_revision text NOT NULL CHECK(length(trim(decoder_revision)) BETWEEN 1 AND 300),
 publisher_user_id uuid NOT NULL,
 recipient_user_ids uuid[] NOT NULL CHECK(cardinality(recipient_user_ids)<=100),
 timezone text NOT NULL,
 delivery_local_time time without time zone NOT NULL,
 weekdays integer[] NOT NULL CHECK(cardinality(weekdays) BETWEEN 1 AND 7),
 valid_until timestamptz NOT NULL CHECK(isfinite(valid_until)),
 command_id uuid NOT NULL UNIQUE,
 actor_id uuid NOT NULL,
 actor_member_id uuid NOT NULL,
 actor_membership_generation uuid NOT NULL,
 database_actor text NOT NULL,
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 1000),
 request jsonb NOT NULL CHECK(jsonb_typeof(request)='object'),
 created_at timestamptz NOT NULL CHECK(isfinite(created_at) AND valid_until>created_at),
 PRIMARY KEY(watchlist_id,revision)
);
CREATE INDEX IF NOT EXISTS autospy_morning_policy_scope_v2_candidate
 ON public.autospy_morning_policies_v2_candidate(tenant_id,store_id,oem,created_at DESC);

CREATE TABLE IF NOT EXISTS public.autospy_morning_reports_v2_candidate (
 report_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 oem text NOT NULL CHECK(oem IN ('CHEVROLET','INFINITI')),
 watchlist_id uuid NOT NULL,
 policy_revision bigint NOT NULL CHECK(policy_revision>0),
 publisher_user_id uuid NOT NULL,
 local_date date NOT NULL,
 timezone text NOT NULL,
 delivery_local_time time without time zone NOT NULL,
 due_at timestamptz CHECK(isfinite(due_at)),
 published_at timestamptz NOT NULL CHECK(isfinite(published_at)),
 report_as_of timestamptz NOT NULL CHECK(isfinite(report_as_of)),
 expires_at timestamptz NOT NULL CHECK(isfinite(expires_at) AND expires_at>published_at),
 watchlist_version bigint NOT NULL CHECK(watchlist_version>0),
 watchlist_fingerprint text NOT NULL CHECK(watchlist_fingerprint ~ '^[0-9a-f]{32}$'),
 source_fingerprint text NOT NULL CHECK(source_fingerprint ~ '^[0-9a-f]{64}$'),
 UNIQUE(watchlist_id,policy_revision,local_date,source_fingerprint)
);
CREATE INDEX IF NOT EXISTS autospy_morning_report_scope_v2_candidate
 ON public.autospy_morning_reports_v2_candidate(tenant_id,store_id,oem,published_at DESC,report_id DESC);

CREATE TABLE IF NOT EXISTS public.autospy_morning_notification_intents_v2_candidate (
 report_id uuid NOT NULL REFERENCES public.autospy_morning_reports_v2_candidate(report_id),
 recipient_user_id uuid NOT NULL,
 recipient_member_id uuid NOT NULL,
 recipient_membership_generation uuid NOT NULL,
 recipient_grant_command_id uuid NOT NULL,
 recipient_grant_revision bigint NOT NULL CHECK(recipient_grant_revision>0),
 channel text NOT NULL DEFAULT 'in_app' CHECK(channel='in_app'),
 state text NOT NULL DEFAULT 'held' CHECK(state='held'),
 condition text NOT NULL CHECK(condition IN
  ('scheduled','late','expires_before_due','weekday_excluded','local_time_unavailable')),
 created_at timestamptz NOT NULL CHECK(isfinite(created_at)),
 PRIMARY KEY(report_id,recipient_user_id,channel)
);

ALTER TABLE public.autospy_morning_policies_v2_candidate ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_morning_reports_v2_candidate ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_morning_notification_intents_v2_candidate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_morning_policies_v2_candidate,
 public.autospy_morning_reports_v2_candidate,public.autospy_morning_notification_intents_v2_candidate
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.autospy_morning_immutable_candidate()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'AutoSpy morning metadata is append-only'; END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['autospy_morning_policies_v2_candidate','autospy_morning_reports_v2_candidate',
  'autospy_morning_notification_intents_v2_candidate'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS morning_no_change ON public.%I',t);
  EXECUTE format('CREATE TRIGGER morning_no_change BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.autospy_morning_immutable_candidate()',t);
  EXECUTE format('DROP TRIGGER IF EXISTS morning_no_truncate ON public.%I',t);
  EXECUTE format('CREATE TRIGGER morning_no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.autospy_morning_immutable_candidate()',t);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_morning_policy_configure_candidate(
 p_watchlist uuid,p_enabled boolean,p_contract text,p_decoder text,p_publisher uuid,p_recipients uuid[],
 p_timezone text,p_delivery_time text,p_weekdays integer[],p_valid_until timestamptz,
 p_expected_revision bigint,p_command uuid,p_reason text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE w public.autospy_watchlists%ROWTYPE; a public.tenant_members%ROWTYPE;
 prior public.autospy_morning_policies_v2_candidate%ROWTYPE;
 replay public.autospy_morning_policies_v2_candidate%ROWTYPE;
 recipients uuid[]; days integer[]; request jsonb; stamp timestamptz; revision bigint;
BEGIN
 IF p_watchlist IS NULL OR p_enabled IS NULL OR p_publisher IS NULL OR p_command IS NULL
 OR p_expected_revision IS NULL OR p_expected_revision<0
 OR p_recipients IS NULL OR cardinality(p_recipients)>100
 OR EXISTS(SELECT 1 FROM unnest(p_recipients) x WHERE x IS NULL)
 OR p_weekdays IS NULL OR cardinality(p_weekdays) NOT BETWEEN 1 AND 7
 OR EXISTS(SELECT 1 FROM unnest(p_weekdays) x WHERE x IS NULL OR x NOT BETWEEN 1 AND 7)
 OR coalesce(length(trim(p_contract)),0) NOT BETWEEN 1 AND 300
 OR coalesce(length(trim(p_decoder)),0) NOT BETWEEN 1 AND 300
 OR coalesce(length(trim(p_reason)),0) NOT BETWEEN 3 AND 1000
 OR p_delivery_time IS NULL OR p_delivery_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
 OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_timezone)
 OR p_valid_until IS NULL OR NOT isfinite(p_valid_until) THEN
  RAISE EXCEPTION 'invalid morning policy command';
 END IF;
 SELECT coalesce(array_agg(DISTINCT x ORDER BY x),'{}'::uuid[]) INTO recipients FROM unnest(p_recipients) x;
 SELECT array_agg(DISTINCT x ORDER BY x) INTO days FROM unnest(p_weekdays) x;
 IF cardinality(recipients)<>cardinality(p_recipients) OR cardinality(days)<>cardinality(p_weekdays)
 THEN RAISE EXCEPTION 'duplicate morning policy recipient or weekday'; END IF;
 -- Same lock order for policy/publication. Membership authority cannot be
 -- changed while this command records the authenticated actor and scope.
 LOCK TABLE public.tenant_members IN SHARE MODE;
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy-morning-command:'||p_command::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy-morning-watchlist:'||p_watchlist::text,0));
 SELECT * INTO w FROM public.autospy_watchlists WHERE id=p_watchlist FOR SHARE;
 IF NOT FOUND OR public.autospy_v2_oem_runtime_candidate(w.oem,trim(p_contract),trim(p_decoder)) IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.dealer_stores s
  WHERE s.id::text=w.rooftop_id AND s.tenant_id=w.tenant_id AND s.status='active')
 THEN RAISE EXCEPTION 'morning physical watchlist unavailable'; END IF;
 a:=public.autospy_management_actor_candidate(w.tenant_id);
 request:=jsonb_build_object('watchlistId',p_watchlist,'enabled',p_enabled,'contract',trim(p_contract),
  'decoder',trim(p_decoder),'publisher',p_publisher,'recipients',recipients,'timezone',p_timezone,
  'deliveryTime',p_delivery_time,'weekdays',days,'validUntil',p_valid_until,
  'expectedRevision',p_expected_revision,'reason',trim(p_reason));
 SELECT * INTO replay FROM public.autospy_morning_policies_v2_candidate WHERE command_id=p_command;
 IF FOUND THEN
  IF replay.request IS DISTINCT FROM request OR replay.actor_id IS DISTINCT FROM a.user_id
   THEN RAISE EXCEPTION 'morning command id conflicts'; END IF;
  RETURN jsonb_build_object('commandId',p_command,'revision',replay.revision,'replayed',true);
 END IF;
 SELECT p.* INTO prior FROM public.autospy_morning_policies_v2_candidate p
  WHERE p.watchlist_id=p_watchlist ORDER BY p.revision DESC LIMIT 1;
 revision:=coalesce(prior.revision,0);
 IF revision<>p_expected_revision THEN RAISE EXCEPTION 'morning policy revision is stale'; END IF;
 stamp:=clock_timestamp();
 IF p_valid_until<=stamp THEN RAISE EXCEPTION 'morning policy must have finite future validity'; END IF;
 IF p_enabled AND (w.status<>'active' OR NOT public.autospy_accountability_authorized_candidate(
  p_publisher,w.tenant_id,w.rooftop_id::uuid,w.oem,'read_management'))
 THEN RAISE EXCEPTION 'morning publisher authority unavailable'; END IF;
 INSERT INTO public.autospy_morning_policies_v2_candidate(watchlist_id,revision,tenant_id,store_id,oem,
  enabled,contract_ref,decoder_revision,publisher_user_id,recipient_user_ids,timezone,delivery_local_time,
  weekdays,valid_until,command_id,actor_id,actor_member_id,actor_membership_generation,database_actor,
  reason,request,created_at)
 VALUES(w.id,revision+1,w.tenant_id,w.rooftop_id::uuid,w.oem,p_enabled,trim(p_contract),trim(p_decoder),
  p_publisher,recipients,p_timezone,p_delivery_time::time,days,p_valid_until,p_command,a.user_id,a.id,
  a.autospy_authority_generation,session_user::text,trim(p_reason),request,stamp);
 RETURN jsonb_build_object('commandId',p_command,'revision',revision+1,'replayed',false);
END $$;

-- A nonexistent spring-forward wall time is unavailable rather than silently
-- shifted. PostgreSQL resolves an ambiguous fall-back time to standard time
-- (the later occurrence), which these candidate policies explicitly document.
CREATE OR REPLACE FUNCTION public.autospy_morning_due_candidate(p_day date,p_zone text,p_time time)
RETURNS timestamptz LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE local_stamp timestamp; result timestamptz;
BEGIN
 IF p_day IS NULL OR p_time IS NULL OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_zone)
 THEN RETURN NULL; END IF;
 local_stamp:=p_day+p_time; result:=local_stamp AT TIME ZONE p_zone;
 IF result AT TIME ZONE p_zone IS DISTINCT FROM local_stamp THEN RETURN NULL; END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_morning_source_fingerprint_candidate(p_packet jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN p_packet->>'state'='ready'
  THEN encode(sha256(convert_to((p_packet-'asOf')::text,'UTF8')),'hex') END
$$;

CREATE OR REPLACE FUNCTION public.autospy_morning_intent_condition_candidate(
 p_day date,p_weekdays integer[],p_due timestamptz,p_expires timestamptz,p_published timestamptz
) RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN NOT extract(isodow FROM p_day)::integer=ANY(p_weekdays) THEN 'weekday_excluded'
  WHEN p_due IS NULL THEN 'local_time_unavailable' WHEN p_expires<=p_due THEN 'expires_before_due'
  WHEN p_published>p_due THEN 'late' ELSE 'scheduled' END
$$;

CREATE OR REPLACE FUNCTION public.autospy_morning_authority_until_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text
) RETURNS timestamptz LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE result timestamptz;
BEGIN
 IF NOT public.autospy_accountability_authorized_candidate(p_user,p_tenant,p_store,p_oem,'read_management')
 THEN RETURN NULL; END IF;
 SELECT least(g.expires_at,e.paid_through) INTO result
 FROM public.autospy_accountability_grants g JOIN public.autospy_entitlements e
 ON e.tenant_id=g.tenant_id AND e.rooftop_id=g.store_id::text AND e.oem=p_oem
 WHERE g.tenant_id=p_tenant AND g.store_id=p_store AND g.user_id=p_user AND g.action='read_management';
 IF result<=statement_timestamp() THEN RETURN NULL; END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_morning_packet_expiry_candidate(p_packet jsonb)
RETURNS timestamptz LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE result timestamptz; item jsonb;
BEGIN
 IF p_packet->>'state' IS DISTINCT FROM 'ready' THEN RETURN NULL; END IF;
 result:=(p_packet->>'licenseExpiresAt')::timestamptz;
 -- Current competitor manifests are UTC-day scoped. A response cannot carry
 -- that evidence through midnight even when its 24-hour window ends later.
 result:=least(result,((date_trunc('day',(p_packet->>'asOf')::timestamptz AT TIME ZONE 'UTC')
  +interval '1 day') AT TIME ZONE 'UTC'));
 FOR item IN SELECT value FROM jsonb_array_elements(p_packet->'own') LOOP
  result:=least(result,(item->>'priceExpiresAt')::timestamptz,
   (item->>'priceObservedAt')::timestamptz+interval '24 hours',(item->>'factoryExpiresAt')::timestamptz);
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(p_packet->'competitors') LOOP
  result:=least(result,(item->>'expiresAt')::timestamptz,
   (item#>>'{evidence,observedAt}')::timestamptz+interval '24 hours',(item->>'factoryExpiresAt')::timestamptz);
 END LOOP;
 IF result IS NULL OR NOT isfinite(result) THEN RETURN NULL; END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_morning_current_packet_candidate(
 p_policy public.autospy_morning_policies_v2_candidate
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE packet jsonb;
BEGIN
 IF NOT p_policy.enabled OR p_policy.created_at>statement_timestamp() OR p_policy.valid_until<=statement_timestamp()
 OR EXISTS(SELECT 1 FROM public.autospy_morning_policies_v2_candidate p
  WHERE p.watchlist_id=p_policy.watchlist_id AND p.revision>p_policy.revision)
 OR NOT EXISTS(SELECT 1 FROM public.autospy_watchlists w WHERE w.id=p_policy.watchlist_id
  AND w.tenant_id=p_policy.tenant_id AND w.rooftop_id=p_policy.store_id::text AND w.oem=p_policy.oem AND w.status='active')
 OR public.autospy_morning_authority_until_candidate(p_policy.publisher_user_id,
  p_policy.tenant_id,p_policy.store_id,p_policy.oem) IS NULL THEN RETURN NULL; END IF;
 packet:=public.autospy_live_inventory_bridge_candidate(p_policy.publisher_user_id,p_policy.tenant_id,
  p_policy.store_id,p_policy.oem,p_policy.contract_ref,p_policy.decoder_revision);
 IF packet->>'state' IS DISTINCT FROM 'ready' THEN RETURN NULL; END IF;
 RETURN packet;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_morning_report_publish_candidate(
 p_watchlist uuid,p_contract text,p_decoder text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE policy public.autospy_morning_policies_v2_candidate%ROWTYPE;
 report public.autospy_morning_reports_v2_candidate%ROWTYPE;
 grant_row public.autospy_accountability_grants%ROWTYPE;
 packet jsonb; fingerprint text; expiry timestamptz; stamp timestamptz; due timestamptz;
 day date; condition text; recipient uuid; held integer; publisher_until timestamptz;
BEGIN
 IF p_watchlist IS NULL OR coalesce(trim(p_contract),'')='' OR coalesce(trim(p_decoder),'')='' THEN RETURN NULL; END IF;
 LOCK TABLE public.tenant_members IN SHARE MODE;
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy-morning-watchlist:'||p_watchlist::text,0));
 SELECT * INTO policy FROM public.autospy_morning_policies_v2_candidate
 WHERE watchlist_id=p_watchlist ORDER BY revision DESC LIMIT 1;
 IF NOT FOUND OR policy.contract_ref IS DISTINCT FROM p_contract OR policy.decoder_revision IS DISTINCT FROM p_decoder
 THEN RETURN NULL; END IF;
 packet:=public.autospy_morning_current_packet_candidate(policy);
 IF packet IS NULL THEN RETURN NULL; END IF;
 publisher_until:=public.autospy_morning_authority_until_candidate(policy.publisher_user_id,
  policy.tenant_id,policy.store_id,policy.oem);
 expiry:=least(policy.valid_until,public.autospy_morning_packet_expiry_candidate(packet));
 stamp:=clock_timestamp();
 IF publisher_until IS NULL OR publisher_until<=stamp OR expiry IS NULL OR expiry<=stamp
 OR (packet->>'asOf')::timestamptz>stamp THEN RETURN NULL; END IF;
 day:=(stamp AT TIME ZONE policy.timezone)::date;
 fingerprint:=public.autospy_morning_source_fingerprint_candidate(packet);
 SELECT * INTO report FROM public.autospy_morning_reports_v2_candidate
 WHERE watchlist_id=p_watchlist AND policy_revision=policy.revision AND local_date=day AND source_fingerprint=fingerprint;
 IF FOUND THEN
  SELECT count(*) INTO held FROM public.autospy_morning_notification_intents_v2_candidate WHERE report_id=report.report_id;
  RETURN jsonb_build_object('state','replayed','reportId',report.report_id,'publishedAt',report.published_at,
   'expiresAt',report.expires_at,'notificationsHeld',held);
 END IF;
 due:=public.autospy_morning_due_candidate(day,policy.timezone,policy.delivery_local_time);
 condition:=public.autospy_morning_intent_condition_candidate(day,policy.weekdays,due,expiry,stamp);
 INSERT INTO public.autospy_morning_reports_v2_candidate(tenant_id,store_id,oem,watchlist_id,policy_revision,
  publisher_user_id,local_date,timezone,delivery_local_time,due_at,published_at,report_as_of,expires_at,
  watchlist_version,watchlist_fingerprint,source_fingerprint)
 VALUES(policy.tenant_id,policy.store_id,policy.oem,p_watchlist,policy.revision,policy.publisher_user_id,day,
  policy.timezone,policy.delivery_local_time,due,stamp,(packet->>'asOf')::timestamptz,expiry,
  (packet->>'watchlistVersion')::bigint,packet->>'watchlistFingerprint',fingerprint) RETURNING * INTO report;
 -- Explicit preferences do not grant access. Only recipients with a current
 -- explicit grant get an intent; publication remains useful to other readers.
 FOREACH recipient IN ARRAY policy.recipient_user_ids LOOP
  SELECT * INTO grant_row FROM public.autospy_accountability_grants g
   WHERE g.tenant_id=policy.tenant_id AND g.store_id=policy.store_id
   AND g.user_id=recipient AND g.action='read_management' FOR SHARE;
  IF NOT FOUND THEN CONTINUE; END IF;
  IF public.autospy_morning_authority_until_candidate(recipient,policy.tenant_id,policy.store_id,policy.oem)>clock_timestamp() THEN
   INSERT INTO public.autospy_morning_notification_intents_v2_candidate(report_id,recipient_user_id,
    recipient_member_id,recipient_membership_generation,recipient_grant_command_id,recipient_grant_revision,condition,created_at)
   VALUES(report.report_id,recipient,grant_row.member_id,grant_row.membership_generation,
    grant_row.lifecycle_command_id,grant_row.lifecycle_revision,condition,stamp);
  END IF;
 END LOOP;
 SELECT count(*) INTO held FROM public.autospy_morning_notification_intents_v2_candidate WHERE report_id=report.report_id;
 RETURN jsonb_build_object('state','published','reportId',report.report_id,'publishedAt',report.published_at,
  'expiresAt',report.expires_at,'notificationsHeld',held);
END $$;

CREATE OR REPLACE FUNCTION public.autospy_morning_report_metadata_candidate(
 p_report public.autospy_morning_reports_v2_candidate,p_status text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
BEGIN
 RETURN jsonb_build_object('reportId',p_report.report_id,
  'scope',jsonb_build_object('tenantId',p_report.tenant_id,'rooftopId',p_report.store_id,'oem',p_report.oem),
  'watchlistId',p_report.watchlist_id,'policyRevision',p_report.policy_revision,'localDate',p_report.local_date,
  'timezone',p_report.timezone,'deliveryRequestedLocalTime',to_char(date '2000-01-01'+p_report.delivery_local_time,'HH24:MI'),
  'dueAt',p_report.due_at,'publishedAt',p_report.published_at,'reportAsOf',p_report.report_as_of,'expiresAt',p_report.expires_at,
  'watchlistVersion',p_report.watchlist_version,'watchlistFingerprint',p_report.watchlist_fingerprint,
  'sourceFingerprint',p_report.source_fingerprint,'notificationState','held','status',p_status);
END;
$$;

CREATE OR REPLACE FUNCTION public.autospy_morning_report_read_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_contract text,p_decoder text,p_report uuid
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE report public.autospy_morning_reports_v2_candidate%ROWTYPE;
 policy public.autospy_morning_policies_v2_candidate%ROWTYPE; packet jsonb;
BEGIN
 IF public.autospy_morning_authority_until_candidate(p_user,p_tenant,p_store,p_oem) IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO report FROM public.autospy_morning_reports_v2_candidate WHERE report_id=p_report
  AND tenant_id=p_tenant AND store_id=p_store AND oem=p_oem AND expires_at>statement_timestamp();
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO policy FROM public.autospy_morning_policies_v2_candidate
  WHERE watchlist_id=report.watchlist_id ORDER BY revision DESC LIMIT 1;
 IF NOT FOUND OR policy.revision<>report.policy_revision OR policy.contract_ref IS DISTINCT FROM p_contract
 OR policy.decoder_revision IS DISTINCT FROM p_decoder THEN RETURN NULL; END IF;
 packet:=public.autospy_morning_current_packet_candidate(policy);
 IF packet IS NULL OR public.autospy_morning_source_fingerprint_candidate(packet) IS DISTINCT FROM report.source_fingerprint
 OR public.autospy_morning_packet_expiry_candidate(packet)<=statement_timestamp() THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('state','ready','metadata',public.autospy_morning_report_metadata_candidate(report,'ready'),'packet',packet);
END $$;

CREATE OR REPLACE FUNCTION public.autospy_morning_report_list_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_contract text,p_decoder text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE policy public.autospy_morning_policies_v2_candidate%ROWTYPE;
 report public.autospy_morning_reports_v2_candidate%ROWTYPE; packet jsonb; scope jsonb;
 rows jsonb:='[]'::jsonb; fingerprint text; catalog text; status text;
 deadline timestamptz; publisher_until timestamptz; stamp timestamptz:=statement_timestamp();
BEGIN
 deadline:=public.autospy_morning_authority_until_candidate(p_user,p_tenant,p_store,p_oem);
 IF deadline IS NULL THEN RETURN NULL; END IF;
 deadline:=least(deadline,stamp+interval '15 seconds');
 SELECT p.* INTO policy FROM public.autospy_morning_policies_v2_candidate p
 JOIN public.autospy_watchlists w ON w.id=p.watchlist_id AND w.tenant_id=p.tenant_id
  AND w.rooftop_id=p.store_id::text AND w.oem=p.oem
 WHERE p.tenant_id=p_tenant AND p.store_id=p_store AND p.oem=p_oem ORDER BY p.revision DESC LIMIT 1;
 IF NOT FOUND OR policy.contract_ref IS DISTINCT FROM p_contract OR policy.decoder_revision IS DISTINCT FROM p_decoder
 THEN RETURN NULL; END IF;
 packet:=public.autospy_morning_current_packet_candidate(policy);
 fingerprint:=public.autospy_morning_source_fingerprint_candidate(packet);
 IF packet IS NOT NULL THEN
  publisher_until:=public.autospy_morning_authority_until_candidate(policy.publisher_user_id,p_tenant,p_store,p_oem);
  deadline:=least(deadline,publisher_until,policy.valid_until,public.autospy_morning_packet_expiry_candidate(packet));
 END IF;
 FOR report IN SELECT * FROM public.autospy_morning_reports_v2_candidate r
  WHERE r.tenant_id=p_tenant AND r.store_id=p_store AND r.oem=p_oem
  ORDER BY r.published_at DESC,r.report_id DESC LIMIT 50 LOOP
  status:=CASE WHEN report.expires_at<=stamp THEN 'expired'
   WHEN report.watchlist_id<>policy.watchlist_id OR report.policy_revision<>policy.revision THEN 'superseded'
   WHEN fingerprint IS NULL OR report.source_fingerprint<>fingerprint THEN 'unavailable' ELSE 'ready' END;
  IF status='ready' THEN deadline:=least(deadline,report.expires_at); END IF;
  rows:=rows||jsonb_build_array(public.autospy_morning_report_metadata_candidate(report,status));
 END LOOP;
 IF deadline<=stamp THEN RETURN NULL; END IF;
 scope:=jsonb_build_object('tenantId',p_tenant,'rooftopId',p_store,'oem',p_oem);
 -- Do not include the moving lease deadline or packet.asOf in this digest.
 catalog:=encode(sha256(convert_to(jsonb_build_object('scope',scope,'policy',to_jsonb(policy),
  'sourceFingerprint',fingerprint,'reports',rows)::text,'UTF8')),'hex');
 RETURN jsonb_build_object('state','ready','scope',scope,'reports',rows,'catalogFingerprint',catalog,'validUntil',deadline);
END $$;

CREATE OR REPLACE FUNCTION public.autospy_morning_report_lease_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_contract text,p_decoder text,p_report uuid,p_source_fingerprint text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE result jsonb; policy public.autospy_morning_policies_v2_candidate%ROWTYPE; deadline timestamptz;
BEGIN
 IF p_source_fingerprint IS NULL OR p_source_fingerprint !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
 result:=public.autospy_morning_report_read_candidate(p_user,p_tenant,p_store,p_oem,p_contract,p_decoder,p_report);
 IF result IS NULL OR result#>>'{metadata,sourceFingerprint}' IS DISTINCT FROM p_source_fingerprint THEN RETURN NULL; END IF;
 SELECT * INTO policy FROM public.autospy_morning_policies_v2_candidate
  WHERE watchlist_id=(result#>>'{metadata,watchlistId}')::uuid ORDER BY revision DESC LIMIT 1;
 deadline:=least(statement_timestamp()+interval '15 seconds',(result#>>'{metadata,expiresAt}')::timestamptz,
  policy.valid_until,public.autospy_morning_packet_expiry_candidate(result->'packet'),
  public.autospy_morning_authority_until_candidate(p_user,p_tenant,p_store,p_oem),
  public.autospy_morning_authority_until_candidate(policy.publisher_user_id,p_tenant,p_store,p_oem));
 IF deadline IS NULL OR deadline<=statement_timestamp() THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('validUntil',deadline);
END $$;

CREATE OR REPLACE FUNCTION public.autospy_morning_report_list_lease_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_contract text,p_decoder text,p_catalog_fingerprint text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE result jsonb;
BEGIN
 IF p_catalog_fingerprint IS NULL OR p_catalog_fingerprint !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
 result:=public.autospy_morning_report_list_candidate(p_user,p_tenant,p_store,p_oem,p_contract,p_decoder);
 IF result IS NULL OR result->>'catalogFingerprint' IS DISTINCT FROM p_catalog_fingerprint THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('validUntil',(result->>'validUntil')::timestamptz);
END $$;

-- An intent is an immutable held preference, not a delivery or authority grant.
-- The trusted adapter must derive p_user from verified authentication exactly
-- as for list/read. No browser/application role can invoke this candidate RPC.
CREATE OR REPLACE FUNCTION public.autospy_morning_notification_list_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_contract text,p_decoder text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE catalog jsonb; rows jsonb;
BEGIN
 catalog:=public.autospy_morning_report_list_candidate(p_user,p_tenant,p_store,p_oem,p_contract,p_decoder);
 IF catalog IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('reportId',i.report_id,'channel',i.channel,'state',i.state,
  'condition',i.condition,'dueAt',r.due_at) ORDER BY r.published_at DESC,r.report_id DESC),'[]'::jsonb)
 INTO rows FROM public.autospy_morning_notification_intents_v2_candidate i
 JOIN public.autospy_morning_reports_v2_candidate r ON r.report_id=i.report_id
 JOIN public.autospy_accountability_grants g ON g.tenant_id=r.tenant_id AND g.store_id=r.store_id
  AND g.user_id=i.recipient_user_id AND g.action='read_management'
  AND g.member_id=i.recipient_member_id AND g.membership_generation=i.recipient_membership_generation
  AND g.lifecycle_command_id=i.recipient_grant_command_id AND g.lifecycle_revision=i.recipient_grant_revision
 JOIN jsonb_array_elements(catalog->'reports') m ON (m->>'reportId')::uuid=i.report_id AND m->>'status'='ready'
 WHERE i.recipient_user_id=p_user AND r.tenant_id=p_tenant AND r.store_id=p_store AND r.oem=p_oem;
 RETURN jsonb_build_object('state','held','intents',rows);
END $$;

-- Explicitly override permissive scratch/host default privileges. No service,
-- browser or preview executor receives an execute/table grant from this file.
DO $$ DECLARE f regprocedure; role_name text; t text; BEGIN
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname LIKE 'autospy_morning_%' LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f);
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
   EXECUTE format('REVOKE ALL ON FUNCTION %s FROM sandbox_exec',f);
  END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  FOREACH t IN ARRAY ARRAY['autospy_morning_policies_v2_candidate','autospy_morning_reports_v2_candidate',
   'autospy_morning_notification_intents_v2_candidate'] LOOP
   EXECUTE format('REVOKE ALL ON public.%I FROM sandbox_exec',t);
  END LOOP;
 END IF;
END $$;
COMMIT;
