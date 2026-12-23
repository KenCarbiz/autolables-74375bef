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
  matchEvidence: "single_variant" | "all_candidates_agree" | "candidates_disagree" | "incomplete_record" | "no_variant" | "no_drive_match" | "no_body_match" | "drive_unproven" | "request_failed";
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

export interface NhtsaFacts {
  year: string;
  make: string;
  model: string;
  drive: string | null;
  /** Decoded body style ("Sedan", "Hatchback", "Convertible"...), door count and pickup cab. */
  body?: string | null;
  doors?: number | string | null;
  cab?: string | null;
}

export interface NhtsaCandidate {
  VehicleId?: unknown;
  VehicleDescription?: unknown;
  /** The VehicleId response; null when it has not been read. */
  row: Record<string, unknown> | null;
}

export interface NhtsaMatchOutcome {
  status: "matched" | "ambiguous" | "no_match";
  reasons: string[];
  record: NhtsaSafetyRecord;
}

const cabOf = (s: string): "CC" | "EC" | "RC" | null =>
  /PU\/CC|\b(crew ?cab|supercrew|super crew|crewmax)\b/i.test(s) ? "CC"
    : /PU\/EC|\b(extended|double|quad|king|super) ?cab\b|\bsupercab\b/i.test(s) ? "EC"
      : /PU\/RC|\bregular ?cab\b/i.test(s) ? "RC" : null;

/** True when NHTSA's variant description states a body the decoded car does not have. */
export function variantBodyConflict(description: string, car: Pick<NhtsaFacts, "body" | "doors" | "cab">): boolean {
  const body = String(car.body ?? "").toLowerCase();
  const doors = Number(car.doors) || null;
  const d = description.toUpperCase();
  // NHTSA writes a convertible as "Mustang C RWD".
  const conv = /\bCONVERTIBLE\b|\bC (?=(RWD|FWD|AWD|4WD)\b)/.test(d);
  const stated = d.match(/\b([2-5]) ?(DR|HB)\b/);
  const carConv = /convertible|cabrio|roadster|spyder/.test(body);
  const cab = cabOf(`${car.cab ?? ""} ${car.body ?? ""}`);
  const variantCab = cabOf(d);
  if (conv && body && !carConv) return true;
  if (!conv && carConv && stated) return true;
  if (stated && doors && Number(stated[1]) !== doors) return true;
  if (stated?.[2] === "HB" && /sedan|coupe|convertible/.test(body)) return true;
  if (stated && stated[2] === "DR" && /hatchback/.test(body)) return true;
  if (stated && Number(stated[1]) === 4 && /coupe/.test(body)) return true;
  return !!cab && !!variantCab && cab !== variantCab;
}

const variantsOf = (list: readonly { VehicleId?: unknown; VehicleDescription?: unknown }[]) => {
  const seen = new Map<number, { id: number; desc: string }>();
  for (const v of list) {
    const id = Number(v.VehicleId);
    if (Number.isInteger(id) && id > 0) seen.set(id, { id, desc: String(v.VehicleDescription ?? "").trim() });
  }
  return [...seen.values()].sort((a, b) => a.id - b.id);
};

function fitVariants(car: NhtsaFacts, listed: { id: number; desc: string }[]) {
  const carDrive = driveClass(car.drive);
  const byDrive = carDrive ? listed.filter((v) => compatible(carDrive, driveClass(v.desc))) : listed;
  const fit = byDrive.filter((v) => !variantBodyConflict(v.desc, car));
  return { carDrive, byDrive, fit };
}

/** The VehicleIds a lookup reads ratings for: the variants that could be this car, no more than a handful. */
export function nhtsaVariantsToRead(car: NhtsaFacts, list: readonly { VehicleId?: unknown; VehicleDescription?: unknown }[]): number[] {
  return fitVariants(car, variantsOf(list)).fit.slice(0, MAX_VARIANTS).map((v) => v.id);
}

/**
 * Pure matcher over one year/make/model's tested variants. A rating is given
 * only when every variant that could be this car carries the same one.
 */
