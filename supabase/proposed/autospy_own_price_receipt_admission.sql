-- Proposed owner-only own-price receipt boundary. NOT a production migration.
--
-- Existing advertised_prices rows, export evidence_receipts, feed timestamps,
-- and mutable crawl-attempt summaries do not establish authenticated cash
-- observations for an exact physical listing. None are imported here.
-- A separately certified capture/verifier must establish the retained artifact,
-- source authentication, VIN identity, cash eligibility and observation time.
-- Hashes identify that independently verifiable evidence; hashes alone do not
-- authenticate it. No capture/signature-verification integration is provided.
-- All policy publication, receipt recording and admission remain owner-only.
-- actor_id is an owner-asserted operator attribution, not an authenticated user
-- claim. database_actor is the independently recorded current database role.
BEGIN;

CREATE TABLE IF NOT EXISTS public.autospy_own_price_source_policy_candidate (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 store_id uuid NOT NULL REFERENCES public.dealer_stores(id),
 version bigint NOT NULL DEFAULT 1 CHECK (version>0),
 enabled boolean NOT NULL DEFAULT false,
 source_origin text NOT NULL CHECK (source_origin ~ '^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?$' AND length(source_origin)<=300),
 extractor_revision text NOT NULL CHECK (length(trim(extractor_revision)) BETWEEN 1 AND 120),
 origin_auth_revision text NOT NULL CHECK (length(trim(origin_auth_revision)) BETWEEN 1 AND 120),
 max_age_seconds integer NOT NULL CHECK (max_age_seconds BETWEEN 1 AND 86400),
 valid_until timestamptz NOT NULL CHECK (isfinite(valid_until)),
 certification_ref text NOT NULL CHECK (length(trim(certification_ref)) BETWEEN 10 AND 500),
 actor_id uuid NOT NULL,
 reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 10 AND 1000),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 database_actor name NOT NULL DEFAULT current_user,
 PRIMARY KEY (tenant_id,store_id,version)
);

