import { VinRegistry, assessSufficiency, enrichmentDecision, type ConfigField, type EvidenceRecord, type FactoryConfiguration, type Purpose, type ReenrichPolicy, type ReenrichReason } from "./vinRegistry.ts";
import { isVin, type FieldSource, type ISO, type Microusd } from "./types.ts";

// Dry-run inventory of factory evidence that already exists, before any paid
// enrichment. Reads stored decodes, dealer feed rows and OEM/MarketPASS
// evidence; never calls a provider. The result says which VINs can be reused
// as they are and which would need a decode, with the reason and the cost.

export interface FeedVehicle {
  vin: string;
  year: number | null;
  make: string | null;
  model: string | null;
  trim: string | null;
  drivetrain: string | null;
  body: string | null;
  engine: string | null;
  transmission: string | null;
  exteriorColor: string | null;
  interiorColor: string | null;
  msrp: number | null;
  observedAt: ISO;
}

export interface StoredDecode { vin: string; payload: Record<string, unknown>; fetchedAt: ISO }
export interface OemEvidence { vin: string; source: Extract<FieldSource, "oem_window_sticker" | "marketpass_factory_evidence">; observedAt: ISO; fields: EvidenceRecord["fields"] }

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : null);
const int = (v: unknown): number | null => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN; return Number.isSafeInteger(n) ? n : null; };
const dollarsToCents = (v: unknown): number | null => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN; return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null; };
const codes = (v: unknown, pick: (x: unknown) => unknown): string[] | null => {
  if (!Array.isArray(v)) return null;
  const out = [...new Set(v.map(pick).map(text).filter((x): x is string => x !== null))].sort();
  return out.length ? out : null;
};

export function evidenceFromDecode(d: StoredDecode): EvidenceRecord | null {
  const p = d.payload;
  if (!isVin(d.vin) || text(p.vin)?.toUpperCase() !== d.vin.toUpperCase()) return null;
  const eq = p.installed_equipment;
  const installed = eq && typeof eq === "object" && !Array.isArray(eq) ? Object.keys(eq as Record<string, unknown>).sort() : null;
  return {
    vin: d.vin,
    source: "neovin_installed",
    decoderRevision: text(p.decode_version),
    observedAt: d.fetchedAt,
    fields: {
      modelYear: int(p.year), make: text(p.make), model: text(p.model), trim: text(p.trim), oemVersion: text(p.version),
      body: text(p.body_type), engine: text(p.engine), transmission: text(p.transmission), drivetrain: text(p.drivetrain),
      exteriorColor: text(p.exterior_color), interiorColor: text(p.interior_color),
      installedEquipment: installed && installed.length ? installed : null,
      optionCodes: codes(p.installed_options_details, (o) => (o as Record<string, unknown> | null)?.code),
      packageCodes: codes(p.options_packages, (o) => o),
      baseMsrpCents: dollarsToCents(p.msrp), optionMsrpCents: dollarsToCents(p.installed_options_msrp),
      destinationCents: dollarsToCents(p.delivery_charges), totalMsrpCents: dollarsToCents(p.combined_msrp),
    },
  };
}

export function evidenceFromFeed(v: FeedVehicle): EvidenceRecord | null {
  if (!isVin(v.vin)) return null;
  return {
    vin: v.vin,
    source: "dealer_feed",
    decoderRevision: null,
    observedAt: v.observedAt,
    fields: {
      modelYear: v.year, make: text(v.make), model: text(v.model), trim: text(v.trim), drivetrain: text(v.drivetrain),
      body: text(v.body), engine: text(v.engine), transmission: text(v.transmission),
      exteriorColor: text(v.exteriorColor), interiorColor: text(v.interiorColor), totalMsrpCents: dollarsToCents(v.msrp),
    },
  };
}

export interface EvidenceInventoryInput {
  vehicles: readonly FeedVehicle[];
  decodes: readonly StoredDecode[];
  oem: readonly OemEvidence[];
  policy: ReenrichPolicy;
  perVinMicrousd: Microusd | null;
  now: ISO;
}

