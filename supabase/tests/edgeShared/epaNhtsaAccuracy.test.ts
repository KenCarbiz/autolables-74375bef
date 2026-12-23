// EPA and NHTSA reference matching. Every vehicle, id and figure here is
// synthetic, written in the shape of EPA's vehicles.csv and NHTSA's answers.
import { describe, expect, it, vi, afterEach } from "vitest";
import * as pdfLib from "pdf-lib";
import {
  matchEpa, matchEpaCandidates, type EpaCandidate, type EpaClient, type ListingFacts,
} from "../../functions/_shared/epaMatch.ts";
import { epaFactsFrom, fuelEconomyGov, lookupEpa } from "../../functions/_shared/epaLookup.ts";
import { epaReferenceIndex, menuOptionText, type EpaShard } from "../../functions/instant-vin/epaIndex.ts";
import { buildEpa, EMISSIONS_FIELDS, EPA_FIELDS } from "../../../scripts/reference/lib/epa.mjs";
import { VEHICLE_COLUMNS } from "../../../scripts/reference/fixtures/epa-fixture.mjs";
import {
  lookupNhtsaSafety, matchNhtsaCandidates, nhtsaBodyGuard, nhtsaLookupDue, variantBodyConflict, type NhtsaClient,
} from "../../functions/_shared/nhtsaSafety.ts";
import { composeInstantVin } from "../../functions/instant-vin/contract.ts";
import { runInstantVin, type InstantVinDeps } from "../../functions/instant-vin/service.ts";
import { INSTANT_VIN_FIXTURES } from "../../functions/instant-vin/fixtures.ts";
import { runRenderPipeline } from "../../../src/lib/factorySticker/render/contract";
import type { PdfLibModule } from "../../../src/lib/factorySticker/render/toPdf";

const NOW = "2026-12-22T00:00:00.000Z";