CREATE TABLE IF NOT EXISTS public.autospy_own_price_receipt_candidate (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 policy_version bigint NOT NULL,
 listing_id uuid NOT NULL REFERENCES public.vehicle_listings(id),
 vin text NOT NULL CHECK (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
 source_event_id uuid NOT NULL,
 outcome text NOT NULL CHECK (outcome IN ('observed','failed','withdrawn')),
 event_at timestamptz NOT NULL CHECK (isfinite(event_at)),
 source_url text NOT NULL CHECK (length(source_url) BETWEEN 10 AND 2000),
 extractor_revision text NOT NULL,
 origin_auth_revision text NOT NULL,
 artifact_ref text NOT NULL CHECK (length(trim(artifact_ref)) BETWEEN 10 AND 1000),
 artifact_sha256 text NOT NULL CHECK (artifact_sha256 ~ '^[0-9a-f]{64}$'),
 origin_proof_sha256 text CHECK (origin_proof_sha256 ~ '^[0-9a-f]{64}$'),
 identity_proof_sha256 text CHECK (identity_proof_sha256 ~ '^[0-9a-f]{64}$'),
 cash_proof_sha256 text CHECK (cash_proof_sha256 ~ '^[0-9a-f]{64}$'),
 time_proof_sha256 text CHECK (time_proof_sha256 ~ '^[0-9a-f]{64}$'),
 origin_verified boolean NOT NULL DEFAULT false,
 identity_verified boolean NOT NULL DEFAULT false,
 cash_terms_verified boolean NOT NULL DEFAULT false,
 observation_time_verified boolean NOT NULL DEFAULT false,
 observed_vin text CHECK (observed_vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
 currency text CHECK (currency='USD'),
 advertised_cents bigint CHECK (advertised_cents BETWEEN 1 AND 1000000000),
 observed_at timestamptz CHECK (isfinite(observed_at)),
 source_expires_at timestamptz CHECK (isfinite(source_expires_at)),
 price_basis text NOT NULL DEFAULT 'unknown' CHECK (price_basis IN ('advertised_cash','conditional','unknown')),
 conditional_discount_cents bigint CHECK (conditional_discount_cents>=0),
 finance_required boolean,
 trade_required boolean,
 membership_required boolean,
 actor_id uuid NOT NULL,
 reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 10 AND 1000),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 database_actor name NOT NULL DEFAULT current_user,
 record_sha256 text NOT NULL DEFAULT '',
 FOREIGN KEY (tenant_id,store_id,policy_version)
  REFERENCES public.autospy_own_price_source_policy_candidate(tenant_id,store_id,version),
 UNIQUE (tenant_id,store_id,source_event_id),
 CHECK ((outcome='observed' AND advertised_cents IS NOT NULL AND currency IS NOT NULL
   AND observed_at IS NOT NULL AND observed_at=event_at
   AND source_expires_at IS NOT NULL AND source_expires_at>observed_at)
  OR (outcome<>'observed' AND advertised_cents IS NULL AND observed_at IS NULL
   AND source_expires_at IS NULL AND price_basis='unknown'))
);
CREATE INDEX IF NOT EXISTS autospy_own_price_receipt_scope_candidate
 ON public.autospy_own_price_receipt_candidate(tenant_id,store_id,listing_id,event_at DESC,sequence DESC);

CREATE TABLE IF NOT EXISTS public.autospy_own_price_admission_history_candidate (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 policy_version bigint NOT NULL,
 listing_id uuid,
 receipt_id uuid REFERENCES public.autospy_own_price_receipt_candidate(id),
 receipt_sha256 text,
 decision text NOT NULL CHECK (decision IN ('policy_revised','receipt_recorded','admitted','rejected')),
 reason_code text NOT NULL,
 actor_id uuid NOT NULL,
 reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 10 AND 1000),
 advertised_cents bigint,
 observed_at timestamptz,
 expires_at timestamptz,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 database_actor name NOT NULL DEFAULT current_user,
 FOREIGN KEY (tenant_id,store_id,policy_version)
  REFERENCES public.autospy_own_price_source_policy_candidate(tenant_id,store_id,version)
);

CREATE OR REPLACE FUNCTION public.autospy_own_price_immutable_candidate()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'own_price_evidence_is_immutable' USING ERRCODE='42501';
END $$;

