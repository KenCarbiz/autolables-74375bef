import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import {
  shapeLotRow, identityIncomplete, detailVersion,
  type LotFeedFile, type DetailVersionSnapshot,
} from "../_shared/lotFeedRow.ts";
import {
  parseListParams, isExtendedList, storeBelongs, planList, buildStoresReport,
  shapeFeedRow, annotateListingRow, storeRef, unresolvedListings, listingOnlyListings,
  type FeedStore, type ListingMeta, type FeedMeta, type FeedInventoryRow, type StoreRef,
} from "../_shared/autofilmFeedStores.ts";
import { factAuthority } from "../_shared/factorySticker/lib/vehicleTruth/precedence.ts";
import { deriveHeroConfiguration, heroIdentityMaterial, HERO_CONFIG_SCHEMA } from "./heroConfig.ts";

// ──────────────────────────────────────────────────────────────
// autofilm-feed
//
// Read-only vehicle list endpoint for AutoFilm.io's nightly
// ingest. One call per page walks the dealer's entire live lot
// ordered by VIN, with a total count up front, so AutoFilm can
// back its pricing block and Window Sticker button with real
// AutoLabels data.
//
// Contract:
//   LIST   GET ?tenant_id=<uuid>[&cursor=<vin>][&limit=500][&updated_since=<iso>]
//          Every row carries detail_version — a content hash of the deep
//          record. Re-fetch a detail only when it moves.
//   DETAIL GET /vehicle/<17-char VIN>?tenant_id=<uuid>   (or ?vin=)
//          One vehicle plus its verified-fact ledger — the call that backs
//          generated talking points.
//          { vin, vehicle, facts[], fact_count, verified_fact_count,
//            facts_excluded_dealer_controlled, truth,
//            verified_hero_configuration }   (additive; see heroConfig.ts)
//          facts[] carries factory and history facts only. Dealer-controlled
//          facts (price, mileage, stock number) come from `vehicle`, which is
//          the live listing row.
//   LIST (multi-rooftop, additive; contract v1 2026-11-20)
//          + [&store_id=<dealer_stores uuid of tenant_id>][&include_feed=1]
//          Absent both, the response is exactly the legacy one. With either,
//          every row gains store {id, display_name, city, state},
//          availability_source "listing"|"feed" and feed_confirmed (true when
//          the VIN has a present store_inventory row in an enabled, active
//          store; always true for feed rows, false for listing-only cars that
//          must not be presented as confirmed in stock); include_feed also serves
//          feed-only rows (store_inventory present rows of stores with
//          inventory_feed_enabled) that have no sticker/passport/documents.
//          One VIN, one owner per tenant; losers are reported in
//          duplicates[] / duplicate_count and never served. A store_id that is
//          not a store of tenant_id is a 400.
//          Extended responses also carry unresolved_count / unresolved_vins
//          (listings with no resolvable store; capped), listing_only_count /
//          listing_only_vins (live listings in no present feed row of an
//          enabled, active store; capped at 50) and vanished_count
//          (rows that left between the metadata read and the fetch; total is
//          reduced by it so a walk sums to total).
//   STORES GET ?tenant_id=<uuid>&stores=1[&summary=1 -> {stores, unresolved_listings, unresolved_vins,
//          listing_only_count, listing_only_vins}]
//          GET ?tenant_id=<uuid>&stores=1
//          [{id, display_name, legal_name, city, state, is_primary,
//            inventory_feed_enabled, feed_last_seen_at, feed_count,
//            duplicate_vins}]  (a bare array; read-only)
//   Headers: x-lookup-secret: <AUTOLABELS_LOOKUP_SECRET>
//            (x-autofilm-key is accepted as an alias for the same value)
//
// Returns: {
//   total: number,           // live vehicles for the tenant
//   limit: number,
//   has_more: boolean,
//   next_cursor: string | null, // pass back as ?cursor= to continue
//   identity_incomplete: number, // rows with no discrete make (see below)
//   vehicles: [ the listing row projected through the explicit public-field
//     allowlist (_shared/publicListingProjection.ts; market_payload and
//     comparables withheld), plus discrete year/make/model, trim,
//     stock_number, body_style, msrp, market_value (a provider ESTIMATE,
//     with market_value_label and market_value_retrieved_at = our retrieval
//     time, not a provider observation time), savings, photos[],
//     passport_url, documents_url, window_sticker_url, window_sticker_kind ]
// }
//
// Identity (year/make/model) is derived and set explicitly on every row and
// counted in identity_incomplete: a hand-picked projection once shipped 140
// vehicles with no `make`. Dealer-only intelligence (market percentile,
// price-cut counts, fee internals, Black Book, internal scores) is not on the
// allowlist and does not leave.
//
// Security model:
//   - Shared-secret key, timing-safe compared. Read-only; the key
//     alone can enumerate one tenant's published inventory but
//     cannot write anything.
//   - tenant_id is required and scopes every query; a leaked key
//     cannot pivot across tenants beyond enumeration by guessable
//     UUID, so treat the key as the tenant-scoped credential.
//   - Only live rows (status published/active, not archived) are
//     returned — the lot AutoFilm should mirror.
// ──────────────────────────────────────────────────────────────

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-lookup-secret, x-autofilm-key",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const timingSafeEqual = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
};

