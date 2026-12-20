// NeoVIN recovery dry run: reads an export (export.sql) and writes the
// recovery plan. It makes no network call (fetch is disabled for the whole
// run), contacts no provider and writes nothing to any database.
//
//   bunx tsx scripts/neovin-recovery/dry-run.ts --input export.json --out report.json [--now 2026-12-01T00:00:00Z]

import { readFileSync, writeFileSync } from "node:fs";
import {
  planRecovery, type RecoveryListing, type SnapshotRow,
} from "../../supabase/functions/_shared/neovinRecovery.ts";

globalThis.fetch = (() => { throw new Error("the recovery dry run makes no network calls"); }) as typeof fetch;

interface ExportFile { tenant_id?: string; exported_at?: string; listings: RecoveryListing[]; snapshots: SnapshotRow[] }

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function groupByVin(snapshots: SnapshotRow[]): Map<string, SnapshotRow[]> {
  const out = new Map<string, SnapshotRow[]>();
  for (const s of snapshots) {
    const vin = String(s.vin ?? "").toUpperCase();
    if (!vin) continue;
    out.set(vin, [...(out.get(vin) ?? []), s]);
  }
  return out;
}

function main(): void {
  const input = arg("input");
  const out = arg("out");
  if (!input || !out) {
    console.error("usage: bunx tsx scripts/neovin-recovery/dry-run.ts --input <export.json> --out <report.json> [--now <iso>]");
    process.exit(1);
  }
  const data = JSON.parse(readFileSync(input, "utf8")) as ExportFile;
  const now = arg("now") ?? new Date().toISOString();
  const report = planRecovery(data.listings ?? [], groupByVin(data.snapshots ?? []), { now });
  writeFileSync(out, JSON.stringify({
    generated_at: now, tenant_id: data.tenant_id ?? null, exported_at: data.exported_at ?? null, ...report,
  }, null, 2));
  const s = report.summary;
  console.log(`listings ${s.listings}: rebuild ${s.actions.rebuild}, keep ${s.actions.keep}, blocked ${s.actions.blocked}`);
  console.log(`states ${JSON.stringify(s.states)}; stale reasons ${JSON.stringify(s.stale_reasons)}`);
  console.log(`price differences on ${s.with_price_differences} listing(s); MSRP reference gap on ${s.with_msrp_reference_gap}; report written to ${out}`);
}

main();
