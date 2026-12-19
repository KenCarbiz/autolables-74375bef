-- Artwork governance (20261211105200): library projection with lineage and
-- approval history; approval binds digest, policy, reviewer and time; a wrong
-- digest is refused; an expired approval is not current; revoked stays revoked;
-- replace and rollback; cross-family replacement refused.
\set ON_ERROR_STOP 1
\ir 79_admin_helpers.sql
BEGIN;
CREATE TEMP TABLE ids(k text PRIMARY KEY,v uuid);
DO $$
DECLARE w record; admin text:='66000000-0000-4000-8000-000000000001'; lib jsonb; d jsonb; bg uuid; bg2 uuid; bg3 uuid; rbg uuid; nb uuid; r jsonb;
BEGIN
 SELECT * INTO w FROM alx_test.world();
 SELECT r.background_id INTO bg FROM public.mp_media_renditions r WHERE r.id=w.rendition;
 INSERT INTO ids VALUES('tenant',w.tenant),('bg',bg),('rendition',w.rendition);
 PERFORM pg_temp.act(gen_random_uuid()::text);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_artwork_library()','42501')
  AND pg_temp.raises(format('SELECT public.mp_admin_artwork_approve(%L,''background'',%L,1,%L,''policy'',now()+interval ''1 day'',''e'',''t'')',w.tenant,bg,repeat('b',64)),'42501'),
  'non-admins cannot read the library or approve');
 PERFORM pg_temp.act(admin);
 lib:=public.mp_admin_artwork_library(w.tenant);
 PERFORM pg_temp.ok(jsonb_array_length(lib)=3 AND (SELECT count(*) FROM jsonb_array_elements(lib) e WHERE e#>>'{approval,state}'='approved')=3,'the world lists three approved artworks');
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM jsonb_array_elements(lib) e WHERE e->>'libraryKind'='oem-background' AND e->>'family'='cinematic' AND e->>'sha256'=repeat('b',64) AND e#>>'{detail,rightsEvidence}'='synthetic')
  AND EXISTS(SELECT 1 FROM jsonb_array_elements(lib) e WHERE e->>'libraryKind'='vehicle-master' AND e#>>'{detail,configurationSha}'=repeat('e',64) AND e#>>'{detail,origin}'='original')
  AND EXISTS(SELECT 1 FROM jsonb_array_elements(lib) e WHERE e->>'libraryKind'='finished-composition' AND e#>>'{detail,origin}'='derived' AND e#>>'{detail,backgroundSha}'=repeat('b',64)),
  'kind, family, SHA-256, provenance, exact configuration and original vs derived lineage are projected');
 PERFORM pg_temp.ok(jsonb_array_length(public.mp_admin_artwork_library(w.tenant,'finished-composition'))=1 AND pg_temp.raises('SELECT public.mp_admin_artwork_library(NULL,''poster'')','22023'),'library filter by kind');
 d:=public.mp_admin_artwork_detail('background',bg);
 PERFORM pg_temp.ok(jsonb_array_length(d->'decisions')=1 AND jsonb_array_length(d->'derived')=1 AND d->'derived'->0->>'assetId'=w.rendition::text,'detail: approval history and derived compositions');

 -- A new seasonal variant: wrong digest, stale revision, then approval binding.
 nb:=pg_temp.bg(w.tenant,'signature-v1','summer',repeat('7',64),false);
 INSERT INTO ids VALUES('nb',nb);
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_artwork_approve(%L,''background'',%L,0,%L,''policy-2'',now()+interval ''1 day'',''licence 1'',''review'')',w.tenant,nb,repeat('8',64)),'22023','digest'),
  'approval with a digest that is not the artwork''s is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_artwork_approve(%L,''background'',%L,4,%L,''policy-2'',now()+interval ''1 day'',''licence 1'',''review'')',w.tenant,nb,repeat('7',64)),'40001'),
  'approval against a stale decision revision is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_artwork_approve(%L,''background'',%L,0,%L,''policy-2'',now()-interval ''1 day'',''licence 1'',''review'')',w.tenant,nb,repeat('7',64)),'22023'),
  'an approval that is already expired is refused');
 r:=public.mp_admin_artwork_approve(w.tenant,'background',nb,0,repeat('7',64),'policy-2',clock_timestamp()+interval '150 milliseconds','licence 1','seasonal review');
 PERFORM pg_temp.ok(r->>'decisionRevision'='1' AND (SELECT d.reviewer_id::text=admin AND d.object_sha=repeat('7',64) AND d.policy_revision='policy-2' AND d.reviewed_at IS NOT NULL
   FROM public.mp_media_review_decisions d WHERE d.background_id=nb),'approval binds the asset revision, digest, policy, reviewer and time');
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM public.mp_artwork_governance_events e WHERE e.asset_id=nb AND e.action='approve' AND e.digest=repeat('7',64)),'the approval is in the governance log');
 PERFORM pg_temp.ok(pg_temp.raises('UPDATE public.mp_artwork_governance_events SET reason=''x''','42501'),'the governance log is append-only');
