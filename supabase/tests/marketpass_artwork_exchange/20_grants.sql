-- Placement grants: lifecycle, terminal states, compare-and-set, one live grant, audit, no delete.
\set ON_ERROR_STOP 1
\ir ../marketpass_media_integration/02_helpers.sql
BEGIN;
CREATE FUNCTION pg_temp.fails(p_sql text,p_state text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RETURN false; EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE=p_state; END $$;
DO $$
DECLARE w record; w2 record; g uuid; g2 uuid; rev bigint; k integer; other_store uuid:=gen_random_uuid(); grp uuid;
BEGIN
 SELECT * INTO w FROM alx_test.world();
 SELECT * INTO w2 FROM alx_test.world();
 g:=w.grant_id;
 PERFORM pg_temp.ok((SELECT status='active' AND revision=1 AND app='autofilm' AND channel='marketpass' FROM public.mp_artwork_placement_grants WHERE id=g),'issue creates an active revision 1 grant');
 PERFORM pg_temp.ok((SELECT count(*)=1 AND min(op)='insert' AND min(new_status)='active' FROM public.mp_artwork_placement_grant_audit WHERE grant_id=g),'the insert is audited');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$SELECT public.mp_issue_artwork_placement_grant(%L,%L,'autofilm','marketpass',clock_timestamp()+interval '1 day','dup')$f$,w.tenant,w.store),'23505'),'a second live grant for the same tenant, store, app and channel is refused');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$SELECT public.mp_issue_artwork_placement_grant(%L,%L,'autolabels','customer-room',clock_timestamp()+interval '1 day','x')$f$,w.tenant,w.store),'23514'),'autolabels may only carry the marketpass channel');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$SELECT public.mp_issue_artwork_placement_grant(%L,%L,'autofilm','website-vdp',clock_timestamp()+interval '1 day','x')$f$,w.tenant,w.store),'23514'),'an unknown channel is refused');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$SELECT public.mp_issue_artwork_placement_grant(%L,%L,'autofilm','customer-room',clock_timestamp()-interval '1 day','x')$f$,w.tenant,w.store),'22023'),'an already-expired grant is refused');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$SELECT public.mp_issue_artwork_placement_grant(%L,%L,'autofilm','customer-room',clock_timestamp()+interval '1 day',' ')$f$,w.tenant,w.store),'22023'),'a blank reason is refused');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$SELECT public.mp_issue_artwork_placement_grant(%L,%L,'autofilm','customer-room',clock_timestamp()+interval '1 day','x')$f$,w.tenant,w2.store),'23514'),'a store of another tenant is refused');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$SELECT public.mp_issue_artwork_placement_grant(%L,%L,'autofilm','customer-room',clock_timestamp()+interval '1 day','x')$f$,w.tenant,gen_random_uuid()),'23514'),'an unknown store is refused');

 -- Channel and app independence of the one-live rule.
 g2:=public.mp_issue_artwork_placement_grant(w.tenant,w.store,'autofilm','customer-room',clock_timestamp()+interval '1 day','customer room');
 PERFORM pg_temp.ok(g2 IS NOT NULL,'a customer-room grant coexists with the marketpass grant');
 PERFORM pg_temp.ok(public.mp_issue_artwork_placement_grant(w.tenant,w.store,'autolabels','marketpass',clock_timestamp()+interval '1 day','labels') IS NOT NULL,'an autolabels grant coexists with the autofilm grants');

 -- Compare-and-set and the lifecycle.
 PERFORM pg_temp.ok(public.mp_set_artwork_placement_grant_status(g,2,'suspended','stale')IS NULL,'a stale expected revision changes nothing and returns null');
 PERFORM pg_temp.ok((SELECT status='active' AND revision=1 FROM public.mp_artwork_placement_grants WHERE id=g),'the stale call left the row alone');
 rev:=public.mp_set_artwork_placement_grant_status(g,1,'suspended','pause');
 PERFORM pg_temp.ok(rev=2,'suspend returns the new revision');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$SELECT public.mp_issue_artwork_placement_grant(%L,%L,'autofilm','marketpass',clock_timestamp()+interval '1 day','x')$f$,w.tenant,w.store),'23505'),'a suspended grant still blocks a second live grant');
 rev:=public.mp_set_artwork_placement_grant_status(g,2,'active','resume');
 PERFORM pg_temp.ok(rev=3,'a suspended grant can resume');
 rev:=public.mp_set_artwork_placement_grant_status(g,3,'revoked','revoke');
 PERFORM pg_temp.ok(rev=4,'revoke returns the new revision');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$SELECT public.mp_set_artwork_placement_grant_status(%L,4,'active','restore')$f$,g),'23514'),'a revoked grant is never restored');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$SELECT public.mp_set_artwork_placement_grant_status(%L,4,'suspended','x')$f$,g),'23514'),'a revoked grant cannot be suspended either');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$UPDATE public.mp_artwork_placement_grants SET status='active',revision=5 WHERE id=%L$f$,g),'23514'),'a direct update cannot restore a revoked grant');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$UPDATE public.mp_artwork_placement_grants SET reason='edit',revision=5 WHERE id=%L$f$,g),'23514'),'a terminal row accepts no update at all');
 g:=public.mp_issue_artwork_placement_grant(w.tenant,w.store,'autofilm','marketpass',clock_timestamp()+interval '1 day','re-authorize');
 PERFORM pg_temp.ok(g<>w.grant_id AND (SELECT status='revoked' FROM public.mp_artwork_placement_grants WHERE id=w.grant_id),'re-authorizing creates a new id; the old row stays revoked');
 rev:=public.mp_set_artwork_placement_grant_status(g,1,'retired','retire');
 PERFORM pg_temp.ok(rev=2,'retire is accepted');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$SELECT public.mp_set_artwork_placement_grant_status(%L,2,'active','x')$f$,g),'23514'),'a retired grant is terminal');

 -- Trigger guards, bypassing the command functions.
 PERFORM pg_temp.ok(pg_temp.fails(format($f$UPDATE public.mp_artwork_placement_grants SET status='suspended' WHERE id=%L$f$,g2),'23514'),'an update that does not move the revision by 1 is refused');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$UPDATE public.mp_artwork_placement_grants SET status='suspended',revision=5 WHERE id=%L$f$,g2),'23514'),'a revision jump is refused');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$UPDATE public.mp_artwork_placement_grants SET tenant_id=%L,revision=2 WHERE id=%L$f$,w2.tenant,g2),'23514'),'the tenant is immutable');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$UPDATE public.mp_artwork_placement_grants SET channel='marketpass',revision=2 WHERE id=%L$f$,g2),'23514'),'the channel is immutable');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$UPDATE public.mp_artwork_placement_grants SET app='autolabels',revision=2 WHERE id=%L$f$,g2),'23514'),'the app is immutable');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$UPDATE public.mp_artwork_placement_grants SET id=gen_random_uuid(),revision=2 WHERE id=%L$f$,g2),'23514'),'the id is immutable');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$DELETE FROM public.mp_artwork_placement_grants WHERE id=%L$f$,g2),'23001'),'a grant cannot be deleted');
 PERFORM pg_temp.ok(pg_temp.fails('TRUNCATE public.mp_artwork_placement_grants','23001'),'the table cannot be truncated');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$INSERT INTO public.mp_artwork_placement_grants(id,tenant_id,store_id,app,channel,revision,status,expires_at) VALUES(gen_random_uuid(),%L,%L,'autofilm','customer-room',3,'active',now()+interval '1 day')$f$,w2.tenant,w2.store),'23514'),'an insert cannot start above revision 1');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$INSERT INTO public.mp_artwork_placement_grants(tenant_id,store_id,app,channel,status,expires_at) VALUES(%L,%L,'autofilm','customer-room','revoked',now()+interval '1 day')$f$,w2.tenant,w2.store),'23514'),'an insert cannot start revoked');
 grp:=(SELECT group_id FROM public.dealer_stores WHERE id=w.store);
 INSERT INTO public.dealer_stores(id,group_id,tenant_id,display_name) VALUES(other_store,grp,w.tenant,'Second store');
 PERFORM pg_temp.ok(public.mp_issue_artwork_placement_grant(w.tenant,other_store,'autofilm','marketpass',clock_timestamp()+interval '1 day','second store') IS NOT NULL,'a second store of the same tenant has its own grant');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$INSERT INTO public.mp_artwork_placement_grants(tenant_id,store_id,app,channel,expires_at) VALUES(%L,%L,'autofilm','customer-room',now()+interval '1 day')$f$,w2.tenant,other_store),'23514'),'the store must belong to the grant tenant');

 -- Audit.
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_artwork_placement_grant_audit WHERE grant_id=w.grant_id)=4,'insert, suspend, resume and revoke are each audited (4 rows)');
 PERFORM pg_temp.ok((SELECT string_agg(coalesce(old_status,'-')||'>'||new_status||'@'||revision,',' ORDER BY seq) FROM public.mp_artwork_placement_grant_audit WHERE grant_id=w.grant_id)
  ='->active@1,active>suspended@2,suspended>active@3,active>revoked@4','the audit records the transitions in order');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$UPDATE public.mp_artwork_placement_grant_audit SET reason='x' WHERE grant_id=%L$f$,w.grant_id),'23001'),'audit rows cannot be updated');
 PERFORM pg_temp.ok(pg_temp.fails(format($f$DELETE FROM public.mp_artwork_placement_grant_audit WHERE grant_id=%L$f$,w.grant_id),'23001'),'audit rows cannot be deleted');
 PERFORM pg_temp.ok(pg_temp.fails('TRUNCATE public.mp_artwork_placement_grant_audit','23001'),'the audit table cannot be truncated');
END $$;
ROLLBACK;
