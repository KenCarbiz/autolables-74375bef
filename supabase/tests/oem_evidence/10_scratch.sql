-- Scratch-only acceptance for the proposed OEM evidence ledger.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database() <> 'oem_evidence_scratch' THEN RAISE EXCEPTION 'scratch database required'; END IF;
END $$;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE TABLE public.dealer_stores(id uuid PRIMARY KEY, tenant_id uuid NOT NULL, status text);
CREATE TABLE public.vehicle_listings(id uuid PRIMARY KEY, tenant_id uuid NOT NULL, vin text, owning_store_id uuid, store_id uuid, status text);
INSERT INTO auth.users VALUES ('00000000-0000-0000-0000-000000000001');
INSERT INTO public.dealer_stores VALUES
 ('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000021','active'),
 ('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000021','active'),
 ('00000000-0000-0000-0000-000000000013','00000000-0000-0000-0000-000000000022','active');
INSERT INTO public.vehicle_listings VALUES
 ('00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-000000000021','5N1AL1HZ6VC346379','00000000-0000-0000-0000-000000000011',NULL,'active');
\ir ../../proposed/factory_sticker_oem_evidence_events.sql

CREATE FUNCTION pg_temp.approve(rev integer, store uuid DEFAULT '00000000-0000-0000-0000-000000000011', evidence_vin text DEFAULT '5N1AL1HZ6VC346379', tenant uuid DEFAULT '00000000-0000-0000-0000-000000000021')
RETURNS void LANGUAGE sql AS $$
 INSERT INTO public.factory_sticker_oem_evidence_events(tenant_id, vehicle_id, store_id, vin, revision, decision, reviewer_id, reason, source_sha256, source_key, transcription)
 VALUES(tenant,'00000000-0000-0000-0000-000000000031',store,evidence_vin,rev,'approved','00000000-0000-0000-0000-000000000001','scratch test',repeat('a',64),'private/test.pdf',jsonb_build_object('vin',evidence_vin,'source_sha256',repeat('a',64)))
$$;
SELECT pg_temp.approve(1);
DO $$ BEGIN
 IF NOT has_table_privilege('service_role','public.factory_sticker_oem_evidence_events','SELECT')
 OR has_table_privilege('service_role','public.factory_sticker_oem_evidence_events','INSERT,UPDATE,DELETE,TRUNCATE')
 OR has_table_privilege('authenticated','public.factory_sticker_oem_evidence_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 OR has_table_privilege('anon','public.factory_sticker_oem_evidence_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 THEN RAISE EXCEPTION 'unexpected evidence privileges'; END IF;
 BEGIN PERFORM pg_temp.approve(1); RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'stale OEM evidence revision' THEN RAISE; END IF; END;
 BEGIN PERFORM pg_temp.approve(3); RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'stale OEM evidence revision' THEN RAISE; END IF; END;
 BEGIN PERFORM pg_temp.approve(1,'00000000-0000-0000-0000-000000000012'); RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'OEM evidence listing scope mismatch' THEN RAISE; END IF; END;
 BEGIN PERFORM pg_temp.approve(1,'00000000-0000-0000-0000-000000000013','5N1AL1HZ6VC346379','00000000-0000-0000-0000-000000000022'); RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'OEM evidence listing scope mismatch' THEN RAISE; END IF; END;
 BEGIN PERFORM pg_temp.approve(1,'00000000-0000-0000-0000-000000000011','5N1AL1HZ8VC350739'); RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'OEM evidence listing scope mismatch' THEN RAISE; END IF; END;
 BEGIN UPDATE public.factory_sticker_oem_evidence_events SET reason='tampered'; RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'OEM evidence events are append-only' THEN RAISE; END IF; END;
 BEGIN DELETE FROM public.factory_sticker_oem_evidence_events; RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'OEM evidence events are append-only' THEN RAISE; END IF; END;
END $$;
INSERT INTO public.factory_sticker_oem_evidence_events(tenant_id,vehicle_id,store_id,vin,revision,decision,reviewer_id,reason,source_sha256,source_key,transcription)
SELECT tenant_id,vehicle_id,store_id,vin,2,'revoked',reviewer_id,'scratch revoke',source_sha256,source_key,NULL FROM public.factory_sticker_oem_evidence_events WHERE revision=1;
SELECT pg_temp.approve(3);
UPDATE public.dealer_stores SET status='inactive' WHERE id='00000000-0000-0000-0000-000000000011';
DO $$ BEGIN
 BEGIN PERFORM pg_temp.approve(4); RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'OEM evidence listing scope mismatch' THEN RAISE; END IF; END;
END $$;
UPDATE public.dealer_stores SET status='active' WHERE id='00000000-0000-0000-0000-000000000011';
UPDATE public.vehicle_listings SET status='archived';
DO $$ BEGIN
 BEGIN PERFORM pg_temp.approve(4); RAISE EXCEPTION 'unexpected success'; EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'OEM evidence listing scope mismatch' THEN RAISE; END IF; END;
 IF (SELECT count(*) FROM public.factory_sticker_oem_evidence_events)<>3 THEN RAISE EXCEPTION 'unexpected ledger count'; END IF;
END $$;
SELECT 'OEM evidence scratch assertions passed';
