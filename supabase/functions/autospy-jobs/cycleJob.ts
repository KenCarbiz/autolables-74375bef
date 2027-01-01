// AutoSpy daily cycle: preflight, one combined competitor syndication request
// per batch, stored VIN evidence reuse, market position, quality check and one
// published snapshot per rooftop and business date.
//
// Ships OFF. It runs only for a cron/service caller AND with
// AUTOSPY_CYCLE_ENABLED=true AND a rooftop listed in AUTOSPY_CYCLE_ROOFTOPS AND
// the production spend ledger ready (PR #279) AND the global release on AND no
// tenant stop AND the MarketCheck launch control active. Every paid request
// must hold a hosted ledger reservation and pass the account gate before
// fetch. The durable cycle store makes a retry resume, never pay twice.
import { json } from "../_shared/http.ts";
import { adminClient, isServiceOrCron } from "../_shared/supabase.ts";
import { admitProviderCall, recordProviderCall } from "../_shared/providerBudget.ts";
import { feedHeldListingIds, FEED_PRESENCE_COLUMNS, isOwnSubject, listingInRooftop, ownBuild, ownPrice, OWN_LISTING_COLUMNS, type FeedPresenceRow, type OwnListingRow } from "./lib/own.ts";
import type { AutospyTransport } from "./lib/provider.ts";
import { canonicalInventoryParams, cycleCollectionSelected, ledgerDispatch, ledgerReserve, ledgerSettle, productionLedgerReady } from "./rolloutLedger.ts";
import { decideAccess, type EntitlementRecord } from "./lib/access.ts";
import { buildCycleDeps, type CycleIO } from "./lib/rollout/cycleRuntime.ts";
import { dailySchedule, rpcCycleStore, runDailyCycle } from "./lib/rollout/orchestrator.ts";
import type { Watchlist } from "./lib/rollout/collection.ts";
import type { NormalizedObservation } from "./lib/rollout/types.ts";

const MC_BASE = "https://api.marketcheck.com";
const MC_KEY = Deno.env.get("MARKETCHECK_API_KEY_1") || Deno.env.get("MARKETCHECK_API_KEY") || "";
const env = (k: string) => Deno.env.get(k);
const SYNDICATION = "/v2/dealerships/inventory";
type Admin = ReturnType<typeof adminClient>;
type Row = Record<string, unknown>;

export function cycleRooftops(raw: string | undefined): string[] {
  return [...new Set((raw ?? "").split(",").map((s) => s.trim()).filter((s) => /^[0-9a-f-]{36}$/.test(s)))];
}

function ledgerTransport(admin: Admin, tenantId: string, rooftopId: string, runId: string, day: string, estimateMicrousd: number, licenseUntil: string): AutospyTransport {
  const rpc = async (name: string, args: Record<string, unknown>) => await admin.rpc(name, args);
  return {
    async get(path, params) {
      if (path !== SYNDICATION || !cycleCollectionSelected(env) || !productionLedgerReady(env, MC_KEY) ||
          day !== new Date().toISOString().slice(0,10) || !(Date.parse(licenseUntil) > Date.now())) return { status: 403, body: null };
      const canonical = canonicalInventoryParams(params);
      const url = `${MC_BASE}${path}?${new URLSearchParams(canonical).toString()}`;
      const ticket = await ledgerReserve(rpc, { day, params: canonical, tenantId, rooftopId, path, runId, estimateMicrousd });
      if (!ticket) return { status: 403, body: null };
      const gate = await admitProviderCall(admin, { url, caller: "autospy-collect", priority: 4, purpose: "autospy_competitor_inventory", autospyCompetitor: true, storeId: rooftopId, estimatedCostUsd: estimateMicrousd / 1000000 });
      if (!gate.admitted || gate.eventId == null || !gate.accountRequestId || !cycleCollectionSelected(env) ||
          day !== new Date().toISOString().slice(0,10) || !(Date.parse(licenseUntil) > Date.now()) || !(await ledgerDispatch(rpc, ticket))) {
        if (gate.admitted && gate.eventId != null) await recordProviderCall(admin, gate.eventId, null, null, "spend ledger closed before transport");
        await ledgerSettle(rpc, ticket, "never_sent");
        return { status: 403, body: null };
      }
      let res: Response;
      try { res = await fetch(`${url}&api_key=${encodeURIComponent(MC_KEY)}`, { signal: AbortSignal.timeout(30_000), redirect: "error" }); }
      catch (e) { await ledgerSettle(rpc, ticket, "no_answer"); throw e; }
      const text = await res.text();
      await recordProviderCall(admin, gate.eventId, res.status, text, null, res.headers);
      await ledgerSettle(rpc, ticket, res.ok ? "answered" : "no_answer");
      let body: unknown = null;
      try { body = JSON.parse(text); } catch { body = null; }
      return { status: res.status, body };
    },
  };
}

