// Scratch PostgreSQL + TypeScript check of the existing-dealership readiness
// read. Runs in disposable autospy_test after the grant lifecycle, the OEM
// runtime certification proposal and existing_dealer_feed_stub.sql. Every
// tenant, store, DealerId, path and VIN is SYNTHETIC: this proves the read
// boundary and the mapping, not Harte's hosted records.
import {
  READINESS_COMMIT_KEY, READINESS_ENABLE_KEY, READINESS_MAX_AGE_KEY, READINESS_CADENCE_KEY,
  readExistingDealerReadiness, type ExistingDealerReadinessDependencies,
} from "../../../src/lib/autospy/existingDealerReadinessAdapter.ts";
import { NO_CAPABILITIES } from "../../../src/lib/autospy/contracts.ts";

if (Deno.env.get("TEST_DB") !== "autospy_test" || Deno.env.get("PGHOST") !== "localhost" ||
    Deno.env.get("PGPORT") !== "5432" || Deno.env.get("PGUSER") !== "postgres") {
  throw Error("scratch_database_required");
}
const q = (s: unknown) => "'" + String(s).replaceAll("'", "''") + "'";
const j = (v: unknown) => q(JSON.stringify(v)) + "::jsonb";
// Rerun after autospy_runtime_permission_boundary.sql: entry points are then
// executable by service_role only, and everything else stays withheld.
const boundary = (() => { try { return Deno.env.get("AUTOSPY_RUNTIME_BOUNDARY") === "installed"; } catch { return false; } })();
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error("FAILED: " + message);
  console.log("ok  " + message);
}
async function sql(statement: string): Promise<string> {
  const cmd = new Deno.Command("psql", { args: ["-X", "-qAt", "-v", "ON_ERROR_STOP=1",
    "-h", "localhost", "-p", "5432", "-U", "postgres", "-d", "autospy_test", "-c", statement],
    stdout: "piped", stderr: "piped" });
  const r = await cmd.output();
  if (!r.success) throw Error(new TextDecoder().decode(r.stderr));
  return new TextDecoder().decode(r.stdout).trim();
}

const tag = "existing-dealer";
const id = () => crypto.randomUUID();
const tenant = id(), group = id(), store = id(), sibling = id();
const owner = id(), ownerMember = id(), gm = id(), member = id(), stranger = id();
const binding = id(), run = id(), mapping = id(), snapshot = id();
const dealerId = "FIXTURE-" + tenant.slice(0, 8), path = "/fixture/" + tenant + "/inventory.csv";
const sha = "ab".repeat(32);
const approved = { dealerName: "Fixture INFINITI", address: "1 Test Way", city: "Hartford", postal: "06101", region: "CT" };
// Same dealership, different spacing and case: the canonical form must agree.
const observed = { dealerName: " fixture  infiniti ", address: "1 Test Way", city: "HARTFORD", postal: "06101", region: "ct" };
const vins = ["5N1ZZZZ00TC910001", "5N1ZZZZ00TC910002"], usedVin = "5N1ZZZZ00TC910003", siblingVin = "5N1ZZZZ00TC910004";
const inv = [id(), id()], listings = [id(), id()], usedInv = id();
const until = new Date(Date.now() + 86_400_000).toISOString();

await sql("INSERT INTO public.tenants(id) VALUES (" + q(tenant) + ");" +
  "INSERT INTO public.dealer_groups(id) VALUES (" + q(group) + ");" +
  "INSERT INTO public.dealer_stores(id,tenant_id,status,group_id,inventory_feed_enabled,listing_sync_enabled) VALUES (" +
  [q(store), q(tenant), q("active"), q(group), "true", "true"].join(",") + "),(" + [q(sibling), q(tenant), q("active"), q(group), "true", "true"].join(",") + ");" +
  "INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES (" + [q(ownerMember), q(tenant), q(owner), q("owner"), "now()-interval '2 days'"].join(",") + "),(" +
  [q(member), q(tenant), q(gm), q("general_manager"), "now()-interval '2 days'"].join(",") + ");" +
  "INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES (" +
  [q(tenant), q(store), q("INFINITI"), q("autospy"), q("active"), q(until), q("operator_pilot")].join(",") + ");" +
  "UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';" +
  "INSERT INTO public.inventory_feed_controls(id,ingestion_paused,emergency_stop) VALUES (1,false,false) ON CONFLICT (id) DO UPDATE SET ingestion_paused=false,emergency_stop=false;");
