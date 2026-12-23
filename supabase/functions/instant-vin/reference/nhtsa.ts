// NHTSA 5-Star ratings from the bundled index, decided by the very matcher
// lookupNhtsaSafety uses for api.nhtsa.gov (matchNhtsaCandidates): exact year,
// make and model; the car's drive must fit the tested configuration; a variant
// whose body, doors or cab contradict the decode is set aside; candidates that
// disagree are held for review; a seat NHTSA did not rate stays Not Rated.
// Rows come from the flat file (Safercar_data.csv) or, for a model year the
// flat file does not carry yet, from a stored api.nhtsa.gov capture; each row
// says which. A flat-file row is presented as the API's VehicleId row; a
// captured row is the API's own, with its VehicleId and description. Only the
// variants a live lookup would read are read.
import {
  driveClass, matchNhtsaCandidates, nhtsaVariantsToRead, variantBodyConflict,
  type NhtsaCandidate, type NhtsaFacts, type NhtsaSafetyRecord, type SeatRating,
} from "../../_shared/nhtsaSafety.ts";
import type { ActiveReferenceDataset } from "./store.ts";

/** One make across every model year of a revision (shard schema 2). */
export interface NhtsaShard {
  schema: 2;
  dataset: "nhtsa_ncap";
  revision: string;
  make: string;
  fields: string[];
  rows: number;
  /** Model year to model to rows in `fields` order. */
  years: Record<string, Record<string, unknown[][]>>;
}

export const FLAT_FILE_DATASET = "NHTSA 5-Star Safety Ratings flat file (Safercar_data.csv)";
export const API_DATASET = "NHTSA 5-Star Safety Ratings API (api.nhtsa.gov), stored capture";

export interface NhtsaVariantEvidence {
  description: string;
  /** Flat-file columns; null for a row captured from the API, whose description carries them. */
  body: string | null;
  drive: string | null;
  source: "flat_file" | "api";
  /** NHTSA's VehicleId for a captured row; the flat file has none. */
  vehicleId: number | null;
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
    dataset: typeof FLAT_FILE_DATASET | typeof API_DATASET;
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

interface Variant { description: string; vehicleId: number | null; row: Record<string, unknown>; evidence: NhtsaVariantEvidence }

const FIELDS = ["body", "drive", "release", "overall", "frontDriver", "frontPassenger", "frontOverall", "sideDriver", "sidePassenger", "sideBarrier", "sideFront", "sideRear", "sideOverall", "pole", "rollover", "rolloverRisk", "concerns", "tests", "source", "vehicleId", "description"];

function variantsOf(shard: NhtsaShard, year: string, model: string): Variant[] {
  const i = Object.fromEntries(FIELDS.map((f) => [f, shard.fields.indexOf(f)]));
  if (Object.values(i).some((n) => n < 0)) throw new Error("nhtsa_shard_fields");
  return (shard.years[year]?.[model] ?? []).map((r) => {
    const concerns = ((r[i.concerns] as [string, string][] | null) ?? []).map(([kind, text]) => ({ kind, text }));
    const tests = (r[i.tests] as (number | null)[] | null) ?? [null, null, null];
    const api = r[i.source] === "api";
    const body = api ? null : String(r[i.body] ?? ""), drive = api ? null : String(r[i.drive] ?? "");
    const description = api ? String(r[i.description] ?? "") : `${year} ${shard.make} ${model} ${body} ${drive}`.replace(/\s+/g, " ").trim();
    const vehicleId = api && Number.isInteger(r[i.vehicleId]) ? r[i.vehicleId] as number : null;
    const row: Record<string, unknown> = {
      OverallRating: published(r[i.overall]), FrontCrashDriversideRating: published(r[i.frontDriver]),
      FrontCrashPassengersideRating: published(r[i.frontPassenger]),
      "combinedSideBarrierAndPoleRating-Front": published(r[i.sideFront]), "combinedSideBarrierAndPoleRating-Rear": published(r[i.sideRear]),
      RolloverRating: published(r[i.rollover]),
    };
    for (const c of concerns) row[`${c.kind}SafetyConcern`] = c.text;
    return {
      description,
      vehicleId,
      row,
      evidence: {
        description, body, drive, source: api ? "api" : "flat_file", vehicleId, productionRelease: Number(r[i.release]) || 1,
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
  const year = String(car.year ?? "").trim();
  if (nameKey(car.make) !== shard.make) return null;
  const listed = variantsOf(shard, year, nameKey(car.model));
  if (!listed.length) return null;
  // A captured model keeps NHTSA's VehicleIds. The flat file has none; the
  // shared matcher keys variants by one, so each flat row gets its position.
  const captured = listed.every((v) => v.vehicleId !== null);
  const list = listed.map((v, n) => ({ VehicleId: captured ? v.vehicleId! : n + 1, VehicleDescription: v.description }));
  const byId = new Map(list.map((v, n) => [v.VehicleId, listed[n]]));
  const read = new Set(nhtsaVariantsToRead(car, list));
  const candidates: NhtsaCandidate[] = list.map((v) => ({ ...v, row: read.has(v.VehicleId) ? byId.get(v.VehicleId)!.row : null }));
  const supplement = captured ? pinned.supplements?.find((s) => s.modelYears.includes(Number(year))) : undefined;
  if (captured && !supplement) return null;
  const retrievedAt = supplement?.retrievedAt ?? pinned.retrievedAt;
  const { record } = matchNhtsaCandidates({ ...car, year }, candidates, retrievedAt);
  const picked = record.vehicleIds.map((id) => byId.get(id)!);
  const carDrive = driveClass(car.drive);
  const byDrive = carDrive ? listed.filter((v) => fits(carDrive, driveClass(v.description))) : listed;
  const tieBreak = byDrive.some((v) => variantBodyConflict(v.description, car)) ? "body" as const : null;
  return {
    // source is NhtsaSafetyRecord's one allowed literal and stickerSafety prints
    // only NHTSA_SAFETY_VERSION records; the file or capture and the revision
    // are named in `reference`. Flat-file positions are not NHTSA VehicleIds,
    // so vehicleIds stays empty for them.
    ...record,
    vehicleIds: captured ? record.vehicleIds : [],
    reference: {
      dataset: captured ? API_DATASET : FLAT_FILE_DATASET, revision: pinned.revision,
      sourceUrl: supplement?.sourceUrl ?? pinned.sourceUrl, sourceSha256: supplement?.sourceSha256 ?? pinned.sourceSha256,
      retrievedAt, tieBreak, variants: picked.map((v) => v.evidence),
    },
  };
}
