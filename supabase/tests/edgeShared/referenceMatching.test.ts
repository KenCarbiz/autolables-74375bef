// @vitest-environment node
// Exact configuration matching: the bundled index decides with the same
// epa-match-v8 and NHTSA rules as the live lookups, and refuses where the
// configuration is ambiguous. Proven on the ten authentic INFINITI decodes
// (src/lib/factorySticker/__acceptance__/infinitiQx) and on placeholder rows.
//
// Every EPA row in this file is a PLACEHOLDER (ids 99xxxxx, invented figures,
// make TESTMAKE or the INFINITI model names only): fueleconomy.gov was down
// when this was written, and the rows exist to exercise the matcher. They are
// never written to data/reference. NHTSA answers come from the committed index
// and the stored api.nhtsa.gov capture.
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { configureReference, referenceNhtsa, type ReferenceNhtsaRecord } from "../../functions/instant-vin/reference/index.ts";
import { epaFromShard, localEpaClient, type EpaShard } from "../../functions/instant-vin/reference/epa.ts";
import type { ActiveReferenceDataset } from "../../functions/instant-vin/reference/store.ts";
import { lookupEpa, epaFactsFrom } from "../../functions/_shared/epaLookup.ts";
import { lookupNhtsaSafety, type NhtsaClient } from "../../functions/_shared/nhtsaSafety.ts";
import { decodedFactsFrom } from "../../functions/_shared/neovinRecovery.ts";
import { INFINITI_QX_REFERENCES, type Stars } from "../../../src/lib/factorySticker/__acceptance__/infinitiQx/references.ts";

const REPO = resolve(__dirname, "../../..");
const PAYLOADS = JSON.parse(gunzipSync(readFileSync(join(REPO, "src/lib/factorySticker/__acceptance__/infinitiQx/neovin.json.gz"))).toString("utf8")) as Record<string, Record<string, unknown>>;
const CAPTURE = JSON.parse(gunzipSync(readFileSync(join(REPO, "data/reference/nhtsa_api/api-2027-20261223-348e1259.json.gz"))).toString("utf8")) as { responses: Record<string, { Results?: Record<string, unknown>[] }>; finished_at: string };

afterEach(() => configureReference());

const carOf = (p: Record<string, unknown>) => ({
  year: String(p.year), make: String(p.make), model: String(p.model), drive: String(p.drivetrain),
  body: p.body_type == null ? null : String(p.body_type), doors: p.doors == null ? null : String(p.doors), cab: p.cab_type == null ? null : String(p.cab_type),
});

const enc = encodeURIComponent;
/** NHTSA's own answers as captured, served the way api.nhtsa.gov serves them. */
const captured: NhtsaClient = {
  variants: async (year, make, model) => CAPTURE.responses[`/modelyear/${enc(year)}/make/${enc(make)}/model/${enc(model)}`]?.Results ?? [],
  vehicle: async (id) => CAPTURE.responses[`/VehicleId/${enc(String(id))}`]?.Results?.[0] ?? null,
};

