// GENERATED — do not edit.
// Mirror of src/lib/autospy/scopedCollectionV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import { collectAndPersistScopedV2, v2RunKey, type PersistenceRpc } from "./collectionPersistenceV2.ts";
import type { PersistenceLicense } from "./persistenceV2.ts";
import type { WatchMember } from "./collect.ts";
import type { Observation } from "./diff.ts";
import { MC_DEALER_INVENTORY_PATH, type AutospyTransport } from "./provider.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Operator-certified, contract-bound endpoint evidence. A planning estimate or
// an available budget is not a certified rate. Never raise the hard ceiling.
export const MAX_INVENTORY_PAGE_MICROUSD = 100_000;
type InventoryRateEvidence = { contractRef: string; path: string; microusd: number; validUntil: string; evidenceRef: string };
function validRate(rate: unknown, contractRef: string, cost: number, now: Date): rate is InventoryRateEvidence {
  const r = record(rate);
  return !!r && !!contractRef && r.contractRef === contractRef && r.path === MC_DEALER_INVENTORY_PATH &&
    Number.isSafeInteger(cost) && cost > 0 && cost <= MAX_INVENTORY_PAGE_MICROUSD && r.microusd === cost &&
    typeof r.evidenceRef === "string" && !!r.evidenceRef.trim() &&
    typeof r.validUntil === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(r.validUntil) &&
    Date.parse(r.validUntil) > now.getTime();
}
export function readScopedCollectionConfig(get: (key: string) => string | undefined, now = new Date()) {
  const on = (key: string) => (get(key) ?? "").trim().toLowerCase() === "true";
  // The legacy collector must be off before the V2 pilot can spend.
  if (!["AUTOSPY_RELEASE_ENABLED", "AUTOSPY_V2_COLLECTION_ENABLED", "AUTOSPY_V2_PROVIDER_CERTIFIED", "AUTOSPY_V2_PAID_CALLS_ENABLED"].every(on) || on("AUTOSPY_COLLECTION_ENABLED")) return null;
  const watchlistId = get("AUTOSPY_V2_PILOT_WATCHLIST_ID") ?? "";
  const contractRef = (get("AUTOSPY_V2_CERTIFIED_CONTRACT_REF") ?? "").trim();
  const number = (key: string, max: number) => {
    const raw = get(key) ?? "";
    if (!/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n > 0 && n <= max ? n : null;
  };
  const inventoryPageMicrousd = number("AUTOSPY_V2_INVENTORY_PAGE_MICROUSD", MAX_INVENTORY_PAGE_MICROUSD);
  const maxIds = number("AUTOSPY_V2_MAX_DEALER_IDS", 10);
  const pageSize = number("AUTOSPY_V2_PAGE_SIZE", 1500);
  const maxPagesPerBatch = number("AUTOSPY_V2_MAX_PAGES", 20);
  if (!UUID.test(watchlistId) || !contractRef || inventoryPageMicrousd === null || maxIds === null || pageSize === null || maxPagesPerBatch === null) return null;
  let rate: unknown;
  try { rate = JSON.parse(get("AUTOSPY_V2_CERTIFIED_INVENTORY_RATE") ?? "null"); } catch { return null; }
  if (!validRate(rate, contractRef, inventoryPageMicrousd, now)) return null;
  return { watchlistId, contractRef, inventoryPageMicrousd, maxIds, pageSize, maxPagesPerBatch, rate };
}
export type ScopedConfig = NonNullable<ReturnType<typeof readScopedCollectionConfig>>;
export function inventoryRateAuthorized(config: ScopedConfig, now: Date): boolean {
  return validRate(config.rate, config.contractRef, config.inventoryPageMicrousd, now);
}
const record = (x: unknown): Record<string, unknown> | null => x !== null && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : null;

export async function runScopedCollectionV2(config: ScopedConfig, deps: {
  rpc: PersistenceRpc; license: PersistenceLicense; now: Date; clock: () => Date; newId: () => string; transport: AutospyTransport;
}) {
  const { license, now, rpc } = deps;
  if (license.contractRef !== config.contractRef || license.sharedStorageAllowed !== true || !(Date.parse(license.validUntil) > now.getTime()) ||
    !Number.isSafeInteger(license.retentionSeconds) || license.retentionSeconds <= 0) throw Error("license_unavailable");
  if (!inventoryRateAuthorized(config, now) || !inventoryRateAuthorized(config, deps.clock())) throw Error("invalid_certified_rate");
  const runDay = now.toISOString().slice(0, 10), claimId = deps.newId();
  if (!UUID.test(claimId)) throw Error("invalid_claim_id");
  const claim = await rpc("autospy_v2_claim_collection", { p_watchlist: config.watchlistId, p_contract: config.contractRef, p_claim: claimId, p_run_day: runDay });
  const result = record(claim.data);
  if (claim.error || !result || result.runDay !== runDay || !Array.isArray(result.members) ||
    typeof result.selected !== "number" || !Number.isSafeInteger(result.selected) || result.selected < result.members.length || result.selected > 10) throw Error("claim_unavailable");
  const members: WatchMember[] = [];
  for (const raw of result.members) {
    const m = record(raw);
    if (!m || typeof m.rooftopId !== "string" || !m.rooftopId.trim() ||
      typeof m.providerDealerId !== "string" || !/^[A-Za-z0-9_-]+$/.test(m.providerDealerId) ||
      (m.state !== "active" && m.state !== "pending")) throw Error("invalid_claim_members");
    members.push({ rooftopId: m.rooftopId, providerDealerId: m.providerDealerId, state: m.state });
  }
  if (new Set(members.map(m => m.rooftopId)).size !== members.length ||
      new Set(members.map(m => m.providerDealerId)).size !== members.length) throw Error("duplicate_claim_members");
  if (!members.length) return { selected: result.selected, claimed: 0, summaries: {}, expenseEvidence: "reserved_not_reconciled" as const };
  const args = { p_watchlist: config.watchlistId, p_contract: config.contractRef };
  const ids = new Set<string>([claimId.toLowerCase()]);
  let blocked = false;
  const summaries = await collectAndPersistScopedV2(members, {
    ...config, license, now, releaseEnabled: true, providerCertified: true,
    transport: { get: async (path, params) => {
      if (blocked || !inventoryRateAuthorized(config, deps.clock())) { blocked = true; return { status: 403, body: null }; }
      try {
        const response = await deps.transport.get(path, params);
        if (response.status < 200 || response.status >= 300) blocked = true;
        return response;
      } catch { blocked = true; return { status: 0, body: null }; }
    }},
    reservePage: async providerIds => {
      if (blocked || !inventoryRateAuthorized(config, deps.clock())) { blocked = true; return false; }
      try {
        const id = deps.newId();
        if (!UUID.test(id) || ids.has(id.toLowerCase())) { blocked = true; return false; }
        ids.add(id.toLowerCase());
        const res = await rpc("autospy_v2_reserve_inventory_page", { ...args, p_request: id,
          p_total: config.inventoryPageMicrousd, p_provider_ids: [...providerIds] });
        if (res.error || res.data !== true) blocked = true;
      } catch { blocked = true; }
      return !blocked;
    },
    previous: async dealerId => {
      const prev = await rpc("autospy_v2_previous_observations", { ...args, p_dealer: dealerId });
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
      const res = await rpc("autospy_v2_persist_scoped_run", { ...args, p_dealer: plan.dealerId, p_run_key: key,
        p_status: plan.status, p_observations: plan.observations, p_events: plan.events });
      const row = record(res.data);
      return !res.error && !!row && typeof row.observations_inserted === "number" &&
        Number.isSafeInteger(row.observations_inserted) && row.observations_inserted >= 0 &&
        row.observations_inserted <= plan.observations.length && row.events_inserted === plan.events.length;
    },
  });
  return { selected: result.selected, claimed: members.length, summaries, expenseEvidence: "reserved_not_reconciled" as const };
}
