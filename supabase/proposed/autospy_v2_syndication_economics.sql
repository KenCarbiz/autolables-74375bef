-- PROPOSED, NOT APPLIED. AutoSpy V2 syndication economics (2026-12-17).
-- Depends on the applied AutoSpy V2 migrations (collection scope, competitor
-- entitlements, daily claim, shared reservations, budget) and on drizzle 0076
-- (autospy_v2_baseline_advance), whose claim body it extends. Seeds no rate, license terms, mapping, invoice,
-- budget or release switch: after applying it, V2 still makes zero paid
-- requests until the owner records contract evidence (see the runbook in
-- docs/autospy/syndication-economics.md). Rollback:
-- autospy_v2_syndication_economics.rollback.sql.

-- 1. Owner-approved contract rate. A public list or planning price is never a
-- contracted rate; the planning price ($1.00) is the ceiling, not the default.
CREATE TABLE IF NOT EXISTS public.autospy_v2_contract_rate (
 contract_ref text NOT NULL CHECK (length(trim(contract_ref)) BETWEEN 1 AND 200),
 product text NOT NULL CHECK (product = 'dealer_inventory_syndication'),
 endpoint_path text NOT NULL CHECK (endpoint_path = '/v2/dealerships/inventory'),
 microusd_per_request bigint NOT NULL CHECK (microusd_per_request > 0 AND microusd_per_request <= 1000000),
 max_rows_per_request integer NOT NULL CHECK (max_rows_per_request BETWEEN 1 AND 1500),
 max_ids_per_request integer NOT NULL CHECK (max_ids_per_request BETWEEN 1 AND 10),
 rate_basis text NOT NULL CHECK (rate_basis = 'contract'),
 evidence_ref text NOT NULL CHECK (length(trim(evidence_ref)) > 0),
 approved_by text NOT NULL CHECK (length(trim(approved_by)) > 0),
 approved_at timestamptz NOT NULL,
 valid_from timestamptz NOT NULL,
 valid_until timestamptz NOT NULL,
 revoked_at timestamptz,
 PRIMARY KEY (contract_ref, product, valid_from),
 CHECK (valid_until > valid_from)
);
ALTER TABLE public.autospy_v2_contract_rate ENABLE ROW LEVEL SECURITY;
-- Owner-only: the edge runtime (service_role) reaches it only through the functions below.
REVOKE ALL ON public.autospy_v2_contract_rate FROM PUBLIC, anon, authenticated, service_role;

