// Assembles data/reference/fixtures/epa/{vehicles,emissions}.csv from the
// fueleconomy.gov records already stored in this repository (production rows
// copied into the sticker fixtures, and the two 2019 Q50 ids the EPA matcher
// tests cite), laid out in the documented vehicles.csv / emissions.csv
// columns. It exists because fueleconomy.gov was down when the EPA index was
// built: it tests the pipeline and never becomes an active revision.
//
// Every cell is a stored value, a substring of the stored matchedOption
// ("2024 Kia Sorento AWD — Auto (AM-S8), 4 cyl, 2.5 L, Turbo"), or, for the
// columns provenance.json marks "derived", the fuel named by the record's own
// single-fuel fuelType. A column the records do not carry is left blank.
//
// Run: node scripts/reference/fixtures/epa-fixture.mjs
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const OUT = join(repo, "data/reference/fixtures/epa");
const FIXTURES = join(repo, "src/lib/factorySticker/render/__fixtures__");

// Documented vehicles.csv fields (fueleconomy.gov/feg/ws "vehicle"). The
// builder reads columns by name, so the real file's column order is irrelevant.
export const VEHICLE_COLUMNS = [
  "atvType", "barrels08", "barrelsA08", "charge120", "charge240", "city08", "city08U", "cityA08", "cityA08U", "cityCD", "cityE", "cityUF",
  "co2", "co2A", "co2TailpipeAGpm", "co2TailpipeGpm", "comb08", "comb08U", "combA08", "combA08U", "combE", "combinedCD", "combinedUF",
  "cylinders", "displ", "drive", "engId", "eng_dscr", "feScore", "fuelCost08", "fuelCostA08", "fuelType", "fuelType1", "ghgScore", "ghgScoreA",
  "highway08", "highway08U", "highwayA08", "highwayA08U", "highwayCD", "highwayE", "highwayUF", "hlv", "hpv", "id", "lv2", "lv4", "make",
  "model", "mpgData", "phevBlended", "pv2", "pv4", "range", "rangeCity", "rangeCityA", "rangeHwy", "rangeHwyA", "trany", "UCity", "UCityA",
  "UHighway", "UHighwayA", "VClass", "year", "youSaveSpend", "baseModel", "guzzler", "trans_dscr", "tCharger", "sCharger", "fuelType2",
  "rangeA", "evMotor", "mfrCode", "c240Dscr", "charge240b", "c240bDscr", "createdOn", "modifiedOn", "startStop", "phevCity", "phevHwy", "phevComb",
];
export const EMISSIONS_COLUMNS = ["efid", "id", "salesArea", "score", "scoreAlt", "smartwayScore", "standard", "stdText"];

// src/lib/epa/epaMatch.test.ts: "2019 Q50: 40708 (3.0t, 19/27/22) and 40710
// (Red Sport 400, 19/26/22) per fueleconomy.gov's indexed pages", with the
// menu text read from fueleconomy.gov on Dec 7, 2026 ("Q50 Red Sport  AWD"
// keeps its two spaces). The other 2019 ids there carry no stated figures.
const Q50 = [
  { vehicleId: 40708, matchedOption: "2019 INFINITI Q50 AWD — Auto (S7), 6 cyl, 3.0 L, Turbo", city: 19, highway: 27, combined: 22, fuelType: "Premium" },
  { vehicleId: 40710, matchedOption: "2019 INFINITI Q50 Red Sport  AWD — Auto (S7), 6 cyl, 3.0 L, Turbo", city: 19, highway: 26, combined: 22, fuelType: "Premium" },
];

function storedRecords() {
  const out = [];
  for (const name of readdirSync(FIXTURES).filter((f) => /Records?\.fixture\.json$/.test(f)).sort()) {
    const file = join(FIXTURES, name);
    const walk = (v, path) => {
      if (!v || typeof v !== "object") return;
      for (const [k, x] of Object.entries(v)) {
        if (k === "epa_economy" && x && typeof x === "object") out.push({ record: x, source: `${relative(repo, file)}:${path}${path ? "." : ""}epa_economy` });
        else walk(x, `${path}${path ? "." : ""}${k}`);
      }
    };
    walk(JSON.parse(readFileSync(file, "utf8")), "");
  }
  for (const r of Q50) out.push({ record: r, source: "src/lib/epa/epaMatch.test.ts: 2019 INFINITI ids 40708 and 40710" });
  return out;
}

