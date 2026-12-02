// The fueleconomy.gov lookup shared by epa-fuel-economy (nightly batch, one
// VIN on demand) and factory-sticker-orchestrate (inline, before a sticker is
// built). fueleconomy.gov is public domain and needs no key, so it costs
// nothing to run it the moment a car is ingested or decoded.
import {
  matchEpa, listingPowertrain, litersOf, driveOf, transOf, cylindersOf, recordPowertrain,
  EPA_MATCHER_VERSION, VERIFIED_MATCHERS, type EpaClient, type MatchResult,
} from "./epaMatch.ts";

const FE_BASE = "https://www.fueleconomy.gov/ws/rest";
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
  // Present (even if null) when the official EV fields have been checked.
  kwhPer100Miles?: number | null;
  chargeTimeHours?: number | null;
  fuelType: string | null;
  atvType: string | null;
  matchBasis: MatchResult["basis"];
  matcherVersion: string;
  source: "fueleconomy.gov";
  checkedAt: string;
}

// deno-lint-ignore no-explicit-any
const num = (v: any): number | null => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};

// The service can return numeric strings or zero for unavailable figures.
const evMetric = (v: unknown): number | null =>
  typeof v === "number" || typeof v === "string"
    ? Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null
    : null;

// fueleconomy.gov returns a bare object for a single menu item and an array
// for many: normalize both shapes.
// deno-lint-ignore no-explicit-any
const menuItems = (b: any): { text: string; value: string }[] => {
  const raw = b?.menuItem ?? [];
  const arr = Array.isArray(raw) ? raw : [raw];
  return arr.filter((m) => m && m.value != null).map((m) => ({ text: String(m.text ?? ""), value: String(m.value) }));
};

const fetchJson = async (url: string) => {
  const res = await fetch(url, { headers: JSON_HDR, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`fueleconomy_${res.status}`);
  return await res.json().catch(() => ({}));
};

export const fuelEconomyGov: EpaClient = {
  models: async (year, make) => menuItems(await fetchJson(`${FE_BASE}/vehicle/menu/model?year=${encodeURIComponent(year)}&make=${encodeURIComponent(make)}`)),
  options: async (year, make, model) => menuItems(await fetchJson(`${FE_BASE}/vehicle/menu/options?year=${encodeURIComponent(year)}&make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}`)),
  // deno-lint-ignore no-explicit-any
  vehicle: async (id) => { const v: any = await fetchJson(`${FE_BASE}/vehicle/${encodeURIComponent(id)}`); return v && v.id != null ? v : null; },
};

export async function lookupEpa(
  l: { ymm: string | null; trim: string | null; mc: Record<string, unknown> },
  api: EpaClient = fuelEconomyGov,
): Promise<EpaRecord | { error: string }> {
  const parts = (l.ymm || "").trim().split(/\s+/);
  const year = parts[0] && /^\d{4}$/.test(parts[0]) ? parts[0] : "";
  const make = parts[1] || "";
  const model = parts.slice(2).join(" ").trim();
  const trim = l.trim ?? (l.mc.trim as string | undefined) ?? null;
  const facts = {
    year, make, model, trim,
    liters: litersOf(String(l.mc.engine ?? l.mc.engine_size ?? "")),
    drive: driveOf(String(l.mc.drivetrain ?? "")),
    trans: transOf(String(l.mc.transmission ?? "")),
    cylinders: cylindersOf(String(l.mc.engine ?? "")),
    powertrain: listingPowertrain({ powertrainType: l.mc.powertrain_type, fuelType: l.mc.fuel_type, trim, model }),
    decodedMpg: (() => {
      const city = Number(l.mc.city_mpg), highway = Number(l.mc.highway_mpg);
      return Number.isFinite(city) && city > 0 && Number.isFinite(highway) && highway > 0 ? { city, highway } : null;
    })(),
  };
  try {
    const r = await matchEpa(facts, api);
    if ("refused" in r) return { error: r.refused };
    const v = r.vehicle;
    return {
      vehicleId: Number(v.id),
      matchedOption: `${year} ${make} ${r.model} — ${r.option}`,
      city: num(v.city08),
      highway: num(v.highway08),
      combined: num(v.comb08),
      annualFuelCost: num(v.fuelCost08),
      co2TailpipeGpm: num(v.co2TailpipeGpm),
      ghgScore: num(v.ghgScore),
      rangeMiles: num(v.rangeA) ?? num(v.range),
      ...(recordPowertrain(v) === "ev"
        ? { kwhPer100Miles: evMetric(v.combE), chargeTimeHours: evMetric(v.charge240) }
        : {}),
      fuelType: v.fuelType ? String(v.fuelType) : null,
      atvType: v.atvType ? String(v.atvType) : null,
      matchBasis: r.basis,
      matcherVersion: EPA_MATCHER_VERSION,
      source: "fueleconomy.gov",
      checkedAt: new Date().toISOString(),
    };
  } catch (_e) {
    return { error: "timeout_or_network" };
  }
}

export const verifiedEpaRecord = (r: Record<string, unknown> | null | undefined): boolean =>
  VERIFIED_MATCHERS.includes(String(r?.matcherVersion ?? ""));

/** A failed lookup is retried after this long, so a car never waits the 30-day re-check for its MPG. */
export const EPA_RETRY_MS = 24 * 60 * 60 * 1000;

/**
 * True when a sticker run should look the car up before building: it holds
 * an unverified record, a legacy EV missing the charge/consumption fields,
 * or no record and no check in the last day. A check
 * made before the car's NeoVIN decode landed does not count: the decode
 * supplies the engine, drive and fuel facts the matcher needs to choose.
 */
export function epaLookupDue(
  l: { epa_economy?: unknown; epa_checked_at?: string | null },
  decodedAt: string | null,
  now: number = Date.now(),
): boolean {
  const rec = (l.epa_economy && typeof l.epa_economy === "object") ? l.epa_economy as Record<string, unknown> : null;
  if (rec && verifiedEpaRecord(rec) && !rec.error) {
    const isEv = String(rec.atvType ?? "").trim().toLowerCase() === "ev"
      || String(rec.fuelType ?? "").trim().toLowerCase() === "electricity";
    if (!isEv || ("kwhPer100Miles" in rec && "chargeTimeHours" in rec)) return false;

    // First repair is immediate. A failed lookup stamps the listing without
    // replacing its verified record; throttle that case to one retry per day.
    const lastAttempt = Date.parse(l.epa_checked_at ?? "");
    const lastMatch = Date.parse(String(rec.checkedAt ?? ""));
    return !Number.isFinite(lastAttempt)
      || (Number.isFinite(lastMatch) && lastAttempt <= lastMatch)
      || now - lastAttempt >= EPA_RETRY_MS;
  }
  if (rec) return true;
  const checked = l.epa_checked_at ? Date.parse(l.epa_checked_at) : NaN;
  if (!Number.isFinite(checked)) return true;
  const decoded = decodedAt ? Date.parse(decodedAt) : NaN;
  if (Number.isFinite(decoded) && decoded > checked) return true;
  return now - checked >= EPA_RETRY_MS;
}
