-- Composition approval, revocation and replacement, photograph intake, who verifies, and what the Super Admin and
-- reviewer reads return. Rolled back.
\set ON_ERROR_STOP 1
\ir 02_helpers.sql
BEGIN;
SELECT pg_temp.make('used','used');
SELECT pg_temp.make('new','new');
CREATE FUNCTION pg_temp.head(p_k text) RETURNS bigint LANGUAGE sql STABLE AS
 $$ SELECT count(*) FROM cw w CROSS JOIN LATERAL public.mp_media_controlled_head_candidate(w.tenant,w.store,w.stay,'marketpass','wide-16x9','policy') h WHERE w.k=p_k $$;
CREATE FUNCTION pg_temp.state(p_k text) RETURNS text LANGUAGE sql STABLE AS
 $$ SELECT s.state FROM cw w CROSS JOIN LATERAL public.mp_artwork_approval_state(w.tenant,'rendition',w.rendition,w.object_sha) s WHERE w.k=p_k $$;
DO $$
DECLARE u cw%ROWTYPE; n cw%ROWTYPE; own text:='66000000-0000-4000-8000-000000000001'; rv text:='66000000-0000-4000-8000-000000000002'; boss uuid:=gen_random_uuid();
 asset text:='public.mp_artwork_asset_revoked(uuid,text,uuid,text)'; dig text:='public.mp_artwork_digest_revoked(uuid,text)'; ver text:='public.mp_artwork_verifier_guard()';
 comp text:='public.mp_admin_approve_composition_delivery(uuid,uuid,text,text,text,text,text[],text)'; grd text:='public.mp_revoked_digest_guard()';
 revoke_photo text; approve text; j jsonb; x text; fresh text:=nd_test.sha('fresh photograph'); bad text;
