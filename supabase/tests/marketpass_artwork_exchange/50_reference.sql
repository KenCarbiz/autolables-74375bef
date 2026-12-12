-- Reference read: fails closed without a primary climate source; with the
-- test-only stand-in, raw_* and expected_* are two independent derivations.
\set ON_ERROR_STOP 1
\ir ../marketpass_media_integration/02_helpers.sql
BEGIN;
CREATE FUNCTION pg_temp.refs(p_t uuid,p_s uuid,p_i uuid,p_app text,p_ch text,p_g uuid) RETURNS bigint LANGUAGE sql STABLE AS
 $$ SELECT count(*) FROM public.mp_artwork_exchange_reference(p_t,p_s,p_i,'1HGCM82633A004352',p_app,p_ch,'wide-16x9',p_g) $$;
DO $$
DECLARE w record; r record; cr uuid; k text; bad text:=''; j jsonb; same boolean:=true; col text;
BEGIN
 SELECT * INTO w FROM alx_test.world();
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)='verified=1 entitled=1 placement=1 custody=1 stock=1 current=1','fixture: the authority is current');
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM public.mp_media_head_servable(w.tenant,w.store,w.stay,'marketpass','wide-16x9','policy')),'fixture: the head is servable');
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)=0,'FAIL CLOSED: with no primary climate source the reference read returns no row, even for a fully authorized, servable head');

 PERFORM alx_test.emulate_climate();
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)=1,'with the test-only climate stand-in the reference read returns one row');
 SELECT * INTO r FROM public.mp_artwork_exchange_reference(w.tenant,w.store,w.instance,'1HGCM82633A004352','autofilm','marketpass','wide-16x9',w.grant_id);
 j:=to_jsonb(r);
 FOR col IN SELECT regexp_replace(key,'^raw_','') FROM jsonb_object_keys(j) key WHERE key LIKE 'raw\_%' LOOP
  IF col NOT IN ('expires_at') AND j->('raw_'||col) IS DISTINCT FROM j->('expected_'||col) THEN same:=false; bad:=bad||col||'; '; END IF;
 END LOOP;
 PERFORM pg_temp.ok(same,'every raw_* value agrees with its independently derived expected_* value for a healthy head (differing: '||bad||')');
 PERFORM pg_temp.ok((SELECT count(*) FROM jsonb_object_keys(j) key WHERE key LIKE 'raw\_%')=(SELECT count(*) FROM jsonb_object_keys(j) key WHERE key LIKE 'expected\_%'),'the two column groups have the same fields');
 PERFORM pg_temp.ok(r.raw_tenant_id=w.tenant AND r.raw_instance_id=w.instance AND r.raw_artwork_id=w.rendition AND r.raw_version_id=w.version,'scope, artwork and version are the seeded ones');
 PERFORM pg_temp.ok(r.raw_condition='new' AND r.raw_source_kind='factory' AND r.raw_appearance_sha=repeat('9',64) AND r.raw_configuration_sha=repeat('e',64),'condition comes from inventory; appearance from the exterior evidence; configuration from the master');
 PERFORM pg_temp.ok(r.raw_platform='11' AND r.raw_rooftop='7' AND r.raw_preferences='3' AND r.raw_snapshot::bigint>=2 AND r.raw_head='1' AND r.raw_sign='sign' AND r.raw_policy='policy','revisions are the control, snapshot, head, sign and policy values');
 PERFORM pg_temp.ok(r.authority_current AND r.authority_verified AND r.authority_grant_revision='1' AND r.authority_mapping_revision='1','the authority group travels with the row');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM jsonb_each_text(j) e WHERE e.value ~* '(https?:|\.webp|\.png|\.jpe?g|bucket|storage|secret|key)' ) AND NOT EXISTS(SELECT 1 FROM jsonb_object_keys(j) c WHERE c ~* '(key|bucket|url|path|uri|secret|token)'),'no column name or value looks like a storage key, bucket, URL or credential');
 PERFORM pg_temp.ok(NOT has_function_privilege('anon','public.mp_artwork_exchange_reference(uuid,uuid,uuid,text,text,text,text,uuid)','EXECUTE'),'anon cannot read the reference');

 -- Each closing condition empties the reference.
 PERFORM public.mp_set_artwork_placement_grant_status(w.grant_id,1,'suspended','t');
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)=0,'a suspended grant returns no row');
 PERFORM public.mp_set_artwork_placement_grant_status(w.grant_id,2,'active','t');
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)=1,'resumed: one row again');
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,'autolabels','marketpass',w.grant_id)=0,'app autolabels returns no row (the reference is the autofilm placement)');
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,'autofilm','customer-room',w.grant_id)=0,'the marketpass grant returns no customer-room row');
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,gen_random_uuid(),'autofilm','marketpass',w.grant_id)=0,'a wrong instance returns no row');
 UPDATE public.mp_snapshot_controls SET serving_paused=true WHERE id;
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)=0,'serving paused returns no row');
 UPDATE public.mp_snapshot_controls SET serving_paused=false WHERE id;
 UPDATE public.mp_media_rooftop_control SET revision=8 WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM pg_temp.ok(alx_test.vec(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)LIKE '%current=1' AND pg_temp.refs(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)=0,'a rooftop revision that the stored preference has not followed: authority still current, but the fenced lookup returns nothing, so no row');
 UPDATE public.mp_media_rooftop_control SET revision=7 WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)=1,'revision restored: one row');
 INSERT INTO public.mp_appearance_evidence(tenant_id,stay_id,store_id,vin,source_revision,full_configuration_sha,appearance_kind,appearance_sha,profile_revision,evidence_ref,reviewer_ref,upholstery_visibility)
  VALUES(w.tenant,w.stay,w.store,'1HGCM82633A004352','s1',repeat('e',64),'exterior',repeat('8',64),'profile-2','synthetic','synthetic','not-material');
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)=0,'two conflicting exterior appearance records return no row (ambiguous)');
 SET LOCAL ROLE service_role;
 PERFORM public.vehicle_history_record_milestone(w.instance,'sold',clock_timestamp(),NULL,'integration',NULL,NULL);
 RESET ROLE;
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)=0,'a sold car returns no row');

 -- Customer-room: the delivery tables accept a customer-room head.
 SELECT * INTO w FROM alx_test.world();
 cr:=alx_test.add_customer_room(w.tenant,w.store,w.stay,w.instance);
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM public.mp_media_delivery_heads WHERE stay_id=w.stay AND channel='customer-room'),'the schema holds a customer-room delivery head');
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,'autofilm','customer-room',cr)=1,'a customer-room reference is derivable from its own head and grant');
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)=1,'the marketpass reference of the same car is unaffected');
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,'autofilm','customer-room',w.grant_id)=0 AND pg_temp.refs(w.tenant,w.store,w.instance,'autofilm','marketpass',cr)=0,'swapping the grants between channels returns no row');
 PERFORM pg_temp.ok((SELECT raw_artwork_id<>(SELECT raw_artwork_id FROM public.mp_artwork_exchange_reference(w.tenant,w.store,w.instance,'1HGCM82633A004352','autofilm','marketpass','wide-16x9',w.grant_id))
  FROM public.mp_artwork_exchange_reference(w.tenant,w.store,w.instance,'1HGCM82633A004352','autofilm','customer-room','wide-16x9',cr)),'the two channels return different renditions');
 PERFORM public.mp_set_artwork_placement_grant_status(cr,1,'revoked','t');
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,'autofilm','customer-room',cr)=0 AND pg_temp.refs(w.tenant,w.store,w.instance,'autofilm','marketpass',w.grant_id)=1,'revoking the customer-room grant closes only customer-room');
END $$;
ROLLBACK;
