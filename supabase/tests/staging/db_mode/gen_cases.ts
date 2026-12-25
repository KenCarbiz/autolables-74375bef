// RooftopOS staging, database mode. Runs the real rooftop-integrations ingest handler
// (signature checks, AutoFilm adapter, envelope validation) and the real apply planner
// in-process, with a capture store in place of the database, and writes the inbox rows
// and apply plans they produce as SQL for cases.sql. That SQL then runs against the
// staging database through Lovable's query_database, where the edge function itself
// cannot be deployed. Signing uses a local throwaway secret: no staging secret leaves
// staging. Usage: deno run -A gen_cases.ts > cases_data.sql

import { afSign } from "../../../functions/rooftop-integrations/lib/adapters/autofilmV1.ts";
import { planApply, type InboxRowForApply } from "../../../functions/rooftop-integrations/lib/applyDecision.ts";
import { handleIngest, type IngestStore } from "../../../functions/rooftop-integrations/lib/handlers/ingest.ts";
import type { ConnectionRecord, InboxInsert } from "../../../functions/rooftop-integrations/lib/ingestDecision.ts";
import { sign } from "../../../functions/rooftop-integrations/lib/signing.ts";

const T = { A: "5ea90000-0000-4000-8000-00000000000a", B: "5ea90000-0000-4000-8000-00000000000b" };
const SECRET = "db-mode-local-secret";
const VIN = "1HGCM82633A004352";
const VIN2 = "1FTFW1E51PFA00017";
const conn = (id: string, tenant: string, adapter: ConnectionRecord["adapter"], ref: string | null, status: ConnectionRecord["status"] = "active"): ConnectionRecord =>
  ({ id, tenant_id: tenant, app: "autofilm", status, scopes: ["inspection:write", "repair:write"], adapter, external_rooftop_ref: ref });
const CONNS: Record<string, ConnectionRecord> = {
  a1: conn("5ea90000-0000-4000-8000-0000000000a1", T.A, "rooftop.v1", null),
  a2: conn("5ea90000-0000-4000-8000-0000000000a2", T.A, "autofilm.v1", "rooftopos-staging-rooftop-a"),
  a3: conn("5ea90000-0000-4000-8000-0000000000a3", T.A, "rooftop.v1", null, "paused"),
  b1: conn("5ea90000-0000-4000-8000-0000000000b1", T.B, "rooftop.v1", null),
};
const KEYS: Record<string, ConnectionRecord> = {
  "rooftopos-staging-a-native": CONNS.a1,
  "rooftopos-staging-a-paused": CONNS.a3,
  "rooftopos-staging-b-native": CONNS.b1,
};
const RO_VIN: Record<string, string> = { [`${T.A}:staging-ro-a-1`]: VIN };

const captured: InboxInsert[] = [];
const store: IngestStore = {
  loadKey: async (k) => KEYS[k] ? { key_id: k, status: "active", connection: KEYS[k] } : null,
  keySecret: async () => SECRET,
  loadConnection: async (id) => Object.values(CONNS).find((c) => c.id === id) ?? null,
  connectionSecrets: async () => [{ key_id: "rooftopos-staging-a-autofilm", secret: SECRET }],
  directionEnabled: async () => true,
  lookupExisting: async () => ({ existingByEventId: null, existingByIdempotencyKey: null }),
  resolveVinForRo: async (_c, tenant, ids) => ids.map((i) => RO_VIN[`${tenant}:${i}`]).find(Boolean) ?? null,
  insertInbox: async (rows) => { captured.push(...rows); return { ids: rows.map(() => crypto.randomUUID()) }; },
  touchConnection: async () => {},
};
const deps = { enabled: () => true, store: () => store };

