// NHTSA 5-Star ratings from the bundled flat-file index, decided by the same
// rules lookupNhtsaSafety applies to api.nhtsa.gov: exact year, make and
// model; the car's drive must fit the tested configuration; candidates that
// disagree are held for review; a seat NHTSA did not rate stays Not Rated.
// The one addition: when drive-fitting candidates disagree, the decoded body
// style may settle it the way decoded MPG settles an EPA tie, never otherwise.
import { driveClass, NHTSA_SAFETY_VERSION, type NhtsaRatings, type NhtsaSafetyRecord, type SeatRating } from "../../_shared/nhtsaSafety.ts";
import type { ActiveReferenceDataset } from "./store.ts";

export interface NhtsaShard {
  schema: 1;
  dataset: "nhtsa_ncap";
  revision: string;
  year: number;
  fields: string[];
  rows: number;
  makes: Record<string, Record<string, unknown[]>>;
}

export interface NhtsaVariantEvidence {
  description: string;
  body: string;
  drive: string;
  productionRelease: number;
  frontalOverall: SeatRating;
  sideOverall: SeatRating;
  sideBarrier: SeatRating;
  sideBarrierDriver: SeatRating;
  sideBarrierRearPassenger: SeatRating;
  sidePole: SeatRating;
  /** Probability as published (0.155 = 15.5%); null when NHTSA publishes none. */
  rolloverRisk: number | null;
  tests: { frontal: number | null; side: number | null; pole: number | null };
  concerns: { kind: string; text: string }[];
}

export type ReferenceNhtsaRecord = NhtsaSafetyRecord & {
  reference: {
    dataset: "NHTSA 5-Star Safety Ratings flat file (Safercar_data.csv)";
    revision: string;
    sourceUrl: string;
    sourceSha256: string;
    retrievedAt: string;
    tieBreak: "body" | null;
    variants: NhtsaVariantEvidence[];
  };
};

const MAX_VARIANTS = 6;
const SEATS: (keyof NhtsaRatings)[] = ["overall", "frontalDriver", "frontalPassenger", "sideFront", "sideRear", "rollover"];
type DriveClass = NonNullable<ReturnType<typeof driveClass>>;

export const nameKey = (s: unknown): string => String(s ?? "").replace(/\s+/g, " ").trim().toUpperCase();

const stars = (v: unknown): SeatRating => (typeof v === "number" && v >= 1 && v <= 5 ? v : "not_rated");

const fits = (car: DriveClass, variant: DriveClass | null): boolean => {
  if (variant === null || car === variant) return true;
  if (variant === "two") return car === "front" || car === "rear";
  if (car === "two") return variant === "front" || variant === "rear";
  return false;
};

type BodyClass = "suv" | "sedan" | "coupe" | "hatchback" | "convertible" | "wagon" | "pickup" | "van";

/** Decoded body style (NeoVIN body_type) to a class; null when it does not say clearly. */
export function decodedBody(s: unknown): BodyClass | null {
  const t = String(s ?? "").trim().toLowerCase();
  if (!t) return null;
  if (/^suv$|sport utility|crossover/.test(t)) return "suv";
  if (/pickup|crew cab|extended cab|regular cab|double cab|^truck$/.test(t)) return "pickup";
  if (/minivan|passenger van|cargo van|^van$/.test(t)) return "van";
  if (/^sedan$/.test(t)) return "sedan";
  if (/hatchback/.test(t)) return "hatchback";
  if (/coupe/.test(t)) return "coupe";
  if (/convertible|cabriolet|roadster/.test(t)) return "convertible";
  if (/wagon/.test(t)) return "wagon";
  return null;
}

/**
 * NHTSA BODY_STYLE code to a class, read from the models the file files under
 * each code: C is convertible (MX-5, 4 Series Convertible), CV a cargo or
 * commercial van (Transit, Express Cargo), SW a wagon. Bare "2", "4" and "3C"
 * are left unknown.
 */
export function nhtsaBody(s: unknown): BodyClass | null {
  const t = String(s ?? "").toUpperCase().replace(/\s*(EARLY|LATER) RELEASE$/, "").replace(/\s+/g, " ").trim();
  if (/SUV$/.test(t)) return "suv";
  if (/^(HYBRID )?PU\/(CC|EC|RC)$|^CAB CHASSIS$|^TRUCK$/.test(t)) return "pickup";
  if (/^(VAN|PV|MV|CV|CARGO VAN)$/.test(t)) return "van";
  if (/^(C|CONVERTIBLE)$/.test(t)) return "convertible";
  if (/^2 ?DR$/.test(t)) return "coupe";
  if (/^4 ?DR$/.test(t)) return "sedan";
  if (/^[35] ?HB$/.test(t)) return "hatchback";
  if (/^(SW|WAGON)$/.test(t)) return "wagon";
  return null;
}

interface Variant { description: string; ratings: NhtsaRatings; concerns: string[]; evidence: NhtsaVariantEvidence }