END $$;
SELECT pg_sleep(0.3);
DO $$
DECLARE admin text:='66000000-0000-4000-8000-000000000001'; t uuid:=(SELECT v FROM ids WHERE k='tenant'); nb uuid:=(SELECT v FROM ids WHERE k='nb');
 bg uuid:=(SELECT v FROM ids WHERE k='bg'); bg2 uuid; bg3 uuid; rbg uuid; r jsonb;
BEGIN
 PERFORM pg_temp.act(admin);
 PERFORM pg_temp.ok((SELECT state FROM public.mp_artwork_approval_state(t,'background',nb,repeat('7',64)))='expired'
  AND NOT public.mp_media_approval_current(t,'background',nb,repeat('7',64),'policy-2'),'an expired approval is not current');

 -- Replace and rollback.
 bg2:=pg_temp.bg(t,'signature-v1','master',repeat('a1',32),false);
 rbg:=pg_temp.bg(t,'retail-inventory-v1','master',repeat('a2',32),false);
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_artwork_replace(%L,''background'',%L,1,%L,%L,0,%L,''policy'',now()+interval ''1 day'',''t'')',t,bg,repeat('b',64),rbg,repeat('a2',32)),'23514','cross-family'),
  'a retail background cannot replace a cinematic one');
 r:=public.mp_admin_artwork_replace(t,'background',bg,1,repeat('b',64),bg2,0,repeat('a1',32),'policy',clock_timestamp()+interval '1 day','new studio set');
 PERFORM pg_temp.ok((SELECT state FROM public.mp_artwork_approval_state(t,'background',bg,repeat('b',64)))='rejected'
  AND (SELECT state FROM public.mp_artwork_approval_state(t,'background',bg2,repeat('a1',32)))='approved','replace supersedes the old artwork and approves the new one');
 r:=public.mp_admin_artwork_rollback(t,'background',bg2,1,bg,2,repeat('b',64),'policy',clock_timestamp()+interval '1 day','studio set rejected by OEM');
 PERFORM pg_temp.ok((SELECT state FROM public.mp_artwork_approval_state(t,'background',bg,repeat('b',64)))='approved'
  AND (SELECT state FROM public.mp_artwork_approval_state(t,'background',bg2,repeat('a1',32)))='rejected','rollback restores the replaced artwork');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_artwork_rollback(%L,''background'',%L,2,%L,3,%L,''policy'',now()+interval ''1 day'',''t'')',t,nb,bg,repeat('b',64)),'22023','no replacement'),
  'rollback needs a recorded replacement');

 -- Revoked stays revoked.
 bg3:=pg_temp.bg(t,'signature-v1','master',repeat('a3',32),false);
 r:=public.mp_admin_artwork_replace(t,'background',bg,3,repeat('b',64),bg3,0,repeat('a3',32),'policy',clock_timestamp()+interval '1 day','another set');
 r:=public.mp_admin_artwork_revoke(t,'background',bg,4,repeat('b',64),'policy','licence withdrawn');
 PERFORM pg_temp.ok((SELECT state FROM public.mp_artwork_approval_state(t,'background',bg,repeat('b',64)))='revoked','revocation is recorded');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_artwork_rollback(%L,''background'',%L,1,%L,5,%L,''policy'',now()+interval ''1 day'',''t'')',t,bg3,bg,repeat('b',64)),'42501','cannot be restored'),
  'a revoked artwork cannot be restored by rollback');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_artwork_approve(%L,''background'',%L,5,%L,''policy'',now()+interval ''1 day'',''e'',''t'')',t,bg,repeat('b',64)),'42501','cannot be reapproved'),
  'a revoked artwork cannot be reapproved');
 PERFORM pg_temp.ok(NOT public.mp_rendition_approvals_current(t,(SELECT v FROM ids WHERE k='rendition'),'policy'),'a composition built on the revoked background is no longer current');
 PERFORM pg_temp.ok(jsonb_array_length(public.mp_admin_artwork_detail('background',bg)->'events')>=4,'the detail carries the governance history for the asset');
 PERFORM pg_temp.act(NULL);
END $$;
ROLLBACK;
