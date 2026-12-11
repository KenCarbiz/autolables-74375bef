-- Owner-only, replayable candidate. No browser grant, hosted route or paid action.
-- Editor grants are explicit per rooftop, short-lived, CAS-versioned and audited.
-- The existing global admin role helper is a candidate boundary; hosted semantics
-- and the real verified server identity adapter still require certification.
BEGIN;

ALTER TABLE public.mp_image_studio_editor_grants ADD COLUMN IF NOT EXISTS change_kind text;
ALTER TABLE public.mp_image_studio_editor_grants ADD COLUMN IF NOT EXISTS change_actor uuid;
-- Do not invent historical audit records for a legacy live grant.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.mp_image_studio_editor_grants WHERE change_kind IS NULL) THEN
  RAISE EXCEPTION 'unaudited editor grants require explicit reconciliation before governance migration';
 END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.mp_image_studio_editor_grant_audit (
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 user_id uuid NOT NULL,
 revision bigint NOT NULL CHECK(revision>0),
 event_kind text NOT NULL CHECK(event_kind IN ('issue','reissue','revoke','membership-revoke')),
 actor_id uuid,
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 256),
 before_state jsonb,
 after_state jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,store_id,user_id,revision),
 FOREIGN KEY(tenant_id,store_id,user_id) REFERENCES public.mp_image_studio_editor_grants(tenant_id,store_id,user_id),
 CHECK((event_kind='membership-revoke' AND actor_id IS NULL) OR (event_kind<>'membership-revoke' AND actor_id IS NOT NULL))
);
ALTER TABLE public.mp_image_studio_editor_grant_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_image_studio_editor_grant_audit FROM public,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS mp_image_studio_editor_audit_immutable ON public.mp_image_studio_editor_grant_audit;
CREATE TRIGGER mp_image_studio_editor_audit_immutable BEFORE UPDATE OR DELETE ON public.mp_image_studio_editor_grant_audit
 FOR EACH ROW EXECUTE FUNCTION public.mp_reject_media_review_mutation();
DROP TRIGGER IF EXISTS mp_image_studio_editor_audit_no_truncate ON public.mp_image_studio_editor_grant_audit;
CREATE TRIGGER mp_image_studio_editor_audit_no_truncate BEFORE TRUNCATE ON public.mp_image_studio_editor_grant_audit
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_reject_media_review_mutation();

CREATE OR REPLACE FUNCTION public.mp_image_studio_editor_grant_guard_candidate()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.revision<>1 OR NEW.change_kind IS DISTINCT FROM 'issue' THEN
   RAISE EXCEPTION 'new editor grant must start at revision one' USING ERRCODE='23514';
  END IF;
 ELSE
  IF (NEW.tenant_id,NEW.store_id,NEW.user_id) IS DISTINCT FROM (OLD.tenant_id,OLD.store_id,OLD.user_id)
  OR NEW.revision<>OLD.revision+1 OR NEW.change_kind NOT IN ('reissue','revoke','membership-revoke')
  THEN RAISE EXCEPTION 'immutable grant identity or nonmonotonic revision' USING ERRCODE='23514'; END IF;
 END IF;
 IF NEW.change_kind IN ('issue','reissue') THEN
  IF NEW.change_actor IS NULL OR NEW.issued_by IS DISTINCT FROM NEW.change_actor OR NEW.revoked_at IS NOT NULL
  OR NEW.expires_at<=clock_timestamp()
  THEN RAISE EXCEPTION 'invalid active grant event' USING ERRCODE='23514'; END IF;
 ELSIF NEW.change_kind IN ('revoke','membership-revoke') THEN
  IF TG_OP<>'UPDATE' OR OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL
  OR NEW.member_revision IS DISTINCT FROM OLD.member_revision
  OR NEW.expires_at IS DISTINCT FROM OLD.expires_at OR NEW.issued_by IS DISTINCT FROM OLD.issued_by
  OR (NEW.change_kind='revoke' AND NEW.change_actor IS NULL)
  OR (NEW.change_kind='membership-revoke' AND NEW.change_actor IS NOT NULL)
  THEN RAISE EXCEPTION 'invalid revocation event' USING ERRCODE='23514'; END IF;
 ELSE RAISE EXCEPTION 'unknown grant event' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_image_studio_editor_grant_guard ON public.mp_image_studio_editor_grants;
CREATE TRIGGER mp_image_studio_editor_grant_guard BEFORE INSERT OR UPDATE ON public.mp_image_studio_editor_grants
 FOR EACH ROW EXECUTE FUNCTION public.mp_image_studio_editor_grant_guard_candidate();
DROP TRIGGER IF EXISTS mp_image_studio_editor_grant_no_delete ON public.mp_image_studio_editor_grants;
CREATE TRIGGER mp_image_studio_editor_grant_no_delete BEFORE DELETE ON public.mp_image_studio_editor_grants
 FOR EACH ROW EXECUTE FUNCTION public.mp_reject_media_review_mutation();