-- Exactly one current, approved, unrevoked rate, or none. Two overlapping
-- rows are ambiguous and price nothing.
CREATE OR REPLACE FUNCTION public.autospy_v2_certified_rate(p_contract text)
RETURNS TABLE(microusd bigint, max_rows integer, max_ids integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT r.microusd_per_request, r.max_rows_per_request, r.max_ids_per_request
 FROM public.autospy_v2_contract_rate r
 WHERE r.contract_ref = p_contract AND r.product = 'dealer_inventory_syndication' AND r.revoked_at IS NULL
   AND r.approved_at <= now() AND r.valid_from <= now() AND r.valid_until > now()
   AND (SELECT count(*) FROM public.autospy_v2_contract_rate x
        WHERE x.contract_ref = p_contract AND x.product = 'dealer_inventory_syndication' AND x.revoked_at IS NULL
          AND x.approved_at <= now() AND x.valid_from <= now() AND x.valid_until > now()) = 1;
$$;

-- 2. Licensing terms: retention, cross-tenant reuse and who verified them.
ALTER TABLE public.autospy_v2_license
 ADD COLUMN IF NOT EXISTS cross_tenant_reuse text NOT NULL DEFAULT 'unknown',
 ADD COLUMN IF NOT EXISTS terms_evidence_ref text,
 ADD COLUMN IF NOT EXISTS terms_verified_by text,
 ADD COLUMN IF NOT EXISTS terms_verified_at timestamptz;
DO $$ BEGIN
 ALTER TABLE public.autospy_v2_license ADD CONSTRAINT autospy_v2_license_cross_tenant_reuse_check
  CHECK (cross_tenant_reuse IN ('permitted', 'prohibited', 'unknown'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- V2 shares one collection across tenants, so it needs verified terms that
-- permit cross-tenant reuse. Anything else means no paid request.
CREATE OR REPLACE FUNCTION public.autospy_v2_terms_verified(p_contract text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (SELECT 1 FROM public.autospy_v2_license l
  WHERE l.provider = 'marketcheck' AND l.contract_ref = p_contract AND l.shared_cache_allowed
    AND l.valid_until > now() AND l.retention_seconds > 0 AND l.cross_tenant_reuse = 'permitted'
    AND length(trim(coalesce(l.terms_evidence_ref, ''))) > 0 AND length(trim(coalesce(l.terms_verified_by, ''))) > 0
    AND l.terms_verified_at IS NOT NULL AND l.terms_verified_at <= now());
$$;

-- 3. Explicit MarketCheck identifier types. Only a verified mc_rooftop_id may
-- be sent as a rooftop parameter; dealer, location and website identifiers
-- are never substituted.
ALTER TABLE public.autospy_directory
 ADD COLUMN IF NOT EXISTS provider_id_type text NOT NULL DEFAULT 'unverified',
 ADD COLUMN IF NOT EXISTS provider_id_evidence_ref text,
 ADD COLUMN IF NOT EXISTS provider_id_verified_by text,
 ADD COLUMN IF NOT EXISTS provider_id_verified_at timestamptz;
DO $$ BEGIN
 ALTER TABLE public.autospy_directory ADD CONSTRAINT autospy_directory_provider_id_type_check
  CHECK (provider_id_type IN ('mc_rooftop_id', 'mc_dealer_id', 'mc_location_id', 'mc_website_id', 'unverified'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
 ALTER TABLE public.autospy_directory ADD CONSTRAINT autospy_directory_rooftop_mapping_verified
  CHECK (provider_id_type <> 'mc_rooftop_id' OR (length(trim(coalesce(provider_id_evidence_ref, ''))) > 0
    AND length(trim(coalesce(provider_id_verified_by, ''))) > 0 AND provider_id_verified_at IS NOT NULL));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Authorized own-inventory source: a watched dealer whose inventory the
-- platform already holds under an authorized feed is not bought again.
CREATE TABLE IF NOT EXISTS public.autospy_v2_own_inventory_source (
 dealer_id text PRIMARY KEY REFERENCES public.autospy_directory(id) ON DELETE CASCADE,
 store_id text NOT NULL CHECK (length(trim(store_id)) > 0),
 authorization_ref text NOT NULL CHECK (length(trim(authorization_ref)) > 0),
 authorized_by text NOT NULL CHECK (length(trim(authorized_by)) > 0),
 authorized_at timestamptz NOT NULL DEFAULT now(),
 valid_until timestamptz NOT NULL,
 revoked_at timestamptz
);
ALTER TABLE public.autospy_v2_own_inventory_source ENABLE ROW LEVEL SECURITY;
-- Owner-only: the edge runtime (service_role) reaches it only through the functions below.
REVOKE ALL ON public.autospy_v2_own_inventory_source FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.autospy_v2_collection_scope(p_contract text)
RETURNS TABLE(watchlist_id uuid,tenant_id uuid,rooftop_id text,dealer_id text,provider_dealer_id text,member_state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT w.id,w.tenant_id,w.rooftop_id,m.dealer_id,d.provider_dealer_id,m.state
 FROM public.autospy_watchlists w
 JOIN public.autospy_watchlist_members m ON m.watchlist_id=w.id
 JOIN public.autospy_directory d ON d.id=m.dealer_id
 JOIN public.autospy_entitlements e ON e.tenant_id=w.tenant_id AND e.rooftop_id=w.rooftop_id AND e.oem=w.oem
 WHERE w.status='active' AND m.state IN ('pending','active')
 AND d.provider='marketcheck' AND w.oem=ANY(d.franchises)
 AND d.provider_id_type='mc_rooftop_id' AND d.provider_id_verified_at IS NOT NULL AND d.provider_id_verified_at<=now()
 AND e.status='active' AND e.paid_through>now()
 AND (public.autospy_v2_competitor_capacity(w.tenant_id,w.rooftop_id,w.oem)->>'overLimit')::boolean IS FALSE
 AND EXISTS(SELECT 1 FROM public.autospy_release_controls c WHERE c.scope='global' AND c.enabled)
 AND NOT EXISTS(SELECT 1 FROM public.autospy_release_controls c WHERE c.scope='tenant:'||w.tenant_id::text AND NOT c.enabled)
 AND EXISTS(SELECT 1 FROM public.autospy_v2_license l WHERE l.provider='marketcheck' AND l.contract_ref=p_contract AND l.shared_cache_allowed AND l.valid_until>now());
$$;

-- 4. Daily claim, now skipping authorized own-inventory dealers and naming the
-- identifier type it hands to the collector.
CREATE OR REPLACE FUNCTION public.autospy_v2_claim_collection(p_watchlist uuid,p_contract text,p_claim uuid,p_run_day date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n integer; members jsonb; reused jsonb;
BEGIN
 IF p_watchlist IS NULL OR p_claim IS NULL OR p_run_day IS DISTINCT FROM (now() AT TIME ZONE 'UTC')::date THEN RAISE EXCEPTION 'invalid_collection_claim'; END IF;
 PERFORM 1 FROM public.autospy_v2_license l WHERE l.provider='marketcheck' AND l.contract_ref=p_contract AND l.shared_cache_allowed AND l.valid_until>now() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'storage_not_authorized'; END IF;
 PERFORM 1 FROM public.autospy_release_controls c WHERE c.scope='global' AND c.enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'release_disabled'; END IF;
 PERFORM 1 FROM public.autospy_watchlists w
 JOIN public.autospy_watchlist_members m ON m.watchlist_id=w.id
 JOIN public.autospy_directory d ON d.id=m.dealer_id
 JOIN public.autospy_entitlements e ON e.tenant_id=w.tenant_id AND e.rooftop_id=w.rooftop_id AND e.oem=w.oem
 WHERE w.id=p_watchlist ORDER BY m.dealer_id FOR SHARE OF w,m,d,e;
 SELECT count(*) INTO n FROM public.autospy_v2_collection_scope(p_contract) s WHERE s.watchlist_id=p_watchlist;
 IF n>10 THEN RAISE EXCEPTION 'collection_scope_limit'; END IF;
 SELECT coalesce(jsonb_agg(s.dealer_id ORDER BY s.dealer_id),'[]'::jsonb) INTO reused
 FROM public.autospy_v2_collection_scope(p_contract) s JOIN public.autospy_v2_own_inventory_source o ON o.dealer_id=s.dealer_id
 WHERE s.watchlist_id=p_watchlist AND o.revoked_at IS NULL AND o.valid_until>now();
 WITH scoped AS MATERIALIZED (
   SELECT s.dealer_id,s.provider_dealer_id,s.member_state,
    jsonb_build_object('watchlistRevision',w.collection_scope_revision,
     'memberRevision',m.collection_scope_revision,'providerDealerId',s.provider_dealer_id) AS scope_snapshot
   FROM public.autospy_v2_collection_scope(p_contract) s
   JOIN public.autospy_watchlists w ON w.id=s.watchlist_id
   JOIN public.autospy_watchlist_members m ON m.watchlist_id=w.id AND m.dealer_id=s.dealer_id
   WHERE s.watchlist_id=p_watchlist
   AND NOT EXISTS(SELECT 1 FROM public.autospy_v2_own_inventory_source o WHERE o.dealer_id=s.dealer_id AND o.revoked_at IS NULL AND o.valid_until>now())
 ), claimed AS (
   INSERT INTO public.autospy_v2_daily_claim(dealer_id,run_day,claim_id,watchlist_id,contract_ref,scope_snapshot)
   SELECT s.dealer_id,p_run_day,p_claim,p_watchlist,p_contract,s.scope_snapshot FROM scoped s
   WHERE NOT EXISTS(SELECT 1 FROM public.autospy_collection_runs r WHERE r.run_key='v2:'||s.dealer_id||':'||p_run_day::text)
   ORDER BY s.dealer_id
   ON CONFLICT(dealer_id,run_day) DO NOTHING
   RETURNING dealer_id
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('rooftopId',s.dealer_id,'providerDealerId',s.provider_dealer_id,'providerIdType','mc_rooftop_id','state',s.member_state) ORDER BY s.dealer_id),'[]'::jsonb)
 INTO members FROM claimed c JOIN scoped s ON s.dealer_id=c.dealer_id;
 RETURN jsonb_build_object('runDay',p_run_day,'selected',n,'members',members,'reused',reused);
END;
$$;

-- 5. Request ledger: one row per paid page, unique per UTC day, batch and page,
-- so concurrent schedulers cannot pay twice for the same request. States:
-- reserved -> dispatched -> settled | billing_uncertain, or reserved -> released.
CREATE TABLE IF NOT EXISTS public.autospy_v2_page_ledger (
 request_id uuid PRIMARY KEY REFERENCES public.autospy_v2_shared_request(request_id) ON DELETE RESTRICT,
 claim_id uuid NOT NULL,
 run_day date NOT NULL,
 batch_key text NOT NULL CHECK (batch_key ~ '^[A-Za-z0-9_-]+(,[A-Za-z0-9_-]+){0,9}$'),
 page_index integer NOT NULL CHECK (page_index BETWEEN 0 AND 19),
 contract_ref text NOT NULL,
 rate_microusd bigint NOT NULL CHECK (rate_microusd > 0 AND rate_microusd <= 1000000),
 state text NOT NULL CHECK (state IN ('reserved','dispatched','settled','billing_uncertain','released')),
 http_status integer CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599),
 num_found integer CHECK (num_found IS NULL OR num_found >= 0),
 rows_returned integer CHECK (rows_returned IS NULL OR rows_returned BETWEEN 0 AND 1500),
 reserved_at timestamptz NOT NULL DEFAULT now(),
 dispatched_at timestamptz,
 settled_at timestamptz,
 UNIQUE (run_day, batch_key, page_index)
);
ALTER TABLE public.autospy_v2_page_ledger ENABLE ROW LEVEL SECURITY;
-- Owner-only: the edge runtime (service_role) reaches it only through the functions below.
REVOKE ALL ON public.autospy_v2_page_ledger FROM PUBLIC, anon, authenticated, service_role;

-- The reservation prices the page from the database's own certified rate.
-- p_total is only an echo of the caller's configuration; any difference
-- (higher or lower) refuses, so a caller can never under-reserve.
CREATE OR REPLACE FUNCTION public.autospy_v2_reserve_syndication_page(
 p_watchlists uuid[], p_contract text, p_request uuid, p_total bigint, p_provider_ids text[], p_claim uuid, p_page integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE rate record; sponsors jsonb; covered integer; batch text; day date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
 IF p_watchlists IS NULL OR cardinality(p_watchlists) NOT BETWEEN 1 AND 20 OR p_request IS NULL OR p_claim IS NULL
    OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 19 OR p_provider_ids IS NULL OR cardinality(p_provider_ids) NOT BETWEEN 1 AND 10 THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM unnest(p_provider_ids) x WHERE x IS NULL OR x !~ '^[A-Za-z0-9_-]+$') OR
    (SELECT count(DISTINCT x) FROM unnest(p_provider_ids) x)<>cardinality(p_provider_ids) THEN RETURN false; END IF;
 SELECT * INTO rate FROM public.autospy_v2_certified_rate(p_contract);
 IF NOT FOUND OR p_total IS DISTINCT FROM rate.microusd OR cardinality(p_provider_ids) > rate.max_ids THEN RETURN false; END IF;
 IF NOT public.autospy_v2_terms_verified(p_contract) THEN RETURN false; END IF;
 PERFORM 1 FROM public.autospy_v2_license l WHERE l.provider='marketcheck' AND l.contract_ref=p_contract FOR SHARE;
 PERFORM 1 FROM public.autospy_release_controls c WHERE c.scope='global' AND c.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT string_agg(x, ',' ORDER BY x COLLATE "C") INTO batch FROM unnest(p_provider_ids) x;
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy_v2_page:'||day::text||':'||batch||':'||p_page::text, 0));
 IF EXISTS(SELECT 1 FROM public.autospy_v2_page_ledger g WHERE g.run_day=day AND g.batch_key=batch AND g.page_index=p_page) THEN RETURN false; END IF;
 -- A later page needs the previous page of the same batch answered in full.
 IF p_page > 0 AND NOT EXISTS(SELECT 1 FROM public.autospy_v2_page_ledger g WHERE g.run_day=day AND g.batch_key=batch
    AND g.page_index=p_page-1 AND g.claim_id=p_claim AND g.state='settled'
    AND g.num_found > (SELECT coalesce(sum(h.rows_returned),0) FROM public.autospy_v2_page_ledger h
                        WHERE h.run_day=day AND h.batch_key=batch AND h.page_index<p_page AND h.claim_id=p_claim AND h.state='settled')) THEN RETURN false; END IF;
 PERFORM 1 FROM public.autospy_watchlists w
 JOIN public.autospy_watchlist_members m ON m.watchlist_id=w.id
 JOIN public.autospy_directory d ON d.id=m.dealer_id
 JOIN public.autospy_entitlements e ON e.tenant_id=w.tenant_id AND e.rooftop_id=w.rooftop_id AND e.oem=w.oem
 WHERE d.provider='marketcheck' AND d.provider_dealer_id=ANY(p_provider_ids)
 ORDER BY w.id,m.dealer_id FOR SHARE OF w,m,d,e;
 -- Every requested rooftop must be in scope of a named watchlist AND hold
 -- this invocation's durable daily claim. Sponsors are every authorized
 -- watchlist owner of those rooftops, derived here, never from the caller.
 WITH selected AS MATERIALIZED (
   SELECT * FROM public.autospy_v2_collection_scope(p_contract) s WHERE s.provider_dealer_id=ANY(p_provider_ids)
 ), scoped_sponsors AS (SELECT DISTINCT tenant_id,rooftop_id FROM selected)
 SELECT (SELECT count(DISTINCT s.provider_dealer_id) FROM selected s
          WHERE s.watchlist_id=ANY(p_watchlists)
            AND EXISTS(SELECT 1 FROM public.autospy_v2_daily_claim c WHERE c.dealer_id=s.dealer_id AND c.run_day=day AND c.claim_id=p_claim AND c.contract_ref=p_contract)
            AND NOT EXISTS(SELECT 1 FROM public.autospy_v2_own_inventory_source o WHERE o.dealer_id=s.dealer_id AND o.revoked_at IS NULL AND o.valid_until>now())),
        (SELECT jsonb_agg(jsonb_build_object('tenantId',tenant_id,'rooftopId',rooftop_id) ORDER BY tenant_id,rooftop_id) FROM scoped_sponsors)
 INTO covered,sponsors;
 IF covered<>cardinality(p_provider_ids) OR sponsors IS NULL THEN RETURN false; END IF;
 IF NOT public.autospy_v2_reserve_shared(p_request,'inventory_page',rate.microusd,sponsors) THEN RETURN false; END IF;
 INSERT INTO public.autospy_v2_page_ledger(request_id,claim_id,run_day,batch_key,page_index,contract_ref,rate_microusd,state)
 VALUES(p_request,p_claim,day,batch,p_page,p_contract,rate.microusd,'reserved');
 RETURN true;
END;
$$;

-- The legacy single-watchlist reservation keeps its signature but now prices
-- from the certified rate too; a caller-supplied total that differs refuses.
CREATE OR REPLACE FUNCTION public.autospy_v2_reserve_inventory_page(p_watchlist uuid,p_contract text,p_request uuid,p_total bigint,p_provider_ids text[])
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE sponsors jsonb; covered integer; rate bigint;
BEGIN
 IF p_watchlist IS NULL OR p_request IS NULL OR p_total IS NULL OR p_total<=0 OR p_provider_ids IS NULL OR cardinality(p_provider_ids) NOT BETWEEN 1 AND 10 THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM unnest(p_provider_ids) x WHERE x IS NULL OR x !~ '^[A-Za-z0-9_-]+$') OR
 (SELECT count(DISTINCT x) FROM unnest(p_provider_ids) x)<>cardinality(p_provider_ids) THEN RETURN false; END IF;
 SELECT r.microusd INTO rate FROM public.autospy_v2_certified_rate(p_contract) r;
 IF rate IS NULL OR p_total IS DISTINCT FROM rate OR NOT public.autospy_v2_terms_verified(p_contract) THEN RETURN false; END IF;
 PERFORM 1 FROM public.autospy_v2_license l WHERE l.provider='marketcheck' AND l.contract_ref=p_contract AND l.shared_cache_allowed AND l.valid_until>now() FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM public.autospy_release_controls c WHERE c.scope='global' AND c.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM public.autospy_watchlists w
 JOIN public.autospy_watchlist_members m ON m.watchlist_id=w.id
 JOIN public.autospy_directory d ON d.id=m.dealer_id
 JOIN public.autospy_entitlements e ON e.tenant_id=w.tenant_id AND e.rooftop_id=w.rooftop_id AND e.oem=w.oem
 WHERE d.provider='marketcheck' AND d.provider_dealer_id=ANY(p_provider_ids)
 ORDER BY w.id,m.dealer_id FOR SHARE OF w,m,d,e;
 WITH selected AS MATERIALIZED (
   SELECT * FROM public.autospy_v2_collection_scope(p_contract) s WHERE s.provider_dealer_id=ANY(p_provider_ids)
 ), scoped_sponsors AS (SELECT DISTINCT tenant_id,rooftop_id FROM selected)
 SELECT (SELECT count(DISTINCT provider_dealer_id) FROM selected WHERE watchlist_id=p_watchlist),
        (SELECT jsonb_agg(jsonb_build_object('tenantId',tenant_id,'rooftopId',rooftop_id) ORDER BY tenant_id,rooftop_id) FROM scoped_sponsors)
 INTO covered,sponsors;
 IF covered<>cardinality(p_provider_ids) OR sponsors IS NULL THEN RETURN false; END IF;
 RETURN public.autospy_v2_reserve_shared(p_request,'inventory_page',rate,sponsors);
END;
$$;

-- Durable pre-transport mark. Refuses unless the reservation is current.
CREATE OR REPLACE FUNCTION public.autospy_v2_page_dispatched(p_request uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE g public.autospy_v2_page_ledger%ROWTYPE;
BEGIN
 SELECT * INTO g FROM public.autospy_v2_page_ledger WHERE request_id=p_request FOR UPDATE;
 IF NOT FOUND OR g.state<>'reserved' OR g.run_day<>(now() AT TIME ZONE 'UTC')::date OR g.reserved_at < now()-interval '10 minutes'
    OR NOT EXISTS(SELECT 1 FROM public.autospy_v2_certified_rate(g.contract_ref) r WHERE r.microusd=g.rate_microusd)
    OR NOT public.autospy_v2_terms_verified(g.contract_ref)
    OR NOT EXISTS(SELECT 1 FROM public.autospy_release_controls c WHERE c.scope='global' AND c.enabled) THEN RETURN false; END IF;
 UPDATE public.autospy_v2_page_ledger SET state='dispatched',dispatched_at=now() WHERE request_id=p_request;
 RETURN true;
END;
$$;

-- Truthful settlement. Only a 2xx answer with a readable total and page is
-- settled. 429, 422, 5xx, timeouts and unreadable answers stay
-- billing_uncertain until the provider invoice decides them. Reservations
-- stay charged either way.
CREATE OR REPLACE FUNCTION public.autospy_v2_page_settle(p_request uuid,p_http_status integer,p_num_found integer,p_rows integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s text;
BEGIN
 s := CASE WHEN p_http_status BETWEEN 200 AND 299 AND p_num_found >= 0 AND p_rows BETWEEN 0 AND 1500 THEN 'settled' ELSE 'billing_uncertain' END;
 UPDATE public.autospy_v2_page_ledger SET state=s,settled_at=now(),
   http_status=CASE WHEN p_http_status BETWEEN 100 AND 599 THEN p_http_status END,
   num_found=CASE WHEN p_num_found>=0 THEN p_num_found END,
   rows_returned=CASE WHEN p_rows BETWEEN 0 AND 1500 THEN p_rows END
 WHERE request_id=p_request AND state='dispatched';
 IF NOT FOUND THEN RETURN 'not_dispatched'; END IF;
 RETURN s;
END;
$$;

-- A reservation never dispatched within ten minutes was provably not sent:
-- release it and return its allocation to every sponsoring budget.
CREATE OR REPLACE FUNCTION public.autospy_v2_release_stale_pages()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n integer := 0; g record;
BEGIN
 FOR g IN SELECT request_id FROM public.autospy_v2_page_ledger WHERE state='reserved' AND reserved_at < now()-interval '10 minutes' ORDER BY request_id FOR UPDATE LOOP
   UPDATE public.autospy_v2_budget b SET reserved_microusd=greatest(0,b.reserved_microusd-a.reserved_microusd)
   FROM public.autospy_v2_shared_allocation a
   WHERE a.request_id=g.request_id AND b.tenant_id=a.tenant_id AND b.rooftop_id=a.rooftop_id AND b.month_start=a.month_start;
   UPDATE public.autospy_v2_page_ledger SET state='released',settled_at=now() WHERE request_id=g.request_id;
   n := n + 1;
 END LOOP;
 RETURN n;
END;
$$;

-- Separate accounting per state, in requests and micro-USD.
CREATE OR REPLACE FUNCTION public.autospy_v2_ledger_summary(p_contract text,p_month date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('contractRef',p_contract,'month',p_month,'states',coalesce(jsonb_object_agg(s.state,jsonb_build_object('requests',s.n,'microusd',s.usd)),'{}'::jsonb))
 FROM (SELECT g.state,count(*) n,sum(g.rate_microusd) usd FROM public.autospy_v2_page_ledger g
       WHERE g.contract_ref=p_contract AND date_trunc('month',g.run_day)::date=p_month GROUP BY g.state) s;
$$;

-- 6. Provider invoices, entered by the owner from the actual MarketCheck bill,
-- and their reconciliation against the internal ledger.
CREATE TABLE IF NOT EXISTS public.autospy_v2_provider_invoice (
 invoice_ref text PRIMARY KEY CHECK (length(trim(invoice_ref)) > 0),
 contract_ref text NOT NULL,
 period_month date NOT NULL CHECK (extract(day FROM period_month) = 1),
 product text NOT NULL CHECK (product = 'dealer_inventory_syndication'),
 billed_requests integer NOT NULL CHECK (billed_requests >= 0),
 billed_microusd bigint NOT NULL CHECK (billed_microusd >= 0),
 evidence_ref text NOT NULL CHECK (length(trim(evidence_ref)) > 0),
 entered_by text NOT NULL CHECK (length(trim(entered_by)) > 0),
 entered_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.autospy_v2_provider_invoice ENABLE ROW LEVEL SECURITY;
-- Owner-only: the edge runtime (service_role) reaches it only through the functions below.
REVOKE ALL ON public.autospy_v2_provider_invoice FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.autospy_v2_reconcile_invoice(p_invoice_ref text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.autospy_v2_provider_invoice%ROWTYPE; settled bigint; uncertain bigint; open_reserved bigint; ledger_usd bigint; lo bigint; hi bigint; status text;
BEGIN
 SELECT * INTO i FROM public.autospy_v2_provider_invoice WHERE invoice_ref=p_invoice_ref;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','invoice_not_found'); END IF;
 SELECT count(*) FILTER (WHERE state='settled'), count(*) FILTER (WHERE state IN ('billing_uncertain','dispatched')),
        count(*) FILTER (WHERE state='reserved'), coalesce(sum(rate_microusd) FILTER (WHERE state IN ('settled','billing_uncertain','dispatched')),0),
        min(rate_microusd) FILTER (WHERE state IN ('settled','billing_uncertain','dispatched')),
        max(rate_microusd) FILTER (WHERE state IN ('settled','billing_uncertain','dispatched'))
 INTO settled,uncertain,open_reserved,ledger_usd,lo,hi
 FROM public.autospy_v2_page_ledger WHERE contract_ref=i.contract_ref AND date_trunc('month',run_day)::date=i.period_month;
 -- Settled requests were certainly made; uncertain ones may or may not be billed.
 status := CASE WHEN open_reserved>0 THEN 'ledger_open'
   WHEN i.billed_requests>settled+uncertain THEN 'over_billed'
   WHEN i.billed_requests<settled THEN 'under_billed'
   WHEN i.billed_requests>0 AND lo IS DISTINCT FROM hi THEN 'mixed_rates_review'
   WHEN i.billed_requests>0 AND i.billed_microusd<>i.billed_requests*hi THEN 'rate_variance'
   WHEN i.billed_requests=0 AND i.billed_microusd<>0 THEN 'rate_variance'
   ELSE 'matched' END;
 RETURN jsonb_build_object('status',status,'invoiceRef',i.invoice_ref,'billedRequests',i.billed_requests,'billedMicrousd',i.billed_microusd,
   'settledRequests',settled,'billingUncertainRequests',uncertain,'openReservations',open_reserved,'ledgerMaximumMicrousd',ledger_usd,
   'certifiedRateMicrousd',hi);
END;
$$;

REVOKE ALL ON FUNCTION public.autospy_v2_certified_rate(text), public.autospy_v2_terms_verified(text),
 public.autospy_v2_collection_scope(text), public.autospy_v2_claim_collection(uuid,text,uuid,date),
 public.autospy_v2_reserve_syndication_page(uuid[],text,uuid,bigint,text[],uuid,integer),
 public.autospy_v2_reserve_inventory_page(uuid,text,uuid,bigint,text[]),
 public.autospy_v2_page_dispatched(uuid), public.autospy_v2_page_settle(uuid,integer,integer,integer),
 public.autospy_v2_release_stale_pages(), public.autospy_v2_ledger_summary(text,date),
 public.autospy_v2_reconcile_invoice(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_v2_certified_rate(text), public.autospy_v2_terms_verified(text),
 public.autospy_v2_collection_scope(text), public.autospy_v2_claim_collection(uuid,text,uuid,date),
 public.autospy_v2_reserve_syndication_page(uuid[],text,uuid,bigint,text[],uuid,integer),
 public.autospy_v2_reserve_inventory_page(uuid,text,uuid,bigint,text[]),
 public.autospy_v2_page_dispatched(uuid), public.autospy_v2_page_settle(uuid,integer,integer,integer),
 public.autospy_v2_release_stale_pages(), public.autospy_v2_ledger_summary(text,date),
 public.autospy_v2_reconcile_invoice(text) TO service_role;
