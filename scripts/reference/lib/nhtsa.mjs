// NHTSA 5-Star Safety Ratings flat file (Safercar_data.csv) to index rows by
// model year, make and model. Only what the sticker and its evidence need is
// kept; every star value is checked, and a revision with an unreadable value
// is rejected rather than indexed. Each row ends with its provenance: "flat"
// for the flat file, "api" (with NHTSA's VehicleId and description) for a
// row captured from api.nhtsa.gov (nhtsaApi.mjs).
import { columns, parseCsv } from "./csv.mjs";

export const NHTSA_DATASET = "nhtsa_ncap";
export const NHTSA_SOURCE_URL = "https://static.nhtsa.gov/nhtsa/downloads/Safercar/Safercar_data.csv";
// MY2011 is when NHTSA's current 5-Star test program began; earlier ratings
// are not comparable and are left to the live lookup.
export const NHTSA_MIN_YEAR = 2011;

export const NHTSA_FIELDS = [
  "body", "drive", "release",
  "overall", "frontDriver", "frontPassenger", "frontOverall",
  "sideDriver", "sidePassenger", "sideBarrier", "sideFront", "sideRear", "sideOverall", "pole",
  "rollover", "rolloverRisk", "concerns", "tests",
  "source", "vehicleId", "description",
];

const STARS = {
  overall: "OVERALL_STARS", frontDriver: "FRNT_DRIV_STARS", frontPassenger: "FRNT_PASS_STARS",
  frontOverall: "OVERALL_FRNT_STARS", sideDriver: "SIDE_DRIV_STARS", sidePassenger: "SIDE_PASS_STARS",
  sideBarrier: "SIDE_BARRIER_STAR", sideFront: "COMB_FRNT_STAR", sideRear: "COMB_REAR_STAR",
  sideOverall: "OVERALL_SIDE_STARS", pole: "SIDE_POLE_STARS", rollover: "ROLLOVER_STARS",
};
const CONCERNS = {
  frontal_driver: "FRNT_SAFETY_CONCERN_DRIV", frontal_passenger: "FRNT_SAFETY_CONCERN_PASS",
  side_driver: "SIDE_SAFETY_CONCERN_DRIV", side_passenger: "SIDE_SAFETY_CONCERN_PASS",
  side_pole: "POLE_SAFETY_CONCERN", rollover: "ROLL_SAFETY_CONCERN",
};
const TESTS = ["FRNT_TEST_NO", "SIDE_TEST_NO", "POLE_TEST_NO"];
// One tested configuration. Two records with the same identity but different
// published values are a conflict in the source, never a choice.
const IDENTITY = [
  "MODEL_YR", "MAKE", "MODEL", "BODY_STYLE", "DRIVE_TRAIN", "PRODUCTION_RELEASE", "VEHICLE_CLASS",
  "NUM_OF_SEATING", "MIN_GROSS_WEIGHT", "MAX_GROSS_WEIGHT", ...TESTS,
];
export const NHTSA_REQUIRED = [...new Set([...IDENTITY, ...Object.values(STARS), "ROLLOVER_POSSIBILITY", ...Object.values(CONCERNS)])];

export const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
export const nameKey = (s) => clean(s).toUpperCase();

/** 1-5, 0 for Not Rated (published blank or "Not Rated"), undefined for anything else. */
export function star(raw) {
  const s = clean(raw);
  if (!s || /^not\s*rated$/i.test(s)) return 0;
  return /^[1-5]$/.test(s) ? Number(s) : undefined;
}

const intOrNull = (raw) => {
  const s = clean(raw);
  return /^\d+$/.test(s) && Number(s) > 0 ? Number(s) : null;
};

const check = (name, ok, detail) => ({ name, ok, detail });

/**
 * Parse and validate one source file. Returns the per-year index rows and the
 * validation checks; the caller decides staged vs rejected from `ok`.
 */