describe("NHTSA on the ten INFINITI decodes", () => {
  const printed = (s: Stars) => (s === null ? "not_rated" : s);

  it("every 2027 decode is answered locally exactly as lookupNhtsaSafety answers over NHTSA's captured responses", async () => {
    for (const ref of INFINITI_QX_REFERENCES.filter((r) => String(PAYLOADS[r.vin].year) === "2027")) {
      const car = carOf(PAYLOADS[ref.vin]);
      const local = await referenceNhtsa(car) as ReferenceNhtsaRecord;
      const live = await lookupNhtsaSafety(car, captured, () => CAPTURE.finished_at);
      const { reference: _r, ...rest } = local;
      expect(rest, ref.vin).toEqual(live);
    }
  });

  it("agrees with the printed stars wherever NHTSA had published them when the copy was printed", async () => {
    const verdicts: [string, string, string][] = [];
    for (const ref of INFINITI_QX_REFERENCES) {
      const p = PAYLOADS[ref.vin];
      const r = await referenceNhtsa(carOf(p));
      const want = Object.fromEntries(Object.entries(ref.nhtsa).map(([k, v]) => [k, printed(v)]));
      verdicts.push([ref.vin, `${ref.titleYear} ${ref.model} ${ref.titleTrim}`, !r ? "not_covered" : JSON.stringify(r.ratings) === JSON.stringify(want) ? "agree" : `differs:${r.status}`]);
    }
    expect(verdicts).toEqual([
      ["5N1AC0EX8VC610764", "2027 QX65 LUXE AWD", "agree"],
      ["5N1AC0FX8VC613601", "2027 QX65 SPORT AWD", "agree"],
      ["5N1AC0JY4VC613899", "2027 QX65 AUTOGRAPH AWD", "agree"],
      // These two copies print every seat Not Rated; NHTSA has since published
      // 4-star frontal and rollover ratings for the 2027 QX60 AWD (VehicleId
      // 22602), which the other two QX60 copies already print.
      ["5N1AL1F86VC331178", "2027 QX60 LUXE AWD", "differs:verified"],
      ["5N1AL1F99VC350574", "2027 QX60 SPORT AWD", "agree"],
      ["5N1AL1HZ6VC346379", "2027 QX60 AUTOGRAPH AWD", "differs:verified"],
      ["5N1AL1HZ8VC350739", "2027 QX60 AUTOGRAPH AWD", "agree"],
      ["JN8AZ3BE9V9730002", "2027 QX80 LUXE 4WD", "agree"],
      ["JN8AZ3CC5T9624253", "2026 QX80 AUTOGRAPH 4WD", "agree"],
      ["JN8AZ3DB4V9470496", "2027.5 QX80 SPORT 4WD", "agree"],
    ]);
  });

  it("uses only the tested variant whose drive the decode states, and holds when the drive is unknown", async () => {
    const qx60 = carOf(PAYLOADS["5N1AL1F99VC350574"]);
    expect(await referenceNhtsa(qx60)).toMatchObject({ vehicleIds: [22602], matchEvidence: "single_variant" });
    expect(await referenceNhtsa({ ...qx60, drive: "FWD" })).toMatchObject({ vehicleIds: [22603], matchEvidence: "single_variant" });
    // FWD and AWD agree on every printed seat, so an unknown drive still rates; the QX65's single tested drive does not.
    expect(await referenceNhtsa({ ...qx60, drive: null })).toMatchObject({ status: "verified", matchEvidence: "all_candidates_agree", vehicleIds: [22602, 22603] });
    expect(await referenceNhtsa({ ...carOf(PAYLOADS["5N1AC0EX8VC610764"]), drive: null })).toMatchObject({ status: "manual_review", matchEvidence: "drive_unproven", vehicleIds: [22604] });
    // A body is set aside only on a stated conflict: "SUV ICE AWD" states no door count or roof to contradict.
    expect(await referenceNhtsa({ ...qx60, body: "Convertible" })).toMatchObject({ status: "verified", matchEvidence: "single_variant" });
    expect(await referenceNhtsa({ ...qx60, body: "Convertible" })).toEqual(await lookupNhtsaSafety({ ...qx60, body: "Convertible" }, captured, () => CAPTURE.finished_at).then((r) => ({ ...r, reference: expect.anything() })));
  });
});

// ---- EPA ---------------------------------------------------------------------

const FIELDS = ["id", "model", "baseModel", "trany", "drive", "displ", "cylinders", "eng_dscr", "tCharger", "sCharger", "fuelType", "fuelType1", "fuelType2", "atvType",
  "city08", "highway08", "comb08", "cityA08", "highwayA08", "combA08", "cityE", "highwayE", "combE", "range", "rangeA", "co2TailpipeGpm", "co2TailpipeAGpm",
  "ghgScore", "feScore", "fuelCost08", "fuelCostA08", "youSaveSpend", "charge240"];
type Row = Partial<Record<(typeof FIELDS)[number], string>> & { id: string };
const GAS = { fuelType: "Premium", fuelType1: "Premium Gasoline", trany: "Automatic (S9)" };
const row = (o: Row) => FIELDS.map((f) => (o as Record<string, string>)[f] ?? "");
const shardOf = (year: number, makes: Record<string, Record<string, Row[]>>): EpaShard => ({
  schema: 1, dataset: "epa_vehicles", revision: "placeholder", year, fields: FIELDS, emissions_fields: ["efid", "salesArea", "score", "standard"],
  rows: Object.values(makes).reduce((n, m) => n + Object.values(m).reduce((k, r) => k + r.length, 0), 0),
  makes: Object.fromEntries(Object.entries(makes).map(([mk, models]) => [mk, Object.fromEntries(Object.entries(models).map(([m, rs]) => [m, rs.map(row)]))])),
  emissions: {},
});
const PIN: ActiveReferenceDataset = { revision: "placeholder", retrievedAt: "2026-12-23T00:00:00.000Z", sourceUrl: "placeholder", sourceSha256: "placeholder", modelYears: [2025, 2027], schema: 1, shardKey: "model_year", rows: 0, shards: {} };

