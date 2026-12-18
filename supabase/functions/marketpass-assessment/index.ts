import { applyPriceProof, resolvePriceMismatchPolicy } from "../_shared/priceProof.ts";
import { loadStoredVehicleEvidence } from "../_shared/marketpassEvidence.ts";
import { packetVisible } from "../_shared/factorySticker/lib/packetModules.ts";
import { marketPassRevision } from "../_shared/factorySticker/lib/marketPass/revision.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { decideMarketPassResponse, type MarketPassCaller } from "../_shared/factorySticker/lib/intelligence/marketPass/handler.ts";
import type { MarketPassRow } from "../_shared/factorySticker/lib/intelligence/marketPass/rowEvidence.ts";
import { decidePageViewResponse, pickWindowSticker, resolvePageRequestTarget, type PublishedDocumentRow } from "../_shared/factorySticker/lib/marketPass/pageViewHandler.ts";

// ──────────────────────────────────────────────────────────────
// marketpass-assessment  ·  MarketPass V2 (PROPOSED rules, NOT deployed)
//
//   GET /functions/v1/marketpass-assessment?slug=<slug>[&tenant_id=<uuid>][&audience=dealer]
//   GET /functions/v1/marketpass-assessment?slug=<slug>&view=page&tenant_id=<uuid>   (x-lookup-secret required)
//   GET /functions/v1/marketpass-assessment?vin=<VIN>&view=page&tenant_id=<uuid>     (same; the tenant's live listing for that VIN)
//   GET /functions/v1/marketpass-assessment?vin=<VIN>&view=revision&tenant_id=<uuid> (same auth; { ok, revision } or 404)
//
// view=revision is the cache check AutoFilm runs before serving a stored page:
// the same digest view=page returns as `revision`, from stored rows only.
//
// view=page returns { ok, page, marketpass }: everything the customer Passport
// renders, built server-side by the same functions the page calls
// (src/lib/marketPass/pageView.ts), plus the public MarketPass contract while
// the tenant's marketpass_v2 flag is on (null otherwise). It is public-only;
// audience=dealer with view=page is refused. The row it renders is the one
// public-listing-view ships to the Passport, read internally so the read is
// not counted as a shopper view and cannot notify the dealer.
//
// tenant_id is a binding check, not a credential: AutoFilm passes the tenant
// its rooftop is mapped to, and a listing of another tenant is not found.
//
// Reads only what is already stored on the listing and the dealer profile.
// It calls no provider: no MarketCheck, NeoVIN or Black Book request can
// start here, so serving it costs nothing against the provider budget.
//
// Every rule about who sees what lives in decideMarketPassResponse, a pure
// function tested in vitest. This file only gathers its three inputs: the
// row, the dealer settings (for the marketpass_v2 flag) and the caller's
// verified tenant memberships. A caller's own claim about its tenant is never
// read; membership comes from tenant_members under the service role.
// ──────────────────────────────────────────────────────────────

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-lookup-secret, x-autofilm-key",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

