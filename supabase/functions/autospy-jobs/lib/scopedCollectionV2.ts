// GENERATED — do not edit.
// Mirror of src/lib/autospy/scopedCollectionV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import { collectAndPersistScopedV2, v2RunKey, type PersistenceRpc } from "./collectionPersistenceV2.ts";
import type { PersistenceLicense } from "./persistenceV2.ts";
import type { WatchMember } from "./collect.ts";
import type { Observation } from "./diff.ts";
import { MC_DEALER_INVENTORY_PATH, type AutospyTransport } from "./provider.ts";
import { INVENTORY_PAGE_PLANNING_MICROUSD, MAX_ROOFTOP_IDS_PER_REQUEST, MAX_SYNDICATION_ROWS_PER_REQUEST } from "./intelligenceV2.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
// The ceiling equals the syndication planning price (mcCost.ts, the Super Admin
// planner and the SQL rate table use the same figure). A certified rate is the
// owner-approved contract rate and may be lower; it is never inferred from a
// planning or public list price, and it is never above the planning price.
export const MAX_INVENTORY_PAGE_MICROUSD = INVENTORY_PAGE_PLANNING_MICROUSD;
export const MAX_V2_WATCHLISTS = 20;
type InventoryRateEvidence = {
  contractRef: string; path: string; microusd: number; validUntil: string; evidenceRef: string;
  basis: "contract"; approvedBy: string; approvedAt: string;
};
function validRate(rate: unknown, contractRef: string, cost: number, now: Date): rate is InventoryRateEvidence {
  const r = record(rate);
  const text = (v: unknown) => typeof v === "string" && !!v.trim();
  return !!r && !!contractRef && r.contractRef === contractRef && r.path === MC_DEALER_INVENTORY_PATH &&
    Number.isSafeInteger(cost) && cost > 0 && cost <= MAX_INVENTORY_PAGE_MICROUSD && r.microusd === cost &&
    text(r.evidenceRef) && r.basis === "contract" && text(r.approvedBy) &&
    typeof r.approvedAt === "string" && ISO.test(r.approvedAt) && Date.parse(r.approvedAt) <= now.getTime() &&
    typeof r.validUntil === "string" && ISO.test(r.validUntil) && Date.parse(r.validUntil) > now.getTime();
}
const V2_SWITCHES = ["AUTOSPY_RELEASE_ENABLED", "AUTOSPY_V2_COLLECTION_ENABLED", "AUTOSPY_V2_PROVIDER_CERTIFIED", "AUTOSPY_V2_PAID_CALLS_ENABLED"];
export type CollectionArchitecture = "v2" | "v1" | "conflict" | "none";
// V2 is preferred: once its switches are on, the legacy collector stands down.
// Both on at once is a conflict and neither collector spends.
export function collectionArchitecture(get: (key: string) => string | undefined): CollectionArchitecture {
  const on = (key: string) => (get(key) ?? "").trim().toLowerCase() === "true";
  const v2 = V2_SWITCHES.every(on), v1 = on("AUTOSPY_COLLECTION_ENABLED") && on("AUTOSPY_RELEASE_ENABLED");
  return v2 && on("AUTOSPY_COLLECTION_ENABLED") ? "conflict" : v2 ? "v2" : v1 ? "v1" : "none";
}
export function readScopedCollectionConfig(get: (key: string) => string | undefined, now = new Date()) {
  if (collectionArchitecture(get) !== "v2") return null;
  const watchlistId = (get("AUTOSPY_V2_PILOT_WATCHLIST_ID") ?? "").toLowerCase();
  const contractRef = (get("AUTOSPY_V2_CERTIFIED_CONTRACT_REF") ?? "").trim();
  const number = (key: string, max: number) => {
    const raw = get(key) ?? "";
    if (!/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n > 0 && n <= max ? n : null;
  };
  const inventoryPageMicrousd = number("AUTOSPY_V2_INVENTORY_PAGE_MICROUSD", MAX_INVENTORY_PAGE_MICROUSD);
  const maxIds = number("AUTOSPY_V2_MAX_DEALER_IDS", MAX_ROOFTOP_IDS_PER_REQUEST);
  const pageSize = number("AUTOSPY_V2_PAGE_SIZE", MAX_SYNDICATION_ROWS_PER_REQUEST);
  const maxPagesPerBatch = number("AUTOSPY_V2_MAX_PAGES", 20);
  const freshnessHours = get("AUTOSPY_V2_PROVIDER_MAX_AGE_HOURS") === undefined ? 48 : number("AUTOSPY_V2_PROVIDER_MAX_AGE_HOURS", 168);
  if (!UUID.test(watchlistId) || !contractRef || inventoryPageMicrousd === null || maxIds === null || pageSize === null || maxPagesPerBatch === null || freshnessHours === null) return null;
  // Additional authorized watchlists share one deduplicated collection. The
  // pilot watchlist is always included; the database rechecks every scope.
  const extra = (get("AUTOSPY_V2_WATCHLIST_IDS") ?? "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  if (extra.some(id => !UUID.test(id))) return null;
  const watchlistIds = [...new Set([watchlistId, ...extra])].sort();
  if (watchlistIds.length > MAX_V2_WATCHLISTS) return null;
  let rate: unknown;
  try { rate = JSON.parse(get("AUTOSPY_V2_CERTIFIED_INVENTORY_RATE") ?? "null"); } catch { return null; }
  if (!validRate(rate, contractRef, inventoryPageMicrousd, now)) return null;
  return { watchlistId, watchlistIds, contractRef, inventoryPageMicrousd, maxIds, pageSize, maxPagesPerBatch,
    providerMaxAgeMs: freshnessHours * 3600_000, rate };
}
export type ScopedConfig = NonNullable<ReturnType<typeof readScopedCollectionConfig>>;
export function inventoryRateAuthorized(config: ScopedConfig, now: Date): boolean {
  return validRate(config.rate, config.contractRef, config.inventoryPageMicrousd, now);
}
const record = (x: unknown): Record<string, unknown> | null => x !== null && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : null;

export type LedgerCounts = { reserved: number; dispatched: number; settled: number; billingUncertain: number; refused: number };
type ClaimedMember = WatchMember & { watchlistId: string };

export async function runScopedCollectionV2(config: ScopedConfig, deps: {
  rpc: PersistenceRpc; license: PersistenceLicense; now: Date; clock: () => Date; newId: () => string; transport: AutospyTransport;
}) {
  const { license, now, rpc } = deps;
  if (license.contractRef !== config.contractRef || license.sharedStorageAllowed !== true || !(Date.parse(license.validUntil) > now.getTime()) ||
    !Number.isSafeInteger(license.retentionSeconds) || license.retentionSeconds <= 0) throw Error("license_unavailable");
  if (!inventoryRateAuthorized(config, now) || !inventoryRateAuthorized(config, deps.clock())) throw Error("invalid_certified_rate");
  const watchlistIds = config.watchlistIds?.length ? config.watchlistIds : [config.watchlistId];
  if (watchlistIds.some(id => !UUID.test(id)) || new Set(watchlistIds).size !== watchlistIds.length) throw Error("invalid_watchlists");
  const runDay = now.toISOString().slice(0, 10), claimId = deps.newId();
  if (!UUID.test(claimId)) throw Error("invalid_claim_id");
  // A durable per-dealer daily claim is taken before any transport. A dealer
  // watched by several authorized watchlists is claimed once and collected once.
  const members: ClaimedMember[] = [];
  let selected = 0;
  for (const watchlistId of watchlistIds) {
    const claim = await rpc("autospy_v2_claim_collection", { p_watchlist: watchlistId, p_contract: config.contractRef, p_claim: claimId, p_run_day: runDay });
    const result = record(claim.data);
    if (claim.error || !result || result.runDay !== runDay || !Array.isArray(result.members) ||
      typeof result.selected !== "number" || !Number.isSafeInteger(result.selected) || result.selected < result.members.length || result.selected > 10) throw Error("claim_unavailable");
    selected += result.selected;
    for (const raw of result.members) {
      const m = record(raw);
      if (!m || typeof m.rooftopId !== "string" || !m.rooftopId.trim() ||
        typeof m.providerDealerId !== "string" || !/^[A-Za-z0-9_-]+$/.test(m.providerDealerId) ||
        (m.state !== "active" && m.state !== "pending") ||
        (m.providerIdType !== undefined && m.providerIdType !== "mc_rooftop_id")) throw Error("invalid_claim_members");
      members.push({ rooftopId: m.rooftopId, providerDealerId: m.providerDealerId, state: m.state, watchlistId });
    }
  }
  if (new Set(members.map(m => m.rooftopId)).size !== members.length ||
      new Set(members.map(m => m.providerDealerId)).size !== members.length) throw Error("duplicate_claim_members");
  const ledger: LedgerCounts = { reserved: 0, dispatched: 0, settled: 0, billingUncertain: 0, refused: 0 };
  if (!members.length) return { selected, claimed: 0, summaries: {}, ledger, expenseEvidence: "reserved_not_reconciled" as const };
  const watchOf = new Map(members.map(m => [m.rooftopId, m.watchlistId]));
  const scope = [...new Set(members.map(m => m.watchlistId))].sort();
  const ids = new Set<string>([claimId.toLowerCase()]);
  let blocked = false, pending: string | null = null;
  const settle = async (request: string, status: number | null, body: unknown) => {
    const b = record(body);
    try {
      const res = await rpc("autospy_v2_page_settle", { p_request: request, p_http_status: status,
        p_num_found: b && Number.isSafeInteger(b.num_found) ? b.num_found : null,
        p_rows: b && Array.isArray(b.listings) ? b.listings.length : null });
      if (!res.error && res.data === "settled") ledger.settled++; else ledger.billingUncertain++;
    } catch { ledger.billingUncertain++; }
  };
  const summaries = await collectAndPersistScopedV2(members, {
    ...config, license, now, releaseEnabled: true, providerCertified: true,
    transport: { get: async (path, params) => {
      const request = pending; pending = null;
      if (blocked || !request || !inventoryRateAuthorized(config, deps.clock())) { blocked = true; return { status: 403, body: null }; }
      // Durable pre-transport record: from here the request may be billed.
      try {
        const marked = await rpc("autospy_v2_page_dispatched", { p_request: request });
        if (marked.error || marked.data !== true) { blocked = true; ledger.refused++; return { status: 403, body: null }; }
      } catch { blocked = true; ledger.refused++; return { status: 403, body: null }; }
      ledger.dispatched++;
      let response;
      try { response = await deps.transport.get(path, params); }
      catch { blocked = true; await settle(request, null, null); return { status: 0, body: null }; }
      await settle(request, response.status || null, response.body);
      if (response.status < 200 || response.status >= 300) blocked = true;
      return response;
    }},
    reservePage: async (providerIds, page) => {
      if (blocked || !inventoryRateAuthorized(config, deps.clock())) { blocked = true; return false; }
      try {
        const id = deps.newId();
        if (!UUID.test(id) || ids.has(id.toLowerCase())) { blocked = true; return false; }
        ids.add(id.toLowerCase());
        // The database prices the page from its own owner-approved contract
        // rate; p_total must match it exactly or nothing is reserved.
        const res = await rpc("autospy_v2_reserve_syndication_page", { p_watchlists: scope, p_contract: config.contractRef,
          p_request: id, p_total: config.inventoryPageMicrousd, p_provider_ids: [...providerIds].sort(),
          p_claim: claimId, p_page: page });
        if (res.error || res.data !== true) { blocked = true; ledger.refused++; }
        else { ledger.reserved++; pending = id; }
      } catch { blocked = true; ledger.refused++; }
      return !blocked;
    },
    previous: async dealerId => {
      const prev = await rpc("autospy_v2_previous_observations", { p_watchlist: watchOf.get(dealerId), p_contract: config.contractRef, p_dealer: dealerId });
      if (prev.error || !Array.isArray(prev.data)) throw Error("previous_unavailable");
      const map = new Map<string, Observation>();
      for (const item of prev.data as Observation[]) {
        if (item?.competitorRooftopId !== dealerId || item.provider !== "marketcheck" || !item.listingInstanceId || map.has(item.listingInstanceId)) throw Error("invalid_previous_scope");
        map.set(item.listingInstanceId, item);
      }
      return map;
    },
    persist: async (key, plan) => {
      if (key !== v2RunKey(plan.dealerId, now)) return false;
      const res = await rpc("autospy_v2_persist_scoped_run", { p_watchlist: watchOf.get(plan.dealerId), p_contract: config.contractRef,
        p_dealer: plan.dealerId, p_run_key: key, p_status: plan.status, p_observations: plan.observations, p_events: plan.events });
      const row = record(res.data);
      return !res.error && !!row && typeof row.observations_inserted === "number" &&
        Number.isSafeInteger(row.observations_inserted) && row.observations_inserted >= 0 &&
        row.observations_inserted <= plan.observations.length && row.events_inserted === plan.events.length;
    },
  });
  return { selected, claimed: members.length, summaries, ledger, expenseEvidence: "reserved_not_reconciled" as const };
}
