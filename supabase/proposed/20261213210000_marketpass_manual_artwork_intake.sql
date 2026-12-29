-- PROPOSED, NOT APPLIED. MarketPASS manual artwork intake (staging rehearsal first).
-- Apply to AutoLabels STAGING only, once Ken approves this exact file; production
-- is a separate later approval. Idempotent: safe to re-run. No BEGIN/COMMIT (the
-- Lovable migration tool wraps its own transaction).
-- After applying, the database owner runs, in the SQL editor:
--   1. 20261213210000_marketpass_manual_artwork_intake.sandbox.sql (Lovable sandbox role revoke)
--   2. 20261213210000_marketpass_manual_artwork_intake.login.sql   (worker login; Ken sets the password)
-- Rollback: 20261213210000_marketpass_manual_artwork_intake.rollback.sql (refuses once any upload is admitted).
-- Tested by scripts/test-marketpass-artwork-exchange.sh 16|17 (applied three times, fingerprint unchanged).
DO $$ BEGIN
 IF to_regclass('auth.sessions') IS NULL OR to_regclass('public.mp_historical_artwork_digests') IS NULL
 OR to_regclass('public.mp_background_masters') IS NULL OR to_regclass('public.mp_media_review_decisions') IS NULL
 OR to_regprocedure('public.mp_admin_artwork_detail(text,uuid)') IS NULL
 OR to_regprocedure('public.mp_artwork_approval_state(uuid,text,uuid,text)') IS NULL
 OR to_regprocedure('public.mp_media_admin_audit_append_only()') IS NULL
 OR to_regprocedure('public.has_role(uuid,public.app_role)') IS NULL THEN
  RAISE EXCEPTION 'manual artwork intake needs auth.sessions and the applied MarketPASS artwork governance migrations';
 END IF;
END $$;

-- The isolated intake worker's only database identity. NOLOGIN: a deployment
-- grants it to a dedicated login; it never owns objects, holds no table
-- privileges and can only run the worker functions granted below.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mp_manual_intake_worker') THEN
  CREATE ROLE mp_manual_intake_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
 END IF;
END $$;

-- Trusted operator fixtures only. A browser never sees or creates these rows.
-- The evidence reviewer has separately checked rights, native layout, facility,
-- reference lineage, and the exact file digest. None of those facts comes from
-- an upload request. Replacing any assertion invalidates previously issued tickets.
CREATE TABLE IF NOT EXISTS public.mp_manual_bg_evidence (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 uploader_id uuid NOT NULL,
 reviewed_by uuid NOT NULL CHECK (reviewed_by<>uploader_id),
 revision bigint NOT NULL DEFAULT 1 CHECK (revision>0),
 catalog_revision bigint NOT NULL CHECK (catalog_revision>0),
 slot_revision bigint NOT NULL CHECK (slot_revision>0),
 rights_revision bigint NOT NULL CHECK (rights_revision>0),
 expected_sha text NOT NULL CHECK (expected_sha ~ '^[0-9a-f]{64}$'),
 oem text NOT NULL CHECK (oem ~ '^[A-Z][A-Z0-9-]{0,63}$'),
 profile text NOT NULL CHECK (profile IN ('inventory-oem-classic-3x2','inventory-oem-signature-3x2')),
 geometry_id text NOT NULL CHECK (length(geometry_id) BETWEEN 1 AND 128),
 collection_revision text NOT NULL CHECK (length(collection_revision) BETWEEN 1 AND 128),
 rights_ref text NOT NULL CHECK (rights_ref ~ '^[A-Za-z0-9_.:-]{1,128}$'),
 facility_ref text NOT NULL CHECK (length(facility_ref) BETWEEN 1 AND 256),
 lineage_ref text NOT NULL CHECK (length(lineage_ref) BETWEEN 1 AND 256),
 -- Lineage is verified only when a second person (not the uploader) recorded it.
 -- A declared parent digest must not be historical or already catalogued.
 lineage_verified_by uuid CHECK (lineage_verified_by IS NULL OR lineage_verified_by<>uploader_id),
 lineage_verified_at timestamptz CHECK (lineage_verified_at IS NULL OR isfinite(lineage_verified_at)),
 parent_sha text CHECK (parent_sha IS NULL OR parent_sha ~ '^[0-9a-f]{64}$'),
 rights_until timestamptz NOT NULL CHECK (isfinite(rights_until)),
 withdrawn boolean NOT NULL DEFAULT false,
 CHECK ((lineage_verified_by IS NULL)=(lineage_verified_at IS NULL))
);
CREATE OR REPLACE FUNCTION public.mp_manual_bg_evidence_change() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.id IS DISTINCT FROM OLD.id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
 OR NEW.revision<>OLD.revision+1 OR (OLD.withdrawn AND NOT NEW.withdrawn) THEN
  RAISE EXCEPTION 'new evidence revision required; withdrawal is final' USING ERRCODE='22023';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_manual_bg_evidence_change ON public.mp_manual_bg_evidence;
