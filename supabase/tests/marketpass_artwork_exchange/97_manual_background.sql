\set ON_ERROR_STOP 1
\ir 79_admin_helpers.sql
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.fail_admission() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'synthetic audit unavailable' USING ERRCODE='22000'; END $$;
DO $$
DECLARE w record; u uuid:='66000000-0000-4000-8000-000000000001'; nonadmin uuid:=gen_random_uuid(); checker uuid:=gen_random_uuid();
 s uuid:=gen_random_uuid(); s_other uuid:=gen_random_uuid(); s_aal1 uuid:=gen_random_uuid(); s_na uuid:=gen_random_uuid();
 v uuid; evidence uuid; evidence2 uuid; evidence3 uuid; other_ticket uuid; ticket uuid; t3 uuid; legacy text; other_tenant uuid;
 digest text:=repeat('ba',32); digest2 text:=repeat('cd',32); digest3 text:=repeat('e1',32); rec jsonb; again jsonb; data jsonb;
BEGIN
 SELECT * INTO w FROM alx_test.world();
 INSERT INTO auth.sessions(id,user_id,aal,not_after) VALUES(s,u,'aal2',NULL),(s_other,u,'aal2',NULL),(s_aal1,u,'aal1',NULL),(s_na,nonadmin,'aal2',NULL);
 SELECT min(sha256) INTO legacy FROM public.mp_historical_artwork_digests;
 PERFORM pg_temp.ok(legacy IS NOT NULL AND public.mp_manual_bg_issue(gen_random_uuid(),1,u,s) IS NULL,
  'missing independent evidence cannot issue a ticket');
 INSERT INTO public.mp_manual_bg_evidence(tenant_id,uploader_id,reviewed_by,catalog_revision,slot_revision,rights_revision,expected_sha,oem,
  profile,geometry_id,collection_revision,rights_ref,facility_ref,lineage_ref,rights_until,lineage_verified_by,lineage_verified_at)
 VALUES(w.tenant,u,nonadmin,10,9,8,legacy,'INFINITI','inventory-oem-classic-3x2',
  'straight-a','approved-design-1','fixture-licence-1','facility-1','fresh-lineage-1',clock_timestamp()+interval '1 day',checker,clock_timestamp()-interval '1 minute') RETURNING id INTO evidence;
 PERFORM pg_temp.ok(public.mp_manual_bg_issue(evidence,1,u,s) IS NULL,'known legacy digest cannot get a ticket');
 UPDATE public.mp_manual_bg_evidence SET revision=2,expected_sha=digest,lineage_verified_by=NULL,lineage_verified_at=NULL WHERE id=evidence;
 PERFORM pg_temp.ok(public.mp_manual_bg_issue(evidence,2,u,s) IS NULL,'unverified lineage cannot get a ticket');
 UPDATE public.mp_manual_bg_evidence SET revision=3,parent_sha=legacy,lineage_verified_by=checker,lineage_verified_at=clock_timestamp()-interval '1 minute' WHERE id=evidence;
 PERFORM pg_temp.ok(public.mp_manual_bg_issue(evidence,3,u,s) IS NULL,'fresh bytes whose declared parent is historical artwork cannot get a ticket');
 UPDATE public.mp_manual_bg_evidence SET revision=4,parent_sha=NULL WHERE id=evidence;
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_manual_bg_evidence SET slot_revision=10 WHERE id=%L',evidence),'22023'),
  'slot and rights evidence cannot change behind a pinned ticket without incrementing evidence revision');
 PERFORM pg_temp.ok(public.mp_manual_bg_issue(evidence,3,u,s) IS NULL
  AND public.mp_manual_bg_issue(evidence,4,nonadmin,s_na) IS NULL
  AND public.mp_manual_bg_issue(evidence,4,u,s_aal1) IS NULL
  AND public.mp_manual_bg_issue(evidence,4,u,gen_random_uuid()) IS NULL
  AND public.mp_manual_bg_issue(evidence,4,u,s_na) IS NULL,
  'stale evidence, non-admin, single-factor, unknown or another user''s session cannot issue');
 ticket:=public.mp_manual_bg_issue(evidence,4,u,s);
 other_ticket:=public.mp_manual_bg_issue(evidence,4,u,s);
 data:=public.mp_manual_bg_current(ticket,u,s);
 PERFORM pg_temp.ok(ticket IS NOT NULL AND data->>'ticketId'=ticket::text AND data->>'expectedSha256'=digest
  AND data->>'tenantId'=w.tenant::text AND data->>'profile'='inventory-oem-classic-3x2' AND data->>'evidenceRevision'='4'
  AND data->>'sessionId'=s::text AND data->>'rightsEvidenceRef'='fixture-licence-1'
  AND (data->>'expiresAt')::timestamptz<=clock_timestamp()+interval '15 minutes',
  'one short-lived server ticket pins actor, authenticated session, file digest, tenant, profile, and independently recorded rights');
 PERFORM pg_temp.ok(public.mp_manual_bg_current(ticket,u,s_other) IS NULL AND public.mp_manual_bg_current(ticket,nonadmin,s_na) IS NULL
  AND public.mp_manual_bg_admit(ticket,u,s,digest,300)->>'refused'='stale'
  AND public.mp_manual_bg_begin(ticket,nonadmin,s_na,digest,300)->>'refused'='stale'
  AND public.mp_manual_bg_begin(ticket,u,s,digest2,300)->>'refused'='stale'
  AND public.mp_manual_bg_begin(ticket,u,s,digest,2097153)->>'refused'='stale'
  AND NOT EXISTS(SELECT 1 FROM public.mp_manual_bg_storage_intent WHERE ticket_id=ticket)
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_objects WHERE tenant_id=w.tenant AND sha256=digest),
  'another session, wrong hash, over-limit bytes, or admission without a recorded storage intent create nothing');
 rec:=public.mp_manual_bg_begin(ticket,u,s,digest,300);
 PERFORM pg_temp.ok(rec->>'storageKey'=w.tenant::text||'/'||digest||'.png' AND public.mp_manual_bg_begin(ticket,u,s,digest,300)=rec
  AND public.mp_manual_bg_begin(ticket,u,s,digest,301)->>'refused'='stale',
  'storage intent is recorded once, idempotent, and pins the exact byte count before any private write');
 CREATE TRIGGER mp_test_failing_audit BEFORE INSERT ON public.mp_manual_bg_admission
  FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_admission();
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_manual_bg_admit(%L,%L,%L,%L,300)',ticket,u,s,digest),'22000')
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_objects WHERE tenant_id=w.tenant AND sha256=digest)
  AND NOT EXISTS(SELECT 1 FROM public.mp_background_masters WHERE tenant_id=w.tenant AND object_sha=digest)
  AND (SELECT count(*) FROM public.mp_manual_bg_unadmitted(10) WHERE ticket_id=ticket AND ticket_live)=1,
  'failed final audit rolls back verification metadata and pending background atomically; the retained write is listed for reconciliation');
 DROP TRIGGER mp_test_failing_audit ON public.mp_manual_bg_admission;
 rec:=public.mp_manual_bg_admit(ticket,u,s,digest,300);
 v:=(rec->>'candidateId')::uuid;
 again:=public.mp_manual_bg_admit(ticket,u,s,digest,300);
 PERFORM pg_temp.ok(v IS NOT NULL AND rec->>'state'='pending-review' AND rec->>'approved'='false'
  AND rec->>'deliveryEligible'='false' AND rec->>'replayed'='false'
  AND again=(rec||'{"replayed":true}'::jsonb)
  AND (SELECT count(*) FROM public.mp_manual_bg_admission WHERE ticket_id=ticket)=1
  AND NOT EXISTS(SELECT 1 FROM public.mp_manual_bg_unadmitted(10) WHERE ticket_id=ticket),
  'atomically records one unreviewed background/audit and replies with same candidate on exact replay');
 PERFORM pg_temp.ok(public.mp_manual_bg_begin(other_ticket,u,s,digest,300)->>'ticketId'=other_ticket::text
  AND public.mp_manual_bg_admit(other_ticket,u,s,digest,300)->>'refused'='stale'
  AND public.mp_manual_bg_admit(ticket,u,s,digest,301)->>'refused'='stale'
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_review_decisions WHERE background_id=v)
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_renditions WHERE background_id=v),
  'another ticket or different metadata cannot relabel existing bytes; nothing is approved, composed or delivered');
 PERFORM pg_temp.act(u::text);
 data:=public.mp_admin_artwork_detail('background',v);
 PERFORM pg_temp.ok(data->>'assetId'=v::text AND data->>'sha256'=digest AND data->>'libraryKind'='oem-background'
  AND data#>>'{approval,state}'='unreviewed' AND data#>>'{approval,decisionRevision}'='0'
  AND data::text NOT LIKE '%storage%' AND NOT EXISTS(SELECT 1 FROM public.mp_media_review_decisions WHERE background_id=v),
  'real Artwork Governance detail reads the exact candidate ID and digest without a storage key');
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_manual_bg_admission SET byte_count=301 WHERE candidate_id=%L',v),'42501')
  AND pg_temp.raises(format('DELETE FROM public.mp_manual_bg_storage_intent WHERE ticket_id=%L',ticket),'42501'),
  'audit and storage intent cannot be rewritten or removed');
 -- Tenant isolation: the same fresh bytes cannot be registered for a second tenant.
 SELECT tenant INTO other_tenant FROM alx_test.world();
 INSERT INTO public.mp_manual_bg_evidence(tenant_id,uploader_id,reviewed_by,catalog_revision,slot_revision,rights_revision,expected_sha,oem,
  profile,geometry_id,collection_revision,rights_ref,facility_ref,lineage_ref,rights_until,lineage_verified_by,lineage_verified_at)
 VALUES(other_tenant,u,nonadmin,1,1,1,digest,'INFINITI','inventory-oem-classic-3x2',
  'straight-a','approved-design-1','fixture-licence-x','facility-1','fresh-lineage-x',clock_timestamp()+interval '1 day',checker,clock_timestamp()) RETURNING id INTO evidence3;
 PERFORM pg_temp.ok(public.mp_manual_bg_issue(evidence3,1,u,s) IS NULL,'bytes registered for one tenant cannot get a ticket for another tenant');
 INSERT INTO public.mp_manual_bg_evidence(tenant_id,uploader_id,reviewed_by,catalog_revision,slot_revision,rights_revision,expected_sha,oem,
  profile,geometry_id,collection_revision,rights_ref,facility_ref,lineage_ref,rights_until,lineage_verified_by,lineage_verified_at)
 VALUES(w.tenant,u,nonadmin,10,9,8,digest2,'INFINITI','inventory-oem-signature-3x2',
  'angled-a','approved-design-1','fixture-licence-2','facility-1','fresh-lineage-2',clock_timestamp()+interval '1 day',checker,clock_timestamp()) RETURNING id INTO evidence2;
 other_ticket:=public.mp_manual_bg_issue(evidence2,1,u,s);
 PERFORM pg_temp.ok(public.mp_manual_bg_begin(other_ticket,u,s,digest2,300)->>'ticketId'=other_ticket::text,'second ticket records its intent');
 UPDATE public.mp_manual_bg_evidence SET revision=2,withdrawn=true WHERE id=evidence2;
 PERFORM pg_temp.ok(public.mp_manual_bg_current(other_ticket,u,s) IS NULL
  AND public.mp_manual_bg_admit(other_ticket,u,s,digest2,300)->>'refused'='stale'
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_objects WHERE tenant_id=w.tenant AND sha256=digest2),
  'rights withdrawal between preflight and admission leaves no database object or pending candidate');
 -- Revocation of one ticket.
 INSERT INTO public.mp_manual_bg_evidence(tenant_id,uploader_id,reviewed_by,catalog_revision,slot_revision,rights_revision,expected_sha,oem,
  profile,geometry_id,collection_revision,rights_ref,facility_ref,lineage_ref,rights_until,lineage_verified_by,lineage_verified_at)
 VALUES(w.tenant,u,nonadmin,10,9,8,digest3,'INFINITI','inventory-oem-signature-3x2',
  'angled-b','approved-design-1','fixture-licence-3','facility-1','fresh-lineage-3',clock_timestamp()+interval '1 day',checker,clock_timestamp()) RETURNING id INTO evidence3;
 t3:=public.mp_manual_bg_issue(evidence3,1,u,s);
 PERFORM pg_temp.ok(public.mp_manual_bg_current(t3,u,s) IS NOT NULL AND public.mp_manual_bg_revoke(t3,nonadmin,s_na,'x') IS FALSE
  AND public.mp_manual_bg_revoke(t3,u,s,'operator withdrew upload'),'an administrator session revokes a ticket; a non-administrator cannot');
 PERFORM pg_temp.ok(public.mp_manual_bg_current(t3,u,s) IS NULL
  AND public.mp_manual_bg_begin(t3,u,s,digest3,300)->>'refused'='stale',
  'only an administrator can revoke a ticket, and a revoked ticket is refused before any write');
 -- Ending the authenticated session ends every ticket pinned to it.
 DELETE FROM auth.sessions WHERE id=s;
 PERFORM pg_temp.ok(public.mp_manual_bg_current(ticket,u,s) IS NULL
  AND public.mp_manual_bg_admit(ticket,u,s,digest,300)->>'refused'='stale',
  'sign-out or session revocation invalidates further access to the consumed ticket');
 INSERT INTO auth.sessions(id,user_id,aal) VALUES(s,u,'aal2');
 UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id=s;
 PERFORM pg_temp.ok(public.mp_manual_bg_current(ticket,u,s) IS NULL,'an expired session is refused');
 UPDATE auth.sessions SET not_after=NULL WHERE id=s;
 DELETE FROM public.mp_test_global_admins WHERE id=u;
 PERFORM pg_temp.ok(public.mp_manual_bg_current(ticket,u,s) IS NULL
  AND public.mp_manual_bg_admit(ticket,u,s,digest,300)->>'refused'='stale',
  'platform administrator demotion invalidates further access to consumed ticket');
 INSERT INTO public.mp_test_global_admins(id) VALUES(u);
 -- Persist a stable test identifier for a second connection's exact reopen.
 CREATE TABLE alx_test.manual_bg_reopen(candidate uuid, digest text, tenant uuid, actor uuid);
 INSERT INTO alx_test.manual_bg_reopen VALUES(v,digest,w.tenant,u);
