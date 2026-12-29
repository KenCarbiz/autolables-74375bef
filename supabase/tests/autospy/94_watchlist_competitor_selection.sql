\set ON_ERROR_STOP 1
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.ok(v boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF v IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',msg; END IF; RAISE NOTICE 'ok  %',msg; END $$;
CREATE OR REPLACE FUNCTION pg_temp.refused(p_sql text,p_code text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RETURN false;
EXCEPTION WHEN raise_exception THEN RETURN SQLERRM=p_code; END $$;
INSERT INTO public.tenants(id) VALUES ('c0000000-0000-4000-8000-000000000001');
INSERT INTO public.autospy_directory(id,provider,provider_dealer_id,name,franchises)
SELECT 'sel-d'||i,'marketcheck','sel-p'||i,'Selection fixture '||i,ARRAY['INFINITI','NISSAN'] FROM generate_series(1,11) i;
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES
 ('c0000000-0000-4000-8000-000000000001','sel-own','INFINITI','autospy','active',now()+interval '1 day','operator_pilot'),
 ('c0000000-0000-4000-8000-000000000001','sel-own','NISSAN','autospy','active',now()+interval '1 day','operator_pilot'),
 ('c0000000-0000-4000-8000-000000000001','sel-lapsed','INFINITI','autospy','past_due',now()-interval '1 day','operator_pilot');
INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES
 ('50000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','sel-own','INFINITI','draft'),
 ('50000000-0000-4000-8000-000000000002','c0000000-0000-4000-8000-000000000001','sel-own','NISSAN','draft'),
 ('50000000-0000-4000-8000-000000000003','c0000000-0000-4000-8000-000000000001','sel-lapsed','INFINITI','draft');
DO $$
DECLARE t uuid:='c0000000-0000-4000-8000-000000000001';
DECLARE w uuid:='50000000-0000-4000-8000-000000000001';
DECLARE n uuid:='50000000-0000-4000-8000-000000000002';
DECLARE actor uuid:='c1000000-0000-4000-8000-000000000001';
DECLARE r jsonb; five text[]:=ARRAY(SELECT 'sel-d'||i FROM generate_series(1,5) i);
BEGIN
 r:=public.autospy_watchlist_select_competitors(t,'sel-own','INFINITI',w,1,five,'{"radius_miles":40}',actor);
 PERFORM pg_temp.ok((r->>'version')::int=2 AND cardinality(ARRAY(SELECT jsonb_array_elements_text(r->'added')))=5
  AND (r->'capacity'->>'selectedCount')::int=5,'five selected atomically with version bump');
 PERFORM pg_temp.ok((SELECT radius_miles=40 FROM public.autospy_watchlists WHERE id=w),'settings patched in the same write');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_watchlist_select_competitors(%L,%L,%L,%L,1,%L,%L,%L)',t,'sel-own','INFINITI',w,five,'{}',actor),'version_conflict'),'stale version refused');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_watchlist_select_competitors(%L,%L,%L,%L,2,%L,%L,%L)',t,'sel-own','INFINITI',w,five||'sel-d6'::text,'{}',actor),'competitor_capacity_exceeded'),'sixth competitor refused on standard');
 PERFORM pg_temp.ok((SELECT count(*)=5 FROM public.autospy_watchlist_members WHERE watchlist_id=w AND state<>'removed'),'refused save changed nothing');
 -- Another OEM's watchlist at the same rooftop shares the allowance.
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_watchlist_select_competitors(%L,%L,%L,%L,1,%L,%L,%L)',t,'sel-own','NISSAN',n,ARRAY['sel-d6'],'{}',actor),'competitor_capacity_exceeded'),'allowance shared across OEM watchlists');
 r:=public.autospy_watchlist_select_competitors(t,'sel-own','NISSAN',n,1,ARRAY['sel-d1'],'{}',actor);
 PERFORM pg_temp.ok((r->'capacity'->>'selectedCount')::int=5,'a competitor already selected elsewhere is counted once');
 UPDATE public.autospy_watchlist_members SET state='paused' WHERE watchlist_id=w AND dealer_id='sel-d5';
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_watchlist_select_competitors(%L,%L,%L,%L,2,%L,%L,%L)',t,'sel-own','NISSAN',n,ARRAY['sel-d1','sel-d7'],'{}',actor),'competitor_capacity_exceeded'),'paused selection still holds its slot');
 r:=public.autospy_watchlist_select_competitors(t,'sel-own','INFINITI',w,2,five[1:4],'{}',actor);
 PERFORM pg_temp.ok(r->'removed'=jsonb_build_array('sel-d5') AND (r->'capacity'->>'selectedCount')::int=4,'removal frees a slot');
 r:=public.autospy_watchlist_select_competitors(t,'sel-own','NISSAN',n,2,ARRAY['sel-d1','sel-d7'],'{}',actor);
 PERFORM pg_temp.ok((r->'capacity'->>'selectedCount')::int=5,'freed slot usable from another OEM');
 PERFORM public.autospy_set_rooftop_competitor_capacity(t,'sel-own','expansion',NULL,0,actor,'Synthetic expansion');
 r:=public.autospy_watchlist_select_competitors(t,'sel-own','INFINITI',w,3,ARRAY['sel-d1','sel-d2','sel-d3','sel-d4','sel-d5','sel-d6','sel-d8','sel-d9','sel-d10'],'{}',actor);
 PERFORM pg_temp.ok((r->'capacity'->>'selectedCount')::int=10 AND (r->'capacity'->>'overLimit')::boolean=false,'expansion allows ten');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_watchlist_select_competitors(%L,%L,%L,%L,4,%L,%L,%L)',t,'sel-own','INFINITI',w,ARRAY['sel-d1','sel-d2','sel-d3','sel-d4','sel-d5','sel-d6','sel-d8','sel-d9','sel-d10']||'sel-d11'::text,'{}',actor),'competitor_capacity_exceeded'),'eleventh refused even on expansion');
 PERFORM public.autospy_set_rooftop_competitor_capacity(t,'sel-own','standard',NULL,1,actor,'Synthetic downgrade');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_watchlist_select_competitors(%L,%L,%L,%L,4,%L,%L,%L)',t,'sel-own','INFINITI',w,ARRAY['sel-d1','sel-d2','sel-d3','sel-d4','sel-d5','sel-d6','sel-d8','sel-d9','sel-d11'],'{}',actor),'competitor_capacity_exceeded'),'over-limit rooftop cannot swap in a new competitor');
 r:=public.autospy_watchlist_select_competitors(t,'sel-own','INFINITI',w,4,ARRAY(SELECT 'sel-d'||i FROM generate_series(1,6) i),'{}',actor);
 PERFORM pg_temp.ok((r->'capacity'->>'overLimit')::boolean AND (r->'capacity'->>'selectedCount')::int=7,'over-limit rooftop may still reduce');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_watchlist_select_competitors(%L,%L,%L,%L,1,%L,%L,%L)',t,'sel-lapsed','INFINITI','50000000-0000-4000-8000-000000000003',ARRAY['sel-d1'],'{}',actor),'competitor_capacity_unavailable'),'lapsed entitlement cannot select');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_watchlist_select_competitors(%L,%L,%L,%L,5,%L,%L,%L)',t,'sel-other','INFINITI',w,ARRAY['sel-d1'],'{}',actor),'watchlist_not_found'),'watchlist of another rooftop refused');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_watchlist_select_competitors(%L,%L,%L,%L,5,%L,%L,%L)',t,'sel-own','INFINITI',w,ARRAY['sel-own'],'{}',actor),'invalid_competitor_selection'),'own rooftop cannot be selected');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_watchlist_select_competitors(%L,%L,%L,%L,5,%L,%L,%L)',t,'sel-own','INFINITI',w,ARRAY['sel-d1','sel-d1'],'{}',actor),'invalid_competitor_selection'),'duplicate ids refused');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_watchlist_select_competitors(%L,%L,%L,%L,5,%L,%L,%L)',t,'sel-own','INFINITI',w,ARRAY['nope'],'{}',actor),'unknown_dealer'),'unknown dealer refused');
 PERFORM pg_temp.ok(pg_temp.refused(format('SELECT public.autospy_watchlist_select_competitors(%L,%L,%L,%L,5,%L,%L,%L)',t,'sel-own','INFINITI',w,ARRAY['sel-d1'],'{"status":"active"}',actor),'invalid_competitor_selection'),'settings cannot reach other columns');
 PERFORM pg_temp.ok((SELECT count(*)>=5 FROM public.autospy_audit WHERE action='watchlist_selection_saved' AND tenant_id=t),'every accepted save audited');
 PERFORM pg_temp.ok(NOT has_function_privilege('authenticated','public.autospy_watchlist_select_competitors(uuid,text,text,uuid,integer,text[],jsonb,uuid)','EXECUTE')
  AND NOT has_function_privilege('anon','public.autospy_watchlist_select_competitors(uuid,text,text,uuid,integer,text[],jsonb,uuid)','EXECUTE'),'clients cannot call the selection write');
END $$;
ROLLBACK;
