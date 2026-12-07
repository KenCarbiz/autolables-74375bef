import { describe, expect, it } from "vitest";
import {
  driveClass, lookupNhtsaSafety, nhtsaLookupDue, ratingsFromVehicle, stickerSafety,
  NHTSA_RETRY_MS, NHTSA_SAFETY_VERSION, type NhtsaClient,
} from "../../../supabase/functions/_shared/nhtsaSafety.ts";
import { enrichEpaRecord, epaEnrichmentDue, smogFromEmissions, EPA_EMISSIONS_VERSION } from "../../../supabase/functions/_shared/epaLookup.ts";
import type { EpaClient } from "../../../supabase/functions/_shared/epaMatch.ts";

// Field names follow the SafetyRatings VehicleId response shape; they must be
// confirmed against a live response from staging before release.
const rated = (o: Partial<Record<string, string>> = {}) => ({
  OverallRating: "5", FrontCrashDriversideRating: "4", FrontCrashPassengersideRating: "4",
  "combinedSideBarrierAndPoleRating-Front": "5", "combinedSideBarrierAndPoleRating-Rear": "5",
  OverallSideCrashRating: "5", RolloverRating: "4", ...o,
});

const api = (variants: [number, string][], rows: Record<number, Record<string, unknown> | null>): NhtsaClient & { calls: number[] } => {
  const calls: number[] = [];
  return {
    calls,
    variants: async () => variants.map(([VehicleId, VehicleDescription]) => ({ VehicleId, VehicleDescription })),
    vehicle: async (id) => { calls.push(id); return rows[id] ?? null; },
  };
};
const car = { year: "2023", make: "INFINITI", model: "QX50", drive: "AWD" };
const now = () => "2026-12-07T14:00:00.000Z";

describe("NHTSA seat ratings", () => {
  it("reads the combined barrier-and-pole seat values, never the overall side rating", () => {
    const r = ratingsFromVehicle(rated({ "combinedSideBarrierAndPoleRating-Rear": "3", OverallSideCrashRating: "5" }));
    expect(r).toEqual({ overall: 5, frontalDriver: 4, frontalPassenger: 4, sideFront: 5, sideRear: 3, rollover: 4 });
  });
  it("keeps Not Rated distinct from a missing field", () => {
    const r = ratingsFromVehicle(rated({ RolloverRating: "Not Rated", "combinedSideBarrierAndPoleRating-Rear": undefined }));
    expect(r.rollover).toBe("not_rated");
    expect(r.sideRear).toBeNull();
  });
  it("classifies drive wording", () => {
    expect(driveClass("2023 INFINITI QX50 SUV AWD")).toBe("all");
    expect(driveClass("SUV FWD")).toBe("front");
    expect(driveClass("PICKUP 2WD")).toBe("two");
    expect(driveClass("4 DR")).toBeNull();
  });
});