const dealerNames = new Map<string, string>();

async function loadWatchlist(admin: Admin, tenantId: string, rooftopId: string): Promise<Watchlist | null> {
  const { data: wl } = await admin.from("autospy_watchlists").select("id, oem, status, version, activated_at, activated_by")
    .eq("tenant_id", tenantId).eq("rooftop_id", rooftopId).eq("status", "active").maybeSingle();
  if (!wl?.activated_at || !wl.activated_by) return null;
  const { data: members } = await admin.from("autospy_watchlist_members").select("dealer_id, state").eq("watchlist_id", wl.id).eq("state", "active");
  const ids = (members ?? []).map((m) => String(m.dealer_id));
  const { data: dirs } = ids.length ? await admin.from("autospy_directory").select("id, name, provider, provider_dealer_id, refreshed_at").in("id", ids) : { data: [] as Row[] };
  for (const d of dirs ?? []) dealerNames.set(String(d.id), String(d.name));
  const { data: feed } = await admin.from("inventory_store_state").select("last_trusted_at, last_failure_at").eq("store_id", rooftopId).maybeSingle();
  const oem = String(wl.oem);
  const trusted = feed?.last_trusted_at ? Date.parse(String(feed.last_trusted_at)) : NaN;
  const failed = feed?.last_failure_at ? Date.parse(String(feed.last_failure_at)) : NaN;
  const feedHealthy = Number.isFinite(trusted) && Date.now() - trusted < 36 * 3_600_000 && !(failed > trusted);
  return {
    watchlistId: String(wl.id), revision: Number(wl.version ?? 1), tenantId,
    subscriber: { rooftopId, tenantId, oem, provider: "marketcheck", providerRooftopId: null, providerIdType: "unverified", idEvidenceRef: null, idVerifiedAt: null },
    competitors: (dirs ?? []).map((d) => ({
      rooftopId: String(d.id), tenantId, oem, provider: String(d.provider), providerRooftopId: d.provider_dealer_id ? String(d.provider_dealer_id) : null,
      providerIdType: "mc_rooftop_id" as const, idEvidenceRef: `autospy_directory:${d.id}`, idVerifiedAt: (d.refreshed_at as string) ?? String(wl.activated_at),
    })),
    entitlement: { competitorTier: "standard", expansionApprovedBy: null },
    approvedBy: String(wl.activated_by), effectiveFrom: String(wl.activated_at), effectiveUntil: null,
    ownInventory: { mode: "sftp", feedHealthy },
  };
}

async function ownVehicles(admin: Admin, tenantId: string, rooftopId: string, oem: string, at: string): Promise<NormalizedObservation[]> {
  const { data } = await admin.from("vehicle_listings").select(OWN_LISTING_COLUMNS).eq("tenant_id", tenantId).is("archived_at", null).limit(2000);
  const { data: feedRows, error } = await admin.from("store_inventory").select(FEED_PRESENCE_COLUMNS).eq("store_id", rooftopId).not("listing_id", "is", null).limit(5000);
  if (error) throw new Error("feed_presence_unavailable");
  const held = feedHeldListingIds((feedRows ?? []) as FeedPresenceRow[]);
  const rows = ((data ?? []) as OwnListingRow[]).filter((r) => listingInRooftop(r, rooftopId, tenantId) && isOwnSubject(r) && !held.has(r.id));
  return rows.flatMap((r) => {
    const b = ownBuild(r), p = ownPrice(r);
    if ((b.make ?? "").toUpperCase() !== oem.toUpperCase()) return [];
    return [{
      provider: "own_feed", providerListingId: r.id, rooftopId, providerRooftopId: rooftopId, vin: String(r.vin).toUpperCase(), condition: "new" as const, available: true, stock: null,
      modelYear: b.year, make: b.make, model: b.model, trim: b.trim, drivetrain: b.drivetrain, powertrain: b.powertrain, body: b.body, msrpCents: null,
      advertisedCents: p.basis === "verified" ? p.advertisedCents : null, mandatoryFeesOutsideCents: p.mandatoryChargesOutsideHeadlineCents,
      dealerAddOnsOutsideCents: null, conditionalIncentivesEmbeddedCents: p.conditionalDiscountsEmbeddedCents, destinationIncluded: null,
      observedAt: at, fetchedAt: at, sourceUrl: null, fieldSources: { identity: "dealer_feed", advertised: "dealer_feed" }, duplicateCount: 0, duplicateConflict: false,
    }];
  });
}

