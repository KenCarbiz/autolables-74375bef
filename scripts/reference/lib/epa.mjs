// fueleconomy.gov vehicles.csv + emissions.csv to per-model-year index rows.
// Values are kept as the strings EPA publishes (the live /vehicle/{id}
// response carries the same strings), so the edge matcher reads them exactly
// as it reads a live record. Nothing is computed or filled in here.
import { columns, parseCsv } from "./csv.mjs";

export const EPA_DATASET = "epa_vehicles";
export const EPA_VEHICLES_URL = "https://www.fueleconomy.gov/feg/epadata/vehicles.csv.zip";
export const EPA_EMISSIONS_URL = "https://www.fueleconomy.gov/feg/epadata/emissions.csv.zip";
export const EPA_MIN_YEAR = 2015;

export const EPA_FIELDS = [
  "id", "model", "baseModel", "trany", "drive", "displ", "cylinders", "eng_dscr", "tCharger", "sCharger",
  "fuelType", "fuelType1", "fuelType2", "atvType", "evMotor",
  "city08", "highway08", "comb08", "cityA08", "highwayA08", "combA08", "cityE", "highwayE", "combE",
  "range", "rangeA", "co2TailpipeGpm", "co2TailpipeAGpm", "ghgScore", "feScore",
  "fuelCost08", "fuelCostA08", "youSaveSpend", "charge240",
];
export const EPA_REQUIRED = ["year", "make", ...EPA_FIELDS];
export const EMISSIONS_FIELDS = ["efid", "salesArea", "score", "standard"];
export const EMISSIONS_REQUIRED = ["id", "efid", "salesArea", "score"];

const check = (name, ok, detail) => ({ name, ok, detail });
const s = (v) => String(v ?? "").trim();
const n = (v) => { const t = s(v); return t && /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null; };

/** Powertrain class as the record states it, for plausibility bounds only. */
export function epaClass(r) {
  const atv = s(r.atvType).toLowerCase();
  const f1 = s(r.fuelType1).toLowerCase(), f2 = s(r.fuelType2).toLowerCase(), f = s(r.fuelType).toLowerCase();
  if (atv === "ev" || f1 === "electricity") return "ev";
  if (atv.includes("plug-in") || f2 === "electricity" || /\s(or|and)\s+electricity/.test(f)) return "phev";
  if (atv === "hybrid") return "hybrid";
  if (atv === "diesel" || f1.includes("diesel") || f === "diesel") return "diesel";
  return "gas";
}

// Bounds wide enough for every production vehicle EPA rates (a 9 MPG
// hypercar, a 140 MPGe sedan, a 516-mile EV) and tight enough that a shifted
// column or a unit change is caught.
const BOUNDS = {
  mpg: [5, 150], mpge: [20, 250], kwh100: [10, 100], evRange: [10, 700], co2: [0, 2500],
  // A plug-in hybrid's electric-side figures run outside an EV's. EPA publishes
  // a 1-mile electric range (2025 AMG C63 S E Performance), 16 MPGe on the
  // blended side (2015 McLaren P1) and 105 kWh/100 mi (2027 Lamborghini
  // Temerario), so the EV bounds would reject the official file.
  phevMpge: [10, 250], phevKwh100: [10, 150], phevRange: [1, 200],
};
const within = (v, [lo, hi]) => v !== null && v >= lo && v <= hi;

