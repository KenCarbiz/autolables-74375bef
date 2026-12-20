-- F: 10 tenants x 5 rooftops x 100 cars = 5,000 cars, each with a stay, ready snapshot, approved rendition and assigned head;
-- plus 1,000 settled provider jobs whose results sit in mp_media_result_intake (quarantine data for the oracle to scan).
\set ON_ERROR_STOP 1
DO $$ DECLARE s record; c record; h record; t int; r int; i int; n bigint:=1000000; tenant uuid; BEGIN
 FOR t IN 1..10 LOOP tenant:=NULL;
  FOR r IN 1..5 LOOP
   SELECT * INTO s FROM cert3.mk_store(tenant,1000000); tenant:=s.tenant;
   FOR i IN 1..100 LOOP n:=n+1;
    SELECT * INTO c FROM cert3.mk_car(s.tenant,s.store,n,'new');
    SELECT * INTO h FROM cert3.mk_head(s.tenant,s.store,c.stay,encode(sha256(convert_to('bench'||n,'UTF8')),'hex'),200000);
    INSERT INTO cert3.kv VALUES('b.'||n,json_build_object('t',s.tenant,'s',s.store,'stay',c.stay,'v',h.version)::text);
   END LOOP;
  END LOOP;
 END LOOP;
END $$;
DO $$ DECLARE k record; j uuid; l uuid; o uuid; osha text; i int:=0; BEGIN
 FOR k IN SELECT kv.v::json x FROM cert3.kv WHERE kv.k LIKE 'b.%' ORDER BY kv.k LIMIT 1000 LOOP i:=i+1;
  j:=public.mp_reserve_controlled_media_job_candidate((k.x->>'t')::uuid,(k.x->>'s')::uuid,(k.x->>'stay')::uuid,'2026-12-01',encode(sha256(convert_to('bj'||i,'UTF8')),'hex'),'prepare-reviewed-illustration','inventory-upsert','s1','p1','m1','policy',cert3.settings((k.x->>'t')::uuid,(k.x->>'s')::uuid),50,'marketpass','factory');
  CONTINUE WHEN j IS NULL;
  l:=public.mp_claim_media_job((k.x->>'t')::uuid,(k.x->>'s')::uuid,j,300);
  PERFORM public.mp_stage_media_dispatch((k.x->>'t')::uuid,(k.x->>'s')::uuid,j,l,'bench','bk'||i);
  osha:=encode(sha256(convert_to('bres'||i,'UTF8')),'hex');
  INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at) VALUES((k.x->>'t')::uuid,osha,(k.x->>'t')||'/'||osha||'.png','image/png',1000,1600,900,clock_timestamp()) RETURNING id INTO o;
  PERFORM public.mp_settle_media_job((k.x->>'t')::uuid,(k.x->>'s')::uuid,j,'bk'||i,'br'||i,40,o,osha);
 END LOOP;
END $$;
-- the parameter table pgbench draws from (cars 1001-5000: untouched by the jobs above, all servable)
CREATE TABLE cert3.bench AS SELECT row_number() OVER (ORDER BY k) id, (v::json->>'t')::uuid t,(v::json->>'s')::uuid s,(v::json->>'stay')::uuid stay,(v::json->>'v')::uuid v,
 cert3.settings((v::json->>'t')::uuid,(v::json->>'s')::uuid) sett, encode(sha256(convert_to('b'||(v::json->>'t'),'UTF8')),'hex') bg
 FROM cert3.kv WHERE k LIKE 'b.%' ORDER BY k OFFSET 1000;
CREATE TABLE cert3.bench2 AS SELECT row_number() OVER (ORDER BY id) id,t,s,stay,v,sett,bg FROM cert3.bench; DROP TABLE cert3.bench; ALTER TABLE cert3.bench2 RENAME TO bench; CREATE UNIQUE INDEX ON cert3.bench(id);
ANALYZE;
