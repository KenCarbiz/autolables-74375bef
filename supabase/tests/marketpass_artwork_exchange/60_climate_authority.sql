-- Authoritative rooftop climate (20261211100000): Super Admin only, audited,
-- expected-revision concurrency, server-derived season, invalidation, and the
-- exchange climate revision wired to the real record (NULL without one).
\set ON_ERROR_STOP 1
\ir ../marketpass_media_integration/02_helpers.sql
BEGIN;
CREATE FUNCTION pg_temp.refs(p_t uuid,p_s uuid,p_i uuid,p_g uuid) RETURNS bigint LANGUAGE sql STABLE AS
 $$ SELECT count(*) FROM public.mp_artwork_exchange_reference(p_t,p_s,p_i,'1HGCM82633A004352','autofilm','marketpass','wide-16x9',p_g) $$;
CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS
 $$ SELECT set_config('request.jwt.claims',CASE WHEN p_user IS NULL THEN '' ELSE json_build_object('sub',p_user)::text END,true) $$;
CREATE FUNCTION pg_temp.republish(p_t uuid,p_s uuid,p_stay uuid,p_i uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE rv bigint; h text;
BEGIN
 SELECT q.revision INTO rv FROM public.mp_snapshot_state q WHERE q.stay_id=p_stay;
 h:=public.mp_publish_snapshot(p_t,p_s,p_stay,rv,'s1','p1','m1',jsonb_build_object('contractVersion','marketpass-shared-1.0.1',
  'vehicle',jsonb_build_object('vin','1HGCM82633A004352'),
  'scope',jsonb_build_object('vin','1HGCM82633A004352','tenantId',p_t,'storeId',p_s,'instanceId',p_i),
  'media',jsonb_build_object('hero',NULL)),clock_timestamp()+interval '10 minutes');
 IF h IS NULL THEN RAISE EXCEPTION 'republish failed'; END IF;
END $$;
CREATE FUNCTION pg_temp.raises(p_sql text,p_state text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RETURN false; EXCEPTION WHEN others THEN RETURN SQLSTATE=p_state; END $$;
DO $$
DECLARE w record; admin text:='66000000-0000-4000-8000-000000000001'; dealer uuid:=gen_random_uuid(); r jsonb; m integer; s text;
 rev_before bigint; rv bigint; n integer; c record; seasons text[];
BEGIN
 -- Season derivation.
 FOR m IN 1..12 LOOP
  s:=public.mp_climate_season('florida-subtropical','America/New_York',make_timestamptz(2026,m,15,12,0,0,'UTC'));
  PERFORM pg_temp.ok(s<>'winter','Florida never resolves to a snow winter (month '||m||': '||s||')');
  PERFORM pg_temp.ok(public.mp_climate_season('southwest-desert','America/Phoenix',make_timestamptz(2026,m,15,12,0,0,'UTC'))<>'winter','southwest desert never resolves to a snow winter (month '||m||')');
  PERFORM pg_temp.ok(public.mp_climate_season('unknown','America/Chicago',make_timestamptz(2026,m,15,12,0,0,'UTC'))='neutral','unknown resolves to neutral (month '||m||')');
 END LOOP;
 PERFORM pg_temp.ok(public.mp_climate_season('florida-subtropical','America/New_York','2026-01-15 12:00Z')='neutral','Florida in January is neutral');
 PERFORM pg_temp.ok(public.mp_climate_season('northeast','America/New_York','2026-01-15 12:00Z')='winter','the northeast in January is winter');
 PERFORM pg_temp.ok(public.mp_climate_season('northeast','America/New_York','2026-03-01 03:00Z')='winter' AND public.mp_climate_season('northeast','America/New_York','2026-03-01 06:00Z')='spring','the season boundary is the rooftop''s local date, not UTC');
 PERFORM pg_temp.ok(public.mp_climate_season('northeast','Not/AZone','2026-01-15 12:00Z')='neutral' AND public.mp_climate_season(NULL,'America/New_York','2026-01-15 12:00Z')='neutral'
  AND public.mp_climate_season('northeast',NULL,'2026-01-15 12:00Z')='neutral' AND public.mp_climate_season('mars','America/New_York','2026-01-15 12:00Z')='neutral','invalid timezone, missing input or an unknown region is neutral');

 SELECT * INTO w FROM alx_test.world();
 PERFORM pg_temp.ok(public.mp_artwork_exchange_climate_revision(w.tenant,w.store,w.stay) IS NULL,'FAIL CLOSED: no verified record, no climate revision');
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,w.grant_id)=0,'FAIL CLOSED: no verified record, the fully authorized reference returns no row');

 -- Only a Super Admin writes.
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_set_rooftop_climate(%L,%L,0,27.95,-82.46,''FL'',''US'',''America/New_York'',''florida-subtropical'',''NOAA normals'',1,''t'')',w.tenant,w.store),'42501'),'an anonymous caller is refused');
 PERFORM pg_temp.act(gen_random_uuid()::text);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_set_rooftop_climate(%L,%L,0,27.95,-82.46,''FL'',''US'',''America/New_York'',''florida-subtropical'',''NOAA normals'',1,''t'')',w.tenant,w.store),'42501'),'a non-admin is refused');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_rooftop_climate WHERE store_id=w.store) AND NOT EXISTS(SELECT 1 FROM public.mp_rooftop_climate_audit WHERE store_id=w.store),'a refused write leaves no record and no audit');
 PERFORM pg_temp.ok(NOT has_table_privilege('authenticated','public.mp_rooftop_climate','INSERT') AND NOT has_table_privilege('service_role','public.mp_rooftop_climate','UPDATE')
  AND NOT has_table_privilege('authenticated','public.mp_rooftop_climate_audit','SELECT') AND NOT has_function_privilege('anon','public.mp_set_rooftop_climate(uuid,uuid,bigint,numeric,numeric,text,text,text,text,text,bigint,text)','EXECUTE'),
  'no role writes the tables directly and anon cannot call the setter');

 PERFORM pg_temp.act(admin);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_set_rooftop_climate(%L,%L,0,27.95,-82.46,''FL'',''US'',''EST'',''florida-subtropical'',''NOAA normals'',1,''t'')',w.tenant,w.store),'22023'),'a timezone abbreviation is not an IANA zone');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_set_rooftop_climate(%L,%L,0,43.6,-79.4,''ON'',''CA'',''America/Toronto'',''northeast'',''NOAA normals'',1,''t'')',w.tenant,w.store),'22023'),'a US region outside the US is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_set_rooftop_climate(%L,%L,0,27.95,-82.46,''FL'',''US'',''America/New_York'',''tropical'',''NOAA normals'',1,''t'')',gen_random_uuid(),w.store),'22023'),'a region outside the list, or another tenant''s store, is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_set_rooftop_climate(%L,%L,3,27.95,-82.46,''FL'',''US'',''America/New_York'',''florida-subtropical'',''NOAA normals'',1,''t'')',w.tenant,w.store),'40001'),'creating with a non-zero expected revision is stale');

 SELECT q.revision INTO rev_before FROM public.mp_snapshot_state q WHERE q.stay_id=w.stay;
 r:=public.mp_set_rooftop_climate(w.tenant,w.store,0,27.95,-82.46,'FL','US','America/New_York','florida-subtropical','NOAA 1991-2020 normals; EPA ecoregion 76',1,'initial review');
 PERFORM pg_temp.ok(r->>'revision'='1' AND r->>'region'='florida-subtropical' AND r->>'season'<>'winter','the Super Admin creates the record at revision 1; its season is never winter');
 PERFORM pg_temp.ok((SELECT verified_by::text=admin AND verified_at IS NOT NULL FROM public.mp_rooftop_climate WHERE store_id=w.store),'verifier and time are the caller and the transaction clock');
 PERFORM pg_temp.ok((SELECT q.revision>rev_before AND q.ready_sha IS NULL FROM public.mp_snapshot_state q WHERE q.stay_id=w.stay)
  AND EXISTS(SELECT 1 FROM public.mp_snapshot_outbox o WHERE o.stay_id=w.stay AND o.reason='climate'),'a new classification unpoints the current snapshot and queues a refresh');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_set_rooftop_climate(%L,%L,0,27.95,-82.46,''FL'',''US'',''America/New_York'',''florida-subtropical'',''NOAA normals'',1,''t'')',w.tenant,w.store),'40001'),'a second create (expected 0) is stale');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_set_rooftop_climate(%L,%L,5,27.95,-82.46,''FL'',''US'',''America/New_York'',''florida-subtropical'',''NOAA normals'',1,''t'')',w.tenant,w.store),'40001'),'an expected revision that is not current is stale');

 PERFORM pg_temp.republish(w.tenant,w.store,w.stay,w.instance);
 PERFORM pg_temp.ok(public.mp_artwork_exchange_climate_revision(w.tenant,w.store,w.stay) ~ '^mpcl1:1:1:florida-subtropical:(spring|summer|fall|neutral)$','the exchange climate revision comes from the verified record');
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,w.grant_id)=1,'with a verified record the reference read returns one row (the fail-closed path is closed by real data)');
 PERFORM pg_temp.ok((SELECT raw_climate=expected_climate AND raw_climate LIKE 'mpcl1:1:1:florida-subtropical:%' FROM public.mp_artwork_exchange_reference(w.tenant,w.store,w.instance,'1HGCM82633A004352','autofilm','marketpass','wide-16x9',w.grant_id)),
  'raw and expected climate agree');
 PERFORM pg_temp.ok(public.mp_artwork_exchange_climate_revision(w.tenant,w.store,gen_random_uuid()) IS NULL AND public.mp_artwork_exchange_climate_revision(gen_random_uuid(),w.store,w.stay) IS NULL,'another stay or tenant has no climate revision');
 PERFORM pg_temp.ok(public.mp_rooftop_background_season_permitted(w.tenant,w.store,'master',statement_timestamp())
  AND NOT public.mp_rooftop_background_season_permitted(w.tenant,w.store,'winter','2027-01-15 12:00Z')
  AND public.mp_rooftop_background_season_permitted(w.tenant,w.store,'summer','2027-07-15 12:00Z')
  AND NOT public.mp_rooftop_background_season_permitted(gen_random_uuid(),w.store,'master',statement_timestamp()),'regional selection: master always, winter never for Florida, nothing without a record');

 -- An evidence-only correction does not invalidate; classification and signage do.
 SELECT q.revision INTO rv FROM public.mp_snapshot_state q WHERE q.stay_id=w.stay;
 r:=public.mp_set_rooftop_climate(w.tenant,w.store,1,27.95,-82.46,'FL','US','America/New_York','florida-subtropical','NOAA 1991-2020 normals; county record',1,'evidence note');
 PERFORM pg_temp.ok(r->>'revision'='2' AND (SELECT q.revision=rv AND q.ready_sha IS NOT NULL FROM public.mp_snapshot_state q WHERE q.stay_id=w.stay),'an evidence-only change bumps the record but keeps the snapshot');
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,w.grant_id)=1 AND public.mp_artwork_exchange_climate_revision(w.tenant,w.store,w.stay) LIKE 'mpcl1:2:1:%','the climate revision follows the record revision');
 r:=public.mp_set_rooftop_climate(w.tenant,w.store,2,27.95,-82.46,'FL','US','America/New_York','florida-subtropical','NOAA 1991-2020 normals; county record',2,'new sign approved');
 PERFORM pg_temp.ok((SELECT q.revision>rv AND q.ready_sha IS NULL FROM public.mp_snapshot_state q WHERE q.stay_id=w.stay) AND pg_temp.refs(w.tenant,w.store,w.instance,w.grant_id)=0,'a signage revision change invalidates the current snapshot');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_set_rooftop_climate(%L,%L,3,27.95,-82.46,''FL'',''US'',''America/New_York'',''florida-subtropical'',''NOAA normals'',1,''t'')',w.tenant,w.store),'22023'),'the signage revision cannot fall');
 PERFORM pg_temp.republish(w.tenant,w.store,w.stay,w.instance);
 SELECT q.revision INTO rv FROM public.mp_snapshot_state q WHERE q.stay_id=w.stay;
 r:=public.mp_set_rooftop_climate(w.tenant,w.store,3,40.71,-74.0,'NY','US','America/New_York','northeast','NOAA 1991-2020 normals',2,'relocated');
 PERFORM pg_temp.ok((SELECT q.revision>rv AND q.ready_sha IS NULL FROM public.mp_snapshot_state q WHERE q.stay_id=w.stay),'a classification change invalidates the current snapshot');
 PERFORM pg_temp.ok(public.mp_rooftop_climate_revision(w.tenant,w.store,'2027-01-15 12:00Z')='mpcl1:4:2:northeast:winter','a northeast rooftop resolves to winter in January');

 -- Audit is complete and append-only; the record cannot be deleted.
 SELECT count(*) INTO n FROM public.mp_rooftop_climate_audit WHERE store_id=w.store;
 PERFORM pg_temp.ok(n=4 AND (SELECT array_agg(revision ORDER BY seq)=ARRAY[1,2,3,4]::bigint[] AND bool_and(actor_id::text=admin) FROM public.mp_rooftop_climate_audit WHERE store_id=w.store)
  AND (SELECT reason FROM public.mp_rooftop_climate_audit WHERE store_id=w.store AND revision=4)='relocated','every write is audited with actor, revision and reason');
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_rooftop_climate_audit SET reason=''x'' WHERE store_id=%L',w.store),'42501')
  AND pg_temp.raises(format('DELETE FROM public.mp_rooftop_climate_audit WHERE store_id=%L',w.store),'42501')
  AND pg_temp.raises(format('DELETE FROM public.mp_rooftop_climate WHERE store_id=%L',w.store),'42501')
  AND pg_temp.raises('TRUNCATE public.mp_rooftop_climate_audit','42501'),'the audit is append-only and the record is never deleted, even by the owner');
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_rooftop_climate SET revision=revision+2 WHERE store_id=%L',w.store),'23514'),'an owner repair cannot skip a revision');

 -- Read-only projections.
 SELECT * INTO c FROM public.mp_admin_rooftop_climate(w.tenant,w.store);
 PERFORM pg_temp.ok(c.climate_status='verified' AND c.region='northeast' AND c.revision='4' AND c.signage_revision='2' AND c.timezone='America/New_York'
  AND c.current_season IN ('spring','summer','fall','winter') AND c.climate_revision LIKE 'mpcl1:4:2:northeast:%','the Super Admin rooftop row carries the record and its season');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_admin_rooftop_climate(w.tenant,NULL))>=1,'the Super Admin table lists the tenant''s rooftops');
 PERFORM pg_temp.act(dealer::text);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_admin_rooftop_climate(%L,NULL)',w.tenant),'42501'),'a dealer cannot read the Super Admin table');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_dealer_current_season(%L,%L)',w.tenant,w.store),'42501'),'a non-member cannot read the dealer season');
 INSERT INTO public.tenant_members(tenant_id,user_id) VALUES(w.tenant,dealer);
 SELECT * INTO c FROM public.mp_dealer_current_season(w.tenant,w.store);
 PERFORM pg_temp.ok(c.verified AND c.region='northeast' AND c.season IN ('spring','summer','fall','winter') AND c.local_date IS NOT NULL
  AND c.next_season_starts>c.local_date AND extract(day FROM c.next_season_starts)=1 AND extract(month FROM c.next_season_starts)::integer IN (3,6,9,12)
  AND c.climate_revision LIKE 'mpcl1:4:%','a tenant member reads the current season and the next season boundary');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_dealer_current_season(w.tenant,gen_random_uuid())),'another store of no tenant returns nothing');

 -- A rooftop with no record: neutral, unverified, no revision.
 SELECT * INTO w FROM alx_test.world();
 INSERT INTO public.tenant_members(tenant_id,user_id) VALUES(w.tenant,dealer);
 SELECT * INTO c FROM public.mp_dealer_current_season(w.tenant,w.store);
 PERFORM pg_temp.ok(NOT c.verified AND c.season='neutral' AND c.region IS NULL AND c.climate_revision IS NULL,'no record: the dealer sees neutral and unverified, never a verified season');
 PERFORM pg_temp.act(admin);
 SELECT * INTO c FROM public.mp_admin_rooftop_climate(w.tenant,w.store);
 PERFORM pg_temp.ok(c.climate_status='unverified' AND c.current_season IS NULL AND c.climate_revision IS NULL,'no record: the Super Admin row is unverified with no season');
 r:=public.mp_set_rooftop_climate(w.tenant,w.store,0,39.0,-98.0,'KS','US','America/Chicago','unknown','pending NOAA review',1,'location verified, region not yet classified');
 PERFORM pg_temp.ok(public.mp_rooftop_climate_revision(w.tenant,w.store,'2027-01-15 12:00Z')='mpcl1:1:1:unknown:neutral' AND NOT public.mp_rooftop_background_season_permitted(w.tenant,w.store,'winter','2027-01-15 12:00Z'),
  'an unknown region is neutral all year and takes only master backgrounds');
 PERFORM pg_temp.act(NULL);
END $$;
ROLLBACK;