-- One store lock serializes policy changes, receipt supersession and admission.
-- Revisions and record timestamps are assigned by the database, not the source.
CREATE OR REPLACE FUNCTION public.autospy_own_price_policy_guard_candidate()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy-own-price:'||NEW.tenant_id::text||':'||NEW.store_id::text,0));
 IF NOT EXISTS (SELECT 1 FROM public.dealer_stores s WHERE s.id=NEW.store_id AND s.tenant_id=NEW.tenant_id AND s.status='active')
 OR NEW.valid_until<=clock_timestamp() THEN RAISE EXCEPTION 'invalid_own_price_policy_scope'; END IF;
 SELECT coalesce(max(p.version),0)+1 INTO NEW.version FROM public.autospy_own_price_source_policy_candidate p
 WHERE p.tenant_id=NEW.tenant_id AND p.store_id=NEW.store_id;
 NEW.recorded_at:=clock_timestamp(); NEW.database_actor:=current_user;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_own_price_receipt_guard_candidate()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE p public.autospy_own_price_source_policy_candidate%ROWTYPE; previous_event timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy-own-price:'||NEW.tenant_id::text||':'||NEW.store_id::text,0));
 SELECT * INTO p FROM public.autospy_own_price_source_policy_candidate
 WHERE tenant_id=NEW.tenant_id AND store_id=NEW.store_id ORDER BY version DESC LIMIT 1;
 IF NOT FOUND OR NOT p.enabled OR p.valid_until<=clock_timestamp() OR p.version<>NEW.policy_version
 OR NEW.extractor_revision IS DISTINCT FROM p.extractor_revision OR NEW.origin_auth_revision IS DISTINCT FROM p.origin_auth_revision
 OR left(NEW.source_url,length(p.source_origin)+1)<>p.source_origin||'/'
 THEN RAISE EXCEPTION 'own_price_source_not_certified'; END IF;
 PERFORM 1 FROM public.vehicle_listings v JOIN public.dealer_stores s ON s.id=NEW.store_id AND s.tenant_id=v.tenant_id
 WHERE v.id=NEW.listing_id AND v.tenant_id=NEW.tenant_id AND upper(trim(v.vin))=NEW.vin
 AND coalesce(v.owning_store_id::text,v.store_id::text)=NEW.store_id::text AND s.status='active' FOR SHARE OF v,s;
 IF NOT FOUND THEN RAISE EXCEPTION 'own_price_receipt_scope_mismatch'; END IF;
 IF NEW.event_at>clock_timestamp() THEN RAISE EXCEPTION 'own_price_future_observation'; END IF;
 SELECT max(event_at) INTO previous_event FROM public.autospy_own_price_receipt_candidate
 WHERE tenant_id=NEW.tenant_id AND store_id=NEW.store_id AND listing_id=NEW.listing_id;
 IF previous_event IS NOT NULL AND NEW.event_at<=previous_event THEN RAISE EXCEPTION 'own_price_receipt_not_newer'; END IF;
 NEW.recorded_at:=clock_timestamp(); NEW.database_actor:=current_user;
 NEW.record_sha256:=encode(sha256(convert_to((to_jsonb(NEW)-'record_sha256')::text,'UTF8')),'hex');
 RETURN NEW;
END $$;

