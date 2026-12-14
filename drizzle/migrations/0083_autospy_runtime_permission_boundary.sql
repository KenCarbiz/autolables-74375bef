-- Proposed AutoSpy runtime permission boundary. NOT a production migration.
-- Install only after every proposal it names (see docs/autospy/runtime-install.md)
-- and only with explicit production scope clearance. Rollback:
-- autospy_runtime_permission_boundary.rollback.sql.
--
-- Until now every proposed AutoSpy function was owner-only, so no deployed
-- caller could reach it. This grants the narrowest working path:
--
-- 1. Authenticated staff reads. Edge functions authenticate the bearer and
--    pass that user id. The ten read entry points below become SECURITY
--    DEFINER functions owned by autospy_runtime, a NOLOGIN role with no
--    members. Only service_role may EXECUTE them. autospy_runtime holds
--    SELECT on the exact tables they read and INSERT on the one table the
--    inbox acknowledgement writes, nothing else. service_role gains no table
--    privilege, and anon/authenticated gain nothing.
--
-- 2. Human administration of employee grants. Provision and revoke read the
--    acting administrator from auth.uid() (the signed-in user's own JWT),
--    never from a parameter. They become SECURITY DEFINER functions owned by
--    autospy_grant_admin (NOLOGIN, no members) and are executable by
--    authenticated only, so a service-role caller cannot impersonate an
--    administrator. Their own checks still require a unique accepted
--    owner/admin/general_manager membership of that tenant.
--
-- Not granted here, and still held: publication, dispatch, nightly control
-- and baseline workers; own-price receipt admission; certification writes;
-- readiness of any store without an entitlement; any schedule.

DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='autospy_runtime') THEN
  CREATE ROLE autospy_runtime NOLOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='autospy_grant_admin') THEN
  CREATE ROLE autospy_grant_admin NOLOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF;
END $$;
-- Preflight inside the transaction: neither role may be usable to log in, be
-- a member of anything, or have members, and both must lack BYPASSRLS.
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('autospy_runtime','autospy_grant_admin')
   AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole))
 OR EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid IN (m.roleid,m.member)
   WHERE r.rolname IN ('autospy_runtime','autospy_grant_admin')
   AND NOT (m.member=(SELECT oid FROM pg_roles WHERE rolname=current_user)
    AND NOT coalesce((to_jsonb(m)->>'set_option')::boolean,true) AND NOT coalesce((to_jsonb(m)->>'inherit_option')::boolean,true)))
 THEN RAISE EXCEPTION 'autospy runtime roles are not in the expected isolated state'; END IF;
END $$;

