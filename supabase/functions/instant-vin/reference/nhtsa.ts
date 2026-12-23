// NHTSA 5-Star ratings from the bundled flat-file index, decided by the very
// matcher lookupNhtsaSafety uses for api.nhtsa.gov (matchNhtsaCandidates):
// exact year, make and model; the car's drive must fit the tested
// configuration; a variant whose body, doors or cab contradict the decode is
// set aside; candidates that disagree are held for review; a seat NHTSA did
// not rate stays Not Rated. The flat file's rows are presented as the API's
// VehicleId rows, and only the variants a live lookup would read are read.
import {
  driveClass, matchNhtsaCandidates, nhtsaVariantsToRead, variantBodyConflict,
  type NhtsaCandidate, type NhtsaFacts, type NhtsaSafetyRecord, type SeatRating,
} from "../../_shared/nhtsaSafety.ts";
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

type DriveClass = NonNullable<ReturnType<typeof driveClass>>;

export const nameKey = (s: unknown): string => String(s ?? "").replace(/\s+/g, " ").trim().toUpperCase();

const stars = (v: unknown): SeatRating => (typeof v === "number" && v >= 1 && v <= 5 ? v : "not_rated");
/** A shard star (1-5, 0 for Not Rated) as api.nhtsa.gov writes it. */
const published = (v: unknown): string => (typeof v === "number" && v >= 1 && v <= 5 ? String(v) : "Not Rated");

const fits = (car: DriveClass, variant: DriveClass | null): boolean => {
  if (variant === null || car === variant) return true;
  if (variant === "two") return car === "front" || car === "rear";
  if (car === "two") return variant === "front" || variant === "rear";
  return false;
};

interface Variant { description: string; row: Record<string, unknown>; evidence: NhtsaVariantEvidence }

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
    const row: Record<string, unknown> = {
      OverallRating: published(r[i.overall]), FrontCrashDriversideRating: published(r[i.frontDriver]),
      FrontCrashPassengersideRating: published(r[i.frontPassenger]),
      "combinedSideBarrierAndPoleRating-Front": published(r[i.sideFront]), "combinedSideBarrierAndPoleRating-Rear": published(r[i.sideRear]),
      RolloverRating: published(r[i.rollover]),
    };
    for (const c of concerns) row[`${c.kind}SafetyConcern`] = c.text;
    return {
      description,
      row,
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

/** null when the revision does not list this year, make and model: the caller asks the live service instead. */
export function matchNhtsa(shard: NhtsaShard, car: NhtsaFacts, pinned: ActiveReferenceDataset): ReferenceNhtsaRecord | null {
  if (String(shard.year) !== String(car.year).trim()) return null;
  const listed = variantsOf(shard, nameKey(car.make), nameKey(car.model));
  if (!listed.length) return null;
  // The flat file carries no VehicleId; the shared matcher keys variants by one, so each row gets its position.
  const list = listed.map((v, n) => ({ VehicleId: n + 1, VehicleDescription: v.description }));
  const read = new Set(nhtsaVariantsToRead(car, list));
  const candidates: NhtsaCandidate[] = list.map((v) => ({ ...v, row: read.has(v.VehicleId) ? listed[v.VehicleId - 1].row : null }));
  const { record } = matchNhtsaCandidates({ ...car, year: String(shard.year) }, candidates, pinned.retrievedAt);
  const picked = record.vehicleIds.map((id) => listed[id - 1]);
  const carDrive = driveClass(car.drive);
  const byDrive = carDrive ? listed.filter((v) => fits(carDrive, driveClass(v.description))) : listed;
  const tieBreak = byDrive.some((v) => variantBodyConflict(v.description, car)) ? "body" as const : null;
  return {
    // source is NhtsaSafetyRecord's one allowed literal and stickerSafety prints
    // only NHTSA_SAFETY_VERSION records; the flat file and revision are named in
    // `reference`. The positions are not NHTSA VehicleIds, so vehicleIds stays empty.
    ...record,
    vehicleIds: [],
    reference: {
      dataset: "NHTSA 5-Star Safety Ratings flat file (Safercar_data.csv)", revision: pinned.revision, sourceUrl: pinned.sourceUrl,
      sourceSha256: pinned.sourceSha256, retrievedAt: pinned.retrievedAt, tieBreak, variants: picked.map((v) => v.evidence),
    },
  };
}