const OPTION = /^(\d{4}) (\S+) (.+?) — (.+)$/;

export function fixtureRows() {
  const rows = new Map();
  const provenance = [];
  for (const { record: r, source } of storedRecords()) {
    const m = OPTION.exec(String(r.matchedOption ?? ""));
    if (!m || !(Number(r.vehicleId) > 0)) continue;
    const [, year, make, model, option] = m;
    const parts = option.split(", ");
    const row = Object.fromEntries(VEHICLE_COLUMNS.map((c) => [c, ""]));
    const parsed = ["year", "make", "model", "trany"];
    Object.assign(row, { id: String(r.vehicleId), year, make, model, trany: parts.shift() });
    const rest = [];
    for (const p of parts) {
      let x;
      if ((x = /^(\d+) cyl$/.exec(p))) { row.cylinders = x[1]; parsed.push("cylinders"); }
      else if ((x = /^(\d+\.\d) L$/.exec(p))) { row.displ = x[1]; parsed.push("displ"); }
      else if (p === "Turbo") { row.tCharger = "T"; parsed.push("tCharger"); }
      else rest.push(p);
    }
    if (rest.length) { row.eng_dscr = rest.join(", "); parsed.push("eng_dscr"); }
    const verbatim = {};
    const put = (col, key) => { if (r[key] !== null && r[key] !== undefined && r[key] !== "") { row[col] = String(r[key]); verbatim[col] = key; } };
    put("city08", "city"); put("highway08", "highway"); put("comb08", "combined"); put("fuelCost08", "annualFuelCost");
    put("co2TailpipeGpm", "co2TailpipeGpm"); put("ghgScore", "ghgScore"); put("fuelType", "fuelType"); put("atvType", "atvType");
    const derived = {};
    const fuel = String(r.fuelType ?? "");
    if (fuel === "Electricity") { row.fuelType1 = "Electricity"; derived.fuelType1 = "single-fuel fuelType Electricity"; }
    // rangeMiles was stored as rangeA ?? range (epaLookup.ts): a single-fuel
    // EV's range is range; a dual-fuel car's (Volt, E85 minivan) is rangeA.
    if (r.rangeMiles) {
      const col = fuel === "Electricity" ? "range" : / or /.test(fuel) ? "rangeA" : null;
      if (col) { row[col] = String(r.rangeMiles); derived[col] = `rangeMiles placed by fuelType "${fuel}"`; }
    }
    const prev = rows.get(row.id);
    if (prev) {
      if (JSON.stringify(prev) !== JSON.stringify(row)) throw new Error(`conflicting stored records for EPA id ${row.id}`);
      provenance.find((p) => p.id === row.id).sources.push(source);
      continue;
    }
    rows.set(row.id, row);
    provenance.push({ id: row.id, vehicle: `${year} ${make} ${model}`, sources: [source], verbatim, parsed_from_matchedOption: parsed, derived });
  }
  return { rows: [...rows.values()].sort((a, b) => Number(a.id) - Number(b.id)), provenance: provenance.sort((a, b) => Number(a.id) - Number(b.id)) };
}

const cell = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function writeFixture(out = OUT) {
  const { rows, provenance } = fixtureRows();
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "vehicles.csv"), [VEHICLE_COLUMNS.join(","), ...rows.map((r) => VEHICLE_COLUMNS.map((c) => cell(r[c])).join(","))].join("\n") + "\n");
  // No fueleconomy.gov emissions record is stored anywhere in the repository.
  writeFileSync(join(out, "emissions.csv"), `${EMISSIONS_COLUMNS.join(",")}\n`);
  writeFileSync(join(out, "provenance.json"), `${JSON.stringify({ note: "Every row is a fueleconomy.gov record already stored in this repository; see scripts/reference/fixtures/epa-fixture.mjs.", rows: provenance }, null, 2)}\n`);
  return rows.length;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`${writeFixture()} fixture rows`);
}