DROP TRIGGER IF EXISTS mp_image_studio_editor_grant_no_truncate ON public.mp_image_studio_editor_grants;
CREATE TRIGGER mp_image_studio_editor_grant_no_truncate BEFORE TRUNCATE ON public.mp_image_studio_editor_grants
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_reject_media_review_mutation();

CREATE OR REPLACE FUNCTION public.mp_image_studio_editor_grant_audit_candidate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO public.mp_image_studio_editor_grant_audit(tenant_id,store_id,user_id,revision,event_kind,actor_id,reason,before_state,after_state)
 VALUES(NEW.tenant_id,NEW.store_id,NEW.user_id,NEW.revision,NEW.change_kind,NEW.change_actor,NEW.reason,
 CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD) ELSE NULL END,to_jsonb(NEW));
 RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS mp_image_studio_editor_grant_audit ON public.mp_image_studio_editor_grants;
CREATE TRIGGER mp_image_studio_editor_grant_audit AFTER INSERT OR UPDATE ON public.mp_image_studio_editor_grants
 FOR EACH ROW EXECUTE FUNCTION public.mp_image_studio_editor_grant_audit_candidate();

-- An old member fingerprint must never resurrect after demotion/reinstatement,
-- deletion/reinvitation or an ambiguous duplicate membership. The membership
-- writer already holds its row lock; take grant locks in a deterministic order.
-- Do not lock platform/store/rooftop rows from this trigger.
CREATE OR REPLACE FUNCTION public.mp_image_studio_membership_revoke_candidate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ot uuid; ou uuid; nt uuid; nu uuid; x record;
BEGIN
 IF TG_OP<>'INSERT' THEN ot:=OLD.tenant_id; ou:=OLD.user_id; END IF;
 IF TG_OP<>'DELETE' THEN nt:=NEW.tenant_id; nu:=NEW.user_id; END IF;
 IF TG_OP='UPDATE' THEN
  IF (OLD.tenant_id,OLD.user_id,OLD.role,OLD.accepted_at) IS NOT DISTINCT FROM
     (NEW.tenant_id,NEW.user_id,NEW.role,NEW.accepted_at) THEN RETURN NULL; END IF;
 END IF;
 FOR x IN SELECT g.tenant_id,g.store_id,g.user_id FROM public.mp_image_studio_editor_grants g
  WHERE g.revoked_at IS NULL AND ((g.tenant_id=ot AND g.user_id=ou) OR (g.tenant_id=nt AND g.user_id=nu))
  ORDER BY g.tenant_id,g.store_id,g.user_id FOR UPDATE
 LOOP
  UPDATE public.mp_image_studio_editor_grants g SET revision=g.revision+1,revoked_at=clock_timestamp(),
   change_kind='membership-revoke',change_actor=NULL,reason='membership authorization changed'
  WHERE g.tenant_id=x.tenant_id AND g.store_id=x.store_id AND g.user_id=x.user_id AND g.revoked_at IS NULL;
 END LOOP;
 RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS mp_image_studio_membership_revoke ON public.tenant_members;
CREATE TRIGGER mp_image_studio_membership_revoke AFTER INSERT OR UPDATE OR DELETE ON public.tenant_members
 FOR EACH ROW EXECUTE FUNCTION public.mp_image_studio_membership_revoke_candidate();

