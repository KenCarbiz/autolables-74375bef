// Builds the local EPA reference index from already-downloaded bulk files.
// No network here: download and unzip vehicles.csv (and, for smog ratings,
// emissions.csv) from https://www.fueleconomy.gov/feg/download.shtml first.
//
//   npx vite-node scripts/build-epa-index.mjs vehicles.csv out.json 2026-12-01 [emissions.csv] [minYear]
//
// The date is the day the files were downloaded.
import { readFileSync, writeFileSync } from "node:fs";
import { buildEpaIndex } from "../supabase/functions/instant-vin/epaIndex.ts";

const [vehicles, out, sourceDate, emissions, minYear] = process.argv.slice(2);
if (!vehicles || !out || !sourceDate) {
  console.error("usage: build-epa-index.mjs vehicles.csv out.json YYYY-MM-DD [emissions.csv] [minYear]");
  process.exit(1);
}
const data = buildEpaIndex(readFileSync(vehicles, "utf8"), {
  sourceDate,
  minYear: Number(minYear) || 0,
  emissionsCsv: emissions ? readFileSync(emissions, "utf8") : null,
});
writeFileSync(out, JSON.stringify(data));
console.log(`${Object.values(data.vehicles).reduce((n, v) => n + v.length, 0)} vehicles, source date ${data.sourceDate}`);
