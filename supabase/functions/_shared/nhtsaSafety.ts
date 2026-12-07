// NHTSA 5-Star Safety Ratings for the generated window sticker.
//
// Ratings are published per tested configuration (VehicleId), not per VIN.
// The sticker prints seat-level values only when the configuration is proven:
// one variant matches the car's year, make, model and drive, or every
// matching variant carries identical ratings. Anything else is held for
// review and prints "Not Available"; a model NHTSA does not list is
// unmatched, which is never the same as Not Rated.
//
// Side seat values are the combined barrier-and-pole ratings. The overall
// side rating is never substituted for a seat value.

const NHTSA_BASE = "https://api.nhtsa.gov/SafetyRatings";

export const NHTSA_SAFETY_VERSION = "nhtsa-safety-v1";
/** A miss or failed read is retried after a day; a verified record is kept. */
export const NHTSA_RETRY_MS = 24 * 60 * 60 * 1000;
const MAX_VARIANTS = 6;

export type SeatRating = number | "not_rated" | null;

export interface NhtsaRatings {
  overall: SeatRating;
  frontalDriver: SeatRating;
  frontalPassenger: SeatRating;
  sideFront: SeatRating;
  sideRear: SeatRating;
  rollover: SeatRating;
}

export type NhtsaStatus = "verified" | "not_rated" | "unmatched" | "manual_review" | "unavailable";

export interface NhtsaSafetyRecord {
  status: NhtsaStatus;
  ratings: NhtsaRatings | null;
  /** Verbatim NHTSA concern text when the record carries one. */
  safetyConcerns: string[];
  vehicleIds: number[];
  vehicleDescriptions: string[];
  matchEvidence: "single_variant" | "all_candidates_agree" | "candidates_disagree" | "incomplete_record" | "no_variant" | "no_drive_match" | "request_failed";
  source: "api.nhtsa.gov";
  version: string;
  checkedAt: string;
}

export interface NhtsaClient {
  variants(year: string, make: string, model: string): Promise<{ VehicleId?: unknown; VehicleDescription?: unknown }[]>;
  vehicle(id: number): Promise<Record<string, unknown> | null>;
}

const fetchJson = async (url: string) => {
  const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`nhtsa_${res.status}`);
  return await res.json();
};

export const nhtsaApi: NhtsaClient = {
  variants: async (year, make, model) => {
    const b = await fetchJson(`${NHTSA_BASE}/modelyear/${encodeURIComponent(year)}/make/${encodeURIComponent(make)}/model/${encodeURIComponent(model)}?format=json`);
    return Array.isArray(b?.Results) ? b.Results : [];
  },
  vehicle: async (id) => {
    const b = await fetchJson(`${NHTSA_BASE}/VehicleId/${encodeURIComponent(String(id))}?format=json`);
    return Array.isArray(b?.Results) && b.Results[0] && typeof b.Results[0] === "object" ? b.Results[0] : null;
  },
};

type DriveClass = "all" | "front" | "rear" | "two";

export function driveClass(s: string | null | undefined): DriveClass | null {
  const t = String(s ?? "").toUpperCase();
  if (/\b(AWD|4WD|4X4|ALL[- ]WHEEL|FOUR[- ]WHEEL|4MATIC|XDRIVE|QUATTRO|SH-AWD)\b/.test(t)) return "all";
  if (/\b(FWD|FRONT[- ]WHEEL)\b/.test(t)) return "front";
  if (/\b(RWD|REAR[- ]WHEEL)\b/.test(t)) return "rear";
  if (/\b(2WD|4X2|TWO[- ]WHEEL)\b/.test(t)) return "two";
  return null;
}

const compatible = (car: DriveClass, variant: DriveClass | null): boolean => {
  if (variant === null) return true;
  if (car === variant) return true;
  if (variant === "two") return car === "front" || car === "rear";
  if (car === "two") return variant === "front" || variant === "rear";
  return false;
};

const keyOf = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");

function field(row: Record<string, unknown>, ...names: string[]): unknown {
  const wanted = new Set(names.map(keyOf));
  for (const [k, v] of Object.entries(row)) if (wanted.has(keyOf(k))) return v;
  return undefined;
}

export function seat(v: unknown): SeatRating {
  const s = String(v ?? "").trim();
  if (/^[1-5]$/.test(s)) return Number(s);
  if (/^not\s*rated$/i.test(s)) return "not_rated";
  return null;
}

export function ratingsFromVehicle(row: Record<string, unknown>): NhtsaRatings {
  return {
    overall: seat(field(row, "OverallRating")),
    frontalDriver: seat(field(row, "FrontCrashDriversideRating")),
    frontalPassenger: seat(field(row, "FrontCrashPassengersideRating")),
    sideFront: seat(field(row, "combinedSideBarrierAndPoleRating-Front", "combinedSideBarrierPoleRatingFront")),
    sideRear: seat(field(row, "combinedSideBarrierAndPoleRating-Rear", "combinedSideBarrierPoleRatingRear")),
    rollover: seat(field(row, "RolloverRating")),
  };
}