-- A new policy or source outcome removes the old materialized admission in
-- the same transaction. A failed/conditional/unverified latest observation
-- cannot fall back to the prior success while awaiting an admission decision.
CREATE OR REPLACE FUNCTION public.autospy_own_price_invalidate_candidate()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_TABLE_NAME='autospy_own_price_source_policy_candidate' THEN
  DELETE FROM public.autospy_own_price_admission_candidate WHERE tenant_id=NEW.tenant_id AND store_id=NEW.store_id;
  INSERT INTO public.autospy_own_price_admission_history_candidate(tenant_id,store_id,policy_version,decision,reason_code,actor_id,reason)
  VALUES(NEW.tenant_id,NEW.store_id,NEW.version,'policy_revised','prior_admissions_invalidated',NEW.actor_id,NEW.reason);
 ELSE
  DELETE FROM public.autospy_own_price_admission_candidate WHERE tenant_id=NEW.tenant_id AND store_id=NEW.store_id AND listing_id=NEW.listing_id;
  INSERT INTO public.autospy_own_price_admission_history_candidate(tenant_id,store_id,policy_version,listing_id,receipt_id,receipt_sha256,decision,reason_code,actor_id,reason)
  VALUES(NEW.tenant_id,NEW.store_id,NEW.policy_version,NEW.listing_id,NEW.id,NEW.record_sha256,'receipt_recorded','prior_admission_superseded',NEW.actor_id,NEW.reason);
 END IF;
 RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_admit_own_price_receipt_candidate(p_receipt uuid,p_actor uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE r public.autospy_own_price_receipt_candidate%ROWTYPE; p public.autospy_own_price_source_policy_candidate%ROWTYPE;
 latest_id uuid; until_at timestamptz; why text; listing_cents numeric; checked_at timestamptz;
BEGIN
 IF p_actor IS NULL OR length(trim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 1000 THEN RAISE EXCEPTION 'own_price_actor_and_reason_required'; END IF;
 SELECT * INTO r FROM public.autospy_own_price_receipt_candidate WHERE id=p_receipt;
 IF NOT FOUND THEN RETURN jsonb_build_object('admitted',false,'reason','trusted_receipt_missing'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy-own-price:'||r.tenant_id::text||':'||r.store_id::text,0));
 SELECT * INTO p FROM public.autospy_own_price_source_policy_candidate
 WHERE tenant_id=r.tenant_id AND store_id=r.store_id ORDER BY version DESC LIMIT 1;
 SELECT id INTO latest_id FROM public.autospy_own_price_receipt_candidate
 WHERE tenant_id=r.tenant_id AND store_id=r.store_id AND listing_id=r.listing_id ORDER BY event_at DESC,sequence DESC LIMIT 1;
 SELECT v.price::numeric*100 INTO listing_cents FROM public.vehicle_listings v
 JOIN public.dealer_stores s ON s.id=r.store_id AND s.tenant_id=v.tenant_id AND s.status='active'
 WHERE v.id=r.listing_id AND v.tenant_id=r.tenant_id AND upper(trim(v.vin))=r.vin
 AND coalesce(v.owning_store_id::text,v.store_id::text)=r.store_id::text
 AND lower(trim(v.condition))='new' AND v.archived_at IS NULL
 AND lower(trim(coalesce(v.status,''))) NOT IN ('sold','archived','removed','deleted','retired','delivered','') FOR SHARE OF v,s;
 checked_at:=clock_timestamp();
 IF NOT FOUND THEN why:='listing_scope_unavailable';
 ELSIF p.version IS DISTINCT FROM r.policy_version OR NOT p.enabled OR p.valid_until<=checked_at THEN why:='source_policy_unavailable';
 ELSIF latest_id IS DISTINCT FROM r.id THEN why:='receipt_superseded';
 ELSIF r.outcome<>'observed' THEN why:='source_not_observed';
 ELSIF r.record_sha256<>encode(sha256(convert_to((to_jsonb(r)-'record_sha256')::text,'UTF8')),'hex') THEN why:='receipt_integrity_failed';
 ELSIF NOT r.origin_verified OR r.origin_proof_sha256 IS NULL THEN why:='source_origin_unverified';
 ELSIF NOT r.identity_verified OR r.identity_proof_sha256 IS NULL OR r.observed_vin IS DISTINCT FROM r.vin THEN why:='vehicle_identity_unverified';
 ELSIF NOT r.observation_time_verified OR r.time_proof_sha256 IS NULL THEN why:='observation_time_unverified';
 ELSIF r.price_basis<>'advertised_cash' OR NOT r.cash_terms_verified OR r.cash_proof_sha256 IS NULL
  OR r.conditional_discount_cents IS DISTINCT FROM 0 OR r.finance_required IS DISTINCT FROM false
  OR r.trade_required IS DISTINCT FROM false OR r.membership_required IS DISTINCT FROM false THEN why:='cash_basis_unverified';
 ELSIF listing_cents IS DISTINCT FROM r.advertised_cents::numeric OR listing_cents<>trunc(listing_cents) THEN why:='listing_price_mismatch';
 END IF;
 until_at:=least(r.source_expires_at,r.observed_at+make_interval(secs=>p.max_age_seconds),p.valid_until);
 IF why IS NULL AND (r.observed_at IS NULL OR r.observed_at>checked_at OR until_at IS NULL OR until_at<=clock_timestamp()) THEN why:='observation_expired'; END IF;
 IF why IS NULL THEN
  INSERT INTO public.autospy_own_price_admission_candidate(tenant_id,store_id,listing_id,vin,advertised_cents,observed_at,expires_at,source_receipt,price_basis)
  VALUES(r.tenant_id,r.store_id,r.listing_id,r.vin,r.advertised_cents,r.observed_at,until_at,'autospy-own-price-receipt/'||r.id::text,'advertised_cash')
  ON CONFLICT(tenant_id,store_id,listing_id) DO UPDATE SET vin=excluded.vin,advertised_cents=excluded.advertised_cents,
   observed_at=excluded.observed_at,expires_at=excluded.expires_at,source_receipt=excluded.source_receipt,price_basis=excluded.price_basis;
 ELSE
  DELETE FROM public.autospy_own_price_admission_candidate WHERE tenant_id=r.tenant_id AND store_id=r.store_id AND listing_id=r.listing_id
   AND source_receipt='autospy-own-price-receipt/'||r.id::text;
 END IF;
 INSERT INTO public.autospy_own_price_admission_history_candidate(tenant_id,store_id,policy_version,listing_id,receipt_id,receipt_sha256,decision,reason_code,actor_id,reason,advertised_cents,observed_at,expires_at)
 VALUES(r.tenant_id,r.store_id,r.policy_version,r.listing_id,r.id,r.record_sha256,CASE WHEN why IS NULL THEN 'admitted' ELSE 'rejected' END,
  coalesce(why,'certified_receipt_admitted'),p_actor,p_reason,CASE WHEN why IS NULL THEN r.advertised_cents END,CASE WHEN why IS NULL THEN r.observed_at END,CASE WHEN why IS NULL THEN until_at END);
 RETURN jsonb_build_object('admitted',why IS NULL,'reason',coalesce(why,'certified_receipt_admitted'),'receiptId',r.id,
  'validUntil',CASE WHEN why IS NULL THEN until_at END);
END $$;

DROP TRIGGER IF EXISTS autospy_own_price_policy_guard ON public.autospy_own_price_source_policy_candidate;
CREATE TRIGGER autospy_own_price_policy_guard BEFORE INSERT ON public.autospy_own_price_source_policy_candidate
 FOR EACH ROW EXECUTE FUNCTION public.autospy_own_price_policy_guard_candidate();
DROP TRIGGER IF EXISTS autospy_own_price_receipt_guard ON public.autospy_own_price_receipt_candidate;
CREATE TRIGGER autospy_own_price_receipt_guard BEFORE INSERT ON public.autospy_own_price_receipt_candidate
 FOR EACH ROW EXECUTE FUNCTION public.autospy_own_price_receipt_guard_candidate();
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['autospy_own_price_source_policy_candidate','autospy_own_price_receipt_candidate','autospy_own_price_admission_history_candidate'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
  EXECUTE format('DROP TRIGGER IF EXISTS autospy_own_price_immutable ON public.%I',t);
  EXECUTE format('CREATE TRIGGER autospy_own_price_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.autospy_own_price_immutable_candidate()',t);
  IF t<>'autospy_own_price_admission_history_candidate' THEN
   EXECUTE format('DROP TRIGGER IF EXISTS autospy_own_price_invalidate ON public.%I',t);
   EXECUTE format('CREATE TRIGGER autospy_own_price_invalidate AFTER INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.autospy_own_price_invalidate_candidate()',t);
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN EXECUTE format('REVOKE ALL ON public.%I FROM sandbox_exec',t); END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.autospy_own_price_immutable_candidate(),public.autospy_own_price_policy_guard_candidate(),
 public.autospy_own_price_receipt_guard_candidate(),public.autospy_own_price_invalidate_candidate(),
 public.autospy_admit_own_price_receipt_candidate(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.autospy_own_price_receipt_candidate_sequence_seq,public.autospy_own_price_admission_history_candidate_id_seq FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  REVOKE ALL ON FUNCTION public.autospy_own_price_immutable_candidate(),public.autospy_own_price_policy_guard_candidate(),
   public.autospy_own_price_receipt_guard_candidate(),public.autospy_own_price_invalidate_candidate(),
   public.autospy_admit_own_price_receipt_candidate(uuid,uuid,text) FROM sandbox_exec;
  REVOKE ALL ON SEQUENCE public.autospy_own_price_receipt_candidate_sequence_seq,public.autospy_own_price_admission_history_candidate_id_seq FROM sandbox_exec;
 END IF;
END $$;
COMMIT;
