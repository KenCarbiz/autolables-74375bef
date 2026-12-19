-- Governance reaches the cross-platform exchange: a Super Admin revocation of
-- any artwork in a composition's lineage (background, vehicle master or the
-- finished composition) makes the consuming app's reference read return no row.
\set ON_ERROR_STOP 1
\ir 79_admin_helpers.sql
CREATE FUNCTION pg_temp.refs(p_t uuid,p_s uuid,p_i uuid,p_g uuid) RETURNS bigint LANGUAGE sql STABLE AS
 $$ SELECT count(*) FROM public.mp_artwork_exchange_reference(p_t,p_s,p_i,'1HGCM82633A004352','autofilm','marketpass','wide-16x9',p_g) $$;
CREATE FUNCTION pg_temp.revoke_and_check(p_kind text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE w record; a record; v_asset uuid; v_rev bigint;
BEGIN
 SELECT * INTO w FROM alx_test.world();
 PERFORM alx_test.emulate_climate();
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,w.grant_id)=1,p_kind||': before revocation the exchange reference read returns the composition');
 SELECT CASE p_kind WHEN 'background' THEN r.background_id WHEN 'master' THEN r.master_id ELSE r.id END INTO v_asset
  FROM public.mp_media_renditions r WHERE r.id=w.rendition;
 SELECT x.* INTO a FROM public.mp_artwork_asset(p_kind,v_asset) x;
 SELECT coalesce(max(d.decision_revision),0) INTO v_rev FROM public.mp_media_review_decisions d
  WHERE d.tenant_id=w.tenant AND v_asset=CASE p_kind WHEN 'background' THEN d.background_id WHEN 'master' THEN d.master_id ELSE d.rendition_id END;
 PERFORM pg_temp.act('66000000-0000-4000-8000-000000000001');
 PERFORM public.mp_admin_artwork_revoke(w.tenant,p_kind,v_asset,v_rev,a.digest,'policy','licence withdrawn');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.refs(w.tenant,w.store,w.instance,w.grant_id)=0,'FAIL CLOSED: '||p_kind||': after revocation the exchange reference read returns no row');
 PERFORM pg_temp.ok(NOT public.mp_rendition_approvals_current(w.tenant,w.rendition,'policy'),p_kind||': the composition is no longer current');
END $$;
BEGIN; SELECT pg_temp.revoke_and_check('background'); ROLLBACK;
BEGIN; SELECT pg_temp.revoke_and_check('master'); ROLLBACK;
BEGIN; SELECT pg_temp.revoke_and_check('rendition'); ROLLBACK;
