select
 (select count(1) from pg_class where relnamespace='public'::regnamespace and relkind='r' and (relname like 'mp\_generation\_%' or relname in ('mp_customer_room_settings','mp_customer_room_settings_history','mp_composition_camera_evidence'))) as tables,
 (select count(1) from pg_class where relnamespace='public'::regnamespace and relkind='r' and relrowsecurity and (relname like 'mp\_generation\_%' or relname in ('mp_customer_room_settings','mp_customer_room_settings_history','mp_composition_camera_evidence'))) as rls_on,
 (select count(1) from pg_proc where pronamespace='public'::regnamespace and (proname like 'mp\_generation\_%' or proname like 'mp\_customer\_room%' or proname like 'mp\_dealer\_customer\_room%' or proname like 'mp\_admin\_%camera\_evidence%')) as functions,
 (select count(1) from pg_class c where relnamespace='public'::regnamespace and relkind='r' and (relname like 'mp\_generation\_%' or relname like 'mp\_customer\_room%' or relname='mp_composition_camera_evidence') and (has_table_privilege('anon',c.oid,'SELECT') or has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE'))) as client_table_access,
 (select mode from public.mp_generation_control where singleton) as generation_mode,
 (select count(1) from pg_trigger where tgname in ('mp_dealer_studio_settings_guard','mp_dealer_media_preferences_guard')) as guards,
 (select count(1) from public.mp_composition_camera_profiles where calibration='calibrated') as calibrated_profiles;