export function buildNhtsa(text, { minYear = NHTSA_MIN_YEAR, requireEveryYear = true } = {}) {
  const { header, records } = parseCsv(text);
  const missing = NHTSA_REQUIRED.filter((c) => !header.includes(c));
  const checks = [check("required_columns", !missing.length, missing.length ? `missing: ${missing.join(", ")}` : `${NHTSA_REQUIRED.length} required columns present`)];
  if (missing.length) return { ok: false, checks, sourceRows: records.length, years: {}, indexedRows: 0, span: null };

  const col = columns(header);
  const get = Object.fromEntries(NHTSA_REQUIRED.map((c) => [c, col(c)]));
  const shapeBad = records.filter((r) => r.length !== header.length).length;
  checks.push(check("row_shape", shapeBad === 0, `${records.length} records, ${shapeBad} with a cell count other than ${header.length}`));

  const thisYear = new Date().getUTCFullYear();
  const badYear = [], badIdentity = [], badStars = [], highRisk = [];
  const byIdentity = new Map();
  let collapsed = 0, conflicts = [];
  const years = {};
  let maxYear = 0;
  for (const r of records) {
    const yearText = clean(get.MODEL_YR(r));
    const year = /^\d{4}$/.test(yearText) ? Number(yearText) : NaN;
    if (!(year >= 1980 && year <= thisYear + 2)) { badYear.push(yearText || "(blank)"); continue; }
    const make = nameKey(get.MAKE(r)), model = nameKey(get.MODEL(r));
    if (!make || !model) { badIdentity.push(`${year} ${make || "?"} ${model || "?"}`); continue; }
    const stars = {};
    for (const [k, c] of Object.entries(STARS)) {
      const v = star(get[c](r));
      if (v === undefined) badStars.push(`${year} ${make} ${model} ${c}=${JSON.stringify(get[c](r))}`);
      stars[k] = v ?? 0;
    }
    if (year < minYear) continue;
    maxYear = Math.max(maxYear, year);
    const riskRaw = Number(clean(get.ROLLOVER_POSSIBILITY(r)));
    // Rollover risk is a probability. A published value of 1 or more (the
    // static stability factor typed into the risk column) is left out.
    let risk = Number.isFinite(riskRaw) && riskRaw > 0 ? riskRaw : null;
    if (risk !== null && risk >= 1) { highRisk.push(`${year} ${make} ${model} ${riskRaw}`); risk = null; }
    const concerns = Object.entries(CONCERNS)
      .map(([kind, c]) => [kind, String(get[c](r) ?? "").trim()])
      .filter(([, t]) => t && !/^(no|none|n\/a|0)$/i.test(t));
    const row = [
      clean(get.BODY_STYLE(r)), clean(get.DRIVE_TRAIN(r)), intOrNull(get.PRODUCTION_RELEASE(r)) ?? 1,
      stars.overall, stars.frontDriver, stars.frontPassenger, stars.frontOverall,
      stars.sideDriver, stars.sidePassenger, stars.sideBarrier, stars.sideFront, stars.sideRear, stars.sideOverall, stars.pole,
      stars.rollover, risk, concerns, TESTS.map((c) => intOrNull(get[c](r))),
      "flat", null, null,
    ];
    const identity = IDENTITY.map((c) => (c === "MAKE" || c === "MODEL" ? nameKey(get[c](r)) : clean(get[c](r)))).join("\u0001");
    const body = JSON.stringify(row);
    const seen = byIdentity.get(identity);
    if (seen !== undefined) {
      if (seen === body) { collapsed++; continue; }
      conflicts.push(`${year} ${make} ${model} ${row[0]} ${row[1]}`);
      continue;
    }
    byIdentity.set(identity, body);
    const y = (years[year] ??= {});
    ((y[make] ??= {})[model] ??= []).push(row);
  }

  checks.push(check("model_year", !badYear.length, badYear.length ? `${badYear.length} records with an unreadable MODEL_YR, e.g. ${badYear.slice(0, 5).join(", ")}` : "every MODEL_YR readable"));
  checks.push(check("identity", !badIdentity.length, badIdentity.length ? `${badIdentity.length} records without make or model, e.g. ${badIdentity.slice(0, 3).join("; ")}` : "every record names a make and model"));
  checks.push(check("star_values", !badStars.length, badStars.length ? `${badStars.length} star cells outside 1-5 / Not Rated, e.g. ${badStars.slice(0, 5).join("; ")}` : `every star cell is 1-5, blank or Not Rated across ${Object.keys(STARS).length} columns`));
  conflicts = [...new Set(conflicts)];
  checks.push(check("duplicate_keys", !conflicts.length,
    conflicts.length ? `${conflicts.length} tested configurations published twice with different values, e.g. ${conflicts.slice(0, 5).join("; ")}`
      : `no conflicting duplicates; ${collapsed} identical duplicate record(s) collapsed`));
  const span = maxYear >= minYear ? [minYear, maxYear] : null;
  const gaps = span ? Array.from({ length: span[1] - span[0] + 1 }, (_, i) => span[0] + i).filter((y) => !years[y]) : [];
  checks.push(check("span_coverage", !!span && (!requireEveryYear || !gaps.length), !span ? "no records in the indexed span"
    : gaps.length ? `model years without records: ${gaps.join(", ")}${requireEveryYear ? "" : " (allowed for this build)"}` : `records for every model year ${span[0]}-${span[1]}`));
  checks.push(check("rollover_risk", true, highRisk.length ? `${highRisk.length} published risk value(s) of 1 or more left out: ${[...new Set(highRisk)].slice(0, 6).join("; ")}` : "every published risk is below 1"));

  for (const y of Object.values(years)) {
    for (const models of Object.values(y)) for (const rows of Object.values(models)) rows.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  }
  const indexedRows = byIdentity.size;
  return { ok: checks.every((c) => c.ok), checks, sourceRows: records.length, years, indexedRows, span };
}