const timingSafeEqual = (a: string, b: string): boolean => {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "GET") return json(405, { error: "method_not_allowed" });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { error: "supabase_not_configured" });

  const url = new URL(req.url);
  const target = resolvePageRequestTarget(url.searchParams);
  if (!target.ok) return json(400, { error: target.error });
  const audience = url.searchParams.get("audience") === "dealer" ? "dealer" : "public";
  const viewRevision = url.searchParams.get("view") === "revision";
  const viewPage = url.searchParams.get("view") === "page" || viewRevision;
  if (viewPage && audience === "dealer") return json(400, { error: "view_page_is_public" });
  // view=page reads the row unthrottled (below), so only AutoFilm's server may
  // ask for it: the same shared secret autofilm-feed takes, and a tenant binding.
  if (viewPage) {
    const secret = Deno.env.get("AUTOLABELS_LOOKUP_SECRET") ?? "";
    const key = req.headers.get("x-lookup-secret") ?? req.headers.get("x-autofilm-key") ?? "";
    if (!secret || !timingSafeEqual(key, secret)) return json(401, { error: "unauthorized" });
    if (!url.searchParams.get("tenant_id")) return json(400, { error: "tenant_id_required" });
  }
  const expectedTenantId = (url.searchParams.get("tenant_id") ?? "").trim() || null;
  if (expectedTenantId && !/^[0-9a-f-]{36}$/i.test(expectedTenantId)) return json(400, { error: "tenant_id_invalid" });

  try {
    const admin = createClient(supabaseUrl, serviceKey);

    let slug = target.slug ?? "";
    if (target.vin) {
      const { data: hit, error: hitErr } = await admin.from("vehicle_listings").select("slug")
        .eq("tenant_id", expectedTenantId as string).eq("vin", target.vin).is("archived_at", null).maybeSingle();
      if (hitErr) return json(500, { error: "lookup_failed" });
      slug = String((hit as { slug?: string } | null)?.slug ?? "");
      if (!slug) return json(404, { error: "not_found", vin: target.vin });
    }

    // The public row comes from public-listing-view; it starts now, while this
    // function reads the listing, so the two run side by side.
    const publicView = viewPage
      ? fetch(`${supabaseUrl}/functions/v1/public-listing-view`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${serviceKey}`, apikey: serviceKey },
          body: JSON.stringify({ slug, internal: true, expectedTenantId, marketPassPage: viewRevision ? "revision" : true }),
        }).then(async (r) => ({ status: r.status, ok: r.ok, body: await r.json().catch(() => null) }), () => ({ status: 0, ok: false, body: null }))
      : null;

    const { data, error } = await admin.rpc("get_vehicle_listing_by_slug", { _slug: slug });
    if (error) return json(500, { error: "lookup_failed" });
    const row = ((Array.isArray(data) ? data[0] : data) ?? null) as MarketPassRow | null;

    let settings: unknown = {};
    if (row?.tenant_id) {
      const { data: prof } = await admin.from("dealer_profiles").select("settings").eq("tenant_id", row.tenant_id).maybeSingle();
      settings = prof?.settings ?? {};
    }

    const caller: MarketPassCaller = { userId: null, memberTenantIds: [] };
    const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    if (bearer && bearer !== anonKey && bearer !== serviceKey) {
      const { data: who } = await admin.auth.getUser(bearer).catch(() => ({ data: null }));
      const userId = who?.user?.id ?? null;
      if (userId) {
        caller.userId = userId;
        if (row?.tenant_id) {
          const { data: member } = await admin.from("tenant_members")
            .select("tenant_id").eq("user_id", userId).eq("tenant_id", row.tenant_id).maybeSingle();
          if (member?.tenant_id) caller.memberTenantIds = [member.tenant_id as string];
        }
      }
    }

    if (viewPage) {
      if (!row || !row.vin || (expectedTenantId && row.tenant_id !== expectedTenantId)) return json(404, { error: "not_found" });

      // The page's cache key, from the same stored reads on both views.
      const revisionOf = async (docRows: unknown[], sources: string): Promise<string> => {
        const ev = await loadStoredVehicleEvidence(admin, String(row.tenant_id), String(row.vin));
        const storeKey = String((row as unknown as { store_id?: string }).store_id || row.tenant_id);
        const { data: estCfg } = await admin.from("passport_payment_estimator_settings").select("enabled, version, config")
          .eq("tenant_id", row.tenant_id).eq("store_id", storeKey).maybeSingle();
        return marketPassRevision({
          row: row as unknown as Record<string, unknown>, settings, inspection: ev.markers.inspection, recon: ev.markers.recon,
          documents: docRows, extra: { ...ev.markers, estimator: estCfg ?? null, sources }, nowMs: Date.now(),
        });
      };
      const listDocs = async () => {
        const slugKey = String(row.slug ?? slug);
        let res = await admin.rpc("get_published_documents_public", { p_slug: slugKey });
        if (res.error) res = await admin.rpc("get_published_documents_public", { _slug: slugKey });
        return (Array.isArray(res.data) ? res.data : []) as PublishedDocumentRow[];
      };
      if (viewRevision) {
        const [viewRes, docs] = await Promise.all([publicView!, listDocs()]);
        if (viewRes.status === 404) return json(404, { error: "not_found" });
        const sources = viewRes.body?.marketPassSourcesRevision;
        if (!viewRes.ok || typeof sources !== "string") return json(502, { error: "marketpass_revision_unavailable" });
        return json(200, { ok: true, revision: await revisionOf(docs, sources) });
      }

      const listingSlug = String(row.slug ?? slug);
      let docs: PublishedDocumentRow[] = [];
      let hasPdf = false;
      let hasThumbnail = false;
      const docsRead = (async () => {
        docs = await listDocs();
        if (docs.some((r) => r.document_type === "factory_sticker")) {
          const asset = async (assetType: string): Promise<boolean> => {
            const { data: a } = await admin.rpc("get_published_document_asset", { _slug: listingSlug, _document_type: "factory_sticker", _asset_type: assetType });
            const r = (Array.isArray(a) ? a[0] : a) as { storage_bucket?: string; storage_path?: string } | undefined;
            return !!(r?.storage_bucket && r?.storage_path);
          };
          [hasPdf, hasThumbnail] = await Promise.all([asset("pdf"), asset("thumbnail")]);
        }
      })().catch(() => { /* no sticker card rather than a broken one */ });

      const [viewRes] = await Promise.all([publicView!, docsRead]);
      if (viewRes.status === 404) return json(404, { error: "not_found" });
      if (!viewRes.ok) return json(502, { error: "public_view_unavailable" });
      const publicRow = (viewRes.body as { listing?: Record<string, unknown> } | null)?.listing ?? null;
      if (!publicRow) return json(502, { error: "public_view_unavailable" });
      const windowSticker = packetVisible(publicRow, "oemSticker")
        ? pickWindowSticker(docs, { functionsBase: `${supabaseUrl}/functions/v1`, slug: listingSlug, hasPdf, hasThumbnail }) : null;

      const page = decidePageViewResponse({ row, publicRow, settings, caller, nowMs: Date.now(), expectedTenantId, windowSticker, publicAssessment: (viewRes.body as { marketpass?: unknown }).marketpass ?? null });
      if (page.status !== 200) return json(page.status, page.body);
      const body = page.body as { page: { similarVehicles: unknown; marketComparison: unknown }; marketpass: unknown };
      const sharedPage = viewRes.body?.marketPassPage;
      const sources = viewRes.body?.marketPassSourcesRevision;
      if (typeof sources === "string" && sharedPage?.vin === row.vin && sharedPage.slug === listingSlug) {
        body.page.similarVehicles = sharedPage.similarVehicles ?? null;
        body.page.marketComparison = sharedPage.marketComparison ?? null;
      } else {
        // During a mixed deployment the older producer cannot attest inventory
        // scope or selling-store history. Keep the rest of the report usable.
        body.page.similarVehicles = null;
        body.page.marketComparison = null;
      }
      const revision = typeof sources === "string" ? await revisionOf(docs, sources).catch(() => null) : null;
      return json(200, { ...body, revision });
    }

    if (row) {
      row.signed_inspection = null;
      row.recon_evidence = null;
      if (row.vin && row.tenant_id) {
        const ev = await loadStoredVehicleEvidence(admin, String(row.tenant_id), String(row.vin));
        row.signed_inspection = ev.signedInspection;
        row.recon_evidence = ev.recon;
      }
    }
    if (row) applyPriceProof(row as unknown as Record<string, unknown>, resolvePriceMismatchPolicy(settings, (row as unknown as { store_id?: unknown }).store_id));
    const decision = decideMarketPassResponse({ row, settings, caller, audience, nowMs: Date.now(), expectedTenantId });
    return json(decision.status, decision.body);
  } catch (_e) {
    return json(500, { error: "assessment_failed" });
  }
});
