// Writes the signed AutoLabels handoff fixture AutoCurb tests its client against.
// Run: bun scripts/generate-autocurb-handoff-fixture.ts <out.json> <al-commit-sha>
import { writeFileSync } from "node:fs";
import { handleAutocurbHandoff, signHandoffRequest } from "../supabase/functions/_shared/autocurbHandoff.ts";
import type { HandoffListingRow, ReconInput } from "../supabase/functions/_shared/autocurbHandoffAssemble.ts";

const [out, commit] = process.argv.slice(2);
if (!out || !commit) throw new Error("usage: generate-autocurb-handoff-fixture.ts <out.json> <al-commit-sha>");

const SECRET = "fixture-only-secret-not-a-real-key";
const NOW = 1_796_600_000;
const TENANT = "c5100000-0000-4000-8000-000000000001";
const VIN = "5N1AL1F83VC332076";
const search = `?tenant_id=${TENANT}&vin=${VIN}`;
const row: HandoffListingRow = {
  vin: VIN, tenant_id: TENANT, ymm: "2022 Honda Civic", trim: "EX", mileage: 31200, feed_source: "files_com",
  market_value: 21900, market_checked_at: "2026-12-05T00:00:00Z",
  history_payload: {
    checked_at: "2026-12-04T00:00:00Z",
    entries: [
      { price: 24000, miles: 20100, seller_type: "dealer", first_seen: "2025-06-01T00:00:00Z", last_seen: "2025-07-01T00:00:00Z", dealer: "Alpha Honda" },
      { price: 22500, miles: 31000, seller_type: "dealer", first_seen: "2026-10-01T00:00:00Z", last_seen: "2026-12-01T00:00:00Z", dealer: "Beta Auto" },
    ],
  },
  market_meta: {
    market_days_supply: 38,
    mds_cohort: { value: 38, checked_at: "2026-12-05T00:00:00Z", match_level: "VIN_EXACT" },
    sold_stats: { count: 12, price_median: 22100, dom_median: 31, scope: "model_state", checked_at: "2026-12-05T00:00:00Z" },
  },
};

const INSTANCE = "c5150000-0000-4000-8000-000000000004";
const base = { tenant_id: TENANT, vin: VIN, vehicle_instance_id: INSTANCE, vehicle_instance_link: "stamped", origin: "service_writer" };
const recon: ReconInput = {
  instanceId: INSTANCE,
  estimates: [
    { ...base, id: "7d0e5a52-6f0a-4c1c-9a57-2a0b8d3f1e01", status: "submitted", subtotal: "1410.00", approved_total: null, created_at: "2026-12-02T15:00:00Z", updated_at: "2026-12-02T15:00:00Z" },
    { ...base, id: "7d0e5a52-6f0a-4c1c-9a57-2a0b8d3f1e02", status: "partially_approved", subtotal: "1280.00", approved_total: "980.00", created_at: "2026-12-04T15:00:00Z", updated_at: "2026-12-05T10:00:00Z" },
  ],
  lines: [
    { estimate_id: "7d0e5a52-6f0a-4c1c-9a57-2a0b8d3f1e02", approval_status: "approved", line_total: "580.00", approved_amount: "580.00", completed_at: null },
    { estimate_id: "7d0e5a52-6f0a-4c1c-9a57-2a0b8d3f1e02", approval_status: "approved", line_total: "400.00", approved_amount: "400.00", completed_at: null },
    { estimate_id: "7d0e5a52-6f0a-4c1c-9a57-2a0b8d3f1e02", approval_status: "deferred", line_total: "300.00", approved_amount: null, completed_at: null },
  ],
};

const signature = await signHandoffRequest(SECRET, "GET", search, NOW);
const r = await handleAutocurbHandoff("GET", signature, search, {
  secret: SECRET, nowSeconds: () => NOW,
  loadListing: async (t, v) => ({ row: t === TENANT && v === VIN ? row : null, error: false }),
  loadRecon: async (t, v) => ({ recon: t === TENANT && v === VIN ? recon : null, error: false }),
});
if (r.status !== 200) throw new Error(`assembler refused: ${JSON.stringify(r.body)}`);

writeFileSync(out, JSON.stringify({
  _provenance: { source: "AutoLabels scripts/generate-autocurb-handoff-fixture.ts", autolabelsCommit: commit, note: "Secret is a fixture value, never a deployed one." },
  secret: SECRET, nowSeconds: NOW, method: "GET", path: "/autocurb-handoff", search, signature, tenantId: TENANT, vin: VIN, body: r.body,
}, null, 2) + "\n");
console.log("wrote", out);