await sql("SELECT set_config('request.jwt.claims'," + q(JSON.stringify({ sub: owner })) + ",true);" +
  "SELECT public.autospy_management_grant_provision_candidate(" + [q(tenant), q(store), q("INFINITI"), q(member) + "::uuid", q("read_management"),
  "now()+interval '1 day'", "0", q(id()) + "::uuid", q("Synthetic existing-dealer readiness fixture grant")].join(",") + ");");
await sql(
  "INSERT INTO public.inventory_feed_bindings(id,path,tenant_id,status,approved_at) VALUES (" + [q(binding), q(path), q(tenant), q("approved"), "now()-interval '1 day'"].join(",") + ");" +
  "INSERT INTO public.inventory_feed_runs(id,path,binding_id,report) VALUES (" + [q(run), q(path), q(binding),
    j({ partitions: [{ sourceDealerId: "OTHER-DEALER", identity: { dealerName: "Someone Else" } }, { sourceDealerId: dealerId, identity: observed }] })].join(",") + ");" +
  "INSERT INTO public.inventory_source_mappings(id,source_dealer_id,group_id,store_id,status,observed_identity,approved_at) VALUES (" +
  [q(mapping), q(dealerId), q(group), q(store), q("approved"), j(approved), "now()-interval '1 day'"].join(",") + ");" +
  "INSERT INTO public.inventory_store_snapshots(id,run_id,path,source_dealer_id,store_id,group_id,mapping_id,source_mtime,content_sha256,clean,status,created_at,applied_at) VALUES (" +
  [q(snapshot), q(run), q(path), q(dealerId), q(store), q(group), q(mapping), "now()-interval '60 minutes'", q(sha), "true", q("applied"),
    "now()-interval '50 minutes'", "now()-interval '49 minutes'"].join(",") + ");" +
  "INSERT INTO public.inventory_store_state(store_id,last_applied_snapshot_id) VALUES (" + [q(store), q(snapshot)].join(",") + ");");
for (let i = 0; i < vins.length; i++) {
  await sql(
    "INSERT INTO public.store_inventory(id,store_id,group_id,vin,condition,make,feed_price,feed_price_status,presence,last_snapshot_id,listing_id) VALUES (" +
    [q(inv[i]), q(store), q(group), q(vins[i]), q("new"), q("INFINITI"), String(61000 + i), q("known"), q("present"), q(snapshot), q(listings[i])].join(",") + ");" +
    "INSERT INTO public.inventory_snapshot_vehicles(snapshot_id,vin,row_number) VALUES (" + [q(snapshot), q(vins[i]), String(i + 2)].join(",") + ");" +
    "INSERT INTO public.vehicle_listings(id,tenant_id,owning_store_id,inventory_record_id,vin,price,condition,status,ymm) VALUES (" +
    [q(listings[i]), q(tenant), q(store), q(inv[i]), q(vins[i]), String(61000 + i), q("new"), q("active"), q("2026 INFINITI QX60")].join(",") + ");");
}
await sql(
  "INSERT INTO public.store_inventory(id,store_id,group_id,vin,condition,make,feed_price,feed_price_status,presence,last_snapshot_id) VALUES (" +
  [q(usedInv), q(store), q(group), q(usedVin), q("used"), q("INFINITI"), "30000", q("known"), q("present"), q(snapshot)].join(",") + "),(" +
  // A sibling store under the same tenant and group must never be read.
  ["gen_random_uuid()", q(sibling), q(group), q(siblingVin), q("new"), q("INFINITI"), "59000", q("known"), q("present"), q(snapshot)].join(",") + ");");

const read = (user = gm, at = store, oem = "INFINITI") =>
  sql("SELECT public.autospy_existing_dealer_readiness_read_candidate(" + [q(user) + "::uuid", q(tenant) + "::uuid", q(at) + "::uuid", q(oem)].join(",") + ");");