CREATE TRIGGER mp_manual_bg_evidence_change BEFORE UPDATE ON public.mp_manual_bg_evidence
 FOR EACH ROW EXECUTE FUNCTION public.mp_manual_bg_evidence_change();

-- One ticket pins one authenticated session (auth.sessions.id), not a number the
-- caller chose. Ending that session ends the ticket.
CREATE TABLE IF NOT EXISTS public.mp_manual_bg_ticket (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 evidence_id uuid NOT NULL REFERENCES public.mp_manual_bg_evidence(id),
 evidence_revision bigint NOT NULL CHECK (evidence_revision>0),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 actor_id uuid NOT NULL,
 session_id uuid NOT NULL,
 issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL CHECK (isfinite(expires_at) AND expires_at>issued_at)
);
CREATE TABLE IF NOT EXISTS public.mp_manual_bg_ticket_revocation (
 ticket_id uuid PRIMARY KEY REFERENCES public.mp_manual_bg_ticket(id),
 revoked_by uuid NOT NULL,
 reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 256),
 revoked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Written before the private storage write. An intent without an admission is a
-- retained, unserved private object for reconciliation; it is never deleted here.
CREATE TABLE IF NOT EXISTS public.mp_manual_bg_storage_intent (
 ticket_id uuid PRIMARY KEY REFERENCES public.mp_manual_bg_ticket(id),
 tenant_id uuid NOT NULL,
 digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
 storage_key text NOT NULL,
 byte_count bigint NOT NULL CHECK (byte_count BETWEEN 57 AND 2097152),
 actor_id uuid NOT NULL,
 session_id uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK (storage_key=tenant_id::text||'/'||digest||'.png')
);
CREATE TABLE IF NOT EXISTS public.mp_manual_bg_admission (
 ticket_id uuid PRIMARY KEY REFERENCES public.mp_manual_bg_storage_intent(ticket_id),
 candidate_id uuid NOT NULL UNIQUE,
 tenant_id uuid NOT NULL,
 digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
 actor_id uuid NOT NULL,
 reviewed_by uuid NOT NULL,
 lineage_verified_by uuid NOT NULL,
 evidence_ref text NOT NULL,
 facility_ref text NOT NULL,
 lineage_ref text NOT NULL,
 evidence_revision bigint NOT NULL,
 catalog_revision bigint NOT NULL,
 slot_revision bigint NOT NULL,
 rights_revision bigint NOT NULL,
 session_id uuid NOT NULL,
 profile text NOT NULL,
 byte_count bigint NOT NULL CHECK (byte_count BETWEEN 57 AND 2097152),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(candidate_id,tenant_id,digest) REFERENCES public.mp_background_masters(id,tenant_id,object_sha)
);

CREATE OR REPLACE FUNCTION public.mp_manual_bg_blocked(p_tenant uuid,p_digest text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.mp_historical_artwork_digests WHERE sha256=p_digest)
 OR EXISTS(SELECT 1 FROM public.mp_media_review_decisions WHERE tenant_id=p_tenant AND object_sha=p_digest AND decision='revoked')
$$;