function plausibility(r) {
  const out = [];
  const cls = epaClass(r);
  const comb = n(r.comb08);
  if (!(comb !== null && comb > 0)) out.push("comb08_missing");
  for (const k of ["city08", "highway08", "comb08"]) {
    const v = n(r[k]);
    if (v !== null && v > 0 && !within(v, cls === "ev" ? BOUNDS.mpge : BOUNDS.mpg)) out.push(`${k}=${r[k]}`);
  }
  for (const k of ["cityA08", "highwayA08", "combA08"]) {
    const v = n(r[k]);
    if (cls === "phev" && v !== null && v > 0 && s(r.fuelType2).toLowerCase() === "electricity" && !within(v, BOUNDS.phevMpge)) out.push(`${k}=${r[k]}`);
  }
  for (const k of ["cityE", "highwayE", "combE"]) {
    const v = n(r[k]);
    if ((cls === "ev" || cls === "phev") && v !== null && v > 0 && !within(v, cls === "ev" ? BOUNDS.kwh100 : BOUNDS.phevKwh100)) out.push(`${k}=${r[k]}`);
  }
  const range = n(r.range), rangeA = n(r.rangeA);
  if (cls === "ev" && range !== null && range > 0 && !within(range, BOUNDS.evRange)) out.push(`range=${r.range}`);
  if (cls === "phev" && rangeA !== null && rangeA > 0 && !within(rangeA, BOUNDS.phevRange)) out.push(`rangeA=${r.rangeA}`);
  const co2 = n(r.co2TailpipeGpm);
  if (co2 !== null && co2 !== -1 && !within(co2, BOUNDS.co2)) out.push(`co2TailpipeGpm=${r.co2TailpipeGpm}`);
  for (const k of ["ghgScore", "feScore"]) {
    const v = n(r[k]);
    if (s(r[k]) && !(v === -1 || (Number.isInteger(v) && v >= 1 && v <= 10))) out.push(`${k}=${r[k]}`);
  }
  return out;
}