const env: Record<string, string> = {
  [READINESS_ENABLE_KEY]: "true", [READINESS_COMMIT_KEY]: "0123456789abcdef0123456789abcdef01234567",
  // Synthetic test policy, not an approved Harte setting.
  [READINESS_MAX_AGE_KEY]: "28800", [READINESS_CADENCE_KEY]: "4",
};
const deps = (user = gm, over: Partial<ExistingDealerReadinessDependencies> = {}, e = env): ExistingDealerReadinessDependencies => ({
  getEnv: key => e[key],
  // The edge context resolves the bearer; here the caller is fixed per case.
  authenticate: (_bearer, scope) => Promise.resolve({ userId: user, tenantId: scope.tenantId, rooftopId: scope.rooftopId,
    caps: { ...NO_CAPABILITIES, available: true, canViewReports: true, oems: ["INFINITI"] } }),
  rpc: async (name, args) => {
    const out = await sql("SELECT public." + name + "(" + [q(args.p_user) + "::uuid", q(args.p_tenant) + "::uuid", q(args.p_store) + "::uuid", q(args.p_oem)].join(",") + ");");
    return { data: out === "" ? null : JSON.parse(out), error: null };
  },
  ...over,
});
const body = (at = store, oem = "INFINITI") => ({ tenantId: tenant, rooftopId: at, oem });
const run1 = (d = deps(), b: unknown = body()) => readExistingDealerReadiness(d, "bearer", b);
const area = (r: Awaited<ReturnType<typeof run1>>, name: string) => {
  if (r.status !== 200) throw Error("FAILED: expected a readiness body, got " + r.status);
  const c = r.body.readiness.checks.find(x => x.area === name);
  if (!c) throw Error("FAILED: missing check " + name);
  return c;
};

const raw = JSON.parse(await read());
check(raw.scope.rooftopId === store && raw.inventory.rows.length === 3 && raw.inventory.complete === true,
  tag + " reads only the exact store's three inventory records");
check(!JSON.stringify(raw).includes(siblingVin), tag + " never returns a sibling store's vehicle");
check(raw.feed.mapping.approvedIdentitySha256 === raw.feed.snapshot.observedIdentitySha256 && /^[0-9a-f]{64}$/.test(raw.feed.mapping.approvedIdentitySha256),
  tag + " approved and observed dealer identity agree under one canonical form");
check(raw.feed.snapshot.artifact === null, tag + " reports no retained source artifact, because the pipeline keeps none");
check(Date.parse(raw.feed.snapshot.sourceModifiedAt) < Date.parse(raw.feed.snapshot.stagedAt) && Date.parse(raw.feed.snapshot.stagedAt) < Date.parse(raw.feed.snapshot.appliedAt),
  tag + " keeps source, staged and applied times separate");

const ok = await run1();
check(ok.status === 200 && ok.headers["Cache-Control"].includes("no-store"), tag + " authorized manager receives a private, uncached assessment");
if (ok.status !== 200) throw Error("unreachable");
check(area(ok, "authority").status === "verified" && area(ok, "feed").status === "verified" && area(ok, "listing_links").status === "verified",
  tag + " authority, feed and exact listing links verify from real records");
const counts = ok.body.readiness.inventory;
check(counts && counts.total === 3 && counts.newOem === 2 && counts.excluded === 1 && counts.linked === 2 && counts.priceEvidence === 0 && counts.factoryEvidence === 0,
  tag + " counts two linked new INFINITI units, excludes the used unit, and claims no price or factory evidence");
check(area(ok, "price_evidence").status === "blocked" && area(ok, "price_evidence").reasons.includes("retained_source_artifact_missing_or_mismatched") &&
  area(ok, "price_evidence").reasons.includes("price_receipt_not_checked"), tag + " a known feed price is not treated as a cash price receipt");
check(area(ok, "license").status === "unknown" && area(ok, "hosted_acceptance").status === "unknown" && ok.body.readiness.status === "blocked",
  tag + " unsourced operating checks stay unknown and the store is not reported ready");
check(ok.body.unsourced.includes("price_receipts") && ok.body.unsourced.includes("hosted_acceptance") && ok.body.requested.rooftopId === store,
  tag + " response names what no record supplies and echoes the requested store");
check(ok.body.readiness.cadence.expectedHours === 4 && ok.body.readiness.cadence.expectedBasis === "operator_reported" &&
  ok.body.readiness.cadence.observedCadence === "not_established", tag + " four-hour cadence stays operator-reported, never observed");

