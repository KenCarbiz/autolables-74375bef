-- Session-local helpers of the administration suite, on a copy of the native delivery fixture database.
\ir ../marketpass_native_delivery/02_helpers.sql
CREATE FUNCTION pg_temp.barred(p_name text,p_sql text,p_state text,p_edits text[],p_text text DEFAULT '') RETURNS void LANGUAGE sql AS
 $$ SELECT pg_temp.plant(p_name,'',format('pg_temp.raises_like(%L,%L,%L)',p_sql,p_state,p_text),p_edits) $$;
-- The change must leave p_holds true. It is then run again, from the same state, with the named protection removed
-- first, and p_holds must stop being true.
CREATE FUNCTION pg_temp.guard(p_name text,p_change text,p_holds text,p_edits text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got boolean; without boolean; def text; i integer; who text:=current_setting('request.jwt.claims',true);
BEGIN
 BEGIN
  IF p_change<>'' THEN EXECUTE p_change; END IF;
  got:=pg_temp.yes(p_holds);
  RAISE EXCEPTION 'undo' USING ERRCODE='MPRB1';
 EXCEPTION WHEN SQLSTATE 'MPRB1' THEN NULL; END;
 PERFORM set_config('request.jwt.claims',coalesce(who,''),false);
 BEGIN
  FOR i IN 1..array_length(p_edits,1) LOOP
   def:=pg_get_functiondef(p_edits[i][1]::regprocedure);
   IF length(def)-length(replace(def,p_edits[i][2],''))<>length(p_edits[i][2]) THEN RAISE EXCEPTION 'FAILED: guard text not found exactly once: %',p_edits[i][2]; END IF;
   EXECUTE replace(def,p_edits[i][2],p_edits[i][3]);
  END LOOP;
  IF p_change<>'' THEN EXECUTE p_change; END IF;
  without:=pg_temp.yes(p_holds);
  RAISE EXCEPTION 'undo' USING ERRCODE='MPRB1';
 EXCEPTION WHEN SQLSTATE 'MPRB1' THEN NULL; END;
 PERFORM set_config('request.jwt.claims',coalesce(who,''),false);
 PERFORM pg_temp.ok(got,p_name);
 PERFORM pg_temp.ok(without IS NOT TRUE,p_name||' [protection removed: no longer holds]');
END $$;
-- The older effective read and a Dealer Image Studio save, as 40_admin_readiness.sql builds them.
CREATE FUNCTION pg_temp.eff(p_k text) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT public.mp_effective_dealer_media_preferences(w.tenant,w.store) FROM cw w WHERE w.k=p_k $$;
CREATE FUNCTION pg_temp.doc(p jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"newMode":"factory","usedMode":"actual-enhanced","cpoMode":"actual-enhanced","channels":["marketpass"],"families":{"cinematic":true,"retailInventory":false},
 "season":{"selection":"year-round","manualSeason":null},"branding":{"signage":"none","showroomUltrawide":false},"facades":{"marketpass":"angled","retailInventory":"default"},"compositions":{"marketpass":"MP-03","retailInventory":"default"},"vinOverrides":[]}'::jsonb||p $$;
CREATE FUNCTION pg_temp.save(p_store uuid,p_expected bigint,p jsonb DEFAULT '{}') RETURNS text LANGUAGE sql AS $$ SELECT format('SELECT public.mp_dealer_image_studio_save(%L,%s,%L,''synthetic'')',p_store,p_expected,pg_temp.doc(p)) $$;
-- A settings document; every key defaults to "inherit".
CREATE FUNCTION pg_temp.set_doc(p jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql IMMUTABLE AS
 $$ SELECT '{"newMode":null,"usedMode":null,"cpoMode":null,"seasonMode":null,"newEligible":null,"usedEligible":null,"cpoEligible":null}'::jsonb||p $$;
CREATE FUNCTION pg_temp.store_save(p_store uuid,p_expected bigint,p jsonb DEFAULT '{}') RETURNS text LANGUAGE sql AS
 $$ SELECT format('SELECT public.mp_save_store_media_settings(%L,%s,%L,''synthetic'')',p_store,p_expected,pg_temp.set_doc(p)) $$;
CREATE FUNCTION pg_temp.group_save(p_tenant uuid,p_expected bigint,p jsonb DEFAULT '{}') RETURNS text LANGUAGE sql AS
 $$ SELECT format('SELECT public.mp_save_group_media_settings(%L,%s,%L,''synthetic'')',p_tenant,p_expected,pg_temp.set_doc(p)) $$;
