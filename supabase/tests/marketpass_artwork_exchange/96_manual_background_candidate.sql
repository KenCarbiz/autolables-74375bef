-- Disposable rehearsal only. Deliberately outside supabase/migrations.
BEGIN;
DO $$ BEGIN
 IF current_database() !~ '^alx_[0-9]+$' OR to_regnamespace('alx_test') IS NULL
 OR to_regclass('public.mp_historical_artwork_digests') IS NULL
 OR to_regprocedure('public.mp_admin_artwork_detail(text,uuid)') IS NULL THEN
   RAISE EXCEPTION 'manual background experiment requires the disposable artwork-exchange fixture';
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
 rights_until timestamptz NOT NULL CHECK (isfinite(rights_until)),
 withdrawn boolean NOT NULL DEFAULT false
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

CREATE TABLE IF NOT EXISTS public.mp_manual_bg_ticket (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 evidence_id uuid NOT NULL REFERENCES public.mp_manual_bg_evidence(id),
 evidence_revision bigint NOT NULL CHECK (evidence_revision>0),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 actor_id uuid NOT NULL,
 session_revision bigint NOT NULL CHECK (session_revision>0),
 issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL CHECK (isfinite(expires_at) AND expires_at>issued_at)
);
CREATE TABLE IF NOT EXISTS public.mp_manual_bg_admission (
 ticket_id uuid PRIMARY KEY REFERENCES public.mp_manual_bg_ticket(id),
 candidate_id uuid NOT NULL UNIQUE,
 tenant_id uuid NOT NULL,
 digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
 actor_id uuid NOT NULL,
 reviewed_by uuid NOT NULL,
 evidence_ref text NOT NULL,
 facility_ref text NOT NULL,
 lineage_ref text NOT NULL,
 evidence_revision bigint NOT NULL,
 catalog_revision bigint NOT NULL,
 slot_revision bigint NOT NULL,
 rights_revision bigint NOT NULL,
 session_revision bigint NOT NULL,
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

-- Inputs to owner-only calls come from an independently verified server-side
-- session, never from POST, and only the evidence UUID can select scope.
CREATE OR REPLACE FUNCTION public.mp_manual_bg_issue(p_evidence uuid,p_revision bigint,p_actor uuid,p_session bigint)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE e public.mp_manual_bg_evidence%ROWTYPE; ticket uuid; ts timestamptz:=clock_timestamp();
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_session<=0
 OR public.has_role(p_actor,'admin'::public.app_role) IS DISTINCT FROM true THEN RETURN NULL; END IF;
 SELECT * INTO e FROM public.mp_manual_bg_evidence WHERE id=p_evidence FOR SHARE;
 IF NOT FOUND OR e.uploader_id<>p_actor OR e.revision IS DISTINCT FROM p_revision OR e.withdrawn
 OR e.rights_until<=ts+interval '1 second' OR public.mp_manual_bg_blocked(e.tenant_id,e.expected_sha)
 OR EXISTS(SELECT 1 FROM public.mp_media_objects WHERE tenant_id=e.tenant_id AND sha256=e.expected_sha) THEN RETURN NULL; END IF;
 INSERT INTO public.mp_manual_bg_ticket(evidence_id,evidence_revision,tenant_id,actor_id,session_revision,issued_at,expires_at)
 VALUES(e.id,e.revision,e.tenant_id,p_actor,p_session,ts,least(e.rights_until,ts+interval '15 minutes')) RETURNING id INTO ticket;
 RETURN ticket;
END $$;

CREATE OR REPLACE FUNCTION public.mp_manual_bg_current(p_ticket uuid,p_actor uuid,p_session bigint)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('ticketId',t.id,'actorId',t.actor_id,'tenantId',t.tenant_id,'expectedSha256',e.expected_sha,
  'profile',e.profile,'facade',CASE e.profile WHEN 'inventory-oem-classic-3x2' THEN 'straight-on' ELSE 'angled' END,
  'slotRevision',e.slot_revision::text,'catalogRevision',e.catalog_revision::text,'rightsRevision',e.rights_revision::text,
  'rightsEvidenceRef',e.rights_ref,'sessionRevision',t.session_revision::text,'expiresAt',t.expires_at,
  'verified',true,'current',true,'superAdmin',true,'environment','staging','source','owner-supplied-fresh',
  'historicalAndLineageChecked',true,'kind','oem-background','family','retail-inventory','width',1920,'height',1280,'mime','image/png')
 FROM public.mp_manual_bg_ticket t JOIN public.mp_manual_bg_evidence e ON e.id=t.evidence_id
  AND e.revision=t.evidence_revision AND e.tenant_id=t.tenant_id AND e.uploader_id=t.actor_id
 WHERE t.id=p_ticket AND t.actor_id=p_actor AND t.session_revision=p_session AND t.expires_at>statement_timestamp()
  AND e.rights_until>statement_timestamp() AND NOT e.withdrawn AND NOT public.mp_manual_bg_blocked(e.tenant_id,e.expected_sha)
  AND public.has_role(p_actor,'admin'::public.app_role) IS TRUE
$$;

-- Only an isolated trusted worker can attest readback; SQL never receives file bytes.
-- Lock one ticket, then its exact evidence. Commit the catalog object, native
-- unreviewed background, and append-only audit together or not at all.
CREATE OR REPLACE FUNCTION public.mp_manual_bg_admit(p_ticket uuid,p_actor uuid,p_session bigint,p_digest text,p_bytes bigint)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE t public.mp_manual_bg_ticket%ROWTYPE; e public.mp_manual_bg_evidence%ROWTYPE;
 a public.mp_manual_bg_admission%ROWTYPE; o uuid; b uuid; replay boolean;
 stale constant jsonb:='{"refused":"stale"}';
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$'
 OR p_bytes IS NULL OR p_bytes NOT BETWEEN 57 AND 2097152
 OR public.has_role(p_actor,'admin'::public.app_role) IS DISTINCT FROM true THEN RETURN stale; END IF;
 SELECT * INTO t FROM public.mp_manual_bg_ticket WHERE id=p_ticket AND actor_id=p_actor AND session_revision=p_session FOR UPDATE;
 IF NOT FOUND THEN RETURN stale; END IF;
 SELECT * INTO e FROM public.mp_manual_bg_evidence WHERE id=t.evidence_id FOR SHARE;
 IF NOT FOUND OR e.tenant_id<>t.tenant_id OR e.uploader_id<>p_actor OR e.revision<>t.evidence_revision OR e.withdrawn
 OR t.expires_at<=clock_timestamp() OR e.rights_until<=clock_timestamp() OR e.expected_sha<>p_digest
 OR public.mp_manual_bg_blocked(t.tenant_id,p_digest)
 OR public.has_role(p_actor,'admin'::public.app_role) IS DISTINCT FROM true THEN RETURN stale; END IF;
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
  INSERT INTO public.mp_manual_bg_admission(ticket_id,candidate_id,tenant_id,digest,actor_id,reviewed_by,evidence_ref,
   facility_ref,lineage_ref,evidence_revision,catalog_revision,slot_revision,rights_revision,session_revision,profile,byte_count)
  VALUES(t.id,b,t.tenant_id,p_digest,p_actor,e.reviewed_by,e.rights_ref,e.facility_ref,e.lineage_ref,e.revision,
   e.catalog_revision,e.slot_revision,e.rights_revision,p_session,e.profile,p_bytes);
 END IF;
 RETURN jsonb_build_object('receiptVersion',1,'state','pending-review','approved',false,'deliveryEligible',false,
  'ticketId',t.id,'tenantId',t.tenant_id,'actorId',p_actor,'sha256',p_digest,'profile',e.profile,
  'slotRevision',e.slot_revision::text,'catalogRevision',e.catalog_revision::text,'rightsRevision',e.rights_revision::text,
  'rightsEvidenceRef',e.rights_ref,'sessionRevision',p_session::text,'candidateId',b,'replayed',replay);
END $$;

ALTER TABLE public.mp_manual_bg_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_manual_bg_ticket ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_manual_bg_admission ENABLE ROW LEVEL SECURITY;
DO $priv$
DECLARE rel text; role_name text; fn text;
BEGIN
 FOREACH role_name IN ARRAY ARRAY['public','anon','authenticated','service_role','sandbox_exec'] LOOP
  IF role_name<>'public' AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN CONTINUE; END IF;
  FOREACH rel IN ARRAY ARRAY['mp_manual_bg_evidence','mp_manual_bg_ticket','mp_manual_bg_admission'] LOOP
   EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %s',rel,CASE WHEN role_name='public' THEN 'PUBLIC' ELSE quote_ident(role_name) END);
  END LOOP;
  FOREACH fn IN ARRAY ARRAY['mp_manual_bg_evidence_change()','mp_manual_bg_blocked(uuid,text)','mp_manual_bg_issue(uuid,bigint,uuid,bigint)',
   'mp_manual_bg_current(uuid,uuid,bigint)','mp_manual_bg_admit(uuid,uuid,bigint,text,bigint)'] LOOP
   EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %s',fn,CASE WHEN role_name='public' THEN 'PUBLIC' ELSE quote_ident(role_name) END);
  END LOOP;
 END LOOP;
 FOREACH rel IN ARRAY ARRAY['mp_manual_bg_ticket','mp_manual_bg_admission'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS mp_manual_bg_append_only ON public.%I',rel);
  EXECUTE format('CREATE TRIGGER mp_manual_bg_append_only BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.mp_media_admin_audit_append_only()',rel);
  EXECUTE format('DROP TRIGGER IF EXISTS mp_manual_bg_no_truncate ON public.%I',rel);
  EXECUTE format('CREATE TRIGGER mp_manual_bg_no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.mp_media_admin_audit_append_only()',rel);
 END LOOP;
END $priv$;
COMMIT;