-- Explicit Super Admin issuance, renewal or revocation. Derive tenant from the
-- locked store and actor from the existing authenticated global-admin context.
-- This remains owner-only; no application role may invoke it directly.
CREATE OR REPLACE FUNCTION public.mp_manage_image_studio_editor_candidate(
 p_store uuid,p_user uuid,p_expected bigint,p_action text,p_expires timestamptz,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE actor uuid:=auth.uid(); d public.dealer_stores%ROWTYPE; g public.mp_media_platform_control%ROWTYPE;
 r public.mp_media_rooftop_control%ROWTYPE; old_grant public.mp_image_studio_editor_grants%ROWTYPE;
 new_grant public.mp_image_studio_editor_grants%ROWTYPE; a record; has_grant boolean;
BEGIN
 IF actor IS NULL OR public.has_role(actor,'admin'::public.app_role) IS DISTINCT FROM true
 OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 IF p_store IS NULL OR p_user IS NULL OR p_expected IS NULL OR p_expected<0
 OR p_action IS NULL OR p_action NOT IN ('issue','revoke')
 OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 1 AND 256
 OR (p_action='revoke' AND p_expires IS NOT NULL)
 OR (p_action='issue' AND (p_expires IS NULL OR NOT isfinite(p_expires) OR p_expires<=clock_timestamp() OR p_expires>clock_timestamp()+interval '30 days'))
 THEN RAISE EXCEPTION 'invalid grant command' USING ERRCODE='22023'; END IF;
 SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 SELECT * INTO d FROM public.dealer_stores WHERE id=p_store FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.mp_media_rooftop_control WHERE tenant_id=d.tenant_id AND store_id=p_store FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.tenant_members m WHERE m.tenant_id=d.tenant_id AND m.user_id=p_user FOR SHARE;
 SELECT * INTO old_grant FROM public.mp_image_studio_editor_grants e WHERE e.tenant_id=d.tenant_id AND e.store_id=p_store AND e.user_id=p_user FOR UPDATE;
 has_grant:=FOUND;
 IF coalesce(old_grant.revision,0)<>p_expected THEN RAISE EXCEPTION 'stale editor grant revision' USING ERRCODE='40001'; END IF;
 IF p_action='revoke' THEN
  -- Emergency revocation works even with disabled platform, inactive store or departed member.
  IF NOT has_grant OR old_grant.revoked_at IS NOT NULL THEN
   RETURN jsonb_build_object('changed',false,'revision',p_expected::text,'status','revoked');
  END IF;
  UPDATE public.mp_image_studio_editor_grants SET revision=old_grant.revision+1,revoked_at=clock_timestamp(),
   change_kind='revoke',change_actor=actor,reason=trim(p_reason)
   WHERE tenant_id=d.tenant_id AND store_id=p_store AND user_id=p_user RETURNING * INTO new_grant;
  RETURN jsonb_build_object('changed',true,'revision',new_grant.revision::text,'status','revoked');
 END IF;
 SELECT * INTO a FROM public.mp_dealer_admin_member_candidate(p_user,d.tenant_id,p_store);
 IF NOT FOUND OR a.store_active IS DISTINCT FROM true OR a.store_subscribed IS DISTINCT FROM true
 OR g.enabled IS DISTINCT FROM true OR r.enabled IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 IF NOT has_grant THEN
  INSERT INTO public.mp_image_studio_editor_grants(tenant_id,store_id,user_id,revision,member_revision,expires_at,issued_by,reason,change_kind,change_actor)
  VALUES(d.tenant_id,p_store,p_user,1,a.member_revision,p_expires,actor,trim(p_reason),'issue',actor) RETURNING * INTO new_grant;
 ELSE
  UPDATE public.mp_image_studio_editor_grants SET revision=old_grant.revision+1,member_revision=a.member_revision,
   expires_at=p_expires,revoked_at=NULL,issued_by=actor,reason=trim(p_reason),change_kind='reissue',change_actor=actor
   WHERE tenant_id=d.tenant_id AND store_id=p_store AND user_id=p_user RETURNING * INTO new_grant;
 END IF;
 RETURN jsonb_build_object('changed',true,'revision',new_grant.revision::text,'status','issued','expiresAt',new_grant.expires_at);
END $$;

-- A current member may read only their own exact rooftop status through a
-- future verified server adapter. This does not prove upstream paid entitlement.
CREATE OR REPLACE FUNCTION public.mp_image_studio_editor_status_candidate(p_user uuid,p_store uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('storeId',d.id,'revision',coalesce(e.revision,0)::text,
  'status',CASE WHEN e.revision IS NULL THEN 'not-granted' WHEN e.revoked_at IS NOT NULL THEN 'revoked'
   WHEN e.expires_at<=statement_timestamp() THEN 'expired'
   WHEN e.member_revision IS DISTINCT FROM a.member_revision THEN 'stale-membership'
   WHEN NOT a.store_active OR NOT a.store_subscribed OR NOT coalesce(g.enabled,false) OR NOT coalesce(r.enabled,false) THEN 'restricted'
   ELSE 'locally-authorized' END,'expiresAt',e.expires_at)
 FROM public.dealer_stores d
 CROSS JOIN LATERAL public.mp_dealer_admin_member_candidate(p_user,d.tenant_id,d.id) a
 LEFT JOIN public.mp_media_platform_control g ON g.singleton
 LEFT JOIN public.mp_media_rooftop_control r ON r.tenant_id=d.tenant_id AND r.store_id=d.id
 LEFT JOIN public.mp_image_studio_editor_grants e ON e.tenant_id=d.tenant_id AND e.store_id=d.id AND e.user_id=p_user
 WHERE d.id=p_store
$$;

REVOKE ALL ON FUNCTION public.mp_image_studio_editor_grant_guard_candidate(),
 public.mp_image_studio_editor_grant_audit_candidate(),public.mp_image_studio_membership_revoke_candidate(),
 public.mp_manage_image_studio_editor_candidate(uuid,uuid,bigint,text,timestamptz,text),
 public.mp_image_studio_editor_status_candidate(uuid,uuid) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_image_studio_editor_grant_audit FROM sandbox_exec';
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_image_studio_editor_grant_guard_candidate(),public.mp_image_studio_editor_grant_audit_candidate(),public.mp_image_studio_membership_revoke_candidate(),public.mp_manage_image_studio_editor_candidate(uuid,uuid,bigint,text,timestamptz,text),public.mp_image_studio_editor_status_candidate(uuid,uuid) FROM sandbox_exec';
END IF; END $$;
COMMIT;