let seq = 0;
const eid = () => `5ea90000-0000-4000-8000-0000000e${String(++seq).padStart(4, "0")}`;
function envelope(record: string, over: Record<string, unknown> = {}) {
  const now = new Date().toISOString();
  return {
    event_id: eid(), event_type: "autofilm.inspection.completed", schema_version: "1.0.0", producer: "autofilm",
    source_record_id: record, source_version: 1, idempotency_key: `${record}-${seq}`, correlation_id: "staging-db",
    causation_id: null, occurred_at: now, observed_at: now, sent_at: now, vin: VIN, tenant_ref: "ADVISORY",
    instance_ref: null, visibility: "tenant_private", evidence_refs: ["staging-evidence:1"],
    payload: { odometer_miles: 41250, measurements: { lf_tire_32nds: 7 }, technician_verified: false }, ...over,
  };
}
async function native(keyId: string, env: Record<string, unknown>, secret = SECRET) {
  const body = JSON.stringify(env);
  const ts = String(Math.floor(Date.now() / 1000));
  const req = new Request("https://staging.local/rooftop-integrations/ingest", {
    method: "POST", body,
    headers: { "Content-Type": "application/json", "X-Rooftop-Key-Id": keyId, "X-Rooftop-Timestamp": ts,
      "X-Rooftop-Signature": await sign(secret, ts, keyId, body) },
  });
  return (await handleIngest(req, deps)).status;
}
async function autofilm(event: string, data: Record<string, unknown>, secret = SECRET) {
  const body = JSON.stringify({ event, event_id: eid(), schema_version: "1", tenant_id: "rooftopos-staging-rooftop-a", data });
  const ts = String(Date.now());
  const req = new Request(`https://staging.local/rooftop-integrations/ingest?connection=${CONNS.a2.id}`, {
    method: "POST", body,
    headers: { "content-type": "application/json", "x-af-timestamp": ts, "x-af-signature": await afSign(secret, ts, body) },
  });
  return (await handleIngest(req, deps)).status;
}

const expectStatus: Array<[string, number, number]> = [];
const run = async (label: string, want: number, p: Promise<number>) => expectStatus.push([label, want, await p]);

await run("order v2", 202, native("rooftopos-staging-a-native", envelope("db-order", { source_version: 2 })));
await run("order v1 (older, arrives later)", 202, native("rooftopos-staging-a-native", envelope("db-order", { source_version: 1 })));
await run("repair completed_verified with evidence", 202, native("rooftopos-staging-a-native", envelope("db-repair", {
  event_type: "autofilm.repair.completed_verified",
  payload: { finding_id: "f-db-1", item: "rotor", verified_by: "tech-9", verified_evidence_ref: "film-evidence:10" } })));
await run("customer_public asked", 202, native("rooftopos-staging-a-native", envelope("db-public", { visibility: "customer_public" })));
await run("retry target", 202, native("rooftopos-staging-a-native", envelope("db-retry", { vin: VIN2 })));
await run("dealer B same VIN", 202, native("rooftopos-staging-b-native", envelope("db-b-1")));
await run("autofilm report published (RO maps to VIN)", 202, autofilm("mpi.report.published", { ro_id: "staging-ro-a-1", ro_number: "RO-10442" }));
await run("autofilm unknown RO (unmatched)", 202, autofilm("mpi.report.published", { ro_id: "db-ro-unknown", ro_number: "RO-404" }));
await run("bad signature (rejected, not stored)", 401, native("rooftopos-staging-a-native", envelope("db-badsig"), "wrong-secret"));
await run("paused connection (rejected, not stored)", 401, native("rooftopos-staging-a-paused", envelope("db-paused")));
await run("bad VIN check digit (stored, rejected at apply)", 202, native("rooftopos-staging-a-native", envelope("db-badvin", { vin: "1HGCM82633A004353" })));

const bad = expectStatus.filter(([, want, got]) => want !== got);
if (bad.length) {
  console.error("handler status mismatch:", JSON.stringify(bad));
  Deno.exit(1);
}

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const lines = captured.map((row, i) => {
  const plan = planApply({ ...(row as unknown as InboxRowForApply), id: "plan" });
  return `  (${i + 1}, ${q(JSON.stringify(row))}::jsonb, ${q(JSON.stringify(plan))}::jsonb)`;
});
console.log(`-- generated by gen_cases.ts: ${captured.length} inbox rows from ${expectStatus.length} handler calls, all statuses as expected
-- ${expectStatus.map(([l, , g]) => `${l}=${g}`).join("; ")}
DROP TABLE IF EXISTS pg_temp.db_cases;
CREATE TEMP TABLE db_cases (ord int PRIMARY KEY, row jsonb, plan jsonb);
INSERT INTO db_cases VALUES
${lines.join(",\n")};`);