check(await read(stranger) === "" && (await run1(deps(stranger))).status === 404, tag + " a user without a grant receives nothing");
check(await read(gm, sibling) === "" && (await run1(deps(), body(sibling))).status === 404, tag + " a grant for one store reads no sibling store");
check(await read(gm, store, "CHEVROLET") === "", tag + " an INFINITI entitlement reads no Chevrolet scope");
check((await run1(deps(), { ...body(), userId: owner })).status === 404, tag + " a body that supplies identity is refused");
check((await run1(deps(gm, {}, { ...env, [READINESS_ENABLE_KEY]: "false" }))).status === 404, tag + " disabled deployment answers not found");
check((await run1(deps(gm, {}, { ...env, [READINESS_MAX_AGE_KEY]: "" }))).status === 404, tag + " a missing freshness policy is never defaulted");
check((await run1(deps(gm, { rpc: () => Promise.resolve({ data: null, error: { message: "boom" } }) }))).status === 503,
  tag + " a failed read is unavailable, not an empty assessment");
check((await run1(deps(gm, { rpc: () => Promise.resolve({ data: { ...raw, inventory: { complete: true, rows: [{}] } }, error: null }) }))).status === 503,
  tag + " a malformed packet is refused");

await sql("UPDATE public.inventory_source_mappings SET observed_identity=" + j({ ...approved, address: "2 Other Road" }) + " WHERE id=" + q(mapping) + ";");
check(area(await run1(), "feed").reasons.includes("dealer_identity_changed_or_unverified"), tag + " a changed dealer identity blocks the feed check");
await sql("UPDATE public.inventory_source_mappings SET observed_identity=" + j(approved) + " WHERE id=" + q(mapping) + ";" +
  "UPDATE public.dealer_stores SET feed_import_paused=true WHERE id=" + q(store) + ";");
check(area(await run1(), "feed").reasons.includes("feed_not_operating"), tag + " a paused import blocks the feed check");
await sql("UPDATE public.dealer_stores SET feed_import_paused=false WHERE id=" + q(store) + ";" +
  "UPDATE public.inventory_store_snapshots SET clean=false WHERE id=" + q(snapshot) + ";");
check(area(await run1(), "feed").reasons.includes("clean_applied_snapshot_required"), tag + " a snapshot with dropped rows blocks the feed check");
await sql("UPDATE public.inventory_store_snapshots SET clean=true WHERE id=" + q(snapshot) + ";" +
  "UPDATE public.vehicle_listings SET owning_store_id=" + q(sibling) + " WHERE id=" + q(listings[0]) + ";");
check(area(await run1(), "listing_links").reasons.includes("inventory_or_evidence_scope_mismatch"), tag + " a listing owned by a sibling store is a scope mismatch");
await sql("UPDATE public.vehicle_listings SET owning_store_id=" + q(store) + ",price=1 WHERE id=" + q(listings[0]) + ";");
check(area(await run1(), "price_evidence").reasons.includes("listing_price_link_or_value_mismatch"), tag + " a listing price that differs from the feed is reported");
await sql("UPDATE public.vehicle_listings SET price=61000 WHERE id=" + q(listings[0]) + ";");
check(area(await run1(), "listing_links").status === "verified", tag + " restored records verify again");

check(await sql("SELECT bool_or(has_function_privilege(r.rolname,'public.autospy_existing_dealer_readiness_read_candidate(uuid,uuid,uuid,text)','EXECUTE')) " +
  "FROM pg_roles r WHERE r.rolname IN ('anon','authenticated'" + (boundary ? "" : ",'service_role'") + ");") !== "t" &&
  (!boundary || await sql("SELECT has_function_privilege('service_role','public.autospy_existing_dealer_readiness_read_candidate(uuid,uuid,uuid,text)','EXECUTE');") === "t"),
  tag + (boundary ? " only service_role can execute the read" : " no client or service role can execute the read"));

await sql("SELECT set_config('request.jwt.claims'," + q(JSON.stringify({ sub: owner })) + ",true);" +
  "SELECT public.autospy_management_grant_revoke_candidate(" + [q(tenant), q(store), q(gm) + "::uuid", q("read_management"), "1",
  q(id()) + "::uuid", q("Synthetic fixture revocation")].join(",") + ");");
check(await read() === "" && (await run1()).status === 404, tag + " a revoked grant reads nothing");
console.log("PASS existing-dealer readiness fixture");
