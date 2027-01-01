// Dry run of the VIN evidence inventory: reads the JSON produced by
// supabase/manual/autospy_vin_evidence_extract.sql and prints what can be
// reused and what a paid decode would be needed for. Makes no network calls.
// Usage: bun scripts/autospy-vin-evidence-dryrun.ts <extract.json> [microusd-per-vin]
import { readFileSync } from "node:fs";
import { inventoryVinEvidence, type FeedVehicle, type StoredDecode } from "../src/lib/autospy/rollout/evidenceInventory.ts";

const [file, rate] = process.argv.slice(2);
if (!file) { console.error("usage: autospy-vin-evidence-dryrun.ts <extract.json> [microusd-per-vin]"); process.exit(2); }
const raw = JSON.parse(readFileSync(file, "utf8"));
const x = raw.extract ?? raw;
const perVin = rate === undefined ? null : Number(rate);
if (perVin !== null && !Number.isSafeInteger(perVin)) { console.error("rate must be whole microusd"); process.exit(2); }

const result = inventoryVinEvidence({
  vehicles: x.vehicles as FeedVehicle[],
  decodes: x.decodes as StoredDecode[],
  oem: [],
  policy: { defectiveDecoderRevisions: new Set(), adminApprovedVins: new Set() },
  perVinMicrousd: perVin,
  now: new Date().toISOString(),
});
console.log(JSON.stringify({ storeId: x.storeId, extractedAt: x.extractedAt, marketpassVins: x.marketpassVins.length, registryVins: x.registryVins.length, ...result }, null, 2));