-- Evidence is usable only while every independent fact still holds.
CREATE OR REPLACE FUNCTION public.mp_manual_bg_evidence_ok(e public.mp_manual_bg_evidence,p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT NOT e.withdrawn AND e.rights_until>p_at
  AND e.lineage_verified_by IS NOT NULL AND e.lineage_verified_at<=p_at
  AND NOT public.mp_manual_bg_blocked(e.tenant_id,e.expected_sha)
  AND NOT EXISTS(SELECT 1 FROM public.mp_media_objects WHERE sha256=e.expected_sha AND tenant_id<>e.tenant_id)
  AND (e.parent_sha IS NULL OR NOT (public.mp_manual_bg_blocked(e.tenant_id,e.parent_sha)
   OR EXISTS(SELECT 1 FROM public.mp_media_objects WHERE sha256=e.parent_sha)))
$$;

-- A platform administrator holding a current multi-factor session. The session
-- row is the revocation source: sign-out, admin revocation or expiry removes it.
CREATE OR REPLACE FUNCTION public.mp_manual_bg_session_ok(p_actor uuid,p_session uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT p_actor IS NOT NULL AND p_session IS NOT NULL
  AND public.has_role(p_actor,'admin'::public.app_role) IS TRUE
  AND EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id=p_session AND s.user_id=p_actor
   AND s.aal::text='aal2' AND (s.not_after IS NULL OR s.not_after>clock_timestamp()))
$$;

CREATE OR REPLACE FUNCTION public.mp_manual_bg_ticket_live(t public.mp_manual_bg_ticket,p_actor uuid,p_session uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT t.actor_id=p_actor AND t.session_id=p_session AND t.expires_at>clock_timestamp()
  AND NOT EXISTS(SELECT 1 FROM public.mp_manual_bg_ticket_revocation r WHERE r.ticket_id=t.id)
  AND public.mp_manual_bg_session_ok(p_actor,p_session)
$$;

-- Worker entry points. Actor and session come from the worker's verification of
-- the signed access token, then are re-checked here against auth.sessions; the
-- POST body can never select them. Only the evidence UUID selects scope.
CREATE OR REPLACE FUNCTION public.mp_manual_bg_issue(p_evidence uuid,p_revision bigint,p_actor uuid,p_session uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE e public.mp_manual_bg_evidence%ROWTYPE; ticket uuid; ts timestamptz:=clock_timestamp();
BEGIN
 IF NOT public.mp_manual_bg_session_ok(p_actor,p_session) THEN RETURN NULL; END IF;
 SELECT * INTO e FROM public.mp_manual_bg_evidence WHERE id=p_evidence FOR SHARE;
 IF NOT FOUND OR e.uploader_id<>p_actor OR e.revision IS DISTINCT FROM p_revision
 OR NOT public.mp_manual_bg_evidence_ok(e,ts+interval '1 second')
 OR EXISTS(SELECT 1 FROM public.mp_media_objects WHERE tenant_id=e.tenant_id AND sha256=e.expected_sha) THEN RETURN NULL; END IF;
 INSERT INTO public.mp_manual_bg_ticket(evidence_id,evidence_revision,tenant_id,actor_id,session_id,issued_at,expires_at)
 VALUES(e.id,e.revision,e.tenant_id,p_actor,p_session,ts,least(e.rights_until,ts+interval '15 minutes')) RETURNING id INTO ticket;
 RETURN ticket;
END $$;

CREATE OR REPLACE FUNCTION public.mp_manual_bg_revoke(p_ticket uuid,p_actor uuid,p_session uuid,p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT public.mp_manual_bg_session_ok(p_actor,p_session) OR p_reason IS NULL OR length(p_reason) NOT BETWEEN 1 AND 256
 OR NOT EXISTS(SELECT 1 FROM public.mp_manual_bg_ticket WHERE id=p_ticket) THEN RETURN false; END IF;
 INSERT INTO public.mp_manual_bg_ticket_revocation(ticket_id,revoked_by,reason) VALUES(p_ticket,p_actor,p_reason)
 ON CONFLICT(ticket_id) DO NOTHING;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.mp_manual_bg_current(p_ticket uuid,p_actor uuid,p_session uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('ticketId',t.id,'actorId',t.actor_id,'tenantId',t.tenant_id,'expectedSha256',e.expected_sha,
  'profile',e.profile,'facade',CASE e.profile WHEN 'inventory-oem-classic-3x2' THEN 'straight-on' ELSE 'angled' END,
  'slotRevision',e.slot_revision::text,'catalogRevision',e.catalog_revision::text,'rightsRevision',e.rights_revision::text,
  'evidenceRevision',e.revision::text,'rightsEvidenceRef',e.rights_ref,'sessionId',t.session_id,
  'expiresAt',to_char(least(t.expires_at,e.rights_until) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'verified',true,'current',true,'superAdmin',true,'environment','staging','source','owner-supplied-fresh',
  'historicalAndLineageChecked',true,'kind','oem-background','family','retail-inventory','width',1920,'height',1280,'mime','image/png')
 FROM public.mp_manual_bg_ticket t JOIN public.mp_manual_bg_evidence e ON e.id=t.evidence_id
  AND e.revision=t.evidence_revision AND e.tenant_id=t.tenant_id AND e.uploader_id=t.actor_id
 WHERE t.id=p_ticket AND public.mp_manual_bg_ticket_live(t,p_actor,p_session)
  AND public.mp_manual_bg_evidence_ok(e,clock_timestamp())
  AND NOT EXISTS(SELECT 1 FROM public.mp_manual_bg_admission a WHERE a.ticket_id=t.id AND a.digest<>e.expected_sha)
$$;

-- Lock the ticket, then its exact evidence; recheck everything. Shared by the
-- intent and admission steps so neither can run on a stale view.
CREATE OR REPLACE FUNCTION public.mp_manual_bg_lock(p_ticket uuid,p_actor uuid,p_session uuid,p_digest text,p_bytes bigint,
 OUT t public.mp_manual_bg_ticket,OUT e public.mp_manual_bg_evidence)
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' OR p_bytes IS NULL OR p_bytes NOT BETWEEN 57 AND 2097152 THEN RETURN; END IF;
 SELECT * INTO t FROM public.mp_manual_bg_ticket WHERE id=p_ticket FOR UPDATE;
 IF NOT FOUND OR NOT public.mp_manual_bg_ticket_live(t,p_actor,p_session) THEN t:=NULL; RETURN; END IF;
 SELECT * INTO e FROM public.mp_manual_bg_evidence WHERE id=t.evidence_id FOR SHARE;
 IF NOT FOUND OR e.tenant_id<>t.tenant_id OR e.uploader_id<>p_actor OR e.revision<>t.evidence_revision
 OR e.expected_sha<>p_digest OR NOT public.mp_manual_bg_evidence_ok(e,clock_timestamp()) THEN t:=NULL; e:=NULL; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mp_manual_bg_begin(p_ticket uuid,p_actor uuid,p_session uuid,p_digest text,p_bytes bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE l record; i public.mp_manual_bg_storage_intent%ROWTYPE;
BEGIN
 SELECT * INTO l FROM public.mp_manual_bg_lock(p_ticket,p_actor,p_session,p_digest,p_bytes);
 IF (l.t).id IS NULL THEN RETURN '{"refused":"stale"}'; END IF;
 SELECT * INTO i FROM public.mp_manual_bg_storage_intent WHERE ticket_id=p_ticket;
 IF FOUND THEN
  IF i.digest<>p_digest OR i.byte_count<>p_bytes THEN RETURN '{"refused":"stale"}'; END IF;
 ELSE
  INSERT INTO public.mp_manual_bg_storage_intent(ticket_id,tenant_id,digest,storage_key,byte_count,actor_id,session_id)
  VALUES(p_ticket,(l.t).tenant_id,p_digest,(l.t).tenant_id::text||'/'||p_digest||'.png',p_bytes,p_actor,p_session) RETURNING * INTO i;
 END IF;
 RETURN jsonb_build_object('intentVersion',1,'ticketId',i.ticket_id,'tenantId',i.tenant_id,'sha256',i.digest,
  'storageKey',i.storage_key,'byteCount',i.byte_count);
END $$;

-- Only an isolated trusted worker can attest readback; SQL never receives file bytes.
-- Commit the catalog object, native unreviewed background, and append-only audit
-- together or not at all. The intent must already exist with the same digest.
CREATE OR REPLACE FUNCTION public.mp_manual_bg_admit(p_ticket uuid,p_actor uuid,p_session uuid,p_digest text,p_bytes bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE l record; t public.mp_manual_bg_ticket; e public.mp_manual_bg_evidence;
 a public.mp_manual_bg_admission%ROWTYPE; o uuid; b uuid; replay boolean;
 stale constant jsonb:='{"refused":"stale"}';
BEGIN
 SELECT * INTO l FROM public.mp_manual_bg_lock(p_ticket,p_actor,p_session,p_digest,p_bytes);
 t:=l.t; e:=l.e;
 IF t.id IS NULL THEN RETURN stale; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.mp_manual_bg_storage_intent i WHERE i.ticket_id=t.id AND i.digest=p_digest AND i.byte_count=p_bytes)
 THEN RETURN stale; END IF;
 SELECT * INTO a FROM public.mp_manual_bg_admission WHERE ticket_id=t.id;
 replay:=FOUND;
 IF replay THEN
  -- A consumed ticket does not claim "pending" after a separate governance action.
  IF a.digest<>p_digest OR a.byte_count<>p_bytes OR
   (SELECT state FROM public.mp_artwork_approval_state(t.tenant_id,'background',a.candidate_id,p_digest)) IS DISTINCT FROM 'unreviewed'
  THEN RETURN stale; END IF;
  b:=a.candidate_id;
 ELSE
  -- Reject already-known catalog bytes even if metadata matches. This protects
  -- against re-labeling a previous item/derivative, including a second ticket.
  INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
  VALUES(t.tenant_id,p_digest,t.tenant_id::text||'/'||p_digest||'.png','image/png',p_bytes,1920,1280,clock_timestamp())
  ON CONFLICT(tenant_id,sha256) DO NOTHING RETURNING id INTO o;
  IF o IS NULL THEN RETURN stale; END IF;
  INSERT INTO public.mp_background_masters(tenant_id,oem,family,geometry_id,collection_revision,season,lighting,profile,
   object_id,object_sha,facility_evidence_ref,rights_evidence_ref)
  VALUES(t.tenant_id,e.oem,'retail-inventory-v1',e.geometry_id,e.collection_revision,'master','daylight','landscape-3x2',
   o,p_digest,e.facility_ref,e.rights_ref) RETURNING id INTO b;
  INSERT INTO public.mp_manual_bg_admission(ticket_id,candidate_id,tenant_id,digest,actor_id,reviewed_by,lineage_verified_by,evidence_ref,
   facility_ref,lineage_ref,evidence_revision,catalog_revision,slot_revision,rights_revision,session_id,profile,byte_count)
  VALUES(t.id,b,t.tenant_id,p_digest,p_actor,e.reviewed_by,e.lineage_verified_by,e.rights_ref,e.facility_ref,e.lineage_ref,e.revision,
   e.catalog_revision,e.slot_revision,e.rights_revision,p_session,e.profile,p_bytes);
 END IF;
 RETURN jsonb_build_object('receiptVersion',1,'state','pending-review','approved',false,'deliveryEligible',false,
  'ticketId',t.id,'tenantId',t.tenant_id,'actorId',p_actor,'sha256',p_digest,'profile',e.profile,
  'slotRevision',e.slot_revision::text,'catalogRevision',e.catalog_revision::text,'rightsRevision',e.rights_revision::text,
  'evidenceRevision',e.revision::text,'rightsEvidenceRef',e.rights_ref,'sessionId',p_session,'candidateId',b,'replayed',replay);
END $$;

-- Reconciliation is read-only: intents whose private write may have happened but
-- whose admission did not commit. The worker verifies the private bytes and
-- reports; it never deletes, reissues or admits on its own.
CREATE OR REPLACE FUNCTION public.mp_manual_bg_unadmitted(p_limit integer)
RETURNS TABLE(ticket_id uuid,tenant_id uuid,digest text,storage_key text,byte_count bigint,recorded_at timestamptz,ticket_live boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT i.ticket_id,i.tenant_id,i.digest,i.storage_key,i.byte_count,i.recorded_at,
  (t.expires_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM public.mp_manual_bg_ticket_revocation r WHERE r.ticket_id=t.id))
 FROM public.mp_manual_bg_storage_intent i JOIN public.mp_manual_bg_ticket t ON t.id=i.ticket_id
 WHERE NOT EXISTS(SELECT 1 FROM public.mp_manual_bg_admission a WHERE a.ticket_id=i.ticket_id)
 ORDER BY i.recorded_at,i.ticket_id LIMIT least(greatest(coalesce(p_limit,0),0),500)
$$;

ALTER TABLE public.mp_manual_bg_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_manual_bg_ticket ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_manual_bg_ticket_revocation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_manual_bg_storage_intent ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_manual_bg_admission ENABLE ROW LEVEL SECURITY;
DO $priv$
DECLARE rel text; role_name text; fn text;
 rels text[]:=ARRAY['mp_manual_bg_evidence','mp_manual_bg_ticket','mp_manual_bg_ticket_revocation','mp_manual_bg_storage_intent','mp_manual_bg_admission'];
 fns text[]:=ARRAY['mp_manual_bg_evidence_change()','mp_manual_bg_blocked(uuid,text)',
   'mp_manual_bg_evidence_ok(public.mp_manual_bg_evidence,timestamptz)','mp_manual_bg_session_ok(uuid,uuid)',
   'mp_manual_bg_ticket_live(public.mp_manual_bg_ticket,uuid,uuid)','mp_manual_bg_lock(uuid,uuid,uuid,text,bigint)',
   'mp_manual_bg_issue(uuid,bigint,uuid,uuid)','mp_manual_bg_revoke(uuid,uuid,uuid,text)','mp_manual_bg_current(uuid,uuid,uuid)',
   'mp_manual_bg_begin(uuid,uuid,uuid,text,bigint)','mp_manual_bg_admit(uuid,uuid,uuid,text,bigint)','mp_manual_bg_unadmitted(integer)'];
 worker text[]:=ARRAY['mp_manual_bg_issue(uuid,bigint,uuid,uuid)','mp_manual_bg_revoke(uuid,uuid,uuid,text)','mp_manual_bg_current(uuid,uuid,uuid)',
   'mp_manual_bg_begin(uuid,uuid,uuid,text,bigint)','mp_manual_bg_admit(uuid,uuid,uuid,text,bigint)','mp_manual_bg_unadmitted(integer)'];
BEGIN
 FOREACH role_name IN ARRAY ARRAY['public','anon','authenticated','service_role','mp_manual_intake_worker'] LOOP
  IF role_name<>'public' AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN CONTINUE; END IF;
  FOREACH rel IN ARRAY rels LOOP
   EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %s',rel,CASE WHEN role_name='public' THEN 'PUBLIC' ELSE quote_ident(role_name) END);
  END LOOP;
  FOREACH fn IN ARRAY fns LOOP
   EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %s',fn,CASE WHEN role_name='public' THEN 'PUBLIC' ELSE quote_ident(role_name) END);
  END LOOP;
 END LOOP;
 FOREACH fn IN ARRAY worker LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO mp_manual_intake_worker',fn); END LOOP;
 FOREACH rel IN ARRAY ARRAY['mp_manual_bg_ticket','mp_manual_bg_ticket_revocation','mp_manual_bg_storage_intent','mp_manual_bg_admission'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS mp_manual_bg_append_only ON public.%I',rel);
  EXECUTE format('CREATE TRIGGER mp_manual_bg_append_only BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.mp_media_admin_audit_append_only()',rel);
  EXECUTE format('DROP TRIGGER IF EXISTS mp_manual_bg_no_truncate ON public.%I',rel);
  EXECUTE format('CREATE TRIGGER mp_manual_bg_no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.mp_media_admin_audit_append_only()',rel);
 END LOOP;
END $priv$;

NOTIFY pgrst, 'reload schema';
