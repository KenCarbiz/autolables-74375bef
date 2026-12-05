// NeoVIN recovery apply: rebuilds stale listing build sheets from the
// tenant's saved NeoVIN responses. Not run as part of the pipeline fix; run
// the dry run first and review its report.
//
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
//     bunx tsx scripts/neovin-recovery/apply.ts --apply --tenant <uuid> [--checkpoint <file>] [--limit <n>]
//
// One tenant per run, listings in id order. Progress is written to a
// checkpoint file after every listing, so an interrupted run resumes where it
// stopped. A listing is written only when its planned sheet differs from the
// saved one, and only if its updated_at has not changed since it was read, so
// a rerun is idempotent and never overwrites a concurrent change. It never
// calls a provider and never touches factory_sticker_records or
// generated_documents: rebuilding the internal record is separate from
// regenerating or publishing a sticker.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import {
  liftedFromSheet, listingCountryOf, loadSnapshots, planListing,
} from "../../supabase/functions/_shared/neovinRecovery.ts";

// deno-lint-ignore no-explicit-any
type Admin = any;
type Row = Record<string, unknown>;
export type ApplyOutcome = "rebuilt" | "kept" | "blocked" | "conflict" | "failed";

interface Checkpoint {
  tenant_id: string;
  last_id: string | null;
  counts: Record<ApplyOutcome, number>;
  issues: Array<{ id: string; outcome: ApplyOutcome; detail: string | null }>;
}

const LISTING_COLUMNS = "id, vin, tenant_id, condition, updated_at, dealer_snapshot, mc_attributes";
const PAGE = 50;

export async function applyListing(admin: Admin, tenantId: string, row: Row, now: string): Promise<{ outcome: ApplyOutcome; detail: string | null }> {
  if (row.tenant_id !== tenantId) return { outcome: "blocked", detail: "listing belongs to another tenant" };
  const vin = String(row.vin ?? "").toUpperCase();
  const { rows, error } = await loadSnapshots(admin, tenantId, vin);
  if (error) return { outcome: "failed", detail: error };
  const mc = (row.mc_attributes ?? {}) as Row;
  const plan = planListing({
    id: String(row.id), vin, tenant_id: tenantId, condition: (row.condition as string | null) ?? null,
    updated_at: (row.updated_at as string | null) ?? null, listing_country: listingCountryOf(row), mc_attributes: mc,
  }, rows, { now });
  if (plan.action === "keep") return { outcome: "kept", detail: null };
  if (plan.action !== "rebuild" || !plan.planned) return { outcome: "blocked", detail: [plan.state, ...plan.blockers].join(": ") };

  const { sheet, decoded_facts } = plan.planned;
  const { data, error: upErr } = await admin.from("vehicle_listings").update({
    mc_attributes: {
      ...mc,
      ...liftedFromSheet(sheet),
      build_sheet: sheet,
      ...(decoded_facts ? { decoded_facts } : {}),
      specs_last_outcome: { code: "rebuilt_from_snapshot", at: now },
    },
  }).eq("id", row.id).eq("tenant_id", tenantId).eq("updated_at", row.updated_at).select("id");
  if (upErr) return { outcome: "failed", detail: String(upErr.message ?? upErr).slice(0, 200) };
  if (!Array.isArray(data) || data.length === 0) return { outcome: "conflict", detail: "listing changed since it was read; rerun to re-plan it" };
  return { outcome: "rebuilt", detail: plan.chosen_snapshot_id };
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const tenantId = arg("tenant");
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!process.argv.includes("--apply") || !tenantId || !url || !key) {
    console.error("usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... bunx tsx scripts/neovin-recovery/apply.ts --apply --tenant <uuid> [--checkpoint <file>] [--limit <n>]");
    process.exit(2);
  }
  const limit = Number(arg("limit") ?? Infinity);
  const checkpointPath = arg("checkpoint") ?? `neovin-recovery-${tenantId}.checkpoint.json`;
  const cp: Checkpoint = existsSync(checkpointPath)
    ? JSON.parse(readFileSync(checkpointPath, "utf8"))
    : { tenant_id: tenantId, last_id: null, counts: { rebuilt: 0, kept: 0, blocked: 0, conflict: 0, failed: 0 }, issues: [] };
  if (cp.tenant_id !== tenantId) throw new Error(`checkpoint ${checkpointPath} belongs to tenant ${cp.tenant_id}`);

  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  let processed = 0;
  while (processed < limit) {
    let q = admin.from("vehicle_listings").select(LISTING_COLUMNS).eq("tenant_id", tenantId).is("archived_at", null);
    if (cp.last_id) q = q.gt("id", cp.last_id);
    const { data, error } = await q.order("id", { ascending: true }).limit(PAGE);
    if (error) throw new Error(`listing read failed: ${error.message}`);
    if (!data?.length) break;
    for (const row of data as Row[]) {
      if (processed >= limit) break;
      const r = await applyListing(admin, tenantId, row, new Date().toISOString());
      cp.counts[r.outcome] += 1;
      if (r.outcome !== "kept" && r.outcome !== "rebuilt") cp.issues.push({ id: String(row.id), outcome: r.outcome, detail: r.detail });
      cp.last_id = String(row.id);
      processed += 1;
      writeFileSync(checkpointPath, JSON.stringify(cp, null, 2));
    }
  }
  console.log(`tenant ${tenantId}: ${JSON.stringify(cp.counts)}; checkpoint ${checkpointPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(String((e as Error)?.message ?? e)); process.exit(1); });
}