const strip = (x: unknown) => {
  if (!x || typeof x !== "object") return x;
  const { checkedAt: _c, reference: _r, referenceSource: _s, ...rest } = x as Record<string, unknown>;
  return rest;
};
/** Local (the shard handed to lookupEpa as its index) and live (the same rows served as fueleconomy.gov's menus) for one decode. */
async function bothWays(shard: EpaShard, payload: Record<string, unknown>) {
  const facts = { ymm: `${payload.year} ${payload.make} ${payload.model}`, trim: payload.trim == null ? null : String(payload.trim), payload };
  const local = await epaFromShard(shard, facts, PIN);
  const mc = { ...decodedFactsFrom(payload, { snapshotId: null, decodedAt: null }), powertrain_type: payload.powertrain_type, trim: facts.trim } as unknown as Record<string, unknown>;
  const live = await lookupEpa({ ymm: facts.ymm, trim: facts.trim, mc }, localEpaClient(shard, null));
  return { local, live: "error" in live && live.error === "no_model_match" ? null : live };
}
const verdict = (r: unknown) => (!r ? "not_covered" : "error" in (r as object) ? (r as { error: string }).error : String((r as { vehicleId: number }).vehicleId));

describe("EPA on the ten INFINITI decodes (placeholder EPA rows)", () => {
  const INFINITI = (extra: Record<string, Row[]> = {}) => ({
    INFINITI: {
      "QX60 AWD": [
        { id: "9900101", ...GAS, drive: "All-Wheel Drive", displ: "2.0", cylinders: "4", tCharger: "T", city08: "11", highway08: "12", comb08: "13" },
        { id: "9900102", ...GAS, drive: "All-Wheel Drive", displ: "3.5", cylinders: "6", city08: "14", highway08: "15", comb08: "16" },
      ],
      "QX60 FWD": [{ id: "9900103", ...GAS, drive: "Front-Wheel Drive", displ: "2.0", cylinders: "4", tCharger: "T", city08: "17", highway08: "18", comb08: "19" }],
      "QX65 AWD": [{ id: "9900201", ...GAS, drive: "All-Wheel Drive", displ: "2.0", cylinders: "4", tCharger: "T", city08: "21", highway08: "22", comb08: "23" }],
      "QX80 4WD": [{ id: "9900301", ...GAS, drive: "4-Wheel Drive", displ: "3.5", cylinders: "6", tCharger: "T", city08: "31", highway08: "32", comb08: "33" }],
      "QX80 2WD": [{ id: "9900302", ...GAS, drive: "Rear-Wheel Drive", displ: "3.5", cylinders: "6", tCharger: "T", city08: "34", highway08: "35", comb08: "36" }],
      ...extra,
    },
  });

  it("reads the decode's own configuration facts the way live does", () => {
    const p = PAYLOADS["5N1AL1F99VC350574"];
    const mc = { ...decodedFactsFrom(p, { snapshotId: null, decodedAt: null }), powertrain_type: p.powertrain_type, trim: p.trim } as unknown as Record<string, unknown>;
    expect(epaFactsFrom({ ymm: `${p.year} INFINITI ${p.model}`, trim: String(p.trim), mc })).toMatchObject({
      year: "2027", make: "INFINITI", model: "QX60", liters: "2.0", cylinders: 4, drive: "4", trans: "auto", powertrain: "gas",
      body: "SUV", doors: 5, fuelGrade: "premium", decodedMpg: { city: 21, highway: 27 },
    });
  });

  it("each decode lands on the one row of its drive and engine, locally and live alike", async () => {
    const out: [string, string, string][] = [];
    for (const ref of INFINITI_QX_REFERENCES) {
      const p = PAYLOADS[ref.vin];
      const { local, live } = await bothWays(shardOf(Number(p.year), INFINITI()), p);
      expect(strip(local), ref.vin).toEqual(strip(live));
      out.push([ref.vin, `${p.year} ${p.model} ${p.drivetrain}`, verdict(local)]);
    }
    expect(out.map((o) => o[2])).toEqual(["9900201", "9900201", "9900201", "9900101", "9900101", "9900101", "9900101", "9900301", "9900301", "9900301"]);
  });

  it("two rows of the same configuration with different figures are refused, unless the decode's own MPG names one", async () => {
    const p = PAYLOADS["5N1AC0EX8VC610764"]; // QX65, decoded 20 city / 26 highway
    const twin = (city: string, hwy: string): Row => ({ id: "9900202", ...GAS, drive: "All-Wheel Drive", displ: "2.0", cylinders: "4", tCharger: "T", city08: city, highway08: hwy, comb08: "24" });
    const stranger = shardOf(2027, INFINITI({ "QX65 AWD": [...INFINITI().INFINITI["QX65 AWD"], twin("27", "28")] }));
    const named = shardOf(2027, INFINITI({ "QX65 AWD": [...INFINITI().INFINITI["QX65 AWD"], twin("20", "26")] }));
    const a = await bothWays(stranger, p);
    expect(a.local).toEqual({ error: "ambiguous_option" });
    expect(a.live).toEqual({ error: "ambiguous_option" });
    const b = await bothWays(named, p);
    expect(strip(b.local)).toEqual(strip(b.live));
    expect(b.local).toMatchObject({ vehicleId: 9900202, matchBasis: { decode_mpg: true } });
    // Without the decode's MPG nothing can choose, so nothing is printed.
    const { city_mpg: _c, highway_mpg: _h, ...noMpg } = p;
    expect((await bothWays(named, noMpg)).local).toEqual({ error: "ambiguous_option" });
  });
});