export function buildEpa(vehiclesText, emissionsText, { minYear = EPA_MIN_YEAR, requireEveryYear = true } = {}) {
  const v = parseCsv(vehiclesText);
  const e = parseCsv(emissionsText);
  const missingV = EPA_REQUIRED.filter((c) => !v.header.includes(c));
  const missingE = EMISSIONS_REQUIRED.filter((c) => !e.header.includes(c));
  const checks = [check("required_columns", !missingV.length && !missingE.length,
    missingV.length || missingE.length
      ? `missing vehicles: ${missingV.join(", ") || "none"}; missing emissions: ${missingE.join(", ") || "none"}`
      : `${EPA_REQUIRED.length} vehicles and ${EMISSIONS_REQUIRED.length} emissions columns present`)];
  if (missingV.length || missingE.length) {
    return { ok: false, checks, sourceRows: v.records.length, emissionsRows: e.records.length, years: {}, indexedRows: 0, span: null };
  }
  const vc = columns(v.header), ec = columns(e.header);
  const vget = Object.fromEntries(EPA_REQUIRED.map((c) => [c, vc(c)]));
  const eget = Object.fromEntries([...EMISSIONS_REQUIRED, ...EMISSIONS_FIELDS].map((c) => [c, e.header.includes(c) ? ec(c) : () => ""]));
  const shapeBad = v.records.filter((r) => r.length !== v.header.length).length + e.records.filter((r) => r.length !== e.header.length).length;
  checks.push(check("row_shape", shapeBad === 0, `${v.records.length} vehicle and ${e.records.length} emissions records, ${shapeBad} with a wrong cell count`));

  const thisYear = new Date().getUTCFullYear();
  const ids = new Map();
  const dupIds = [], badYear = [], badIdentity = [], implausible = [];
  const years = {};
  const yearOf = new Map();
  let maxYear = 0;
  for (const rec of v.records) {
    const r = Object.fromEntries(EPA_REQUIRED.map((c) => [c, s(vget[c](rec))]));
    const year = /^\d{4}$/.test(r.year) ? Number(r.year) : NaN;
    if (!(year >= 1984 && year <= thisYear + 2)) { badYear.push(r.year || "(blank)"); continue; }
    if (!/^\d+$/.test(r.id) || !r.make || !r.model) { badIdentity.push(`${r.id || "?"} ${year} ${r.make || "?"} ${r.model || "?"}`); continue; }
    if (ids.has(r.id)) { dupIds.push(r.id); continue; }
    ids.set(r.id, true);
    if (year < minYear) continue;
    const bad = plausibility(r);
    if (bad.length) implausible.push(`${r.id} ${year} ${r.make} ${r.model}: ${bad.join(" ")}`);
    maxYear = Math.max(maxYear, year);
    yearOf.set(r.id, year);
    const y = (years[year] ??= { makes: {}, emissions: {} });
    ((y.makes[r.make] ??= {})[r.model] ??= []).push(EPA_FIELDS.map((f) => r[f]));
  }

  const emitted = new Map();
  const emissionConflicts = [], badSmog = [];
  let emissionsIndexed = 0;
  for (const rec of e.records) {
    const id = s(eget.id(rec));
    const row = EMISSIONS_FIELDS.map((f) => s(eget[f](rec)));
    const key = [id, row[0], row[1], row[3]].join("\u0001");
    const seen = emitted.get(key);
    if (seen !== undefined) { if (seen !== row[2]) emissionConflicts.push(`${id} ${row[0]} area ${row[1]}`); continue; }
    emitted.set(key, row[2]);
    const year = yearOf.get(id);
    if (year === undefined) continue;
    // Checked only where it is served: the file carries scores such as -12 on
    // 2004-2005 certifications, which are outside the indexed span.
    const score = n(row[2]);
    if (row[2] && !(score === -1 || (Number.isInteger(score) && score >= 1 && score <= 10))) badSmog.push(`${id}:${row[2]}`);
    (years[year].emissions[id] ??= []).push(row);
    emissionsIndexed++;
  }

  checks.push(check("model_year", !badYear.length, badYear.length ? `${badYear.length} records with an unreadable year, e.g. ${badYear.slice(0, 5).join(", ")}` : "every year readable"));
  checks.push(check("identity", !badIdentity.length, badIdentity.length ? `${badIdentity.length} records without id, make or model, e.g. ${badIdentity.slice(0, 3).join("; ")}` : "every record has an id, make and model"));
  checks.push(check("duplicate_keys", !dupIds.length && !emissionConflicts.length,
    dupIds.length || emissionConflicts.length
      ? `${dupIds.length} repeated vehicle id(s) ${dupIds.slice(0, 5).join(", ")}; ${emissionConflicts.length} emissions certification(s) published with two scores ${emissionConflicts.slice(0, 3).join("; ")}`
      : "vehicle ids unique; no emissions certification with two scores"));
  checks.push(check("figures_plausible", !implausible.length && !badSmog.length,
    implausible.length || badSmog.length
      ? `${implausible.length} vehicle record(s) and ${badSmog.length} smog score(s) out of range, e.g. ${[...implausible, ...badSmog].slice(0, 5).join("; ")}`
      : "MPG, MPGe, kWh/100 mi, range, CO2 and 1-10 scores within bounds"));
  const span = maxYear >= minYear ? [minYear, maxYear] : null;
  const gaps = span ? Array.from({ length: span[1] - span[0] + 1 }, (_, i) => span[0] + i).filter((y) => !years[y]) : [];
  checks.push(check("span_coverage", !!span && (!requireEveryYear || !gaps.length), !span ? "no records in the indexed span"
    : gaps.length ? `model years without records: ${gaps.join(", ")}${requireEveryYear ? "" : " (allowed for this build)"}` : `records for every model year ${span[0]}-${span[1]}`));

  for (const y of Object.values(years)) {
    for (const models of Object.values(y.makes)) for (const rows of Object.values(models)) rows.sort((a, b) => Number(a[0]) - Number(b[0]));
    for (const rows of Object.values(y.emissions)) rows.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  }
  return {
    ok: checks.every((c) => c.ok), checks, sourceRows: v.records.length, emissionsRows: e.records.length,
    years, indexedRows: yearOf.size, emissionsIndexed, span,
  };
}
