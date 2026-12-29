// The fueleconomy.gov lookup shared by epa-fuel-economy (nightly batch, one
// VIN on demand) and factory-sticker-orchestrate (inline, before a sticker is
// built). fueleconomy.gov is public domain and needs no key, so it costs
// nothing to run it the moment a car is ingested or decoded.
import {
  matchEpa, matchEpaCandidates, listingPowertrain, litersOf, driveOf, transOf, cylindersOf, speedsOf, isCvt, fuelGradeOf,
  EPA_MATCHER_VERSION, VERIFIED_MATCHERS, type EpaCandidate, type EpaClient, type ListingFacts, type MatchResult,
} from "./epaMatch.ts";
import { parseYmm } from "./factorySticker/lib/ymm.ts";
import { plugInFigures } from "./epaSnapshot.ts";

export const FE_BASE = "https://www.fueleconomy.gov/ws/rest";
const JSON_HDR = { Accept: "application/json" };

export interface EpaRecord {
  vehicleId: number;
  matchedOption: string;
  city: number | null;
  highway: number | null;
  combined: number | null;
  annualFuelCost: number | null;
  co2TailpipeGpm: number | null;
  ghgScore: number | null;
  rangeMiles: number | null;
  fuelType: string | null;
  atvType: string | null;
  matchBasis: MatchResult["basis"];
  matcherVersion: string;
  /** EPA Fuel Economy & GHG rating context, 1-10; null when EPA reports the -1 sentinel. */
  feScore?: number | null;
  /** youSaveSpend: positive = saves vs the average new vehicle over 5 years, negative = spends more. */
  fiveYearCostDifference?: number | null;
  /** Smog rating 1-10, set only when every emissions record EPA returns for this id agrees. */
  smogScore?: number | null;
  smogStatus?: "verified" | "unresolved" | "unavailable";
  smogEvidence?: { efid: string | null; salesArea: string | null; score: number | null }[];
  emissionsVersion?: string;
  combinedMpge?: number | null;
  gasCombinedMpg?: number | null;
  kwhPer100Miles?: number | null;
  chargeTimeHours?: number | null;
  electricRangeMiles?: number | null;
  totalRangeMiles?: number | null;
  source: "fueleconomy.gov";
  checkedAt: string;
  /** Set when the record came from the local copy of EPA's bulk file; checkedAt is then that file's date. */
  referenceSource?: "vehicles_csv";
}

/** A local copy of EPA's records (instant-vin/reference/epa.ts). Reading it makes no request. */
export interface EpaReferenceIndex {
  /** ISO date of the bulk file the index was built from. */
  sourceDate: string;
  candidates(year: string, make: string): EpaCandidate[];
  /** Emissions certification rows for one id; absent when the index was built without them. */
  emissions?(id: string): Record<string, unknown>[];
}

// deno-lint-ignore no-explicit-any
const num = (v: any): number | null => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** EPA's CO2 field: -1 is "not available", 0 is a real reading (an EV's tailpipe). */
const measured = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

// fueleconomy.gov returns a bare object for a single menu item and an array
// for many: normalize both shapes.
// deno-lint-ignore no-explicit-any
const menuItems = (b: any): { text: string; value: string }[] => {
  const raw = b?.menuItem ?? [];
  const arr = Array.isArray(raw) ? raw : [raw];
  return arr.filter((m) => m && m.value != null).map((m) => ({ text: String(m.text ?? ""), value: String(m.value) }));
};

export const fetchJson = async (url: string) => {
  const res = await fetch(url, { headers: JSON_HDR, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`fueleconomy_${res.status}`);
  return await res.json().catch(() => ({}));
};

export const fuelEconomyGov: EpaClient = {
  models: async (year, make) => menuItems(await fetchJson(`${FE_BASE}/vehicle/menu/model?year=${encodeURIComponent(year)}&make=${encodeURIComponent(make)}`)),
  options: async (year, make, model) => menuItems(await fetchJson(`${FE_BASE}/vehicle/menu/options?year=${encodeURIComponent(year)}&make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}`)),
  // deno-lint-ignore no-explicit-any
  vehicle: async (id) => { const v: any = await fetchJson(`${FE_BASE}/vehicle/${encodeURIComponent(id)}`); return v && v.id != null ? v : null; },
  emissions: async (id) => {
    // deno-lint-ignore no-explicit-any
    const b: any = await fetchJson(`${FE_BASE}/vehicle/emissions/${encodeURIComponent(id)}`);
    const raw = b?.emissionsInfo ?? [];
    return (Array.isArray(raw) ? raw : [raw]).filter((r) => r && typeof r === "object");
  },
};

/** Bumped when the emissions/5-year enrichment changes, so saved rows are enriched once more. */
export const EPA_EMISSIONS_VERSION = "epa-emissions-v2";

const score10 = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 10 ? n : null;
};