-- The entry, helper and table lists live in variables of this one block, so
-- the install creates and drops no temporary tables (Lovable's migration
-- linter refuses any DROP TABLE).
-- Helpers the entry points call. They stay SECURITY INVOKER and run with the
-- definer's privileges.
-- Exact table privileges. A policy is added for each grant so the access also
-- works where row-level security is enabled; nobody can assume these roles,
-- so the policies widen nothing for any client.
DO $$
DECLARE e record; h record; g record; seq text;
 be jsonb := (SELECT jsonb_agg(jsonb_build_object('sig',sig,'owner_role',owner_role,'caller',caller)) FROM (VALUES
 ('public.autospy_live_inventory_bridge_candidate(uuid,uuid,uuid,text,text,text)','autospy_runtime','service_role'),
 ('public.autospy_live_dashboard_lease_candidate(uuid,uuid,uuid,text,text,bigint,text)','autospy_runtime','service_role'),
 ('public.autospy_morning_report_list_candidate(uuid,uuid,uuid,text,text,text)','autospy_runtime','service_role'),
 ('public.autospy_morning_report_list_lease_candidate(uuid,uuid,uuid,text,text,text,text)','autospy_runtime','service_role'),
 ('public.autospy_morning_report_read_candidate(uuid,uuid,uuid,text,text,text,uuid)','autospy_runtime','service_role'),
 ('public.autospy_morning_report_lease_candidate(uuid,uuid,uuid,text,text,text,uuid,text)','autospy_runtime','service_role'),
 ('public.autospy_morning_inbox_list_candidate(uuid,uuid,uuid,text,text,text)','autospy_runtime','service_role'),
 ('public.autospy_morning_inbox_lease_candidate(uuid,uuid,uuid,text,text,text,text)','autospy_runtime','service_role'),
 ('public.autospy_morning_inbox_seen_candidate(uuid,uuid,uuid,text,text,text,uuid,text,uuid)','autospy_runtime','service_role'),
 ('public.autospy_existing_dealer_readiness_read_candidate(uuid,uuid,uuid,text)','autospy_runtime','service_role'),
 ('public.autospy_management_grant_provision_candidate(uuid,uuid,text,uuid,text,timestamp with time zone,bigint,uuid,text)','autospy_grant_admin','authenticated'),
 ('public.autospy_management_grant_revoke_candidate(uuid,uuid,uuid,text,bigint,uuid,text)','autospy_grant_admin','authenticated')
 ) v(sig,owner_role,caller));
 bh jsonb := (SELECT jsonb_agg(jsonb_build_object('sig',sig,'grantee',grantee)) FROM (VALUES
 ('public.autospy_accountability_authorized_candidate(uuid,uuid,uuid,text,text)','autospy_runtime'),
 ('public.autospy_management_action_role_candidate(text,text)','autospy_runtime'),
 ('public.autospy_v2_oem_runtime_candidate(text,text,text)','autospy_runtime'),
 ('public.autospy_feed_identity_digest_candidate(jsonb)','autospy_runtime'),
 ('public.autospy_morning_authority_until_candidate(uuid,uuid,uuid,text)','autospy_runtime'),
 ('public.autospy_morning_current_packet_candidate(public.autospy_morning_policies_v2_candidate)','autospy_runtime'),
 ('public.autospy_morning_inbox_item_version_candidate(public.autospy_morning_reports_v2_candidate,public.autospy_morning_notification_intents_v2_candidate,public.autospy_morning_delivery_controls_v2_candidate)','autospy_runtime'),
 ('public.autospy_morning_packet_expiry_candidate(jsonb)','autospy_runtime'),
 ('public.autospy_morning_report_metadata_candidate(public.autospy_morning_reports_v2_candidate,text)','autospy_runtime'),
 ('public.autospy_morning_source_fingerprint_candidate(jsonb)','autospy_runtime'),
 ('public.autospy_v2_collection_scope(text)','autospy_runtime'),
 ('public.autospy_v2_competitor_capacity(uuid,text,text)','autospy_runtime'),
 ('public.autospy_v2_current_pricing_evidence(uuid,text,text,uuid,text,text)','autospy_runtime'),
 ('public.autospy_morning_inbox_seen_lock_candidate(integer)','autospy_runtime'),
 ('public.autospy_management_actor_candidate(uuid)','autospy_grant_admin'),
 ('public.autospy_management_action_role_candidate(text,text)','autospy_grant_admin'),
 ('public.autospy_management_auth_uid_candidate()','autospy_grant_admin')
 ) v(sig,grantee));
 bt jsonb := (SELECT jsonb_agg(jsonb_build_object('tab',tab,'grantee',grantee,'priv',priv)) FROM (
SELECT 'public.'||t,'autospy_runtime','SELECT' FROM unnest(ARRAY[
 'autospy_accountability_grants','autospy_collection_runs','autospy_competitor_tiers','autospy_directory','autospy_entitlements',
 'autospy_management_grant_history','autospy_membership_generation_history','autospy_morning_delivery_controls_v2_candidate',
 'autospy_morning_notification_intents_v2_candidate','autospy_morning_policies_v2_candidate','autospy_morning_reports_v2_candidate',
 'autospy_morning_seen_commands_v2_candidate','autospy_observations','autospy_own_price_admission_candidate','autospy_release_controls',
 'autospy_rooftop_competitor_capacity','autospy_v2_budget','autospy_v2_daily_claim','autospy_v2_factory_cache','autospy_v2_license',
 'autospy_v2_oem_runtime_certification_candidate','autospy_v2_run_observations','autospy_watchlist_members','autospy_watchlists',
 'dealer_stores','inventory_feed_bindings','inventory_feed_controls','inventory_feed_runs','inventory_snapshot_vehicles',
 'inventory_source_mappings','inventory_store_snapshots','inventory_store_state','store_inventory','tenant_members','vehicle_listings']) t
UNION ALL VALUES ('public.autospy_morning_seen_commands_v2_candidate','autospy_runtime','INSERT')
UNION ALL SELECT 'public.'||t,'autospy_grant_admin','SELECT' FROM unnest(ARRAY[
 'tenant_members','autospy_release_controls','dealer_stores','autospy_entitlements','autospy_accountability_grants',
 'autospy_management_grant_history','autospy_membership_generation_history']) t
-- LOCK ... IN SHARE MODE and SELECT ... FOR SHARE need UPDATE on the table.
-- The functions never update these three; the privilege exists for the lock.
UNION ALL SELECT 'public.'||t,'autospy_grant_admin','UPDATE' FROM unnest(ARRAY['tenant_members','autospy_release_controls','dealer_stores','autospy_entitlements']) t
UNION ALL SELECT 'public.'||t,'autospy_grant_admin',p FROM unnest(ARRAY['autospy_accountability_grants']) t, unnest(ARRAY['INSERT','UPDATE']) p
UNION ALL VALUES ('public.autospy_management_grant_history','autospy_grant_admin','INSERT')
 ) v(tab,grantee,priv));