BEGIN
 SELECT * INTO u FROM cw WHERE k='used'; SELECT * INTO n FROM cw WHERE k='new';
 INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES(u.tenant,boss,'owner',now());

 -- 1. One exact composition.
 PERFORM pg_temp.act(own);
 PERFORM pg_temp.ok((SELECT composition_sha FROM cw WHERE k='new')=(SELECT identity_sha FROM public.mp_media_renditions WHERE id=n.rendition),'the fixture composition digest is the rendition''s');
 PERFORM pg_temp.ok(public.mp_admin_revoke_artwork_delivery(n.approval,'synthetic'),'an approval is revocable');
 PERFORM pg_temp.ok(pg_temp.reg('new')->'approved_layouts'='null','and stops resolving at once');
 approve:=format('SELECT public.mp_admin_approve_composition_delivery(%L,%L,%L,%L,%L,%L,ARRAY[''01-overview''],''synthetic'')',n.tenant,n.rendition,n.composition_sha,n.object_sha,n.master_sha,n.background_sha);
 PERFORM pg_temp.barred('another composition digest is refused',replace(approve,n.composition_sha,u.composition_sha),'22023',ARRAY[[comp,'AND r.identity_sha=p_composition_sha','']],'composition that was reviewed');
 PERFORM pg_temp.plant('the exact composition is approved, attributably',approve,format('pg_temp.reg(''new'')->''approved_layouts''=''["01-overview"]'' AND (SELECT approved_by=%L FROM public.mp_artwork_delivery_approvals WHERE rendition_id=%L AND revoked_at IS NULL)',own,n.rendition));
 PERFORM pg_temp.act(boss::text);
 PERFORM pg_temp.ok(pg_temp.raises(approve,'42501'),'a dealership owner cannot approve');
 PERFORM pg_temp.act(own);
 j:=(SELECT e FROM jsonb_array_elements(public.mp_admin_delivery_candidates()) e WHERE e->>'renditionId'=n.rendition::text);
 PERFORM pg_temp.ok(j->>'compositionSha'=n.composition_sha AND j->>'objectSha'=n.object_sha AND j->>'revoked'='false' AND j#>>'{approvals,0,revokedBy}'=own,'the candidate read lists the digests and the revoked approval');

 -- 2. A revoked photograph stops every read of everything made from it.
 PERFORM pg_temp.ok(pg_temp.head('used')=1 AND pg_temp.state('used')='approved' AND pg_temp.reg('used')->>'object_status'='approved'
  AND public.mp_rendition_approvals_current(u.tenant,u.rendition,'policy'),'before: the used artwork is a current head and approved');
 revoke_photo:=format('SELECT public.mp_admin_revoke_vehicle_photograph(%L,''synthetic revocation'')',u.photograph);
 PERFORM pg_temp.guard('revoked photograph: the delivery lane''s head',revoke_photo,'pg_temp.head(''used'')=0',ARRAY[[asset,'v.decision=''revoked''','false']]);
 PERFORM pg_temp.guard('revoked photograph: the approval state',revoke_photo,'pg_temp.state(''used'')=''revoked''',ARRAY[[asset,'v.decision=''revoked''','false']]);
 PERFORM pg_temp.guard('revoked photograph: the rendition approvals',revoke_photo,format('NOT public.mp_rendition_approvals_current(%L,%L,''policy'')',u.tenant,u.rendition),ARRAY[[asset,'v.decision=''revoked''','false']]);
 PERFORM pg_temp.plant('revoked photograph: the native registry and evidence',revoke_photo,'pg_temp.reg(''used'') IS NULL OR pg_temp.reg(''used'')->>''object_status''=''not-approved''');
 PERFORM pg_temp.plant('revoked photograph: the reviewed decision stays, the status shows revoked',revoke_photo,format('(SELECT e->>''status''=''revoked'' AND e->>''eligible''=''false'' FROM jsonb_array_elements(public.mp_admin_vehicle_photographs()->''photographs'') e WHERE e->>''id''=%L)',u.photograph));

 -- 3. A revoked digest is never used again.
 EXECUTE revoke_photo;
 PERFORM pg_temp.barred('it cannot be taken in again, for any vehicle',format('SELECT public.mp_admin_intake_vehicle_photograph(%L,%L,''image/jpeg'',5000,4032,3024,''synthetic upload'',''synthetic rights'')',n.stay,u.source_sha),'42501',ARRAY[[grd,'RAISE EXCEPTION','RETURN NEW; RAISE EXCEPTION']],'revoked digest');
 PERFORM pg_temp.plant('a new photograph with a new digest can replace it',format('SELECT public.mp_admin_intake_vehicle_photograph(%L,%L,''image/jpeg'',5000,4032,3024,''synthetic upload'',''synthetic rights'')',u.stay,fresh),
  format('(SELECT count(*)=1 FROM public.mp_vehicle_photographs WHERE sha256=%L)',fresh));
 PERFORM public.mp_admin_artwork_revoke(n.tenant,'rendition',n.rendition,1,n.object_sha,'policy','synthetic');
 PERFORM pg_temp.guard('a revoked artwork digest takes no new delivery approval','',format('pg_temp.raises_like(%L,''42501'',''revoked digest'')',approve),ARRAY[[grd,'RAISE EXCEPTION','RETURN NEW; RAISE EXCEPTION']]);
 PERFORM pg_temp.guard('nor a new review approval','',format('pg_temp.raises_like(%L,''42501'',''revoked digest'')',
   format('INSERT INTO public.mp_media_review_decisions(tenant_id,rendition_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until) VALUES(%L,%L,%L,9,''approved'',gen_random_uuid(),''synthetic'',''policy'',now()+interval ''1 day'')',n.tenant,n.rendition,n.object_sha)),
  ARRAY[[grd,'RAISE EXCEPTION','RETURN NEW; RAISE EXCEPTION']]);
 PERFORM pg_temp.ok(pg_temp.state('new')='revoked' AND pg_temp.head('new')=0,'revocation of the artwork reaches the head at once');

 -- 4. The verifier is never the recorder.
 x:=nd_test.sha('a document the reviewer once recorded');
 INSERT INTO public.mp_generation_lineage_edges(child_sha,parent_sha,recorded_by) VALUES(nd_test.sha('recorded child'),x,rv::uuid);
 INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at) VALUES(n.tenant,nd_test.sha('recorded child'),n.tenant::text||'/'||nd_test.sha('recorded child')||'.webp','image/webp',5,1920,1080,statement_timestamp()-interval '1 second');
 PERFORM pg_temp.ok((SELECT count(*)=1 FROM public.mp_artwork_digest_provenance WHERE sha256=nd_test.sha('recorded child')),'a digest the reviewer helped record exists');
 PERFORM pg_temp.act(rv);
 PERFORM pg_temp.barred('the recorder cannot verify it',format('SELECT public.mp_reviewer_verify_digest(%L,false,1920,1080,''synthetic look'')',nd_test.sha('recorded child')),'42501',
  ARRAY[[ver,'OR EXISTS(SELECT 1 FROM public.mp_generation_lineage_edges x WHERE NEW.sha256 IN (x.child_sha,x.parent_sha) AND x.recorded_by=NEW.verified_by)','']],'cannot verify');
 x:=nd_test.sha('a photograph the reviewer took in');
 INSERT INTO public.mp_vehicle_photograph_subjects(sha256,vin) VALUES(x,'TESTCAR12V4567890');
 INSERT INTO public.mp_vehicle_photographs(tenant_id,store_id,stay_id,vin,sha256,mime_type,byte_count,width,height,source_ref,rights_evidence_ref,intake_by)
  VALUES(u.tenant,u.store,u.stay,'TESTCAR12V4567890',x,'image/jpeg',5000,4032,3024,'synthetic','synthetic',rv::uuid);
 PERFORM pg_temp.barred('nor a photograph they took in',format('SELECT public.mp_reviewer_verify_digest(%L,false,4032,3024,''synthetic look'')',x),'42501',
  ARRAY[[ver,'OR EXISTS(SELECT 1 FROM public.mp_vehicle_photographs x WHERE x.sha256=NEW.sha256 AND x.intake_by=NEW.verified_by)','']],'cannot verify');
 j:=public.mp_reviewer_queue();
 PERFORM pg_temp.ok(jsonb_array_length(j->'digests')>0 AND (SELECT bool_and((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(e) k)=ARRAY['basis','recordedAt','sha256']) FROM jsonb_array_elements(j->'digests') e),'the reviewer''s queue withholds the recorded answer');
 PERFORM pg_temp.ok(j::text NOT LIKE '%TESTCAR%' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(j->'photographs') e WHERE e->>'sha256'=x),'and no VIN, and not their own intake');
 FOREACH bad IN ARRAY ARRAY[own,boss::text] LOOP
  PERFORM pg_temp.act(bad);
  PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_reviewer_queue()','42501'),'only an independent reviewer reads the queue');
 END LOOP;

 -- 5. Super Admin reads: only stored records; what is not stored says so.
 PERFORM pg_temp.act(boss::text);
 FOREACH bad IN ARRAY ARRAY['mp_admin_artwork_controls','mp_admin_delivery_candidates','mp_admin_vehicle_photographs','mp_admin_calibration_provenance','mp_admin_approval_history','mp_admin_generation_history','mp_admin_scope_assignments_read'] LOOP
  PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.%I()',bad),'42501'),'a dealership owner is refused: '||bad);
 END LOOP;
 PERFORM pg_temp.act(own);
 j:=public.mp_admin_artwork_controls();
 PERFORM pg_temp.ok(j#>>'{layouts,new,recorded}'='true' AND j#>'{layouts,new,layouts}'='["01-overview","07-dealership"]' AND j#>>'{controls,locks,delivery}'='true' AND j#>'{modes,usedMode}'='["original","actual-enhanced"]','controls: stored layouts, locks and the modes that exist');
 PERFORM pg_temp.plant('a condition with no layout record is not recorded, not empty','ALTER TABLE public.mp_marketpass_layout_policy DISABLE TRIGGER USER;DELETE FROM public.mp_marketpass_layout_policy WHERE condition=''cpo''',
  'public.mp_admin_artwork_controls()#>>''{layouts,cpo,recorded}''=''false'' AND public.mp_admin_artwork_controls()#>''{layouts,cpo,layouts}''=''null''');
 j:=public.mp_admin_generation_history();
 PERFORM pg_temp.ok(j->'jobs'='[]' AND j->>'jobCount'='0' AND j->'rooftopMediaBudgets'='[]' AND j#>>'{perRooftopGenerationCost,recorded}'='false' AND NOT j ? 'totalCostCents','no job, no cost: nothing is reported as zero spend');
 j:=public.mp_admin_calibration_provenance();
 PERFORM pg_temp.ok((SELECT e->>'standing'='verified' AND e#>>'{verifications,0,verifiedBy}'=rv AND e->>'recordedBy'='database' FROM jsonb_array_elements(j->'digests') e WHERE e->>'sha256'=n.object_sha),'provenance names the recorder and the verifier');
 PERFORM pg_temp.ok((SELECT e#>>'{evidence,recordedBy}'<>e#>>'{evidence,verifiedBy}' AND e#>>'{evidence,verifiedBy}' IS NOT NULL FROM jsonb_array_elements(j->'cameras') e WHERE e->>'profile'='mp-locked-straight'),'and the camera evidence''s recorder and verifier differ');
 j:=public.mp_admin_approval_history();
 PERFORM pg_temp.ok((SELECT count(DISTINCT e->>'kind')>=4 AND bool_and(e->>'actorId' IS NOT NULL AND e->>'at' IS NOT NULL) FROM jsonb_array_elements(j) e),'approval history: several kinds of record, each attributed');
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM jsonb_array_elements(j) e WHERE e->>'kind'='delivery-approval' AND e->>'action'='revoke') AND EXISTS(SELECT 1 FROM jsonb_array_elements(j) e WHERE e->>'kind'='vehicle-photograph' AND e->>'action'='revoked'),'revocations are in it');
 PERFORM pg_temp.act(NULL);
END $$;
ROLLBACK;