describe("lookupNhtsaSafety", () => {
  it("verifies the single variant matching the decoded drive", async () => {
    const a = api([[1, "2023 INFINITI QX50 SUV FWD"], [2, "2023 INFINITI QX50 SUV AWD"]], { 1: rated({ OverallRating: "4" }), 2: rated() });
    const r = await lookupNhtsaSafety(car, a, now);
    expect(r.status).toBe("verified");
    expect(r.matchEvidence).toBe("single_variant");
    expect(r.vehicleIds).toEqual([2]);
    expect(a.calls).toEqual([2]);
    expect(stickerSafety(r)).toEqual({ safety: { overall: 5, frontalDriver: 4, frontalPassenger: 4, sideFront: 5, sideRear: 5, rollover: 4 } });
  });
  it("verifies several variants only when every rating agrees", async () => {
    const same = await lookupNhtsaSafety({ ...car, drive: null }, api([[1, "SUV FWD"], [2, "SUV AWD"]], { 1: rated(), 2: rated() }), now);
    expect(same.status).toBe("verified");
    expect(same.matchEvidence).toBe("all_candidates_agree");
    const differ = await lookupNhtsaSafety({ ...car, drive: null }, api([[1, "SUV FWD"], [2, "SUV AWD"]], { 1: rated(), 2: rated({ RolloverRating: "3" }) }), now);
    expect(differ.status).toBe("manual_review");
    expect(stickerSafety(differ)).toEqual({});
  });
  it("treats an unlisted model as unmatched, never Not Rated", async () => {
    const r = await lookupNhtsaSafety(car, api([], {}), now);
    expect(r.status).toBe("unmatched");
    expect(stickerSafety(r)).toEqual({});
  });
  it("reports Not Rated only when NHTSA lists every seat as Not Rated", async () => {
    const all = Object.fromEntries(Object.keys(rated()).map((k) => [k, "Not Rated"]));
    const r = await lookupNhtsaSafety(car, api([[7, "SUV AWD"]], { 7: all }), now);
    expect(r.status).toBe("not_rated");
    expect(stickerSafety(r)).toEqual({ nhtsaNotRated: true });
  });
  it("holds an incomplete record instead of printing a gap as Not Rated", async () => {
    const r = await lookupNhtsaSafety(car, api([[7, "SUV AWD"]], { 7: rated({ RolloverRating: undefined }) }), now);
    expect(r.status).toBe("manual_review");
    expect(r.matchEvidence).toBe("incomplete_record");
    expect(stickerSafety(r)).toEqual({});
  });
  it("marks a failed request unavailable and retries it after a day", async () => {
    const broken: NhtsaClient = { variants: async () => { throw new Error("nhtsa_503"); }, vehicle: async () => null };
    const r = await lookupNhtsaSafety(car, broken, now);
    expect(r.status).toBe("unavailable");
    const t = Date.parse(r.checkedAt);
    expect(nhtsaLookupDue(r, t + NHTSA_RETRY_MS - 1)).toBe(false);
    expect(nhtsaLookupDue(r, t + NHTSA_RETRY_MS)).toBe(true);
  });
  it("never refetches a verified record of the current version", () => {
    expect(nhtsaLookupDue({ status: "verified", version: NHTSA_SAFETY_VERSION, checkedAt: now() })).toBe(false);
    expect(nhtsaLookupDue({ status: "verified", version: "nhtsa-safety-v0", checkedAt: now() })).toBe(true);
    expect(nhtsaLookupDue(null)).toBe(true);
  });
});

describe("EPA smog and 5-year enrichment", () => {
  it("prints smog only when every certification record agrees", () => {
    expect(smogFromEmissions([{ efid: "A", salesArea: "3", score: "5" }, { efid: "B", salesArea: "7", score: 5 }]))
      .toMatchObject({ smogScore: 5, smogStatus: "verified" });
    expect(smogFromEmissions([{ efid: "A", score: 5 }, { efid: "B", score: 7 }])).toMatchObject({ smogScore: null, smogStatus: "unresolved" });
    expect(smogFromEmissions([{ efid: "A", score: -1 }])).toMatchObject({ smogScore: null, smogStatus: "unavailable" });
    expect(smogFromEmissions([])).toMatchObject({ smogScore: null, smogStatus: "unavailable" });
  });
  it("keeps the sign of youSaveSpend and treats -1 scores as missing", async () => {
    const client: EpaClient = {
      models: async () => [], options: async () => [],
      vehicle: async () => ({ id: 45885, youSaveSpend: -1250, feScore: -1 }),
      emissions: async () => [{ efid: "PNSXV02.0R7A", salesArea: "3", score: 5 }],
    };
    const r = await enrichEpaRecord({ vehicleId: 45885 }, client);
    expect(r).toMatchObject({ fiveYearCostDifference: -1250, feScore: null, smogScore: 5, smogStatus: "verified", emissionsVersion: EPA_EMISSIONS_VERSION });
  });
  it("keeps the rest of the record when the emissions read fails", async () => {
    const client: EpaClient = {
      models: async () => [], options: async () => [],
      vehicle: async () => ({ id: 1, youSaveSpend: 0, feScore: 6 }),
      emissions: async () => { throw new Error("fueleconomy_500"); },
    };
    const r = await enrichEpaRecord({ vehicleId: 1 }, client);
    expect(r).toMatchObject({ fiveYearCostDifference: 0, feScore: 6, smogScore: null, smogStatus: "unavailable" });
  });
  it("enriches a saved verified record once", () => {
    expect(epaEnrichmentDue({ vehicleId: 45885, combined: 25 })).toBe(true);
    expect(epaEnrichmentDue({ vehicleId: 45885, emissionsVersion: EPA_EMISSIONS_VERSION })).toBe(false);
    expect(epaEnrichmentDue({ error: "no_model_match" })).toBe(false);
    expect(epaEnrichmentDue(null)).toBe(false);
  });
});