END $$;
DO $$
DECLARE r text; f text;
BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec','mp_manual_intake_worker'] LOOP
  PERFORM pg_temp.ok(NOT has_table_privilege(r,'public.mp_manual_bg_evidence','SELECT,INSERT,UPDATE,DELETE')
   AND NOT has_table_privilege(r,'public.mp_manual_bg_ticket','SELECT,INSERT,UPDATE,DELETE')
   AND NOT has_table_privilege(r,'public.mp_manual_bg_ticket_revocation','SELECT,INSERT,UPDATE,DELETE')
   AND NOT has_table_privilege(r,'public.mp_manual_bg_storage_intent','SELECT,INSERT,UPDATE,DELETE')
   AND NOT has_table_privilege(r,'public.mp_manual_bg_admission','SELECT,INSERT,UPDATE,DELETE')
   AND NOT has_table_privilege(r,'public.mp_media_objects','INSERT,UPDATE,DELETE')
   AND NOT has_table_privilege(r,'public.mp_background_masters','INSERT,UPDATE,DELETE'),
   r||' has no direct table access to evidence, tickets, intents, receipts or the catalog');
 END LOOP;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  FOREACH f IN ARRAY ARRAY['mp_manual_bg_issue(uuid,bigint,uuid,uuid)','mp_manual_bg_current(uuid,uuid,uuid)','mp_manual_bg_begin(uuid,uuid,uuid,text,bigint)',
    'mp_manual_bg_admit(uuid,uuid,uuid,text,bigint)','mp_manual_bg_revoke(uuid,uuid,uuid,text)','mp_manual_bg_unadmitted(integer)'] LOOP
   PERFORM pg_temp.ok(NOT has_function_privilege(r,'public.'||f,'EXECUTE'),r||' cannot execute '||f);
  END LOOP;
 END LOOP;
 PERFORM pg_temp.ok(has_function_privilege('mp_manual_intake_worker','public.mp_manual_bg_admit(uuid,uuid,uuid,text,bigint)','EXECUTE')
  AND NOT has_function_privilege('mp_manual_intake_worker','public.mp_admin_artwork_approve(uuid,text,uuid,bigint,text,text,timestamptz,text,text)','EXECUTE')
  AND NOT (SELECT rolsuper OR rolbypassrls OR rolcanlogin OR rolcreaterole FROM pg_roles WHERE rolname='mp_manual_intake_worker')
  AND NOT EXISTS(SELECT 1 FROM pg_class WHERE relowner='mp_manual_intake_worker'::regrole),
  'the worker role is not an owner, superuser or login, cannot approve, and runs only the granted intake functions');
END $$;
COMMIT;
