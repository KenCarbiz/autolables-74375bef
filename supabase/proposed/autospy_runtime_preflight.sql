-- Read-only preflight for the AutoSpy runtime install package. Changes
-- nothing (READ ONLY transaction). Entry points (the *_candidate functions)
-- must still be owner-only; capacity and watchlist selection are service-only
-- by their own migrations and are only checked for existence. Prints one JSON report; every "ok" must be
-- true before any install step is requested. Never invents a value: a missing
-- object is reported as missing.
BEGIN READ ONLY;
WITH fn(sig) AS (VALUES
 ('public.autospy_accountability_authorized_candidate(uuid,uuid,uuid,text,text)'),
 ('public.autospy_v2_oem_runtime_candidate(text,text,text)'),
 ('public.autospy_live_inventory_bridge_candidate(uuid,uuid,uuid,text,text,text)'),
 ('public.autospy_live_dashboard_lease_candidate(uuid,uuid,uuid,text,text,bigint,text)'),
 ('public.autospy_management_grant_provision_candidate(uuid,uuid,text,uuid,text,timestamp with time zone,bigint,uuid,text)'),
 ('public.autospy_management_grant_revoke_candidate(uuid,uuid,uuid,text,bigint,uuid,text)'),
 ('public.autospy_morning_report_read_candidate(uuid,uuid,uuid,text,text,text,uuid)'),
 ('public.autospy_morning_inbox_seen_candidate(uuid,uuid,uuid,text,text,text,uuid,text,uuid)'),
 ('public.autospy_morning_inbox_seen_lock_candidate(integer)'),
 ('public.autospy_existing_dealer_readiness_read_candidate(uuid,uuid,uuid,text)'),
 ('public.autospy_v2_competitor_capacity(uuid,text,text)'),
 ('public.autospy_watchlist_select_competitors(uuid,text,text,uuid,integer,text[],jsonb,uuid)'),
 ('public.autospy_management_auth_uid_candidate()'),
 ('auth.uid()')),
tab(name) AS (VALUES ('public.tenant_members'),('public.dealer_stores'),('public.vehicle_listings'),('public.store_inventory'),
 ('public.inventory_store_snapshots'),('public.inventory_source_mappings'),('public.inventory_feed_bindings'),('public.inventory_feed_runs'),
 ('public.inventory_store_state'),('public.inventory_snapshot_vehicles'),('public.inventory_feed_controls'),
 ('public.autospy_entitlements'),('public.autospy_watchlists'),('public.autospy_competitor_tiers'),('public.autospy_v2_license')),
checks AS (
 SELECT 'postgres_version' k, to_jsonb(current_setting('server_version')) v, current_setting('server_version_num')::int>=150000 ok
 UNION ALL SELECT 'installer_can_create_roles', to_jsonb(current_user::text), (SELECT rolcreaterole OR rolsuper FROM pg_roles WHERE rolname=current_user)
 UNION ALL SELECT 'missing_functions', coalesce(jsonb_agg(sig) FILTER (WHERE to_regprocedure(sig) IS NULL),'[]'), bool_and(to_regprocedure(sig) IS NOT NULL) FROM fn
 UNION ALL SELECT 'missing_tables', coalesce(jsonb_agg(name) FILTER (WHERE to_regclass(name) IS NULL),'[]'), bool_and(to_regclass(name) IS NOT NULL) FROM tab
 UNION ALL SELECT 'runtime_roles_absent', coalesce(jsonb_agg(rolname),'[]'), count(*)=0 FROM pg_roles WHERE rolname IN ('autospy_runtime','autospy_grant_admin')
 UNION ALL SELECT 'boundary_policies_absent', to_jsonb(count(*)), count(*)=0 FROM pg_policy WHERE polname LIKE 'autospy_boundary_%'
 UNION ALL SELECT 'entry_points_owner_only', coalesce(jsonb_agg(sig) FILTER (WHERE bad),'[]'), NOT coalesce(bool_or(bad),false) FROM (
   SELECT sig, has_function_privilege('service_role',to_regprocedure(sig),'EXECUTE') OR has_function_privilege('authenticated',to_regprocedure(sig),'EXECUTE')
    OR has_function_privilege('anon',to_regprocedure(sig),'EXECUTE') AS bad FROM fn WHERE to_regprocedure(sig) IS NOT NULL AND sig LIKE '%candidate(%') x
 UNION ALL SELECT 'release_global_enabled', to_jsonb((SELECT enabled FROM public.autospy_release_controls WHERE scope='global')), true
 UNION ALL SELECT 'sandbox_exec_writable_autospy_tables', to_jsonb(count(*)), count(*)=0 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relkind='r' AND c.relname LIKE 'autospy%' AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec')
   AND has_table_privilege('sandbox_exec',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE')
 UNION ALL SELECT 'sandbox_exec_readable_autospy_relations', coalesce(jsonb_agg(c.relname ORDER BY c.relname),'[]'), count(*)=0 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S') AND c.relname LIKE 'autospy%' AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec')
   AND (CASE WHEN c.relkind='S' THEN has_sequence_privilege('sandbox_exec',c.oid,'USAGE,SELECT,UPDATE') ELSE has_table_privilege('sandbox_exec',c.oid,'SELECT') END)
 UNION ALL SELECT 'live_oem_certifications', coalesce((SELECT jsonb_agg(jsonb_build_object('oem',oem,'contract',contract_ref,'decoder',decoder_revision,'expires',expires_at))
   FROM public.autospy_v2_oem_runtime_certification_candidate WHERE revoked_at IS NULL AND expires_at>now()),'[]'), true)
SELECT jsonb_pretty(jsonb_build_object('schema','autospy-runtime-preflight/1','at',now(),'ok',bool_and(ok),
 'checks',jsonb_object_agg(k,jsonb_build_object('ok',ok,'value',v)))) FROM checks;
ROLLBACK;