export interface PurposeSummary {
  /** Stored evidence is complete for this purpose. */
  sufficient: number;
  /** Not complete, but a decode cannot supply what is missing (needs OEM sticker or MarketPASS evidence). */
  needsOemEvidence: number;
  reuse: number;
  enrich: number;
  byReason: Partial<Record<ReenrichReason, number>>;
  enrichVins: string[];
  estimatedMicrousd: Microusd | null;
}

export interface EvidenceInventory {
  vehicles: number;
  sources: { decode: number; oemWindowSticker: number; marketpass: number; dealerFeed: number; none: number };
  msrpKnown: number;
  conflicts: number;
  modelComparison: PurposeSummary;
  exactBuild: PurposeSummary;
  fieldSourceCounts: Partial<Record<ConfigField, Partial<Record<FieldSource, number>>>>;
}

export function inventoryVinEvidence(i: EvidenceInventoryInput): EvidenceInventory {
  const registry = new VinRegistry({ retentionDays: null, reuseScope: ["autospy", "autolabels", "marketpass", "autofilm"] });
  const vins = [...new Set(i.vehicles.map((v) => v.vin).filter(isVin))].sort();
  const wanted = new Set(vins);
  const has = { decode: new Set<string>(), oem: new Set<string>(), mp: new Set<string>(), feed: new Set<string>() };
  for (const v of i.vehicles) { const r = evidenceFromFeed(v); if (r) { registry.admit(r, i.now); has.feed.add(v.vin); } }
  const latest = new Map<string, StoredDecode>();
  for (const d of i.decodes) if (wanted.has(d.vin) && (!latest.has(d.vin) || latest.get(d.vin)!.fetchedAt < d.fetchedAt)) latest.set(d.vin, d);
  for (const d of latest.values()) { const r = evidenceFromDecode(d); if (r) { registry.admit(r, i.now); has.decode.add(d.vin); } }
  for (const o of i.oem) {
    if (!wanted.has(o.vin)) continue;
    registry.admit({ vin: o.vin, source: o.source, decoderRevision: null, observedAt: o.observedAt, fields: o.fields }, i.now);
    (o.source === "oem_window_sticker" ? has.oem : has.mp).add(o.vin);
  }
  const configs = new Map<string, FactoryConfiguration | null>(vins.map((v) => [v, registry.get(v, "autospy", i.now)]));
  const summarize = (purpose: Purpose): PurposeSummary => {
    const byReason: PurposeSummary["byReason"] = {};
    const enrichVins: string[] = [];
    let reuse = 0, sufficient = 0, needsOemEvidence = 0;
    for (const vin of vins) {
      const c = configs.get(vin) ?? null;
      const d = enrichmentDecision(c, purpose, i.now, i.policy, vin);
      if (d.action === "reuse") {
        reuse++;
        if (c && assessSufficiency(c, purpose).sufficient) sufficient++; else needsOemEvidence++;
        continue;
      }
      enrichVins.push(vin);
      byReason[d.reason] = (byReason[d.reason] ?? 0) + 1;
    }
    return { sufficient, needsOemEvidence, reuse, enrich: enrichVins.length, byReason, enrichVins, estimatedMicrousd: i.perVinMicrousd === null ? null : enrichVins.length * i.perVinMicrousd };
  };
  const fieldSourceCounts: EvidenceInventory["fieldSourceCounts"] = {};
  let msrpKnown = 0, conflicts = 0;
  for (const c of configs.values()) {
    if (!c) continue;
    if (c.totalMsrpCents !== null) msrpKnown++;
    if (c.conflicts.length) conflicts++;
    for (const [f, s] of Object.entries(c.fieldSources) as [ConfigField, FieldSource][]) {
      const m = (fieldSourceCounts[f] ??= {});
      m[s] = (m[s] ?? 0) + 1;
    }
  }
  const none = vins.filter((v) => !has.decode.has(v) && !has.oem.has(v) && !has.mp.has(v)).length;
  return {
    vehicles: vins.length,
    sources: { decode: has.decode.size, oemWindowSticker: has.oem.size, marketpass: has.mp.size, dealerFeed: has.feed.size, none },
    msrpKnown,
    conflicts,
    modelComparison: summarize("model_comparison"),
    exactBuild: summarize("exact_build"),
    fieldSourceCounts,
  };
}