function variantsOf(shard: NhtsaShard, make: string, model: string): Variant[] {
  const at = (name: string) => shard.fields.indexOf(name);
  const i = Object.fromEntries(["body", "drive", "release", "overall", "frontDriver", "frontPassenger", "frontOverall", "sideDriver", "sidePassenger", "sideBarrier", "sideFront", "sideRear", "sideOverall", "pole", "rollover", "rolloverRisk", "concerns", "tests"].map((f) => [f, at(f)]));
  if (Object.values(i).some((n) => n < 0)) throw new Error("nhtsa_shard_fields");
  return (shard.makes[make]?.[model] ?? []).map((raw) => {
    const r = raw as unknown[];
    const concerns = ((r[i.concerns] as [string, string][] | null) ?? []).map(([kind, text]) => ({ kind, text }));
    const tests = (r[i.tests] as (number | null)[] | null) ?? [null, null, null];
    const body = String(r[i.body] ?? ""), drive = String(r[i.drive] ?? "");
    const description = `${shard.year} ${make} ${model} ${body} ${drive}`.replace(/\s+/g, " ").trim();
    return {
      description,
      ratings: {
        overall: stars(r[i.overall]), frontalDriver: stars(r[i.frontDriver]), frontalPassenger: stars(r[i.frontPassenger]),
        sideFront: stars(r[i.sideFront]), sideRear: stars(r[i.sideRear]), rollover: stars(r[i.rollover]),
      },
      concerns: concerns.map((c) => c.text),
      evidence: {
        description, body, drive, productionRelease: Number(r[i.release]) || 1,
        frontalOverall: stars(r[i.frontOverall]), sideOverall: stars(r[i.sideOverall]), sideBarrier: stars(r[i.sideBarrier]),
        sideBarrierDriver: stars(r[i.sideDriver]), sideBarrierRearPassenger: stars(r[i.sidePassenger]), sidePole: stars(r[i.pole]),
        rolloverRisk: typeof r[i.rolloverRisk] === "number" ? r[i.rolloverRisk] as number : null,
        tests: { frontal: tests[0] ?? null, side: tests[1] ?? null, pole: tests[2] ?? null },
        concerns,
      },
    };
  });
}

const same = (a: NhtsaRatings, b: NhtsaRatings) => SEATS.every((k) => a[k] === b[k]);
const agreeing = (vs: Variant[]) => vs.length > 0 && vs.length <= MAX_VARIANTS && vs.every((v) => same(v.ratings, vs[0].ratings));

/** null when the revision does not list this year, make and model: the caller asks the live service instead. */
export function matchNhtsa(
  shard: NhtsaShard,
  car: { year: string; make: string; model: string; drive: string | null; body?: unknown },
  pinned: ActiveReferenceDataset,
): ReferenceNhtsaRecord | null {
  if (String(shard.year) !== String(car.year).trim()) return null;
  const listed = variantsOf(shard, nameKey(car.make), nameKey(car.model));
  if (!listed.length) return null;
  const reference = (picked: Variant[], tieBreak: "body" | null): ReferenceNhtsaRecord["reference"] => ({
    dataset: "NHTSA 5-Star Safety Ratings flat file (Safercar_data.csv)", revision: pinned.revision, sourceUrl: pinned.sourceUrl,
    sourceSha256: pinned.sourceSha256, retrievedAt: pinned.retrievedAt, tieBreak, variants: picked.map((v) => v.evidence),
  });
  // source is NhtsaSafetyRecord's one allowed literal and stickerSafety prints
  // only NHTSA_SAFETY_VERSION records; the flat file and revision are named in
  // `reference`. The flat file carries no VehicleId, so vehicleIds stays empty.
  const base = { source: "api.nhtsa.gov" as const, version: NHTSA_SAFETY_VERSION, checkedAt: pinned.retrievedAt, vehicleIds: [] as number[] };
  const carDrive = driveClass(car.drive);
  const fit = carDrive ? listed.filter((v) => fits(carDrive, driveClass(v.description))) : listed;
  if (!fit.length) {
    return {
      ...base, status: "unmatched", ratings: null, safetyConcerns: [], vehicleDescriptions: listed.map((v) => v.description),
      matchEvidence: "no_drive_match", reference: reference([], null),
    };
  }
  let picked = fit.slice(0, MAX_VARIANTS);
  let tieBreak: "body" | null = null;
  let agree = fit.length <= MAX_VARIANTS && agreeing(picked);
  const body = decodedBody(car.body);
  if (!agree && body && fit.every((v) => nhtsaBody(v.evidence.body) !== null)) {
    const byBody = fit.filter((v) => nhtsaBody(v.evidence.body) === body);
    if (agreeing(byBody)) { picked = byBody; agree = true; tieBreak = "body"; }
  }
  const concerns = [...new Set(picked.flatMap((v) => v.concerns))];
  const descriptions = picked.map((v) => v.description);
  if (!agree) {
    return {
      ...base, status: "manual_review", ratings: null, safetyConcerns: concerns, vehicleDescriptions: descriptions,
      matchEvidence: "candidates_disagree", reference: reference(picked, null),
    };
  }
  const r = picked[0].ratings;
  return {
    ...base,
    status: SEATS.every((k) => r[k] === "not_rated") ? "not_rated" : "verified",
    ratings: r,
    safetyConcerns: concerns,
    vehicleDescriptions: descriptions,
    matchEvidence: picked.length === 1 ? "single_variant" : "all_candidates_agree",
    reference: reference(picked, tieBreak),
  };
}