/**
 * Smog rating from EPA's emissions list for one vehicle id. EPA can list
 * several certifications (engine family, sales area) per id; without the
 * car's own certification evidence a value prints only when every record
 * agrees. A disagreement is unresolved, never the first record.
 */
export function smogFromEmissions(rows: readonly Record<string, unknown>[]): Pick<EpaRecord, "smogScore" | "smogStatus" | "smogEvidence"> {
  const evidence = rows.map((r) => ({
    efid: r.efid != null ? String(r.efid) : null,
    salesArea: r.salesArea != null ? String(r.salesArea) : null,
    score: score10(r.score),
  }));
  const scores = new Set(evidence.map((e) => e.score));
  if (!evidence.length || scores.has(null)) return { smogScore: null, smogStatus: "unavailable", smogEvidence: evidence };
  if (scores.size !== 1) return { smogScore: null, smogStatus: "unresolved", smogEvidence: evidence };
  return { smogScore: [...scores][0], smogStatus: "verified", smogEvidence: evidence };
}

/** Signed 5-year comparison: 0 and negative values are real answers, unlike the other EPA numbers. */
const signedDollars = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
};

/** Adds feScore, the 5-year comparison and the smog rating to a matched record. A failed emissions read leaves smog unavailable and keeps the rest. */
export async function enrichEpaRecord<T extends { vehicleId: number }>(
  rec: T,
  api: EpaClient = fuelEconomyGov,
  vehicle?: Record<string, unknown> | null,
  equivalentIds: readonly string[] = [],
): Promise<T & Pick<EpaRecord, "feScore" | "fiveYearCostDifference" | "smogScore" | "smogStatus" | "smogEvidence" | "emissionsVersion"> & Partial<ReturnType<typeof plugInFigures>>> {
  let v = vehicle ?? null;
  if (!v) {
    try { v = await api.vehicle(String(rec.vehicleId)) as Record<string, unknown> | null; } catch (_e) { v = null; }
  }
  let smog: Pick<EpaRecord, "smogScore" | "smogStatus" | "smogEvidence"> = { smogScore: null, smogStatus: "unavailable", smogEvidence: [] };
  if (api.emissions) {
    // Ids with identical figures can still be certified differently: all of them must agree.
    try {
      const lists: Record<string, unknown>[][] = [];
      for (const id of [String(rec.vehicleId), ...equivalentIds]) lists.push(await api.emissions(id));
      if (lists.every((l) => l.length)) smog = smogFromEmissions(lists.flat());
    } catch (_e) { /* stays unavailable */ }
  }
  return {
    ...rec,
    feScore: v ? score10(v.feScore) : null,
    fiveYearCostDifference: v ? signedDollars(v.youSaveSpend) : null,
    ...(v ? plugInFigures(v) : {}),
    ...smog,
    ...(v ? { emissionsVersion: EPA_EMISSIONS_VERSION } : { enrichFailedAt: new Date().toISOString() }),
  };
}

/** True for a verified saved record not yet enriched. A failed read of its EPA id waits a day before the next try. */
export const epaEnrichmentDue = (r: Record<string, unknown> | null | undefined, now = Date.now()): boolean =>
  !!r && !r.error && Number.isFinite(Number(r.vehicleId)) && r.emissionsVersion !== EPA_EMISSIONS_VERSION
  && !(now - Date.parse(String(r.enrichFailedAt)) < EPA_RETRY_MS);

/** The matcher's facts from a stored or just-decoded listing. */
export function epaFactsFrom(l: { ymm: string | null; trim: string | null; mc: Record<string, unknown> }): ListingFacts {
  const { year, make, model } = parseYmm(l.ymm);
  const mc = l.mc;
  const str = (v: unknown) => String(v ?? "");
  const trim = l.trim ?? (mc.trim as string | undefined) ?? null;
  const engine = str(mc.engine);
  // engine_size is usually a bare number ("2.0"), which carries no "L" to read.
  const size = str(mc.engine_size).trim();
  const bare = /^\d(\.\d+)?$/.test(size) && Number(size) > 0 ? Number(size).toFixed(1) : null;
  const cyl = Number(mc.cylinders);
  const doors = Number(mc.doors);
  const transmission = str(mc.transmission);
  const city = Number(mc.city_mpg), highway = Number(mc.highway_mpg);
  return {
    year, make, model: model.trim(), trim,
    liters: litersOf(engine) ?? litersOf(size) ?? bare,
    drive: driveOf(str(mc.drivetrain)),
    trans: transOf(transmission),
    cylinders: cylindersOf(engine) ?? (Number.isInteger(cyl) && cyl >= 2 && cyl <= 16 ? cyl : null),
    powertrain: listingPowertrain({ powertrainType: mc.powertrain_type, fuelType: mc.fuel_type, trim, model }),
    decodedMpg: Number.isFinite(city) && city > 0 && Number.isFinite(highway) && highway > 0 ? { city, highway } : null,
    body: str(mc.body_type).trim() || null,
    doors: Number.isInteger(doors) && doors >= 2 && doors <= 5 ? doors : null,
    turbo: /turbo/i.test(engine),
    supercharged: /supercharg/i.test(engine),
    speeds: isCvt(transmission) ? null : speedsOf(transmission),
    cvt: isCvt(transmission),
    fuelGrade: fuelGradeOf(str(mc.fuel_type)),
  };
}

