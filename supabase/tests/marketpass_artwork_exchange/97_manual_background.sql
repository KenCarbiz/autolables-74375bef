\set ON_ERROR_STOP 1
\ir 79_admin_helpers.sql
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.fail_admission() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'synthetic audit unavailable' USING ERRCODE='22000'; END $$;
DO $$
DECLARE w record; u uuid:='66000000-0000-4000-8000-000000000001'; nonadmin uuid:=gen_random_uuid();
 v uuid; evidence uuid; evidence2 uuid; other_ticket uuid; ticket uuid; legacy text;
 digest text:=repeat('ba',32); digest2 text:=repeat('cd',32); rec jsonb; again jsonb; data jsonb;
BEGIN
 SELECT * INTO w FROM alx_test.world();
 SELECT min(sha256) INTO legacy FROM public.mp_historical_artwork_digests;
 PERFORM pg_temp.ok(legacy IS NOT NULL AND public.mp_manual_bg_issue(gen_random_uuid(),1,u,42) IS NULL,
  'missing independent evidence cannot issue a ticket');
 INSERT INTO public.mp_manual_bg_evidence(tenant_id,uploader_id,reviewed_by,catalog_revision,slot_revision,rights_revision,expected_sha,oem,
  profile,geometry_id,collection_revision,rights_ref,facility_ref,lineage_ref,rights_until)
 VALUES(w.tenant,u,nonadmin,10,9,8,legacy,'INFINITI','inventory-oem-classic-3x2',
  'straight-a','approved-design-1','fixture-licence-1','facility-1','fresh-lineage-1',clock_timestamp()+interval '1 day') RETURNING id INTO evidence;
 PERFORM pg_temp.ok(public.mp_manual_bg_issue(evidence,1,u,42) IS NULL,'known legacy digest cannot get a ticket');
 UPDATE public.mp_manual_bg_evidence SET revision=2,expected_sha=digest WHERE id=evidence;
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_manual_bg_evidence SET slot_revision=10 WHERE id=%L',evidence),'22023'),
  'slot and rights evidence cannot change behind a pinned ticket without incrementing evidence revision');
 PERFORM pg_temp.ok(public.mp_manual_bg_issue(evidence,1,u,42) IS NULL
  AND public.mp_manual_bg_issue(evidence,2,nonadmin,42) IS NULL,'stale evidence and non-admin issuance denied');
 ticket:=public.mp_manual_bg_issue(evidence,2,u,42);
 other_ticket:=public.mp_manual_bg_issue(evidence,2,u,42);
 data:=public.mp_manual_bg_current(ticket,u,42);
 PERFORM pg_temp.ok(ticket IS NOT NULL AND data->>'ticketId'=ticket::text AND data->>'expectedSha256'=digest
  AND data->>'tenantId'=w.tenant::text AND data->>'profile'='inventory-oem-classic-3x2'
  AND data->>'sessionRevision'='42' AND data->>'rightsEvidenceRef'='fixture-licence-1'
  AND (data->>'expiresAt')::timestamptz<=clock_timestamp()+interval '15 minutes',
  'one short-lived server ticket pins actor/session, file digest, tenant, profile, and independently recorded rights');
 PERFORM pg_temp.ok(public.mp_manual_bg_current(ticket,u,43) IS NULL AND public.mp_manual_bg_current(ticket,nonadmin,42) IS NULL
  AND public.mp_manual_bg_admit(ticket,nonadmin,42,digest,300)->>'refused'='stale'
  AND public.mp_manual_bg_admit(ticket,u,42,digest2,300)->>'refused'='stale'
  AND public.mp_manual_bg_admit(ticket,u,42,digest,2097153)->>'refused'='stale'
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_objects WHERE tenant_id=w.tenant AND sha256=digest),
  'untrusted actor/session, wrong hash or over-limit bytes cannot create object or catalog candidate');
 CREATE TRIGGER mp_test_failing_audit BEFORE INSERT ON public.mp_manual_bg_admission
  FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_admission();
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_manual_bg_admit(%L,%L,42,%L,300)',ticket,u,digest),'22000')
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_objects WHERE tenant_id=w.tenant AND sha256=digest)
  AND NOT EXISTS(SELECT 1 FROM public.mp_background_masters WHERE tenant_id=w.tenant AND object_sha=digest),
  'failed final audit rolls back verification metadata and pending background atomically');
 DROP TRIGGER mp_test_failing_audit ON public.mp_manual_bg_admission;
 rec:=public.mp_manual_bg_admit(ticket,u,42,digest,300);
 v:=(rec->>'candidateId')::uuid;
 again:=public.mp_manual_bg_admit(ticket,u,42,digest,300);
 PERFORM pg_temp.ok(v IS NOT NULL AND rec->>'state'='pending-review' AND rec->>'approved'='false'
  AND rec->>'deliveryEligible'='false' AND rec->>'replayed'='false'
  AND again=(rec||'{"replayed":true}'::jsonb)
  AND (SELECT count(*) FROM public.mp_manual_bg_admission WHERE ticket_id=ticket)=1,
  'atomically records one unreviewed background/audit and replies with same candidate on exact replay');
 PERFORM pg_temp.ok(public.mp_manual_bg_admit(other_ticket,u,42,digest,300)->>'refused'='stale'
  AND public.mp_manual_bg_admit(ticket,u,42,digest,301)->>'refused'='stale'
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_review_decisions WHERE background_id=v)
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_renditions WHERE background_id=v),
  'another ticket or different metadata cannot relabel existing bytes; nothing is approved, composed or delivered');
 PERFORM pg_temp.act(u::text);
 data:=public.mp_admin_artwork_detail('background',v);
 PERFORM pg_temp.ok(data->>'assetId'=v::text AND data->>'sha256'=digest AND data->>'libraryKind'='oem-background'
  AND data#>>'{approval,state}'='unreviewed' AND data#>>'{approval,decisionRevision}'='0'
  AND data::text NOT LIKE '%storage%' AND NOT EXISTS(SELECT 1 FROM public.mp_media_review_decisions WHERE background_id=v),
  'real Artwork Governance detail reads the exact candidate ID and digest without a storage key');
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_manual_bg_admission SET byte_count=301 WHERE candidate_id=%L',v),'42501'),
  'audit cannot be rewritten');
 INSERT INTO public.mp_manual_bg_evidence(tenant_id,uploader_id,reviewed_by,catalog_revision,slot_revision,rights_revision,expected_sha,oem,
  profile,geometry_id,collection_revision,rights_ref,facility_ref,lineage_ref,rights_until)
 VALUES(w.tenant,u,nonadmin,10,9,8,digest2,'INFINITI','inventory-oem-signature-3x2',
  'angled-a','approved-design-1','fixture-licence-2','facility-1','fresh-lineage-2',clock_timestamp()+interval '1 day') RETURNING id INTO evidence2;
 other_ticket:=public.mp_manual_bg_issue(evidence2,1,u,42);
 UPDATE public.mp_manual_bg_evidence SET revision=2,withdrawn=true WHERE id=evidence2;
 PERFORM pg_temp.ok(public.mp_manual_bg_current(other_ticket,u,42) IS NULL
  AND public.mp_manual_bg_admit(other_ticket,u,42,digest2,300)->>'refused'='stale'
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_objects WHERE tenant_id=w.tenant AND sha256=digest2),
  'rights withdrawal between preflight and admission leaves no database object or pending candidate');
 DELETE FROM public.mp_test_global_admins WHERE id=u;
 PERFORM pg_temp.ok(public.mp_manual_bg_current(ticket,u,42) IS NULL
  AND public.mp_manual_bg_admit(ticket,u,42,digest,300)->>'refused'='stale',
  'platform administrator demotion invalidates further access to consumed ticket');
 INSERT INTO public.mp_test_global_admins(id) VALUES(u);
 -- Persist a stable test identifier for a second connection's exact reopen.
 CREATE TABLE alx_test.manual_bg_reopen(candidate uuid, digest text, tenant uuid, actor uuid);
 INSERT INTO alx_test.manual_bg_reopen VALUES(v,digest,w.tenant,u);
END $$;
DO $$
DECLARE r text;
BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  PERFORM pg_temp.ok(NOT has_table_privilege(r,'public.mp_manual_bg_evidence','SELECT,INSERT,UPDATE')
   AND NOT has_table_privilege(r,'public.mp_manual_bg_ticket','SELECT,INSERT,UPDATE')
   AND NOT has_table_privilege(r,'public.mp_manual_bg_admission','SELECT,INSERT,UPDATE')
   AND NOT has_function_privilege(r,'public.mp_manual_bg_issue(uuid,bigint,uuid,bigint)','EXECUTE')
   AND NOT has_function_privilege(r,'public.mp_manual_bg_current(uuid,uuid,bigint)','EXECUTE')
   AND NOT has_function_privilege(r,'public.mp_manual_bg_admit(uuid,uuid,bigint,text,bigint)','EXECUTE'),
   r||' has no browser/API role access to evidence, tickets, receipt or verified writes');
 END LOOP;
END $$;
COMMIT;