function cycleIO(admin: Admin, tenantId: string, rooftopId: string, at: string): CycleIO & { oem: () => string } {
  let oem = "";
  return {
    oem: () => oem,
    async watchlist() { const w = await loadWatchlist(admin, tenantId, rooftopId); oem = w?.subscriber.oem ?? ""; return w; },
    ownVehicles: () => ownVehicles(admin, tenantId, rooftopId, oem, at),
    async expectedListings() {
      const { data } = await admin.from("autospy_collection_runs").select("dealer_id, row_count, status").eq("status", "fresh").order("started_at", { ascending: false }).limit(200);
      const out: Record<string, number> = {};
      for (const r of data ?? []) if (out[String(r.dealer_id)] === undefined && Number.isSafeInteger(r.row_count)) out[String(r.dealer_id)] = Number(r.row_count);
      return out;
    },
    async storedEvidence(vins) {
      if (!vins.length) return { decodes: [], feed: [] };
      const [{ data: dec }, { data: feed }] = await Promise.all([
        admin.from("neovin_snapshots").select("vin, payload, fetched_at").eq("tenant_id", tenantId).eq("http_status", 200).in("vin", vins).order("fetched_at", { ascending: false }).limit(vins.length * 3),
        admin.from("store_inventory").select("vin, year, make, model, trim, drivetrain, body, engine, transmission, exterior_color, interior_color, msrp, last_seen_at").eq("store_id", rooftopId).in("vin", vins),
      ]);
      return {
        decodes: (dec ?? []).map((d) => ({ vin: String(d.vin), payload: d.payload as Record<string, unknown>, fetchedAt: String(d.fetched_at) })),
        feed: (feed ?? []).map((f) => ({ vin: String(f.vin), year: f.year as number | null, make: f.make as string | null, model: f.model as string | null, trim: f.trim as string | null, drivetrain: f.drivetrain as string | null, body: f.body as string | null, engine: f.engine as string | null, transmission: f.transmission as string | null, exteriorColor: f.exterior_color as string | null, interiorColor: f.interior_color as string | null, msrp: f.msrp == null ? null : Number(f.msrp), observedAt: String(f.last_seen_at ?? at) })),
      };
    },
    async publish() { /* the snapshot is written by the durable store before this step */ },
    dealerName: (id) => dealerNames.get(id) ?? "Selected dealer",
    async report(r) {
      // The full report is kept as the durable report step output; delivery is a separate approved step.
      await admin.from("autospy_rollout_alert").upsert({ alert_key: `report:${r.snapshotId}`, kind: "morning_report_ready", severity: r.facts.checked === 0 || r.facts.stale ? "warning" : "info", scope: `rooftop:${rooftopId}`, message: r.subject, last_at: new Date().toISOString() }, { onConflict: "alert_key" });
    },
  };
}

