// Copies a few records of Safercar_data.csv byte for byte (quoting and line
// breaks kept) into data/reference/fixtures/nhtsa/Safercar_excerpt.csv, so
// the builder's tests run on the real file's layout without the 9.6 MB source.
// The selection covers a rated, an unrated, a disagreeing, a body-split, an
// exact-duplicate, a near-duplicate and an impossible-rollover-risk record.
//
// Run: node scripts/reference/fixtures/nhtsa-excerpt.mjs <Safercar_data.csv>
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCsv } from "../lib/csv.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const OUT = join(repo, "data/reference/fixtures/nhtsa/Safercar_excerpt.csv");

const PICK = [
  [2026, "BUICK", "ENCORE GX"], [2026, "MAZDA", "CX-70"], [2026, "FORD", "MUSTANG"], [2026, "CHEVROLET", "SILVERADO 1500"],
  [2024, "HYUNDAI", "ELANTRA N"], [2026, "RAM", "RAM 2500 REGULAR CAB"], [2024, "VOLKSWAGEN", "JETTA GLI"],
];
const wanted = (year, make, model) => year >= 2024 && (make === "INFINITI" || PICK.some(([y, mk, md]) => y === year && mk === make && md === model));

function rawRecords(text) {
  const out = [];
  let start = 0, quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') quoted = !quoted;
    else if (text[i] === "\n" && !quoted) { out.push(text.slice(start, i + 1)); start = i + 1; }
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}

const text = readFileSync(process.argv[2], "utf8");
const [header, ...records] = rawRecords(text);
const { header: cols } = parseCsv(header);
const at = (name) => cols.indexOf(name);
const picked = records.filter((raw) => {
  const { records: [r] } = parseCsv(`${header}${raw}`);
  return r && wanted(Number(r[at("MODEL_YR")]), r[at("MAKE")].trim(), r[at("MODEL")].trim());
});
writeFileSync(OUT, header + picked.join(""));
console.log(`${picked.length} records`);
