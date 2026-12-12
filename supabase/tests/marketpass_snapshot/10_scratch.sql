-- DISPOSABLE DATABASE ONLY. Run with psql -v ON_ERROR_STOP=1 -f this file.
-- Stand-ins exercise new migrations, not the full deployed custody ledger.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;
CREATE TABLE public.tenants(id uuid PRIMARY KEY);
CREATE TABLE public.dealer_stores(id uuid PRIMARY KEY,tenant_id uuid NOT NULL REFERENCES public.tenants(id),group_id uuid NOT NULL,status text NOT NULL,subscription_status text NOT NULL);
CREATE TABLE public.store_inventory(id uuid PRIMARY KEY,store_id uuid NOT NULL REFERENCES public.dealer_stores(id),group_id uuid NOT NULL,vin text NOT NULL,presence text NOT NULL);
\ir ../../migrations/20261210110000_marketpass_snapshot_repository.sql
\ir ../../migrations/20261210111000_marketpass_snapshot_lifecycle.sql
\ir ../../migrations/20261210112000_marketpass_snapshot_publication.sql
BEGIN;
INSERT INTO public.tenants VALUES ('11111111-1111-4111-8111-111111111111'),('99999999-9999-4999-8999-999999999999');
INSERT INTO public.dealer_stores VALUES ('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','active','subscribed');
INSERT INTO public.store_inventory VALUES ('44444444-4444-4444-8444-444444444444','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333','JN8AZ3CC0T9622822','present');
DO $$
DECLARE t uuid:='11111111-1111-4111-8111-111111111111'; bad uuid:='99999999-9999-4999-8999-999999999999'; d uuid:='22222222-2222-4222-8222-222222222222'; inv uuid:='44444444-4444-4444-8444-444444444444'; s uuid; s2 uuid; h text; n integer; expiry timestamptz:=clock_timestamp()+interval '5 minutes'; b jsonb:='{"contractVersion":"marketpass-shared-1.0.0","vehicle":{"vin":"JN8AZ3CC0T9622822"}}';
BEGIN
 IF has_table_privilege('anon','public.mp_snapshot_content','SELECT') OR has_table_privilege('authenticated','public.mp_snapshot_state','UPDATE') OR has_table_privilege('service_role','public.mp_snapshot_content','INSERT') THEN RAISE EXCEPTION 'direct table privilege'; END IF;
 IF has_function_privilege('anon','public.mp_read_snapshot(uuid,uuid,uuid,bigint,text,text,text)','EXECUTE') OR has_function_privilege('authenticated','public.mp_open_stay(uuid,uuid,uuid,text)','EXECUTE') OR NOT has_function_privilege('service_role','public.mp_publish_snapshot(uuid,uuid,uuid,bigint,text,text,text,jsonb,timestamp with time zone)','EXECUTE') THEN RAISE EXCEPTION 'RPC privilege'; END IF;
 IF public.mp_open_stay(bad,d,inv,'fixture-stay') IS NOT NULL THEN RAISE EXCEPTION 'wrong tenant open'; END IF;
 s:=public.mp_open_stay(t,d,inv,'fixture-stay');
 IF s IS NULL OR public.mp_open_stay(t,d,inv,'fixture-stay') IS DISTINCT FROM s THEN RAISE EXCEPTION 'stay idempotency'; END IF;
 IF public.mp_open_stay(t,d,inv,'other-open') IS NOT NULL THEN RAISE EXCEPTION 'second open stay'; END IF;
 IF NOT public.mp_advance_snapshot(t,d,s,1,'s1','p1','m1') OR public.mp_advance_snapshot(t,d,s,1,'s1','p1','m1') THEN RAISE EXCEPTION 'monotonic revision'; END IF;
 IF public.mp_publish_snapshot(t,d,s,1,'s1','p1','m1',jsonb_set(b,'{vehicle,vin}','"AAAAAAAAAAAAAAAAA"'),expiry) IS NOT NULL THEN RAISE EXCEPTION 'wrong VIN'; END IF;
 IF public.mp_publish_snapshot(t,d,s,1,'s1','p1','m1',b,clock_timestamp()+interval '20 minutes') IS NOT NULL THEN RAISE EXCEPTION 'expiry ceiling'; END IF;
 h:=public.mp_publish_snapshot(t,d,s,1,'s1','p1','m1',b,expiry);
 IF h IS NULL OR public.mp_publish_snapshot(t,d,s,1,'s1','p1','m1',b,expiry) IS DISTINCT FROM h THEN RAISE EXCEPTION 'publish idempotency'; END IF;
 IF public.mp_publish_snapshot(t,d,s,1,'s1','p1','m1',b||'{"changed":true}',expiry) IS NOT NULL THEN RAISE EXCEPTION 'immutable content'; END IF;
 SELECT count(*) INTO n FROM public.mp_read_snapshot(t,d,s,1,'s1','p1','m1'); IF n<>1 THEN RAISE EXCEPTION 'ready read'; END IF;
 SELECT count(*) INTO n FROM public.mp_read_snapshot(bad,d,s,1,'s1','p1','m1'); IF n<>0 THEN RAISE EXCEPTION 'cross-tenant read'; END IF;
 SELECT count(*) INTO n FROM public.mp_read_snapshot(t,d,s,1,'s1','p2','m1'); IF n<>0 THEN RAISE EXCEPTION 'wrong revision read'; END IF;
 UPDATE public.store_inventory SET presence='missing' WHERE id=inv;
 SELECT count(*) INTO n FROM public.mp_read_snapshot(t,d,s,1,'s1','p1','m1'); IF n<>0 THEN RAISE EXCEPTION 'missing inventory read'; END IF;
 UPDATE public.store_inventory SET presence='present' WHERE id=inv;
 IF NOT public.mp_advance_snapshot(t,d,s,2,'s2','p2','m2') THEN RAISE EXCEPTION 'invalidate'; END IF;
 IF public.mp_publish_snapshot(t,d,s,1,'s1','p1','m1',b,expiry) IS NOT NULL THEN RAISE EXCEPTION 'late publish'; END IF;
 IF NOT public.mp_close_stay(t,d,s) OR public.mp_open_stay(t,d,inv,'fixture-stay') IS NOT NULL THEN RAISE EXCEPTION 'retired stay reopened'; END IF;
 s2:=public.mp_open_stay(t,d,inv,'fixture-return');
 IF s2 IS NULL OR s2=s THEN RAISE EXCEPTION 'return identity'; END IF;
END $$;
ROLLBACK;
\echo 'MarketPASS snapshot scratch assertions passed'