export async function runCycle(req: Request): Promise<Response> {
  if (!isServiceOrCron(req)) return json(401, { error: "unauthorized" });
  if (!cycleCollectionSelected(env)) return json(200, { skipped: "cycle_disabled_or_conflicting_architecture" });
  const rooftops = cycleRooftops(env("AUTOSPY_CYCLE_ROOFTOPS"));
  if (!rooftops.length) return json(200, { skipped: "no_rooftops_selected" });
  if (!MC_KEY) return json(200, { skipped: "provider_not_configured" });
  if (!productionLedgerReady(env, MC_KEY)) return json(200, { skipped: "spend_ledger_not_ready" });
  const admin = adminClient();
  const [{ data: controls }, { data: launch }, { data: rate }] = await Promise.all([
    admin.from("autospy_release_controls").select("scope, enabled"),
    admin.from("marketcheck_launch_control").select("state, emergency_stop").eq("id", 1).maybeSingle(),
    admin.from("autospy_rollout_rate").select("microusd_per_unit, basis, contract_ref, max_units_per_request").eq("endpoint", SYNDICATION).maybeSingle(),
  ]);
  if (!(controls ?? []).some((c) => c.scope === "global" && c.enabled === true)) return json(200, { skipped: "release_off" });
  if (!launch || launch.emergency_stop) return json(200, { skipped: "emergency_stop" });
  const { data: active } = await admin.rpc("marketcheck_launch_is_active_state", { p_state: launch.state });
  if (active !== true) return json(200, { skipped: "launch_inactive" });
  if (!rate || rate.basis !== "contract" || !Number.isSafeInteger(rate.microusd_per_unit) || Number(rate.microusd_per_unit) <= 0 || rate.max_units_per_request !== 1) return json(200, { skipped: "no_contract_rate" });
  // Existing approved provider evidence, not a guessed license. No customer
  // distribution or cross-tenant reuse is enabled by this read.
  const { data: license, error: licenseError } = await admin.from("autospy_v2_license")
    .select("contract_ref,shared_cache_allowed,valid_until,retention_seconds").eq("provider","marketcheck").maybeSingle();
  if (licenseError || !license || license.contract_ref !== rate.contract_ref || license.shared_cache_allowed !== true ||
      !(Date.parse(license.valid_until) > Date.now()) || !Number.isSafeInteger(license.retention_seconds) ||
      Number(license.retention_seconds) <= 0) return json(200, { skipped: "license_unavailable" });
  // A separate retained-evidence lifecycle must be certified before an
  // immutable snapshot store can be used with licensed data.
  if ((env("AUTOSPY_CYCLE_RETENTION_CERTIFIED") || "").trim().toLowerCase() !== "true") return json(200, { skipped: "retention_not_certified" });
  const store = rpcCycleStore(async (name, args) => await admin.rpc(name, args));
  const now = new Date();
  const results: Record<string, unknown> = {};
  for (const rooftopId of rooftops) {
    const { data: rt } = await admin.from("dealer_stores").select("tenant_id").eq("id", rooftopId).maybeSingle();
    const tenantId = rt?.tenant_id ? String(rt.tenant_id) : null;
    if (!tenantId) { results[rooftopId] = { skipped: "unknown_rooftop" }; continue; }
    if ((controls ?? []).some((c) => c.scope === `tenant:${tenantId}` && c.enabled === false)) { results[rooftopId] = { skipped: "tenant_stopped" }; continue; }
    const watchlist = await loadWatchlist(admin, tenantId, rooftopId);
    if (!watchlist) { results[rooftopId] = { skipped: "no_active_watchlist" }; continue; }
    const { data: ents, error: entitlementError } = await admin.from("autospy_entitlements").select("*")
      .eq("tenant_id",tenantId).eq("rooftop_id",rooftopId).eq("oem",watchlist.subscriber.oem);
    const records: EntitlementRecord[] | null = entitlementError ? null : (ents ?? []).map((e) => ({
      tenantId: e.tenant_id, rooftopId: e.rooftop_id, oem: e.oem, plan: e.plan, status: e.status,
      paidThrough: e.paid_through, cancelAtPeriodEnd: e.cancel_at_period_end, source: e.source,
    }));
    const access = decideAccess({ now, releaseEnabled: true, tenantId, rooftopId, tenantRooftopIds: [rooftopId], memberRole: "system", entitlements: records });
    if (access.kind !== "granted") { results[rooftopId] = { skipped: "entitlement_unavailable" }; continue; }
    const { data: capacity, error: capacityError } = await admin.rpc("autospy_v2_competitor_capacity", {
      p_tenant: tenantId, p_rooftop: rooftopId, p_oem: watchlist.subscriber.oem,
    });
    if (capacityError || !capacity || (capacity as { overLimit?: unknown }).overLimit !== false ||
        watchlist.competitors.length > 5) { results[rooftopId] = { skipped: "competitor_capacity_unavailable" }; continue; }
    const timezone = "America/New_York";
    const runDay = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    if (Date.parse(dailySchedule(runDay, timezone).preflightAt) > now.getTime()) { results[rooftopId] = { skipped: "before_preflight_time" }; continue; }
    const io = cycleIO(admin, tenantId, rooftopId, now.toISOString());
    const deps = buildCycleDeps({
      rooftopId, tenantId, runDay, timezone, asOf: now.toISOString(), environment: "production",
      contractRevision: String(rate.contract_ref), budgetRevision: runDay.slice(0, 7), pageMicrousd: Number(rate.microusd_per_unit), maxPagesPerRun: 2,
      licensing: { inventoryRetentionSeconds: Number(license.retention_seconds), factoryEvidenceRetention: "unknown", crossTenantReuse: "unknown", customerDisplay: "unknown" },
    }, io, ledgerTransport(admin, tenantId, rooftopId, `cycle:${rooftopId}:${runDay}`, now.toISOString().slice(0,10), Number(rate.microusd_per_unit), String(license.valid_until)), store, `edge:${crypto.randomUUID()}`, now.getTime());
    try {
      const watched = await loadWatchlist(admin, tenantId, rooftopId);
      const r = await runDailyCycle(deps, new Set([rooftopId, ...(watched?.competitors ?? []).map((c) => c.rooftopId)]));
      results[rooftopId] = { status: r.status, haltedAt: r.haltedAt, executed: r.executed, quality: r.snapshot?.quality ?? null, vins: r.snapshot?.vins.length ?? 0, pages: r.snapshot?.collection.pagesDispatched ?? null, evidence: deps.stats };
    } catch (e) {
      console.error("[autospy-cycle] failed", (e as Error).message);
      results[rooftopId] = { status: "error" };
    }
  }
  return json(200, { results });
}