const MAX_LIMIT = 1000;
const DEFAULT_LIMIT = 500;

// A dealer-controlled fact is one the listing row is the authority for, and
// the listing row is already in the same payload as `vehicle`. The ledger
// copy lags it: on 2026-09-09, 99 of 119 live VINs carried an advertised_price
// fact that no longer matched the listing, labelled VERIFIED. One payload with
// two prices and VERIFIED on the stale one is worse than one price, so the
// ledger copy is withheld and only the live row speaks for the dealer.
const isDealerControlledFact = (factKey: unknown) => factAuthority(String(factKey ?? "")) === "dealer";

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "GET") return json(405, { error: "method not allowed" });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const feedSecret = Deno.env.get("AUTOLABELS_LOOKUP_SECRET");
    if (!supabaseUrl || !serviceKey) return json(500, { error: "server misconfigured" });
    if (!feedSecret) return json(503, { error: "feed not enabled" });

    // x-autofilm-key is accepted as an alias for x-lookup-secret. Same value,
    // same credential — AutoFilm's config named the header after itself and a
    // 401 over which of two names carried the identical secret is a wasted
    // round trip, not a security boundary.
    const key = req.headers.get("x-lookup-secret")
      ?? req.headers.get("x-autofilm-key")
      ?? "";
    if (!timingSafeEqual(key, feedSecret)) return json(401, { error: "unauthorized" });

    const url = new URL(req.url);
    const tenantId = url.searchParams.get("tenant_id") ?? "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId)) {
      return json(400, { error: "tenant_id must be a uuid" });
    }
    const cursor = (url.searchParams.get("cursor") ?? "").toUpperCase();
    if (cursor && !/^[A-HJ-NPR-Z0-9]{17}$/.test(cursor)) {
      return json(400, { error: "cursor must be a 17-character VIN" });
    }
    // AutoFilm addresses this as {base}/vehicle/{vin}. Supabase routes on the
    // function name and hands the remaining path through, so the segment form
    // and ?vin= are the same call; both are accepted rather than making the
    // caller care which.
    const pathVin = (/\/vehicle\/([^/?#]+)/i.exec(url.pathname)?.[1] ?? "").toUpperCase();
    const detailVin = (pathVin || url.searchParams.get("vin") || "").toUpperCase();
    if (detailVin && !/^[A-HJ-NPR-Z0-9]{17}$/.test(detailVin)) {
      return json(400, { error: "vin must be a 17-character VIN" });
    }
    const updatedSinceRaw = url.searchParams.get("updated_since") ?? "";
    let updatedSince: string | null = null;
    if (updatedSinceRaw) {
      const t = Date.parse(updatedSinceRaw);
      if (Number.isNaN(t)) return json(400, { error: "updated_since must be ISO-8601" });
      updatedSince = new Date(t).toISOString();
    }
    const limitParam = Number(url.searchParams.get("limit") ?? DEFAULT_LIMIT);
    const limit = Number.isInteger(limitParam) && limitParam > 0
      ? Math.min(limitParam, MAX_LIMIT)
      : DEFAULT_LIMIT;

    const admin = createClient(supabaseUrl, serviceKey);

    // The rooftop's price mismatch policy, read once. A failed read keeps the
    // default (show, labelled unverified), which is today's behaviour.
    let dealerSettings: unknown = null;
    {
      const { data: prof, error: profErr } = await admin
        .from("dealer_profiles").select("settings").eq("tenant_id", tenantId).maybeSingle();
      if (!profErr) dealerSettings = prof?.settings ?? null;
    }

    const lp = parseListParams(url.searchParams);
    if (!lp.ok) return json(400, { error: lp.error });
    const listParams = lp.value;
    const wantsStores = listParams.stores && !detailVin;

    // Multi-rooftop helpers. Only touched by STORES and the extended list; the
    // legacy path below never calls them.
    const pageAll = async <T,>(build: () => any): Promise<{ rows: T[]; error: string | null }> => {
      const rows: T[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await build().range(from, from + 999);
        if (error) return { rows, error: error.message };
        const got = (data ?? []) as T[];
        rows.push(...got);
        if (got.length < 1000) break;
      }
      return { rows, error: null };
    };
    const loadStores = () => pageAll<FeedStore>(() =>
      admin.from("dealer_stores")
        .select("id, display_name, legal_name, city, state, status, is_primary_inventory_store, inventory_feed_enabled")
        .eq("tenant_id", tenantId).order("id", { ascending: true }));
    const loadFeedMeta = (stores: FeedStore[]) => {
      const ids = stores.filter((s) => s.inventory_feed_enabled).map((s) => s.id);
      if (!ids.length) return Promise.resolve({ rows: [] as FeedMeta[], error: null as string | null });
      return pageAll<FeedMeta>(() =>
        admin.from("store_inventory")
          .select("id, vin, store_id, last_seen_at, updated_at, presence")
          .in("store_id", ids).eq("presence", "present").order("id", { ascending: true }));
    };
    const loadListingMeta = () => pageAll<ListingMeta>(() =>
      admin.from("vehicle_listings")
        .select("id, vin, owning_store_id, store_id, updated_at")
        .eq("tenant_id", tenantId).is("archived_at", null)
        .in("status", ["published", "active"]).order("id", { ascending: true }));

    if (wantsStores) {
      const st = await loadStores();
      if (st.error) return json(500, { error: st.error });
      const fd = await loadFeedMeta(st.rows);
      if (fd.error) return json(500, { error: fd.error });
      const li = await loadListingMeta();
      if (li.error) return json(500, { error: li.error });
      const report = buildStoresReport({ stores: st.rows, feed: fd.rows, listings: li.rows });
      if (url.searchParams.get("summary") === "1") {
        const un = unresolvedListings(li.rows, fd.rows, st.rows);
        const lo = listingOnlyListings(li.rows, fd.rows, st.rows);
        return json(200, {
          stores: report, unresolved_listings: un.count, unresolved_vins: un.vins,
          listing_only_count: lo.count, listing_only_vins: lo.vins,
        });
      }
      return json(200, report);
    }

    let extStores: FeedStore[] = [];
    if (!detailVin && isExtendedList(listParams)) {
      const st = await loadStores();
      if (st.error) return json(500, { error: st.error });
      extStores = st.rows;
      if (listParams.storeId && !storeBelongs(listParams.storeId, extStores)) {
        return json(400, { error: "store_id does not belong to tenant_id" });
      }
    }

    // ── Detail: one vehicle, everything we hold ───────────────────────
    //
    // The list answers "what is on the lot". This answers "tell me everything
    // about the one the salesperson just picked", and it is the call that backs
    // generated talking points.
    //
    // The facts block is the point. vehicle_facts is a ledger of individually
    // sourced claims — each one carries where it came from, how confident we
    // are, whose authority it rests on, and whether it may appear in copy at
    // all. Generating a talking point from THAT rather than from a prose blob
    // is the difference between a claim that can be traced and a sentence a
    // salesperson has to defend on the lot.
    if (detailVin) {
      const { data: rowData, error: rowErr } = await admin
        .from("vehicle_listings")
        .select("*")
        .eq("tenant_id", tenantId)
        .eq("vin", detailVin)
        .is("archived_at", null)
        .maybeSingle();
      if (rowErr) return json(500, { error: rowErr.message });
      if (!rowData) return json(404, { error: "not_found", vin: detailVin });
      const row = rowData as Record<string, unknown>;

      const [fileRes, docRes, factRes, snapRes] = await Promise.all([
        admin.from("vehicle_files")
          .select("vin, year, make, model, trim, stock_number")
          .eq("tenant_id", tenantId).eq("vin", detailVin).maybeSingle(),
        admin.from("generated_documents")
          .select("id")
          .eq("tenant_id", tenantId).eq("vehicle_id", String(row.id))
          .eq("document_type", "factory_sticker").eq("document_status", "published")
          .limit(1),
        // usable_in_copy is the gate the ledger already carries; a fact flagged
        // off is one somebody decided must not be repeated, and no consumer
        // gets to reverse that.
        admin.from("vehicle_facts")
          .select("fact_key, fact_value, source_kind, confidence, authority, evidence, observed_at")
          .eq("tenant_id", tenantId).eq("vehicle_id", String(row.id))
          .eq("usable_in_copy", true),
        admin.from("vehicle_snapshots")
          .select("snapshot_version, content_checksum, has_unresolved_conflicts, created_at")
          .eq("tenant_id", tenantId).eq("vehicle_id", String(row.id))
          .order("snapshot_version", { ascending: false }).limit(1).maybeSingle(),
      ]);

      const vehicle = shapeLotRow(row, (fileRes.data as LotFeedFile | null) ?? null, {
        supabaseUrl,
        dealerSettings,
        hasFactorySticker: ((docRes.data as unknown[]) ?? []).length > 0,
      });

      // Confidence travels with every fact rather than being filtered here.
      // VERIFIED-only would drop engine, drivetrain, transmission and trim —
      // all HIGH from the provider — and a talking-point writer that cannot see
      // the engine is not much of one. Labelled, so the consumer decides what
      // it is willing to assert.
      const factRows = (factRes.data as Record<string, unknown>[]) ?? [];
      const facts = factRows
        .filter((f) => !isDealerControlledFact(f.fact_key))
        .map((f) => ({
          key: f.fact_key,
          value: (f.fact_value as { v?: unknown } | null)?.v ?? f.fact_value,
          source: f.source_kind,
          confidence: f.confidence,
          authority: f.authority,
          observed_at: f.observed_at,
        }));
      const facts_excluded_dealer_controlled = factRows.length - facts.length;

      const snap = snapRes.data as Record<string, unknown> | null;
      const file = (fileRes.data as Record<string, unknown> | null) ?? null;
      // Same value the list carried, computed from the same inputs, so a caller
      // can confirm what it just stored matches what it was told to expect.
      vehicle.detail_version = await detailVersion(row, snap as DetailVersionSnapshot | null, heroIdentityMaterial(row, file));

      // A failure here must never fail the detail call; the block then says unverified.
      let verified_hero_configuration: unknown;
      try {
        const ss = ((row.mc_attributes as any)?.build_sheet as any)?.source_snapshot;
        const neo = ss?.id
          ? await admin.from("neovin_snapshots").select("id, tenant_id, vin, payload, payload_hash")
            .eq("tenant_id", tenantId).eq("vin", detailVin).eq("id", String(ss.id)).maybeSingle()
          : { data: null, error: null };
        verified_hero_configuration = await deriveHeroConfiguration({
          tenantId, vin: detailVin, listing: row, file,
          snapshot: neo.error ? null : (neo.data as Record<string, unknown> | null),
          truth: snap, identityReadFailed: Boolean(fileRes.error || snapRes.error), detailVersion: String(vehicle.detail_version),
        });
      } catch {
        verified_hero_configuration = {
          schemaVersion: HERO_CONFIG_SCHEMA, vin: detailVin, configurationVerified: false,
          conflicts: [], evidence: { blockers: ["derivation_failed"] },
        };
      }
      return json(200, {
        vin: detailVin,
        detail_version: vehicle.detail_version,
        vehicle,
        facts,
        fact_count: facts.length,
        verified_fact_count: facts.filter((f) => f.confidence === "VERIFIED").length,
        facts_excluded_dealer_controlled,
        // A vehicle whose truth record still has an unresolved conflict is one
        // where two sources disagree. Stated, not hidden: a consumer generating
        // copy should know before it writes a sentence.
        truth: snap
          ? {
            snapshot_version: snap.snapshot_version,
            content_checksum: snap.content_checksum,
            has_unresolved_conflicts: snap.has_unresolved_conflicts === true,
            created_at: snap.created_at,
          }
          : null,
        verified_hero_configuration,
      });
    }

    // select("*") reads the full row; shapeLotRow then projects it through the
    // explicit allowlist (publicListingProjection.ts), so a column nobody
    // named is read here and dropped there. make/model/year are derived and
    // set explicitly because AutoFilm's screens filter on make IS NOT NULL.
    // updated_since narrows the count as well as the page. A total that counted
    // the whole lot while the rows carried only the changed ones would make the
    // caller's "rows must equal total" check fail every incremental pull.
    const scoped = (q: any) => (updatedSince ? q.gte("updated_at", updatedSince) : q);

    const base = () =>
      scoped(
        admin
          .from("vehicle_listings")
          .select("*")
          .eq("tenant_id", tenantId)
          .is("archived_at", null)
          .in("status", ["published", "active"]),
      );

    const shapePage = async (page: Record<string, unknown>[]) => {
      // vehicle_listings holds neither the discrete year/make/model nor the DMS
      // stock number as columns; vehicle_files holds both. marketcheck-sync
      // composes ymm from exactly these three and writes them here at the same
      // time, so they are read rather than parsed back out of the display string.
      const filesByVin = new Map<string, LotFeedFile>();
      const vins = page.map((r) => r.vin).filter(Boolean) as string[];
      if (vins.length) {
        const { data: files } = await admin
          .from("vehicle_files")
          .select("vin, year, make, model, trim, stock_number")
          .eq("tenant_id", tenantId)
          .in("vin", vins);
        for (const f of (files ?? []) as (LotFeedFile & { vin: string })[]) {
          if (f.vin) filesByVin.set(f.vin, f);
        }
      }

      // Which of these vehicles actually have a published factory sticker on
      // file. The oem_sticker_url column is empty on every row of this lot while
      // 102 of 140 have a filed, published PDF — reading the column alone
      // reported "no window sticker" for three quarters of the cars that have
      // one.
      const stickerVehicleIds = new Set<string>();
      const ids = page.map((r) => r.id).filter(Boolean) as string[];
      if (ids.length) {
        const { data: docs } = await admin
          .from("generated_documents")
          .select("vehicle_id")
          .eq("tenant_id", tenantId)
          .eq("document_type", "factory_sticker")
          .eq("document_status", "published")
          .in("vehicle_id", ids);
        for (const d of (docs ?? []) as { vehicle_id: string | null }[]) {
          if (d.vehicle_id) stickerVehicleIds.add(d.vehicle_id);
        }
      }

      // The truth snapshot feeds detail_version, so a change in the fact ledger
      // moves it even when the listing row itself did not change. One query for
      // the page, not one per row.
      const snapByVehicle = new Map<string, DetailVersionSnapshot>();
      if (ids.length) {
        const { data: snaps } = await admin
          .from("vehicle_snapshots")
          .select("vehicle_id, snapshot_version, content_checksum")
          .eq("tenant_id", tenantId)
          .in("vehicle_id", ids)
          .order("snapshot_version", { ascending: false });
        for (const sn of (snaps ?? []) as Record<string, unknown>[]) {
          const k = String(sn.vehicle_id);
          // Ordered newest-first, so the first one seen per vehicle is current.
          if (!snapByVehicle.has(k)) {
            snapByVehicle.set(k, {
              snapshot_version: sn.snapshot_version as number,
              content_checksum: sn.content_checksum as string,
            });
          }
        }
      }

      const vehicles = await Promise.all(page.map(async (r) => {
        const shaped = shapeLotRow(r, filesByVin.get(String(r.vin)) ?? null, {
          supabaseUrl,
          dealerSettings,
          hasFactorySticker: stickerVehicleIds.has(String(r.id)),
        });
        const f = filesByVin.get(String(r.vin)) ?? null;
        shaped.detail_version = await detailVersion(r, snapByVehicle.get(String(r.id)) ?? null, heroIdentityMaterial(r, f as Record<string, unknown> | null));
        return shaped;
      }));

      // A vehicle with no discrete make is filtered off the consumer's screens.
      // Counted here so that shows up as a number in the response rather than as
      // an empty page nobody can explain.
      const identity_incomplete = page.filter((r) =>
        identityIncomplete(r, filesByVin.get(String(r.vin)) ?? null)
      ).length;


      return { vehicles, identity_incomplete };
    };

    if (!detailVin && isExtendedList(listParams)) {
      const li = await loadListingMeta();
      if (li.error) return json(500, { error: li.error });
      const fd = await loadFeedMeta(extStores);
      if (fd.error) return json(500, { error: fd.error });
      const plan = planList({
        listings: li.rows, feed: fd.rows, stores: extStores, params: listParams, updatedSince,
      });
      const after = cursor ? plan.owned.filter((o) => o.vin > cursor) : plan.owned;
      const slice = after.slice(0, limit + 1);
      const extHasMore = slice.length > limit;
      const pageOwned = slice.slice(0, limit);
      const storeById = new Map<string, StoreRef>(extStores.map((s) => [s.id, storeRef(s)]));
      const refFor = (id: string | null) => (id ? storeById.get(id) ?? null : null);

      const listingIds = pageOwned.filter((o) => o.source === "listing").map((o) => o.listing!.id);
      const listingRows = new Map<string, Record<string, unknown>>();
      for (let i = 0; i < listingIds.length; i += 200) {
        const { data, error } = await admin.from("vehicle_listings").select("*")
          .eq("tenant_id", tenantId).in("id", listingIds.slice(i, i + 200));
        if (error) return json(500, { error: error.message });
        for (const r of (data ?? []) as Record<string, unknown>[]) listingRows.set(String(r.id), r);
      }
      const feedIds = pageOwned.filter((o) => o.source === "feed").map((o) => o.feed!.id);
      const feedRows = new Map<string, FeedInventoryRow>();
      for (let i = 0; i < feedIds.length; i += 200) {
        const { data, error } = await admin.from("store_inventory")
          .select("id, store_id, vin, stock_number, condition, certified, year, make, model, trim, body, drivetrain, engine, transmission, fuel, mileage, msrp, feed_price, feed_price_status, exterior_color, interior_color, photos, description, inventory_date, last_seen_at, updated_at")
          .in("id", feedIds.slice(i, i + 200));
        if (error) return json(500, { error: error.message });
        for (const r of (data ?? []) as FeedInventoryRow[]) feedRows.set(r.id, r);
      }

      const listingPage = pageOwned.filter((o) => o.source === "listing")
        .map((o) => listingRows.get(o.listing!.id)).filter(Boolean) as Record<string, unknown>[];
      const shaped = await shapePage(listingPage);
      const shapedById = new Map<string, Record<string, unknown>>();
      listingPage.forEach((r, i) => shapedById.set(String(r.id), shaped.vehicles[i]));

      let feedIdentityGaps = 0;
      const vehicles: Record<string, unknown>[] = [];
      let vanished = 0;
      for (const o of pageOwned) {
        if (o.source === "listing") {
          const v = shapedById.get(o.listing!.id);
          if (v) vehicles.push(annotateListingRow(v, refFor(o.store_id), o.feed_confirmed)); else vanished++;
        } else {
          const fr = feedRows.get(o.feed!.id);
          if (!fr) { vanished++; continue; }
          if (!fr.make) feedIdentityGaps++;
          vehicles.push(shapeFeedRow(fr, refFor(o.store_id)));
        }
      }
      return json(200, {
        total: plan.owned.length - vanished,
        limit,
        has_more: extHasMore,
        next_cursor: extHasMore ? pageOwned[pageOwned.length - 1]?.vin ?? null : null,
        identity_incomplete: shaped.identity_incomplete + feedIdentityGaps,
        vanished_count: vanished,
        unresolved_count: plan.unresolved.count,
        unresolved_vins: plan.unresolved.vins,
        listing_only_count: plan.listingOnly.count,
        listing_only_vins: plan.listingOnly.vins,
        duplicate_count: plan.duplicates.length,
        duplicates: plan.duplicates,
        vehicles,
      });
    }

    const { count, error: countErr } = await scoped(
      admin
        .from("vehicle_listings")
        .select("vin", { count: "exact", head: true })
        .eq("tenant_id", tenantId)
        .is("archived_at", null)
        .in("status", ["published", "active"]),
    );
    if (countErr) return json(500, { error: countErr.message });

    let pageQuery = base().order("vin", { ascending: true }).limit(limit + 1);
    if (cursor) pageQuery = pageQuery.gt("vin", cursor);
    const { data, error } = await pageQuery;
    if (error) return json(500, { error: error.message });

    const rows = (data ?? []) as Record<string, unknown>[];
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);

    const { vehicles, identity_incomplete } = await shapePage(page);

    return json(200, {
      total: count ?? 0,
      limit,
      // Both, so a caller can stop on whichever it already reads. next_cursor
      // is the one to page with; has_more only says whether another page
      // exists.
      has_more: hasMore,
      next_cursor: hasMore ? String(vehicles[vehicles.length - 1]?.vin ?? "") || null : null,
      identity_incomplete,
      vehicles,
    });
  } catch (e) {
    return json(500, { error: e instanceof Error ? e.message : String(e) });
  }
});