BEGIN
 EXECUTE 'GRANT USAGE ON SCHEMA public TO autospy_runtime, autospy_grant_admin';
 FOR g IN SELECT * FROM jsonb_to_recordset(bt) AS x(tab text, grantee name, priv text) LOOP
  EXECUTE format('GRANT %s ON TABLE %s TO %I', g.priv, g.tab, g.grantee);
  EXECUTE format('DROP POLICY IF EXISTS %I ON %s', 'autospy_boundary_'||g.grantee||'_'||lower(g.priv), g.tab);
  EXECUTE format('CREATE POLICY %I ON %s FOR %s TO %I %s', 'autospy_boundary_'||g.grantee||'_'||lower(g.priv), g.tab, g.priv, g.grantee,
   CASE g.priv WHEN 'INSERT' THEN 'WITH CHECK (true)' WHEN 'UPDATE' THEN 'USING (true) WITH CHECK (true)' ELSE 'USING (true)' END);
 END LOOP;
 FOR seq IN SELECT pg_get_serial_sequence(b.tab, a.attname) FROM jsonb_to_recordset(bt) AS b(tab text, grantee name, priv text)
  JOIN pg_attribute a ON a.attrelid=b.tab::regclass AND a.attnum>0 AND NOT a.attisdropped
  WHERE b.priv='INSERT' AND pg_get_serial_sequence(b.tab, a.attname) IS NOT NULL LOOP
  EXECUTE format('GRANT USAGE ON SEQUENCE %s TO autospy_runtime, autospy_grant_admin', seq);
 END LOOP;
 FOR h IN SELECT * FROM jsonb_to_recordset(bh) AS x(sig text, grantee name) LOOP
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', h.sig, h.grantee);
 END LOOP;
 -- Ownership transfer needs temporary membership of the new owner role, and
 -- the new owner needs CREATE on the schema for that moment only.
 EXECUTE format('GRANT autospy_runtime, autospy_grant_admin TO %I', current_user);
 EXECUTE 'GRANT CREATE ON SCHEMA public TO autospy_runtime, autospy_grant_admin';
 FOR e IN SELECT * FROM jsonb_to_recordset(be) AS x(sig text, owner_role name, caller name) LOOP
  EXECUTE format('ALTER FUNCTION %s SECURITY DEFINER', e.sig);
  EXECUTE format('ALTER FUNCTION %s OWNER TO %I', e.sig, e.owner_role);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', e.sig);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', e.sig, e.caller);
 END LOOP;
 EXECUTE 'REVOKE CREATE ON SCHEMA public FROM autospy_runtime, autospy_grant_admin';
 EXECUTE format('REVOKE autospy_runtime, autospy_grant_admin FROM %I', current_user);
 -- Postcondition: the exact shape, or the whole install rolls back.
 IF EXISTS (SELECT 1 FROM jsonb_to_recordset(be) AS en(sig text, owner_role name, caller name) WHERE
   NOT has_function_privilege(en.caller, en.sig, 'EXECUTE')
   OR (SELECT NOT p.prosecdef OR p.proowner<>(SELECT oid FROM pg_roles WHERE rolname=en.owner_role) FROM pg_proc p WHERE p.oid=en.sig::regprocedure)
   OR (en.caller='service_role' AND (has_function_privilege('authenticated', en.sig, 'EXECUTE') OR has_function_privilege('anon', en.sig, 'EXECUTE')))
   OR (en.caller='authenticated' AND (has_function_privilege('service_role', en.sig, 'EXECUTE') OR has_function_privilege('anon', en.sig, 'EXECUTE'))))
 -- PostgreSQL 16 records an ADMIN-only membership for a non-superuser role
 -- creator; that cannot SET ROLE or inherit. Anything more is a violation.
 OR has_schema_privilege('autospy_runtime','public','CREATE') OR has_schema_privilege('autospy_grant_admin','public','CREATE')
 OR EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.roleid IN (SELECT oid FROM pg_roles WHERE rolname IN ('autospy_runtime','autospy_grant_admin'))
   AND (m.member<>(SELECT oid FROM pg_roles WHERE rolname=current_user)
    OR coalesce((to_jsonb(m)->>'set_option')::boolean,true) OR coalesce((to_jsonb(m)->>'inherit_option')::boolean,true)))
 THEN RAISE EXCEPTION 'autospy runtime boundary postcondition failed'; END IF;
END $$;