// Every documented vehicles.csv column, in the documentation's order (the builder reads by name).
const HEADER = (VEHICLE_COLUMNS as string[]).join(",");
type Row = Partial<Record<string, string>> & { id: string; model: string };
const csv = (rows: Row[]) => [HEADER, ...rows.map((r) => HEADER.split(",").map((h) => {
  const v = ({ year: "2025", make: "Testcar", trany: "Automatic (S8)", drive: "Front-Wheel Drive", cylinders: "4", displ: "2.0", fuelType: "Regular", fuelType1: "Regular Gasoline", city08: "28", highway08: "36", comb08: "31", co2TailpipeGpm: "287", ghgScore: "6", feScore: "6", fuelCost08: "1600", youSaveSpend: "500", ...r } as Record<string, string>)[h] ?? "";
  return /[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}).join(","))].join("\n");

const ROWS: Row[] = [
  // Gasoline: two engines and two drives under one model year.
  { id: "101", model: "Aria FWD", displ: "2.0" },
  { id: "102", model: "Aria FWD", displ: "2.5", city08: "26", highway08: "34", comb08: "29", co2TailpipeGpm: "307" },
  { id: "103", model: "Aria AWD", displ: "2.0", drive: "All-Wheel Drive", city08: "26", highway08: "33", comb08: "29", co2TailpipeGpm: "305" },
  // Same MPG, different gearbox and CO2.
  { id: "111", model: "Brio", trany: "Automatic (S8)", co2TailpipeGpm: "287" },
  { id: "112", model: "Brio", trany: "Manual 6-spd", co2TailpipeGpm: "291" },
  // Turbo and non-turbo of one size.
  { id: "121", model: "Cadenza", tCharger: "T", city08: "25", comb08: "29" },
  { id: "122", model: "Cadenza" },
  { id: "131", model: "Diesel Hauler 4WD", drive: "4-Wheel Drive", cylinders: "6", displ: "3.0", fuelType: "Diesel", fuelType1: "Diesel", atvType: "Diesel", city08: "22", highway08: "27", comb08: "24", co2TailpipeGpm: "424", ghgScore: "4" },
  { id: "141", model: "Eco Hybrid", trany: "Automatic (variable gear ratios)", atvType: "Hybrid", city08: "51", highway08: "47", comb08: "49", co2TailpipeGpm: "181", ghgScore: "9" },
  { id: "151", model: "Flux Plug-in Hybrid", atvType: "Plug-in Hybrid", fuelType: "Regular Gas and Electricity", fuelType2: "Electricity", city08: "36", highway08: "35", comb08: "36", combA08: "82", combE: "41", rangeA: "37", charge240: "4.0", co2TailpipeGpm: "82", co2TailpipeAGpm: "0", ghgScore: "8" },
  { id: "161", model: "Glide EV", trany: "Automatic (A1)", cylinders: "", displ: "", fuelType: "Electricity", fuelType1: "Electricity", atvType: "EV", city08: "132", highway08: "110", comb08: "121", combE: "27.9", range: "303", charge240: "8.5", co2TailpipeGpm: "0", ghgScore: "10", fuelCost08: "700", youSaveSpend: "5000" },
  // EPA's -1 sentinels.
  { id: "171", model: "Husk", co2TailpipeGpm: "-1", ghgScore: "-1", feScore: "-1" },
  { id: "181", model: "Ion CX-5", drive: "All-Wheel Drive", co2TailpipeGpm: "300" },
  { id: "182", model: "Ion CX-50 4WD", drive: "4-Wheel Drive", city08: "24", comb08: "26" },
  { id: "191", model: "Jolt 4Dr" },
  { id: "192", model: "Jolt 5Dr", city08: "27", comb08: "30" },
];
const EMISSIONS = "id,efid,salesArea,score\n101,A,3,5\n161,B,3,10\n151,C,3,7\n151,D,7,5";
const failedChecks = (b: { checks: { name: string; ok: boolean }[] }) => b.checks.filter((c) => !c.ok).map((c) => c.name);
/** The one EPA builder (scripts/reference) to the model-year shard reference/epa.ts reads. */
function shardFrom(vehicles: string, emissions = "id,efid,salesArea,score\n"): EpaShard {
  const b = buildEpa(vehicles, emissions, { minYear: 2025, requireEveryYear: false });
  if (!b.ok) throw new Error(`epa_build_rejected:${failedChecks(b).join(",")}`);
  const y = b.years[2025];
  const rows = Object.values(y.makes as Record<string, Record<string, unknown[]>>).reduce((n, m) => n + Object.values(m).reduce((k, r) => k + r.length, 0), 0);
  return { schema: 1, dataset: "epa_vehicles", revision: "test", year: 2025, fields: EPA_FIELDS, emissions_fields: EMISSIONS_FIELDS, rows, makes: y.makes, emissions: y.emissions };
}
const INDEX = epaReferenceIndex(shardFrom(csv(ROWS), EMISSIONS), "2026-12-01");
const list = INDEX.candidates("2025", "Testcar");
const facts = (o: Partial<ListingFacts> & { model: string }): ListingFacts =>
  ({ year: "2025", make: "Testcar", trim: null, liters: null, drive: null, powertrain: "gas", ...o });
const outcome = (o: Parameters<typeof facts>[0], l: EpaCandidate[] = list) => matchEpaCandidates(facts(o), l);
const id = (r: ReturnType<typeof matchEpaCandidates>) => (r.status === "matched" ? String(r.vehicle.id) : `${r.status}:${r.refused}`);

/** A client that fails the test if the network would have been used. */
const noNetwork: EpaClient = {
  models: async () => { throw new Error("network used"); }, options: async () => { throw new Error("network used"); },
  vehicle: async () => { throw new Error("network used"); }, emissions: async () => { throw new Error("network used"); },
};
const look = (model: string, mc: Record<string, unknown>) => lookupEpa({ ymm: `2025 Testcar ${model}`, trim: null, mc }, noNetwork, INDEX);

afterEach(() => vi.unstubAllGlobals());

describe("local EPA index", () => {
  it("writes the menu's option text", () => {
    expect(menuOptionText({ trany: "Automatic (S8)", cylinders: "4", displ: "2.5", tCharger: "T" })).toBe("Auto (S8), 4 cyl, 2.5 L, Turbo");
    expect(menuOptionText({ trany: "Manual 6-spd", cylinders: "6", displ: "3", sCharger: "S" })).toBe("Man 6-spd, 6 cyl, 3.0 L, SC");
  });
  it("refuses a file that is not vehicles.csv or is cut short", () => {
    const opts = { minYear: 2025, requireEveryYear: false };
    expect(failedChecks(buildEpa("id,year\n1,2025", "id,efid,salesArea,score\n", opts))).toEqual(["required_columns"]);
    expect(failedChecks(buildEpa(`${HEADER}\n1,2025,Testcar`, "id,efid,salesArea,score\n", opts))).toContain("row_shape");
    expect(failedChecks(buildEpa(HEADER, "id,efid,salesArea,score\n", opts))).toEqual(["span_coverage"]);
  });
  it("reads quoted fields", () => {
    const shard = shardFrom(csv([{ id: "1", model: 'Sport, "S"' }]));
    expect(Object.keys(shard.makes.Testcar)).toEqual(['Sport, "S"']);
    expect(epaReferenceIndex(shard, "2026-12-01").candidates("2025", "Testcar")[0].model).toBe('Sport, "S"');
  });
  it("answers without a request and dates the figures by the file", async () => {
    const r = await look("Aria", { engine: "2.0L I4", drivetrain: "FWD", powertrain_type: "Combustion" });
    expect(r).toMatchObject({ vehicleId: 101, combined: 31, co2TailpipeGpm: 287, ghgScore: 6, smogScore: 5, smogStatus: "verified", checkedAt: "2026-12-01", referenceSource: "vehicles_csv" });
  });
  it("asks the service only when the index has no such model", async () => {
    const models = vi.fn(async () => []);
    const api = { ...noNetwork, models };
    expect(await lookupEpa({ ymm: "2025 Testcar Zephyr", trim: null, mc: {} }, api, INDEX)).toEqual({ error: "no_model_match" });
    expect(models).toHaveBeenCalledTimes(1);
    expect(await lookupEpa({ ymm: "2025 Testcar Aria", trim: null, mc: { powertrain_type: "Combustion" } }, api, INDEX)).toEqual({ error: "ambiguous_option" });
    expect(models).toHaveBeenCalledTimes(1);
  });
});

describe("powertrains", () => {
  it("gasoline: tailpipe CO2 and ratings come from the record", async () => {
    expect(await look("Aria", { engine: "2.5L I4", drivetrain: "FWD", powertrain_type: "Combustion" }))
      .toMatchObject({ vehicleId: 102, co2TailpipeGpm: 307, ghgScore: 6, smogScore: null, smogStatus: "unavailable" });
  });
  it("diesel", async () => {
    expect(await look("Diesel Hauler", { engine: "3.0L V6", drivetrain: "4-Wheel Drive", fuel_type: "Diesel" }))
      .toMatchObject({ vehicleId: 131, combined: 24, co2TailpipeGpm: 424, ghgScore: 4, fuelType: "Diesel" });
  });
  it("hybrid", async () => {
    expect(await look("Eco", { engine: "2.0L I4", transmission: "CVT", powertrain_type: "HEV" }))
      .toMatchObject({ vehicleId: 141, city: 51, co2TailpipeGpm: 181, ghgScore: 9 });
  });
  it("plug-in hybrid: both fuels' figures, electric range, and disagreeing smog certifications stay unprinted", async () => {
    expect(await look("Flux", { engine: "2.0L I4", powertrain_type: "PHEV" })).toMatchObject({
      vehicleId: 151, combined: 36, gasCombinedMpg: 36, combinedMpge: 82, kwhPer100Miles: 41, electricRangeMiles: 37,
      totalRangeMiles: null, chargeTimeHours: 4, co2TailpipeGpm: 82, smogScore: null, smogStatus: "unresolved",
    });
  });
  it("EV: MPGe, kWh per 100 miles, range and a tailpipe CO2 of zero", async () => {
    const r = await look("Glide", { fuel_type: "Electric", powertrain_type: "BEV", transmission: "1-Speed Automatic" });
    expect(r).toMatchObject({ vehicleId: 161, combinedMpge: 121, kwhPer100Miles: 27.9, electricRangeMiles: 303, rangeMiles: 303, co2TailpipeGpm: 0, ghgScore: 10, smogScore: 10 });
  });
  it("missing data: EPA's -1 is absent, never zero or inferred", async () => {
    expect(await look("Husk", { powertrain_type: "Combustion" })).toMatchObject({ co2TailpipeGpm: null, ghgScore: null, feScore: null, smogScore: null });
  });
});

describe("ambiguity is returned, not resolved by guessing", () => {
  it("two engines", () => expect(id(outcome({ model: "Aria", drive: "2" }))).toBe("ambiguous:ambiguous_option"));
  it("AWD against FWD", () => {
    expect(id(outcome({ model: "Aria", liters: "2.0" }))).toBe("ambiguous:ambiguous_option");
    expect(id(outcome({ model: "Aria", liters: "2.0", drive: "4" }))).toBe("103");
    expect(id(outcome({ model: "Aria", liters: "2.0", drive: "2" }))).toBe("101");
  });
  it("equal MPG with different CO2 is still ambiguous, and says so", () => {
    const r = outcome({ model: "Brio" });
    expect(id(r)).toBe("ambiguous:ambiguous_option");
    expect(r.reasons).toEqual(["records 111,112 differ in co2TailpipeGpm"]);
  });
  it("transmission type and gear count settle it", () => {
    expect(id(outcome({ model: "Brio", trans: "manual" }))).toBe("112");
    expect(id(outcome({ model: "Brio", trans: "auto", speeds: 8 }))).toBe("111");
    expect(id(outcome({ model: "Brio", trans: "auto", speeds: 10 }))).toBe("no_match:no_option_match");
  });
  it("a decoded turbo takes the turbo record", () => {
    expect(id(outcome({ model: "Cadenza", turbo: true }))).toBe("121");
    expect(id(outcome({ model: "Cadenza" }))).toBe("ambiguous:ambiguous_option");
  });
  it("body style and doors", () => {
    expect(id(outcome({ model: "Jolt", body: "Hatchback", doors: 5 }))).toBe("192");
    expect(id(outcome({ model: "Jolt", body: "Sedan", doors: 4 }))).toBe("191");
    expect(id(outcome({ model: "Jolt" }))).toBe("ambiguous:ambiguous_option");
  });
  it("CX-5 never borrows the CX-50", () => {
    expect(id(outcome({ model: "Ion CX-5", drive: "4" }))).toBe("181");
    expect(id(outcome({ model: "Ion CX-5", drive: "4" }, list.filter((c) => c.model !== "Ion CX-5")))).toBe("no_match:no_model_match");
  });
  it("a sibling nameplate is not a variant", () => {
    const c = (model: string, v: string): EpaCandidate => ({ model, option: "Auto (S8), 4 cyl, 2.0 L", vehicle: { id: v, city08: 30, highway08: 38 } });
    expect(id(outcome({ model: "Corolla", drive: "4" }, [c("Corolla Cross AWD", "1")]))).toBe("no_match:no_model_match");
    expect(id(outcome({ model: "Corolla Cross", drive: "4" }, [c("Corolla Cross AWD", "1")]))).toBe("1");
    expect(id(outcome({ model: "Range Rover Velar" }, [c("Range Rover Sport", "2")]))).toBe("no_match:no_model_match");
  });
  it("identical records pick the lowest id whatever the order, and pool their smog", async () => {
    const twins = [{ id: "902", model: "Kite" }, { id: "901", model: "Kite" }];
    for (const rows of [twins, [...twins].reverse()]) {
      const d = shardFrom(csv(rows), "id,efid,salesArea,score\n901,A,3,5\n902,B,3,7");
      const r = await lookupEpa({ ymm: "2025 Testcar Kite", trim: null, mc: { powertrain_type: "Combustion" } }, noNetwork, epaReferenceIndex(d, "2026-12-01"));
      expect(r).toMatchObject({ vehicleId: 901, smogStatus: "unresolved", matchBasis: { equivalent_ids: ["902"] } });
    }
  });
  it("is the same answer in any candidate order", () => {
    for (const model of ["Aria", "Brio", "Cadenza", "Jolt"]) {
      expect(outcome({ model }, [...list].reverse())).toEqual(outcome({ model }));
    }
  });
  it("an unreadable record blocks the match instead of leaving the other one", async () => {
    const api: EpaClient = {
      models: async () => [{ text: "Aria", value: "Aria" }],
      options: async () => [{ text: "Auto (S8), 4 cyl, 2.0 L", value: "1" }, { text: "Auto (S8), 4 cyl, 2.0 L", value: "2" }],
      vehicle: async (v) => (v === "1" ? { id: "1", city08: 28 } : null),
    };
    expect(await matchEpa(facts({ model: "Aria" }), api)).toEqual({ refused: "record_unavailable" });
    expect(await lookupEpa({ ymm: "2025 Testcar Aria", trim: null, mc: { powertrain_type: "Combustion" } }, api))
      .toEqual({ error: "timeout_or_network", detail: "record_unavailable" });
  });
});

describe("decode facts", () => {
  it("reads a bare engine_size, a cylinder field and a two-word make", () => {
    expect(epaFactsFrom({ ymm: "2025 Land Rover Defender", trim: null, mc: { engine: "Inline 6 Turbo", engine_size: "3", cylinders: "6", transmission: "8-Speed Automatic", doors: "4" } }))
      .toMatchObject({ make: "Land Rover", model: "Defender", liters: "3.0", cylinders: 6, speeds: 8, cvt: false, turbo: true, doors: 4 });
  });
});

// fueleconomy.gov answered 503 "Site Down for Maintenance" on 2026-12-22.
const outage = () => {
  // jsdom has no AbortSignal.timeout; Deno, where this runs, does.
  vi.stubGlobal("AbortSignal", Object.assign(AbortSignal, { timeout: AbortSignal.timeout ?? (() => new AbortController().signal) }));
  vi.stubGlobal("fetch", vi.fn(async () => new Response("<title>Site Down for Maintenance</title>", { status: 503 })));
};

describe("EPA unavailable", () => {
  it("is an explicit reason with no figures", async () => {
    outage();
    expect(await lookupEpa({ ymm: "2025 Testcar Aria", trim: null, mc: {} }, fuelEconomyGov))
      .toEqual({ error: "timeout_or_network", detail: "fueleconomy_503" });
  });
  it("the local index still answers during an outage", async () => {
    outage();
    expect(await lookupEpa({ ymm: "2025 Testcar Husk", trim: null, mc: { powertrain_type: "Combustion" } }, fuelEconomyGov, INDEX))
      .toMatchObject({ vehicleId: 171 });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does not stop the sticker preview, and prints no EPA figure", async () => {
    outage();
    let printed: unknown = "not rendered";
    const deps: InstantVinDeps = {
      now: () => NOW,
      authorize: async () => ({ tenantId: "t1", via: "member" }),
      switches: async () => ({ master: true, rooftop: true, automaticMiss: true }),
      inventory: async () => "confirmed_miss",
      decode: async (_t, vin) => ({ ok: true, payload: INSTANT_VIN_FIXTURES[vin], fixture: true }),
      epa: ({ ymm, trim }) => lookupEpa({ ymm, trim, mc: {} }, fuelEconomyGov),
      nhtsa: async () => null,
      // Without a session key the PDF rides in the one paid answer, so the full render path draws it too.
      render: (data, theme) => { printed = data.epa; return runRenderPipeline(data, theme, pdfLib as unknown as PdfLibModule); },
      renderPreview: async (data, theme) => {
        printed = data.epa;
        const r = await runRenderPipeline(data, theme, pdfLib as unknown as PdfLibModule);
        return { previewSvg: r.previewSvg, pages: r.layout.pages, fitOk: r.layout.fit.ok };
      },
      sessionKey: null, sessionTtlMs: 1800000, enrichBudgetMs: 2000, enrichFullBudgetMs: 4000,
      inflight: new Map(),
      log: () => {},
    };
    const out = await runInstantVin({ vin: "5N1DL1FS7TC000017" }, deps);
    expect(out.body.result?.epa).toEqual({ status: "source_unavailable", reason: "timeout_or_network", detail: "fueleconomy_503" });
    expect(out.body.sticker?.preview_svg).toContain("<svg");
    expect(out.body.state).toBe("partial");
    expect(printed).toBeNull();
  });
});

const stars = (o: Record<string, string> = {}) => ({
  OverallRating: "5", FrontCrashDriversideRating: "4", FrontCrashPassengersideRating: "4",
  "combinedSideBarrierAndPoleRating-Front": "5", "combinedSideBarrierAndPoleRating-Rear": "5", RolloverRating: "4", ...o,
});
const variants = (...d: [number, string, Record<string, unknown> | null][]) =>
  d.map(([VehicleId, VehicleDescription, row]) => ({ VehicleId, VehicleDescription, row }));
const car = { year: "2025", make: "Testcar", model: "Aria", drive: "FWD" };
// Description shapes as api.nhtsa.gov writes them ("4 DR FWD", "C RWD", "PU/CC 4WD").
const SEDAN_ONLY = variants([1, "2025 Testcar Aria 4 DR FWD", stars()]);

describe("NHTSA matching", () => {
  it("never puts a sedan's stars on the hatchback", () => {
    const r = matchNhtsaCandidates({ ...car, body: "Hatchback", doors: 5 }, SEDAN_ONLY, NOW);
    expect(r.status).toBe("no_match");
    expect(r.record).toMatchObject({ status: "unmatched", matchEvidence: "no_body_match", ratings: null });
    expect(matchNhtsaCandidates({ ...car, body: "Sedan", doors: 4 }, SEDAN_ONLY, NOW).status).toBe("matched");
  });
  it("reads convertible, coupe and cab type", () => {
    expect(variantBodyConflict("2025 Testcar Pony C RWD", { body: "Coupe" })).toBe(true);
    expect(variantBodyConflict("2025 Testcar Pony C RWD", { body: "Convertible" })).toBe(false);
    expect(variantBodyConflict("2025 Testcar Pony 2 DR RWD", { body: "Convertible" })).toBe(true);
    expect(variantBodyConflict("2025 Testcar Hauler PU/EC 4WD", { body: "Pickup", cab: "Crew Cab" })).toBe(true);
    expect(variantBodyConflict("2025 Testcar Hauler PU/CC 4WD", { body: "Pickup", cab: "Crew Cab" })).toBe(false);
    expect(variantBodyConflict("2025 Testcar C-Class 4 DR RWD", { body: "Sedan" })).toBe(false);
  });
  it("holds differing releases and unread variants", () => {
    const two = variants([2, "SUV FWD Early Release", stars()], [3, "SUV FWD Later Release", stars({ RolloverRating: "3" })]);
    expect(matchNhtsaCandidates(car, two, NOW).status).toBe("ambiguous");
    expect(matchNhtsaCandidates(car, variants([2, "SUV FWD", stars()], [3, "SUV FWD", null]), NOW).status).toBe("ambiguous");
  });
  it("does not prove a drivetrain from the only one tested", () => {
    const r = matchNhtsaCandidates({ ...car, drive: null }, SEDAN_ONLY, NOW);
    expect(r.record).toMatchObject({ status: "manual_review", matchEvidence: "drive_unproven", ratings: null });
    expect(nhtsaLookupDue(r.record, Date.parse(NOW) + 2 * 86400000)).toBe(true);
  });
  it("is the same record in any order", () => {
    const two = variants([9, "SUV FWD", stars()], [4, "SUV FWD", stars()]);
    expect(matchNhtsaCandidates(car, [...two].reverse(), NOW)).toEqual(matchNhtsaCandidates(car, two, NOW));
    expect(matchNhtsaCandidates(car, two, NOW).record.vehicleIds).toEqual([4, 9]);
  });
  it("lookup reads only the variants that could be the car", async () => {
    const read: number[] = [];
    const api: NhtsaClient = {
      variants: async () => [{ VehicleId: 1, VehicleDescription: "4 DR FWD" }, { VehicleId: 2, VehicleDescription: "5 HB FWD" }],
      vehicle: async (v) => { read.push(v); return stars(); },
    };
    const r = await lookupNhtsaSafety({ ...car, body: "Hatchback", doors: 5 }, api, () => NOW);
    expect(r).toMatchObject({ status: "verified", vehicleIds: [2] });
    expect(read).toEqual([2]);
  });
  it("the composed report drops stars looked up without the body style", () => {
    const rec = matchNhtsaCandidates(car, SEDAN_ONLY, NOW).record;
    const payload = { ...INSTANT_VIN_FIXTURES["5N1DL1FS7TC000017"], body_type: "Hatchback", doors: "5" };
    const out = composeInstantVin({ vin: "5N1DL1FS7TC000017", payload, epa: null, nhtsa: rec, now: NOW });
    expect(out.result.nhtsa).toEqual({ status: "ambiguous", reason: "no_body_match" });
    expect(out.render?.data.safety).toBeUndefined();
    expect(nhtsaBodyGuard(rec, { body: "Sedan", doors: 4 })).toBe(rec);
  });
});

describe("fuel cost: original label against current estimate", () => {
  const compose = (year: string, epa: Record<string, unknown>) => composeInstantVin({
    vin: "5N1DL1FS7TC000017", payload: { ...INSTANT_VIN_FIXTURES["5N1DL1FS7TC000017"], year }, nhtsa: null, now: NOW,
    epa: {
      vehicleId: 1, matchedOption: "x", city: 22, highway: 28, combined: 24, annualFuelCost: 2450, co2TailpipeGpm: 368, ghgScore: 5,
      rangeMiles: null, fuelType: "Premium", atvType: null, fiveYearCostDifference: -750, matchBasis: {} as never,
      matcherVersion: "epa-match-v8", source: "fueleconomy.gov", checkedAt: NOW, ...epa,
    },
  });
  const cost = (r: ReturnType<typeof compose>) => (r.result.epa.status === "matched" ? r.result.epa.fuel_cost : undefined);

  it("gives both, each named", () => {
    const c = cost(compose("2026", {}))!;
    expect(c.current_estimate).toEqual({ annual_usd: 2450, five_year_difference_usd: -750, covers: "all_fuels", as_of: NOW });
    expect(c.sticker).toMatchObject({ basis: "original_label_reconstruction" });
    expect(c.sticker!.annual_usd).not.toBe(2450);
  });
  it("labels a year with no EPA letter on file as current", () => {
    expect(cost(compose("2024", {}))!.sticker).toEqual({ basis: "current_estimate", annual_usd: 2450, five_year_difference_usd: -750, source: null });
  });
  it("gives no whole-vehicle five-year figure for a plug-in", () => {
    const c = cost(compose("2026", { atvType: "Plug-in Hybrid", fuelType: "Premium Gas or Electricity" }))!;
    expect(c.current_estimate).toMatchObject({ five_year_difference_usd: null, covers: "conventional_fuel_only" });
    expect(c.sticker!.basis).toBe("current_estimate");
  });
});