export type EpaLookupError = { error: string; detail?: string };

/** The record fields a matched EPA vehicle yields. */
function recordOf(facts: ListingFacts, r: MatchResult, checkedAt: string) {
  const v = r.vehicle;
  return {
    vehicleId: Number(v.id),
    matchedOption: `${facts.year} ${facts.make} ${r.model} — ${r.option}`,
    city: num(v.city08),
    highway: num(v.highway08),
    combined: num(v.comb08),
    annualFuelCost: num(v.fuelCost08),
    co2TailpipeGpm: measured(v.co2TailpipeGpm),
    ghgScore: num(v.ghgScore),
    rangeMiles: num(v.rangeA) ?? num(v.range),
    fuelType: v.fuelType ? String(v.fuelType) : null,
    atvType: v.atvType ? String(v.atvType) : null,
    matchBasis: r.basis,
    matcherVersion: EPA_MATCHER_VERSION,
    source: "fueleconomy.gov" as const,
    checkedAt,
  };
}

/**
 * Looks one car up. With a local index the answer comes from it and no request
 * is made; fueleconomy.gov is asked only when the index has no such model.
 */
export async function lookupEpa(
  l: { ymm: string | null; trim: string | null; mc: Record<string, unknown> },
  api: EpaClient = fuelEconomyGov,
  index: EpaReferenceIndex | null = null,
): Promise<EpaRecord | EpaLookupError> {
  const facts = epaFactsFrom(l);
  const local = index ? index.candidates(facts.year, facts.make) : [];
  if (index && local.length) {
    const r = matchEpaCandidates(facts, local);
    if (r.status === "matched") {
      const offline: EpaClient = {
        models: async () => [], options: async () => [], vehicle: async () => r.vehicle,
        ...(index.emissions ? { emissions: async (id: string) => index.emissions!(id) } : {}),
      };
      return await enrichEpaRecord(
        { ...recordOf(facts, r, index.sourceDate), referenceSource: "vehicles_csv" as const },
        offline, r.vehicle as Record<string, unknown>, r.basis.equivalent_ids,
      );
    }
    if (r.refused !== "no_model_match") return { error: r.refused };
  }
  try {
    const r = await matchEpa(facts, api);
    if ("refused" in r) {
      // An unreadable record is a source failure, retried like any other.
      return r.refused === "record_unavailable" ? { error: "timeout_or_network", detail: r.refused } : { error: r.refused };
    }
    return await enrichEpaRecord(recordOf(facts, r, new Date().toISOString()), api, r.vehicle as Record<string, unknown>, r.basis.equivalent_ids);
  } catch (e) {
    const detail = e instanceof Error && /^fueleconomy_\d{3}$/.test(e.message) ? e.message : null;
    return { error: "timeout_or_network", ...(detail ? { detail } : {}) };
  }
}

export const verifiedEpaRecord = (r: Record<string, unknown> | null | undefined): boolean =>
  VERIFIED_MATCHERS.includes(String(r?.matcherVersion ?? ""));

/** A failed lookup is retried after this long, so a car never waits the 30-day re-check for its MPG. */
export const EPA_RETRY_MS = 24 * 60 * 60 * 1000;

/**
 * True when a sticker run should look the car up before building: it holds
 * an unverified record, or no record and no check in the last day. A check
 * made before the car's NeoVIN decode landed does not count: the decode
 * supplies the engine, drive and fuel facts the matcher needs to choose.
 */
export function epaLookupDue(
  l: { epa_economy?: unknown; epa_checked_at?: string | null },
  decodedAt: string | null,
  now: number = Date.now(),
): boolean {
  const rec = (l.epa_economy && typeof l.epa_economy === "object") ? l.epa_economy as Record<string, unknown> : null;
  if (rec && verifiedEpaRecord(rec) && !rec.error) return false;
  if (rec) return true;
  const checked = l.epa_checked_at ? Date.parse(l.epa_checked_at) : NaN;
  if (!Number.isFinite(checked)) return true;
  const decoded = decodedAt ? Date.parse(decodedAt) : NaN;
  if (Number.isFinite(decoded) && decoded > checked) return true;
  return now - checked >= EPA_RETRY_MS;
}