// One placeholder line per v8 rule. Each case is decided locally and live over
// the same rows; the two must agree and give the expected id or refusal.
describe("v8 configuration rules, locally and live alike (placeholder rows)", () => {
  const T = (o: Row): Row => ({ fuelType: "Regular", fuelType1: "Regular Gasoline", trany: "Automatic (S8)", drive: "Front-Wheel Drive", city08: "11", highway08: "12", comb08: "13", ...o });
  const SHARD = shardOf(2025, {
    TESTMAKE: {
      // displacement and cylinders
      Arc: [T({ id: "9910001", displ: "2.0", cylinders: "4" }), T({ id: "9910002", displ: "2.5", cylinders: "4", city08: "21" }), T({ id: "9910003", displ: "2.5", cylinders: "5", city08: "31" })],
      // turbo and supercharger of one size
      Blaze: [T({ id: "9910011", displ: "3.0", cylinders: "6", tCharger: "T", city08: "21" }), T({ id: "9910012", displ: "3.0", cylinders: "6", sCharger: "S", city08: "31" })],
      // transmission type, gear count, CVT
      Coil: [T({ id: "9910021", trany: "Manual 6-spd", displ: "2.0", cylinders: "4", city08: "21" }), T({ id: "9910022", trany: "Automatic (S8)", displ: "2.0", cylinders: "4", city08: "31" }),
        T({ id: "9910023", trany: "Automatic (AV-S7)", displ: "2.0", cylinders: "4", city08: "41" })],
      // drive, from the model name and from EPA's own drive column
      "Dune FWD": [T({ id: "9910031", displ: "2.0", cylinders: "4" })],
      "Dune AWD": [T({ id: "9910032", displ: "2.0", cylinders: "4", drive: "All-Wheel Drive", city08: "21" })],
      Edge: [T({ id: "9910041", displ: "2.0", cylinders: "4" }), T({ id: "9910042", displ: "2.0", cylinders: "4", drive: "4-Wheel or All-Wheel Drive", city08: "21" })],
      // body and doors
      "Fjord 4Dr": [T({ id: "9910051", displ: "2.0", cylinders: "4" })],
      "Fjord 5Dr": [T({ id: "9910052", displ: "2.0", cylinders: "4", city08: "21" })],
      "Gale Coupe": [T({ id: "9910061", displ: "2.0", cylinders: "4", drive: "Rear-Wheel Drive" })],
      "Gale Convertible": [T({ id: "9910062", displ: "2.0", cylinders: "4", drive: "Rear-Wheel Drive", city08: "21" })],
      // sibling nameplates
      Corolla: [T({ id: "9910071", displ: "2.0", cylinders: "4" })],
      "Corolla Cross AWD": [T({ id: "9910072", displ: "2.0", cylinders: "4", drive: "All-Wheel Drive", city08: "21" })],
      // fuel classes: gasoline, hybrid, plug-in hybrid, electric, diesel on one line each
      Haven: [T({ id: "9910081", displ: "2.5", cylinders: "4" })],
      "Haven Hybrid": [T({ id: "9910082", trany: "Automatic (AV-S6)", displ: "2.5", cylinders: "4", atvType: "Hybrid", city08: "41", highway08: "42", comb08: "43" })],
      "Haven Plug-in Hybrid": [T({ id: "9910083", trany: "Automatic (AV-S6)", displ: "2.5", cylinders: "4", atvType: "Plug-in Hybrid", fuelType: "Regular Gas or Electricity", fuelType2: "Electricity",
        city08: "38", highway08: "36", comb08: "37", combA08: "94", cityA08: "99", highwayA08: "88", combE: "36", rangeA: "42", charge240: "4.5", co2TailpipeGpm: "112" })],
      "Haven EV": [T({ id: "9910084", trany: "Automatic (A1)", displ: "", cylinders: "", atvType: "EV", fuelType: "Electricity", fuelType1: "Electricity", city08: "121", highway08: "101", comb08: "111", combE: "30", range: "301", co2TailpipeGpm: "0" })],
      "Ion Pickup 4WD": [
        T({ id: "9910091", trany: "Automatic 10-spd", drive: "4-Wheel Drive", displ: "3.0", cylinders: "6", tCharger: "T", eng_dscr: "Turbo Diesel", atvType: "Diesel", fuelType: "Diesel", fuelType1: "Diesel", city08: "21" }),
        T({ id: "9910092", trany: "Automatic 10-spd", drive: "4-Wheel Drive", displ: "3.5", cylinders: "6", tCharger: "T", city08: "31" }),
      ],
    },
  });
  const d = (o: Record<string, unknown>) => ({ year: 2025, make: "TESTMAKE", trim: null, powertrain_type: "Combustion", ...o });
  const CASES: [string, Record<string, unknown>, string][] = [
    ["displacement", d({ model: "Arc", engine: "2.0L I4", drivetrain: "FWD" }), "9910001"],
    ["displacement, cylinders unstated", d({ model: "Arc", engine: "2.5L", drivetrain: "FWD" }), "ambiguous_option"],
    ["cylinders", d({ model: "Arc", engine: "2.5L I5", drivetrain: "FWD" }), "9910003"],
    ["turbo", d({ model: "Blaze", engine: "3.0L V6 Turbo", drivetrain: "FWD" }), "9910011"],
    ["supercharger", d({ model: "Blaze", engine: "3.0L V6 Supercharged", drivetrain: "FWD" }), "9910012"],
    ["neither stated", d({ model: "Blaze", engine: "3.0L V6", drivetrain: "FWD" }), "ambiguous_option"],
    ["manual", d({ model: "Coil", engine: "2.0L I4", transmission: "6-Speed Manual", drivetrain: "FWD" }), "9910021"],
    ["8-speed automatic", d({ model: "Coil", engine: "2.0L I4", transmission: "8-Speed Automatic", drivetrain: "FWD" }), "9910022"],
    ["CVT", d({ model: "Coil", engine: "2.0L I4", transmission: "CVT", drivetrain: "FWD" }), "9910023"],
    ["automatic, gears unstated", d({ model: "Coil", engine: "2.0L I4", transmission: "Automatic", drivetrain: "FWD" }), "ambiguous_option"],
    ["drive in the model name", d({ model: "Dune", engine: "2.0L I4", drivetrain: "AWD" }), "9910032"],
    ["drive in EPA's drive column", d({ model: "Edge", engine: "2.0L I4", drivetrain: "AWD" }), "9910042"],
    ["drive unstated", d({ model: "Edge", engine: "2.0L I4" }), "ambiguous_option"],
    ["doors", d({ model: "Fjord", engine: "2.0L I4", drivetrain: "FWD", body_type: "Hatchback", doors: 5 }), "9910052"],
    ["sedan", d({ model: "Fjord", engine: "2.0L I4", drivetrain: "FWD", body_type: "Sedan", doors: 4 }), "9910051"],
    ["convertible", d({ model: "Gale", engine: "2.0L I4", drivetrain: "RWD", body_type: "Convertible", doors: 2 }), "9910062"],
    ["coupe", d({ model: "Gale", engine: "2.0L I4", drivetrain: "RWD", body_type: "Coupe", doors: 2 }), "9910061"],
    ["sibling nameplate", d({ model: "Corolla", engine: "2.0L I4", drivetrain: "FWD" }), "9910071"],
    // Only the Corolla Cross is AWD, and it is another nameplate: the Corolla's own FWD record cannot be this car.
    ["sibling nameplate left out", d({ model: "Corolla", engine: "2.0L I4", drivetrain: "AWD" }), "powertrain_unverified"],
    ["sibling nameplate named", d({ model: "Corolla Cross", engine: "2.0L I4", drivetrain: "AWD" }), "9910072"],
    ["gasoline", d({ model: "Haven", engine: "2.5L I4", drivetrain: "FWD" }), "9910081"],
    ["hybrid", d({ model: "Haven", engine: "2.5L I4", drivetrain: "FWD", powertrain_type: "HEV" }), "9910082"],
    ["plug-in hybrid", d({ model: "Haven", engine: "2.5L I4", drivetrain: "FWD", powertrain_type: "PHEV" }), "9910083"],
    ["electric", d({ model: "Haven", drivetrain: "FWD", powertrain_type: "BEV", fuel_type: "Electric" }), "9910084"],
    ["powertrain unstated", d({ model: "Haven", engine: "2.5L I4", drivetrain: "FWD", powertrain_type: undefined }), "ambiguous_powertrain"],
    ["diesel", d({ model: "Ion Pickup", engine: "3.0L V6 Turbo Diesel", drivetrain: "4WD", fuel_type: "Diesel", powertrain_type: undefined }), "9910091"],
    ["gasoline beside a diesel", d({ model: "Ion Pickup", engine: "3.5L V6 Turbo", drivetrain: "4WD" }), "9910092"],
    ["diesel stated, engine size of the gasoline row", d({ model: "Ion Pickup", engine: "3.5L V6 Turbo", drivetrain: "4WD", fuel_type: "Diesel", powertrain_type: undefined }), "powertrain_unverified"],
  ];

  it.each(CASES)("%s", async (_rule, payload, want) => {
    const { local, live } = await bothWays(SHARD, payload);
    expect(strip(local)).toEqual(strip(live));
    expect(verdict(local)).toBe(want);
  });

  it("each fuel class keeps its own figures on their own basis", async () => {
    const phev = (await bothWays(SHARD, CASES.find((c) => c[0] === "plug-in hybrid")![1])).local;
    expect(phev).toMatchObject({ city: 38, highway: 36, combined: 37, gasCombinedMpg: 37, combinedMpge: 94, kwhPer100Miles: 36, electricRangeMiles: 42, rangeMiles: 42, totalRangeMiles: null, co2TailpipeGpm: 112, fuelType: "Regular Gas or Electricity" });
    const ev = (await bothWays(SHARD, CASES.find((c) => c[0] === "electric")![1])).local;
    expect(ev).toMatchObject({ combined: 111, combinedMpge: 111, gasCombinedMpg: null, kwhPer100Miles: 30, electricRangeMiles: 301, totalRangeMiles: 301, co2TailpipeGpm: 0 });
    const hybrid = (await bothWays(SHARD, CASES.find((c) => c[0] === "hybrid")![1])).local;
    expect(hybrid).toMatchObject({ city: 41, highway: 42, combined: 43, combinedMpge: null, kwhPer100Miles: null, atvType: "Hybrid" });
    const diesel = (await bothWays(SHARD, CASES.find((c) => c[0] === "diesel")![1])).local;
    expect(diesel).toMatchObject({ fuelType: "Diesel", atvType: "Diesel", combinedMpge: null });
  });
});
