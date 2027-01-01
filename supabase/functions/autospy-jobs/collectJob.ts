// AutoSpy daily pass: collect selected competitors' new inventory, store
// observations and change events, recompute each subscriber's positions, write
// an immutable report version and queue staff delivery.
//
// Ships OFF. It runs only for a cron/service caller AND with
// AUTOSPY_COLLECTION_ENABLED=true AND the AutoSpy release switch on. Every
// MarketCheck call goes through admitProviderCall (call policy + budget)
// before any spend. Delivery rows are written as `held` unless
// AUTOSPY_DELIVERY_ENABLED=true; this function never sends anything itself.
import { json } from "../_shared/http.ts";
import { adminClient, isServiceOrCron } from "../_shared/supabase.ts";
import { admitProviderCall, recordProviderCall } from "../_shared/providerBudget.ts";
import { collectWatchlist, attachImpacts, type WatchMember } from "./lib/collect.ts";
import { decideAccess, type EntitlementRecord } from "./lib/access.ts";
import { computePosition, type CompetitorEvidence } from "./lib/position.ts";
import { buildMorningReport, localDateIn, type DealerRunStatus } from "./lib/report.ts";
import { DEFAULT_SETTINGS, type MonitoringSettings } from "./lib/settings.ts";
import { feedHeldListingIds, FEED_PRESENCE_COLUMNS, isOwnSubject, listingInRooftop, ownBuild, ownPrice, OWN_LISTING_COLUMNS, type FeedPresenceRow, type OwnListingRow } from "./lib/own.ts";
import type { AutospyTransport } from "./lib/provider.ts";
import { collectionArchitecture } from "./lib/scopedCollectionV2.ts";
import { canonicalInventoryParams, cycleRequested, ledgerDispatch, productionLedgerReady, ledgerReserve, ledgerSettle } from "./rolloutLedger.ts";
import { FIXTURE_PROVIDER, fixtureTransport } from "./lib/fixtureTransport.ts";
import type { Observation } from "./lib/diff.ts";
import type { PriceChange } from "./lib/contracts.ts";
import type { BuildIdentity } from "./lib/match.ts";

const MC_BASE = "https://api.marketcheck.com";
const MC_KEY = Deno.env.get("MARKETCHECK_API_KEY_1") || Deno.env.get("MARKETCHECK_API_KEY") || "";
const on = (k: string) => (Deno.env.get(k) || "").trim().toLowerCase() === "true";