export function matchNhtsaCandidates(car: NhtsaFacts, candidates: readonly NhtsaCandidate[], checkedAt: string): NhtsaMatchOutcome {
  const base = { source: "api.nhtsa.gov" as const, version: NHTSA_SAFETY_VERSION, checkedAt };
  const empty = { ratings: null, safetyConcerns: [], vehicleIds: [], vehicleDescriptions: [] };
  const miss = (evidence: NhtsaSafetyRecord["matchEvidence"], reason: string, descriptions: string[] = []): NhtsaMatchOutcome =>
    ({ status: "no_match", reasons: [reason], record: { ...base, ...empty, status: "unmatched", matchEvidence: evidence, vehicleDescriptions: descriptions } });
  const listed = variantsOf(candidates);
  if (!listed.length) return miss("no_variant", `NHTSA lists no tested variant for ${car.year} ${car.make} ${car.model}`);
  const { carDrive, byDrive, fit } = fitVariants(car, listed);
  if (!byDrive.length) return miss("no_drive_match", "no tested variant has this drivetrain", listed.map((v) => v.desc));
  if (!fit.length) return miss("no_body_match", "no tested variant has this body style", byDrive.map((v) => v.desc));
  const rows = fit.map((v) => candidates.find((c) => Number(c.VehicleId) === v.id && c.row)?.row ?? null);
  const read = rows.filter((r): r is Record<string, unknown> => !!r);
  const ratings = read.map(ratingsFromVehicle);
  const picked = {
    safetyConcerns: [...new Set(read.flatMap(concernsOf))].sort(),
    vehicleIds: fit.map((v) => v.id),
    vehicleDescriptions: fit.map((v) => v.desc),
  };
  const held = (evidence: NhtsaSafetyRecord["matchEvidence"], reason: string, r: NhtsaRatings | null = null): NhtsaMatchOutcome =>
    ({ status: "ambiguous", reasons: [reason], record: { ...base, ...picked, status: "manual_review", ratings: r, matchEvidence: evidence } });
  if (read.length !== fit.length || !ratings.every((r) => same(r, ratings[0]))) {
    return held("candidates_disagree", "tested variants that could be this car carry different or unread ratings");
  }
  // One tested variant that states a drive proves nothing about a car whose drive is unknown.
  if (!carDrive && fit.length === 1 && driveClass(fit[0].desc)) {
    return held("drive_unproven", "the car's drivetrain is unknown and only one drivetrain was tested");
  }
  const r = ratings[0];
  // A seat that is neither 1-5 nor "Not Rated" means the record (or our
  // reading of its field names) is incomplete: hold it rather than print a
  // missing value as Not Rated.
  if (SEATS.some((k) => r[k] === null)) return held("incomplete_record", "a seat rating is missing from the record", r);
  const allUnrated = SEATS.every((k) => r[k] === "not_rated");
  return {
    status: "matched",
    reasons: [],
    record: {
      ...base, ...picked, status: allUnrated ? "not_rated" : "verified", ratings: r,
      matchEvidence: fit.length === 1 ? "single_variant" : "all_candidates_agree",
    },
  };
}

export async function lookupNhtsaSafety(
  car: NhtsaFacts,
  api: NhtsaClient = nhtsaApi,
  now: () => string = () => new Date().toISOString(),
): Promise<NhtsaSafetyRecord> {
  const checkedAt = now();
  if (!/^\d{4}$/.test(car.year) || !car.make || !car.model) {
    return matchNhtsaCandidates(car, [], checkedAt).record;
  }
  try {
    const listed = await api.variants(car.year, car.make, car.model);
    const candidates: NhtsaCandidate[] = listed.map((v) => ({ ...v, row: null }));
    // Only variants that could be this car are read, and no more than a handful.
    for (const id of nhtsaVariantsToRead(car, listed)) {
      const row = await api.vehicle(id);
      if (!row) throw new Error("nhtsa_empty_vehicle");
      for (const c of candidates) if (Number(c.VehicleId) === id) c.row = row;
    }
    return matchNhtsaCandidates(car, candidates, checkedAt).record;
  } catch (_e) {
    return {
      source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, checkedAt, ratings: null,
      safetyConcerns: [], vehicleIds: [], vehicleDescriptions: [], status: "unavailable", matchEvidence: "request_failed",
    };
  }
}

/**
 * Holds a rating whose every tested variant states a body style this car does
 * not have, for callers that looked it up without the body (a sedan's stars
 * must not print on the hatchback).
 */
export function nhtsaBodyGuard<T extends NhtsaSafetyRecord | null>(rec: T, car: Pick<NhtsaFacts, "body" | "doors" | "cab">): T {
  if (!rec || (rec.status !== "verified" && rec.status !== "not_rated")) return rec;
  const described = rec.vehicleDescriptions ?? [];
  if (!described.length || !described.every((d) => variantBodyConflict(d, car))) return rec;
  return { ...rec, status: "manual_review", ratings: null, matchEvidence: "no_body_match" };
}

export function nhtsaLookupDue(
  rec: Partial<NhtsaSafetyRecord> | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!rec || rec.version !== NHTSA_SAFETY_VERSION) return true;
  // A hold for an unknown drivetrain is looked at again: a later decode supplies it.
  const settled = rec.status === "manual_review" && rec.matchEvidence !== "drive_unproven";
  if (rec.status === "verified" || rec.status === "not_rated" || settled) return false;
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