function concernsOf(row: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(row)) {
    if (!/safetyconcern/.test(keyOf(k))) continue;
    const s = String(v ?? "").trim();
    if (s && !/^(no|none|n\/a|0)$/i.test(s)) out.push(s);
  }
  return out;
}

const SEATS: (keyof NhtsaRatings)[] = ["overall", "frontalDriver", "frontalPassenger", "sideFront", "sideRear", "rollover"];
const same = (a: NhtsaRatings, b: NhtsaRatings) => SEATS.every((k) => a[k] === b[k]);

export async function lookupNhtsaSafety(
  car: { year: string; make: string; model: string; drive: string | null },
  api: NhtsaClient = nhtsaApi,
  now: () => string = () => new Date().toISOString(),
): Promise<NhtsaSafetyRecord> {
  const base = { source: "api.nhtsa.gov" as const, version: NHTSA_SAFETY_VERSION, checkedAt: now() };
  const empty = { ratings: null, safetyConcerns: [], vehicleIds: [], vehicleDescriptions: [] };
  if (!/^\d{4}$/.test(car.year) || !car.make || !car.model) {
    return { ...base, ...empty, status: "unmatched", matchEvidence: "no_variant" };
  }
  try {
    const listed = (await api.variants(car.year, car.make, car.model))
      .map((v) => ({ id: Number(v.VehicleId), desc: String(v.VehicleDescription ?? "").trim() }))
      .filter((v) => Number.isInteger(v.id) && v.id > 0);
    if (!listed.length) return { ...base, ...empty, status: "unmatched", matchEvidence: "no_variant" };
    const carDrive = driveClass(car.drive);
    // With no decoded drive, only a single listed variant can be proven.
    const fit = carDrive ? listed.filter((v) => compatible(carDrive, driveClass(v.desc))) : listed;
    if (!fit.length) {
      return { ...base, ...empty, status: "unmatched", matchEvidence: "no_drive_match", vehicleDescriptions: listed.map((v) => v.desc) };
    }
    const picked = fit.slice(0, MAX_VARIANTS);
    const rows: Record<string, unknown>[] = [];
    for (const v of picked) {
      const r = await api.vehicle(v.id);
      if (!r) throw new Error("nhtsa_empty_vehicle");
      rows.push(r);
    }
    const ratings = rows.map(ratingsFromVehicle);
    const ids = picked.map((v) => v.id);
    const descs = picked.map((v) => v.desc);
    const concerns = [...new Set(rows.flatMap(concernsOf))];
    const agree = fit.length <= MAX_VARIANTS && ratings.every((r) => same(r, ratings[0]));
    if (!agree) {
      return { ...base, status: "manual_review", ratings: null, safetyConcerns: concerns, vehicleIds: ids, vehicleDescriptions: descs, matchEvidence: "candidates_disagree" };
    }
    const r = ratings[0];
    // A seat that is neither 1-5 nor "Not Rated" means the record (or our
    // reading of its field names) is incomplete: hold it rather than print a
    // missing value as Not Rated.
    if (SEATS.some((k) => r[k] === null)) {
      return { ...base, status: "manual_review", ratings: r, safetyConcerns: concerns, vehicleIds: ids, vehicleDescriptions: descs, matchEvidence: "incomplete_record" };
    }
    const allUnrated = SEATS.every((k) => r[k] === "not_rated");
    return {
      ...base,
      status: allUnrated ? "not_rated" : "verified",
      ratings: r,
      safetyConcerns: concerns,
      vehicleIds: ids,
      vehicleDescriptions: descs,
      matchEvidence: picked.length === 1 ? "single_variant" : "all_candidates_agree",
    };
  } catch (_e) {
    return { ...base, ...empty, status: "unavailable", matchEvidence: "request_failed" };
  }
}

export function nhtsaLookupDue(
  rec: Partial<NhtsaSafetyRecord> | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!rec || rec.version !== NHTSA_SAFETY_VERSION) return true;
  if (rec.status === "verified" || rec.status === "not_rated" || rec.status === "manual_review") return false;
  const t = rec.checkedAt ? Date.parse(rec.checkedAt) : NaN;
  return !Number.isFinite(t) || now - t >= NHTSA_RETRY_MS;
}

/** Render-data safety block: numbers only for a proven configuration; a seat NHTSA did not rate stays null (prints Not Rated). */
export function stickerSafety(rec: Partial<NhtsaSafetyRecord> | null | undefined):
  | { safety: { overall: number | null; frontalDriver: number | null; frontalPassenger: number | null; sideFront: number | null; sideRear: number | null; rollover: number | null } }
  | { nhtsaNotRated: true }
  | Record<string, never> {
  if (!rec || rec.version !== NHTSA_SAFETY_VERSION) return {};
  if (rec.status === "not_rated") return { nhtsaNotRated: true };
  if (rec.status !== "verified" || !rec.ratings) return {};
  const n = (v: SeatRating | undefined) => (typeof v === "number" ? v : null);
  const r = rec.ratings;
  return {
    safety: {
      overall: n(r.overall), frontalDriver: n(r.frontalDriver), frontalPassenger: n(r.frontalPassenger),
      sideFront: n(r.sideFront), sideRear: n(r.sideRear), rollover: n(r.rollover),
    },
  };
}
