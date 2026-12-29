import { marketcheckAdapter } from "./adapter.ts";
import { PROPOSED_PILOT_CEILINGS, SpendGuard, type Ceilings, type Controls } from "./spendGuard.ts";
import type { Watchlist } from "./collection.ts";
import type { RooftopRef } from "./types.ts";

// Shared synthetic set-up for the rollout acceptance tests: verified rooftops,
// a five-competitor watchlist, contract rates and the proposed pilot ceilings.

export const AT = "2027-01-12T10:00:00.000Z";
export const RUN_DAY = "2027-01-12";

export const rooftop = (n: number, over: Partial<RooftopRef> = {}): RooftopRef => ({
  rooftopId: `RT-${n}`, tenantId: "T1", oem: "INFINITI", provider: "marketcheck", providerRooftopId: String(900000 + n),
  providerIdType: "mc_rooftop_id", idEvidenceRef: `evidence-${n}`, idVerifiedAt: "2027-01-01T00:00:00.000Z", ...over,
});

export function watchlist(competitors: number, over: Partial<Watchlist> = {}): Watchlist {
  return {
    watchlistId: "WL-1", revision: 1, tenantId: "T1", subscriber: rooftop(0),
    competitors: Array.from({ length: competitors }, (_, i) => rooftop(i + 1)),
    entitlement: { competitorTier: "standard", expansionApprovedBy: null }, approvedBy: "owner", effectiveFrom: "2027-01-01T00:00:00.000Z", effectiveUntil: null,
    ownInventory: { mode: "provider", authorizedBy: "owner", purpose: "advertised_price_evidence" }, ...over,
  };
}

export const adapter = (page: number | null = 1_000_000) =>
  marketcheckAdapter({ inventoryPageMicrousd: page, vinDecodeMicrousd: 80_000, licensing: { inventoryRetentionSeconds: 86_400 * 90, factoryEvidenceRetention: "permitted", crossTenantReuse: "unknown", customerDisplay: "limited" } });

export const RATES: Controls["rates"] = {
  "/v2/dealerships/inventory": { microusdPerUnit: 1_000_000, unit: "page", basis: "contract", contractRef: "SYN-CONTRACT-1", maxUnitsPerRequest: 1 },
  "/v2/batch/neovin/decode/jobs": { microusdPerUnit: 80_000, unit: "vin", basis: "contract", contractRef: "SYN-CONTRACT-1", maxUnitsPerRequest: 3000 },
  "/v2/decode/car/neovin/specs": { microusdPerUnit: 80_000, unit: "vin", basis: "contract", contractRef: "SYN-CONTRACT-1", maxUnitsPerRequest: 1 },
};

export function guard(over: { ceilings?: Partial<Ceilings>; controls?: Partial<Controls> } = {}) {
  return new SpendGuard(
    { ...PROPOSED_PILOT_CEILINGS, rooftop: { "RT-0": 150_000_000 }, ...over.ceilings },
    { environment: "local", releaseEnabled: true, emergencyStop: false, allowedCallers: ["autospy-collect", "autospy-enrich"], rates: RATES, entitled: (p, r) => p === "autospy" && r.startsWith("RT-"), ...over.controls },
  );
}