function liveTransport(admin: ReturnType<typeof adminClient>, storeId: string | null, tenantId: string | null): AutospyTransport {
  const rpc = async (name: string, args: Record<string, unknown>) => await admin.rpc(name, args);
  const day = new Date().toISOString().slice(0, 10), runId = `v1:${day}`;
  return {
    async get(path, params) {
      if (!productionLedgerReady((k) => Deno.env.get(k), MC_KEY) || !storeId || !tenantId ||
          day !== new Date().toISOString().slice(0, 10)) return { status: 0, body: { refused: "spend_ledger" } };
      const canonical = canonicalInventoryParams(params);
      const url = `${MC_BASE}${path}?${new URLSearchParams(canonical).toString()}`;
      const ticket = await ledgerReserve(rpc, { day, params: canonical, tenantId, rooftopId: storeId, path, runId });
      if (!ticket) return { status: 0, body: { refused: "spend_ledger" } };
      const gate = await admitProviderCall(admin, { url, caller: "autospy-collect", priority: 4, purpose: "autospy_competitor_inventory", autospyCompetitor: true, storeId });
      if (!gate.admitted || gate.eventId == null || !gate.accountRequestId || day !== new Date().toISOString().slice(0, 10) || !await ledgerDispatch(rpc, ticket)) {
        if (gate.admitted && gate.eventId != null) await recordProviderCall(admin, gate.eventId, null, null, "spend ledger closed before transport");
        await ledgerSettle(rpc, ticket, "never_sent");
        return { status: 0, body: { refused: gate.admitted ? "spend_ledger" : gate.reason } };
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

// AUTOSPY_PROVIDER picks the competitor source: "fixture" (staging: scripted
// fixture dealers, no network, no spend) or "marketcheck" (paid calls, only
// after Ken confirms data rights, credentials and a call budget). Anything
// else, including unset, collects nothing.
const PROVIDER = (Deno.env.get("AUTOSPY_PROVIDER") || "").trim().toLowerCase();

export async function runCollect(req: Request): Promise<Response> {
  if (!isServiceOrCron(req)) return json(401, { error: "unauthorized" });
  if (cycleRequested(k => Deno.env.get(k))) return json(200, { skipped: "cycle_architecture_selected" });
  const architecture = collectionArchitecture(k => Deno.env.get(k));
  if (architecture !== "v1") {
    return json(200, { skipped: architecture === "v2" ? "v2_preferred" : architecture === "conflict" ? "collection_architecture_conflict" : "collection_disabled" });
  }
  if (PROVIDER !== "fixture" && PROVIDER !== "marketcheck") return json(200, { skipped: "provider_not_selected" });
  if (PROVIDER === "marketcheck" && !MC_KEY) return json(200, { skipped: "provider_not_configured" });
  if (PROVIDER === "marketcheck" && !productionLedgerReady((k) => Deno.env.get(k), MC_KEY)) return json(200, { skipped: "spend_ledger_not_ready" });
  const admin = adminClient();
  const { data: global } = await admin.from("autospy_release_controls").select("enabled").eq("scope", "global").maybeSingle();
  if (global?.enabled !== true) return json(200, { skipped: "release_off" });

  const now = new Date();
  const { data: lists } = await admin.from("autospy_watchlists").select("id, tenant_id, rooftop_id, oem, settings").eq("status", "active");
  const live: { id: string; tenant_id: string; rooftop_id: string; oem: string; settings: MonitoringSettings }[] = [];
  for (const wl of lists ?? []) {
    const { data: ents } = await admin.from("autospy_entitlements").select("*").eq("tenant_id", wl.tenant_id).eq("rooftop_id", wl.rooftop_id).eq("oem", wl.oem);
    const { data: ctl } = await admin.from("autospy_release_controls").select("enabled").eq("scope", `tenant:${wl.tenant_id}`).maybeSingle();
    const records: EntitlementRecord[] = (ents ?? []).map((e) => ({
      tenantId: e.tenant_id, rooftopId: e.rooftop_id, oem: e.oem, plan: e.plan, status: e.status, paidThrough: e.paid_through, cancelAtPeriodEnd: e.cancel_at_period_end, source: e.source,
    }));
    // Collection is re-gated on the paid entitlement at run time: a lapsed
    // dealer's watchlist is skipped, so nothing is collected for an unpaid tenant.
    const d = decideAccess({ now, releaseEnabled: ctl?.enabled !== false, tenantId: wl.tenant_id, rooftopId: wl.rooftop_id, tenantRooftopIds: [wl.rooftop_id], memberRole: "system", entitlements: records });
    if (d.kind !== "granted") continue;
    // The competitor allowance is enforced here too: an over-limit rooftop is
    // skipped whole rather than collected with a silently trimmed list.
    const { data: capacity, error: capacityError } = await admin.rpc("autospy_v2_competitor_capacity", { p_tenant: wl.tenant_id, p_rooftop: wl.rooftop_id, p_oem: wl.oem });
    if (capacityError || !capacity || (capacity as { overLimit?: unknown }).overLimit !== false) continue;
    live.push({ ...wl, settings: { ...DEFAULT_SETTINGS, ...(wl.settings as Partial<MonitoringSettings>) } });
  }
  if (live.length === 0) return json(200, { watchlists: 0 });

  const { data: memberRows } = await admin.from("autospy_watchlist_members").select("watchlist_id, dealer_id, state, autospy_directory(provider_dealer_id)")
    .in("watchlist_id", live.map((w) => w.id)).neq("state", "removed");
  const byDealer = new Map<string, WatchMember>();
  for (const m of memberRows ?? []) {
    const dealerId = String(m.dealer_id);
    const prev = byDealer.get(dealerId);
    const state = m.state as WatchMember["state"];
    // One collection per competitor per day, shared by every subscriber watching it.
    const merged: WatchMember["state"] = prev?.state === "active" || state === "active" ? "active" : prev?.state === "pending" || state === "pending" ? "pending" : "paused";
    byDealer.set(dealerId, { rooftopId: dealerId, providerDealerId: String((m.autospy_directory as { provider_dealer_id?: string } | null)?.provider_dealer_id ?? ""), state: merged });
  }

  const runs = await collectWatchlist([...byDealer.values()], {
    transport: PROVIDER === "fixture"
      ? fixtureTransport(async (providerDealerId) => {
        const dealerId = [...byDealer.values()].find((m) => m.providerDealerId === providerDealerId)?.rooftopId ?? "";
        const { count } = await admin.from("autospy_collection_runs").select("run_key", { count: "exact", head: true }).eq("dealer_id", dealerId).eq("provider", FIXTURE_PROVIDER);
        return count ?? 0;
      })
      // Provider quota is reserved against one entitled store; with more than
      // one live watchlist the shared run has no single sponsor and refuses.
      : liveTransport(admin, live.length === 1 ? live[0].rooftop_id : null, live.length === 1 ? live[0].tenant_id : null),
    provider: PROVIDER === "fixture" ? FIXTURE_PROVIDER : "marketcheck",
    admit: async () => true,
    previous: async (dealerId) => {
      const { data } = await admin.from("autospy_observations").select("id, provider, dealer_id, listing_instance_id, vin, observed_at, fetched_at, price")
        .eq("dealer_id", dealerId).order("observed_at", { ascending: false }).limit(3000);
      const map = new Map<string, Observation>();
      for (const o of data ?? []) if (!map.has(String(o.listing_instance_id))) map.set(String(o.listing_instance_id), {
        id: o.id, provider: o.provider, competitorRooftopId: o.dealer_id, listingInstanceId: o.listing_instance_id, vin: o.vin, observedAt: o.observed_at, fetchedAt: o.fetched_at, price: o.price,
      });
      return map;
    },
    now,
  });

  const runDate = now.toISOString().slice(0, 10);
  const buildByVin = new Map<string, BuildIdentity>();
  const evidence: CompetitorEvidence[] = [];
  const allEvents: PriceChange[] = [];
  for (const [dealerId, run] of Object.entries(runs)) {
    await admin.from("autospy_collection_runs").upsert({
      dealer_id: dealerId, provider: PROVIDER === "fixture" ? FIXTURE_PROVIDER : "marketcheck", run_key: PROVIDER === "fixture" ? `${dealerId}:${runDate}:${now.toISOString()}` : `${dealerId}:${runDate}`, completed_at: new Date().toISOString(),
      status: run.status, reason: run.reason, row_count: run.rows.length, skipped: null, pages: null,
    }, { onConflict: "run_key" });
    if (run.rows.length) {
      await admin.from("autospy_observations").upsert(run.rows.map((r) => ({
        id: r.observation.id, dealer_id: dealerId, provider: r.observation.provider, listing_instance_id: r.observation.listingInstanceId, vin: r.observation.vin,
        observed_at: r.observation.observedAt, fetched_at: r.observation.fetchedAt, price: r.observation.price, build: r.build, stock: r.stock,
        source_url: r.sourceUrl,
      })), { onConflict: "id", ignoreDuplicates: true });
    }
    for (const r of run.rows) {
      buildByVin.set(r.observation.vin, r.build);
      evidence.push({ evidenceId: r.observation.id, rooftopId: dealerId, listingInstanceId: r.observation.listingInstanceId, vin: r.observation.vin, build: r.build, price: r.observation.price, observedAt: r.observation.observedAt });
    }
    if (run.events.length) {
      await admin.from("autospy_change_events").upsert(run.events.map((e) => ({
        id: e.id, dealer_id: dealerId, listing_instance_id: e.competitorListingId, vin: e.vin, metric: e.metric, classification: e.classification,
        old_cents: e.oldCents, new_cents: e.newCents, window_from: e.observedWindow.from, window_to: e.observedWindow.to, basis_version: e.basisVersion,
        old_observation_id: e.oldObservationId, new_observation_id: e.newObservationId,
      })), { onConflict: "id", ignoreDuplicates: true });
      allEvents.push(...run.events);
    }
    if (run.status === "baseline_pending" || run.status === "fresh") {
      await admin.from("autospy_watchlist_members").update({ state: "active", baseline_at: new Date().toISOString() }).eq("dealer_id", dealerId).eq("state", "pending");
    }
  }

  const latestObs: Record<string, string | null> = {};
  for (const [dealerId, run] of Object.entries(runs)) {
    const t = run.rows.map((r) => r.observation.observedAt).filter((x): x is string => !!x).sort().pop();
    if (t) latestObs[dealerId] = t;
  }
  const missingLatest = Object.keys(runs).filter((d) => !latestObs[d]);
  if (missingLatest.length) {
    const { data: prev } = await admin.from("autospy_observations").select("dealer_id, observed_at").in("dealer_id", missingLatest).not("observed_at", "is", null).order("observed_at", { ascending: false }).limit(500);
    for (const o of prev ?? []) if (!latestObs[String(o.dealer_id)]) latestObs[String(o.dealer_id)] = String(o.observed_at);
  }
  const dealerReason = Object.fromEntries(Object.entries(runs).map(([d, r]) => [d, r.reason]));

  let reports = 0;
  for (const wl of live) {
    const members = (memberRows ?? []).filter((m) => m.watchlist_id === wl.id && m.state !== "removed");
    const selected = members.filter((m) => m.state !== "paused").map((m) => String(m.dealer_id));
    const status: Record<string, DealerRunStatus> = {};
    for (const m of members) status[String(m.dealer_id)] = m.state === "paused" ? "paused" : runs[String(m.dealer_id)]?.status ?? "failed";
    const fresh = selected.filter((d) => status[d] === "fresh");

    const { data: listings } = await admin.from("vehicle_listings").select(OWN_LISTING_COLUMNS).eq("tenant_id", wl.tenant_id).is("archived_at", null).limit(2000);
    const { data: feedRows, error: feedError } = await admin.from("store_inventory").select(FEED_PRESENCE_COLUMNS)
      .eq("store_id", wl.rooftop_id).not("listing_id", "is", null).limit(5000);
    // Without feed presence a retirement-review car would be ranked as stock.
    if (feedError) { console.warn(`autospy collect: feed presence unavailable for ${wl.rooftop_id}; positions not recomputed`); continue; }
    const held = feedHeldListingIds((feedRows ?? []) as FeedPresenceRow[]);
    const own = ((listings ?? []) as OwnListingRow[]).filter((r) => listingInRooftop(r, wl.rooftop_id, wl.tenant_id) && isOwnSubject(r) && !held.has(r.id) && (ownBuild(r).make ?? "").toUpperCase() === wl.oem);
    for (const r of own) {
      const position = computePosition({
        subject: { tenantId: wl.tenant_id, rooftopId: wl.rooftop_id, oem: wl.oem, listingInstanceId: r.id, vin: r.vin as string, build: ownBuild(r), price: ownPrice(r) },
        competitors: evidence, selectedDealerIds: selected, freshDealerIds: fresh, calculatedAt: now.toISOString(),
      });
      await admin.from("autospy_positions").upsert({ tenant_id: wl.tenant_id, rooftop_id: wl.rooftop_id, listing_id: r.id, oem: wl.oem, result_version: position.resultVersion, position, calculated_at: now.toISOString() });
    }
    const events = attachImpacts(allEvents.filter((e) => selected.includes(e.competitorRooftopId)), buildByVin, own.map((r) => ({ listingInstanceId: r.id, build: ownBuild(r) })));
    const report = buildMorningReport({ tenantId: wl.tenant_id, rooftopId: wl.rooftop_id, oem: wl.oem, generatedAt: now, settings: wl.settings, selectedDealerIds: selected, dealerStatus: status, events, latestObservationAt: latestObs, dealerReason });
    const { data: prior } = await admin.from("autospy_reports").select("version").eq("id", report.id).order("version", { ascending: false }).limit(1).maybeSingle();
    const version = (prior?.version ?? 0) + 1;
    const { error } = await admin.from("autospy_reports").insert({
      id: report.id, version, tenant_id: wl.tenant_id, rooftop_id: wl.rooftop_id, oem: wl.oem, local_date: localDateIn(now, wl.settings.timezone),
      coverage: report.coverage, report: { ...report, version: String(version) }, generated_at: now.toISOString(),
    });
    if (error) continue;
    reports++;
    if (report.allClear && wl.settings.noChanges === "send_nothing") continue;
    const rows = wl.settings.recipientUserIds.flatMap((u) => wl.settings.channels.map((channel) => ({
      tenant_id: wl.tenant_id, rooftop_id: wl.rooftop_id, report_id: report.id, report_version: version, recipient_user_id: u, channel,
      idempotency_key: `${report.id}:${version}:${u}:${channel}`, status: on("AUTOSPY_DELIVERY_ENABLED") ? "queued" : "held",
    })));
    if (rows.length) await admin.from("autospy_outbox").upsert(rows, { onConflict: "idempotency_key", ignoreDuplicates: true });
  }
  return json(200, { watchlists: live.length, dealers: byDealer.size, events: allEvents.length, reports });
}
