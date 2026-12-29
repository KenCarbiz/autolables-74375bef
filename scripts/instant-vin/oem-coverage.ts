// Writes the one OEM template coverage matrix: docs/instant-vin/oem-coverage-matrix.{md,json}
// and src/lib/factorySticker/certification/templateCoverage.json (identical to the docs JSON),
// all from buildTemplateCoverage. templateCoverage.test.ts fails when any of them drifts.
// Run: npx vite-node scripts/instant-vin/oem-coverage.ts
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildTemplateCoverage, coverageMarkdown } from "../../src/lib/factorySticker/certification/__fixtures__/templateCoverage";

const ROOT = resolve(__dirname, "../..");
const report = buildTemplateCoverage();
const body = `${JSON.stringify(report, null, 2)}\n`;
writeFileSync(resolve(ROOT, "src/lib/factorySticker/certification/templateCoverage.json"), body);
writeFileSync(resolve(ROOT, "docs/instant-vin/oem-coverage-matrix.json"), body);
writeFileSync(resolve(ROOT, "docs/instant-vin/oem-coverage-matrix.md"), coverageMarkdown(report));
console.log(`written: ${report.totals.templates} templates, ${report.routing.rows.length} routing rows`);
