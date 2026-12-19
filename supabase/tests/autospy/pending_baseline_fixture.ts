// Real V2 collector, scoped PostgreSQL RPCs and current-evidence reader.
// Apply proposed/autospy_v2_baseline_advance.sql twice before running this.
// Pending members have no seeded observations and are never manually activated.
// No HTTP transport, vendor credentials, production connection or paid calls.
import { certifiedRate, economicsCall, recordOwnerEvidence, FIXTURE_PAGE_MICROUSD } from "./syndicationEconomicsFixture.ts";
import { runScopedCollectionV2, type ScopedConfig } from "../../../src/lib/autospy/scopedCollectionV2.ts";
import { parseInventoryRow } from "../../../src/lib/autospy/provider.ts";
import { planObservationPersistence } from "../../../src/lib/autospy/persistenceV2.ts";
import type { PersistenceRpc } from "../../../src/lib/autospy/collectionPersistenceV2.ts";

if (Deno.env.get("TEST_DB") !== "autospy_test" || Deno.env.get("PGHOST") !== "localhost" ||
    Deno.env.get("PGPORT") !== "5432" || Deno.env.get("PGUSER") !== "postgres") {
  throw Error("scratch_database_required");
}
const q = (s: unknown) => "'" + String(s).replaceAll("'", "''") + "'";
const j = (v: unknown) => q(JSON.stringify(v)) + "::jsonb";
const arr = (v: unknown[]) => "ARRAY[" + v.map(q).join(",") + "]::text[]";
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error("FAILED: " + message);
  console.log("ok  " + message);
}
async function sql(statement: string, service = false): Promise<string> {
  const command = new Deno.Command("psql", { args: ["-X", "-qAt", "-v", "ON_ERROR_STOP=1",
    "-h", "localhost", "-p", "5432", "-U", "postgres", "-d", "autospy_test",
    "-c", (service ? "SET ROLE service_role; " : "") + statement], stdout: "piped", stderr: "piped" });
  const result = await command.output();
  if (!result.success) throw Error(new TextDecoder().decode(result.stderr));
  return new TextDecoder().decode(result.stdout).trim();
}
const rpc: PersistenceRpc = async (name, args) => {
  const prefix = [q(args.p_watchlist) + "::uuid", q(args.p_contract)];
  let params: string[];
  switch (name) {
    case "autospy_v2_claim_collection":
      params = [...prefix, q(args.p_claim) + "::uuid", q(args.p_run_day) + "::date"]; break;
    case "autospy_v2_reserve_inventory_page":
      params = [...prefix, q(args.p_request) + "::uuid", q(args.p_total) + "::bigint", arr(args.p_provider_ids as string[])]; break;
    case "autospy_v2_previous_observations":
      params = [...prefix, q(args.p_dealer)]; break;
    case "autospy_v2_persist_scoped_run":
      params = [prefix[0], q(args.p_dealer), prefix[1], q(args.p_run_key), q(args.p_status), j(args.p_observations), j(args.p_events)]; break;
    default: { const e = economicsCall(name, args, q, arr); if (!e) throw Error("unexpected_rpc"); params = e.params; if (e.raw) { try { return { data: await sql("SELECT public."+name+"("+params.join(",")+");", true), error: null }; } catch (err) { return { data: null, error: String(err) }; } } }
  }
  try {
    const data = await sql("SELECT public." + name + "(" + params.join(",") + ");", true);
    return { data: data === "t" ? true : data === "f" ? false : data ? JSON.parse(data) : null, error: null };
  } catch (error) { return { data: null, error: String(error) }; }
};
const aTenant = "a0000000-0000-4000-8000-000000000001";
const bTenant = "b0000000-0000-4000-8000-000000000002";
const contract = "pending-baseline-fixture";
const now = new Date(await sql("SELECT clock_timestamp();"));
const until = new Date(now.getTime() + 86400000).toISOString();
const rate = certifiedRate(contract, until, new Date(now.getTime() - 60000).toISOString());
const license = { contractRef: contract, sharedStorageAllowed: true, validUntil: until, retentionSeconds: 86400 };
await sql("INSERT INTO public.autospy_v2_license(provider,contract_ref,shared_cache_allowed,valid_until,retention_seconds) VALUES ('marketcheck'," +
  q(contract) + ",true," + q(until) + ",86400) ON CONFLICT(provider) DO UPDATE SET contract_ref=excluded.contract_ref," +
  "shared_cache_allowed=true,valid_until=excluded.valid_until,retention_seconds=86400;" +
  "UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';");
await recordOwnerEvidence(sql, q, contract, until);

async function setup(label: string, options: { count?: number; pausedLast?: boolean; sibling?: boolean; budget?: number } = {}) {
  const tag = "pending-" + label + "-" + crypto.randomUUID().slice(0, 8);
  const watch = crypto.randomUUID(), sibling = options.sibling ? crypto.randomUUID() : null;
  const store = tag + "-own", siblingStore = tag + "-sibling";
  const dealers = Array.from({ length: options.count ?? 1 }, (_, i) => tag + "-dealer-" + i);
  const providerIds = dealers.map(dealer => dealer + "-provider");
  await sql("INSERT INTO public.autospy_directory(id,provider,provider_dealer_id,name,franchises) VALUES " +
    dealers.map((dealer, i) => "(" + [q(dealer), q("marketcheck"), q(providerIds[i]), q(dealer), q("{CHEVROLET}")].join(",") + ")").join(",") + ";");
  const scopes = [{ tenant: aTenant, store, watch }];
  if (sibling) scopes.push({ tenant: bTenant, store: siblingStore, watch: sibling });
  for (const scope of scopes) {
    await sql("INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES (" +
      [q(scope.tenant), q(scope.store), q("CHEVROLET"), q("autospy"), q("active"), q(until), q("operator_pilot")].join(",") + ");" +
      "INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES (" +
      [q(scope.watch), q(scope.tenant), q(scope.store), q("CHEVROLET"), q("active")].join(",") + ");" +
      "INSERT INTO public.autospy_v2_budget(tenant_id,rooftop_id,month_start,limit_microusd,enabled) VALUES (" +
      [q(scope.tenant), q(scope.store), "date_trunc('month',now() AT TIME ZONE 'UTC')::date", String(options.budget ?? 10000000), "true"].join(",") + ");");
  }
  // Use the real pending default, with no historical or current observations.
  await sql("INSERT INTO public.autospy_watchlist_members(watchlist_id,dealer_id) VALUES " +
    dealers.map(dealer => "(" + q(watch) + "," + q(dealer) + ")").join(",") + ";");
  if (options.pausedLast) await sql("UPDATE public.autospy_watchlist_members SET state='paused' WHERE watchlist_id=" + q(watch) + " AND dealer_id=" + q(dealers.at(-1)) + ";");
  if (sibling) await sql("INSERT INTO public.autospy_watchlist_members(watchlist_id,dealer_id) VALUES (" + q(sibling) + "," + q(dealers[0]) + ");");
  const listings = dealers.map((dealer, i) => ({ mc_dealership: { mc_rooftop_id: providerIds[i] },
    vin: "1GCPACEK1PZ" + String(i + 1).padStart(6, "0"), id: dealer + "-listing", inventory_type: "new",
    price: 50000 + i * 100, msrp: 55000, last_seen_at: new Date(now.getTime() - 3600000).toISOString(),
    build: { year: 2027, make: "CHEVROLET", model: "SILVERADO 1500", trim: "LT", drivetrain: "4WD", body_type: "TRUCK" } }));
  const config: ScopedConfig = { watchlistId: watch, watchlistIds: [watch], contractRef: contract, inventoryPageMicrousd: FIXTURE_PAGE_MICROUSD,
    providerMaxAgeMs: 172800000, maxIds: 10, pageSize: 20, maxPagesPerBatch: 2, rate };
  return { tag, watch, sibling, store, siblingStore, dealers, providerIds, listings, config };
}
type Fixture = Awaited<ReturnType<typeof setup>>;
type BeforePersist = (args: Record<string, unknown>) => Promise<Record<string, unknown> | void>;
async function collect(f: Fixture, options: { beforePersist?: BeforePersist; response?: "failed" | "incomplete" | "empty" } = {}) {
  let fetches = 0;
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const instrumented: PersistenceRpc = async (name, original) => {
    const args = name === "autospy_v2_persist_scoped_run" && options.beforePersist
      ? (await options.beforePersist(original)) ?? original : original;
    calls.push({ name, args });
    return rpc(name, args);
  };
  const result = await runScopedCollectionV2(f.config, { rpc: instrumented, license, now, clock: () => now,
    newId: () => crypto.randomUUID(), transport: { get: async (path, params) => {
      fetches++;
      check(path === rate.path && params.owned === "true" && params.car_type === "new", f.tag + " fixture-only inventory request");
      const ids = params.mc_rooftop_id.split(",");
      check(ids.every(id => f.providerIds.includes(id)), f.tag + " exact claimed rooftop attribution");
      if (options.response === "failed") return { status: 503, body: null };
      const rows = options.response === "empty" ? [] : f.listings.filter(listing => ids.includes(listing.mc_dealership.mc_rooftop_id));
      return { status: 200, body: { listings: rows, num_found: rows.length + (options.response === "incomplete" ? 1 : 0) } };
    } } });
  return { result, fetches, calls };
}
type Member = { state: string; baselineAt: string | null; revision: string; changedAt: string; watchlistVersion: number; watchlistRevision: string };
async function member(watch: string, dealer: string): Promise<Member> {
  return JSON.parse(await sql("SELECT jsonb_build_object('state',m.state,'baselineAt',m.baseline_at," +
    "'revision',m.collection_scope_revision,'changedAt',m.changed_at,'watchlistVersion',w.version," +
    "'watchlistRevision',w.collection_scope_revision) FROM public.autospy_watchlist_members m " +
    "JOIN public.autospy_watchlists w ON w.id=m.watchlist_id WHERE m.watchlist_id=" + q(watch) + " AND m.dealer_id=" + q(dealer) + ";"));
}
async function counts(dealer: string): Promise<{ observations: number; runs: number; manifest: number; events: number; claims: number }> {
  return JSON.parse(await sql("SELECT jsonb_build_object(" +
    "'observations',(SELECT count(*) FROM public.autospy_observations WHERE dealer_id=" + q(dealer) + ")," +
    "'runs',(SELECT count(*) FROM public.autospy_collection_runs WHERE dealer_id=" + q(dealer) + ")," +
    "'manifest',(SELECT count(*) FROM public.autospy_v2_run_observations m JOIN public.autospy_collection_runs r USING(run_key) WHERE r.dealer_id=" + q(dealer) + ")," +
    "'events',(SELECT count(*) FROM public.autospy_change_events WHERE dealer_id=" + q(dealer) + ")," +
    "'claims',(SELECT count(*) FROM public.autospy_v2_daily_claim WHERE dealer_id=" + q(dealer) + "));"));
}
async function evidence(f: Fixture, dealer: string, sibling = false): Promise<{ dealerId: string; rows: { evidenceId: string }[] } | null> {
  const data = await sql("SELECT public.autospy_v2_current_pricing_evidence(" +
    [q(sibling ? bTenant : aTenant) + "::uuid", q(sibling ? f.siblingStore : f.store), q("CHEVROLET"),
      q(sibling ? f.sibling : f.watch) + "::uuid", q(dealer), q(contract)].join(",") + ");", true);
  return data ? JSON.parse(data) : null;
}
function baselineArgs(f: Fixture, key: string) {
  const row = parseInventoryRow(f.listings[0], f.dealers[0], now.toISOString());
  if (!row) throw Error("invalid_baseline_fixture");
  const plan = planObservationPersistence(f.dealers[0], { status: "baseline_pending", reason: null,
    rows: [row], events: [], baselines: 1, unchanged: 0 }, license, now);
  return { p_watchlist: f.watch, p_dealer: f.dealers[0], p_contract: contract, p_run_key: key,
    p_status: plan.status, p_observations: plan.observations, p_events: plan.events };
}

async function firstBaselineAndFreshRun() {
  const f = await setup("first-then-fresh", { count: 3, pausedLast: true, sibling: true });
  const first = f.dealers[0], second = f.dealers[1], paused = f.dealers[2];
  const before = await member(f.watch, first);
  check(before.state === "pending" && before.baselineAt === null && (await counts(first)).observations === 0, "real pending membership starts with no seeded baseline");
  const baseline = await collect(f);
  check(baseline.result.selected === 2 && baseline.result.claimed === 2 && baseline.fetches === 1,
    "one complete batch collects the two pending dealers and excludes paused selection");
  check(Object.values(baseline.result.summaries).every(run => run.status === "baseline_pending" && run.persisted && run.rows === 1 && run.events === 0),
    "first complete persisted run stays baseline_pending with no price-change events");
  const firstActive = await member(f.watch, first), secondActive = await member(f.watch, second);
  check(firstActive.state === "active" && !!firstActive.baselineAt && firstActive.revision !== before.revision && secondActive.state === "active",
    "both initiating pending members advance atomically after their complete baselines");
  check(firstActive.watchlistVersion === before.watchlistVersion && firstActive.watchlistRevision === before.watchlistRevision,
    "automatic member advancement does not invalidate the other dealer's watchlist claim");
  check((await member(f.watch, paused)).state === "paused" && (await member(f.watch, paused)).baselineAt === null &&
    (await member(f.sibling!, first)).state === "pending" && (await member(f.sibling!, first)).baselineAt === null,
    "paused and sibling-watchlist memberships are never advanced");
  const stored = await counts(first);
  check(stored.observations === 1 && stored.runs === 1 && stored.manifest === 1 && stored.events === 0,
    "baseline observation, completed run and exact manifest are all persisted");
  check(await evidence(f, first) === null && await evidence(f, first, true) === null,
    "a baseline cannot become current pricing evidence merely because membership advanced");
  const retry = await collect(f);
  check(retry.result.claimed === 0 && retry.fetches === 0 && retry.calls.length === 1,
    "same-day baseline retry retains the durable claim and makes no provider request");

  // SCRATCH-ONLY time progression: archive the actual baseline run/manifest
  // and move its occupied daily claim to yesterday. Keep the original saved
  // observations, baseline timestamp and automatically activated membership.
  // This opens the next collection slot without a production clock override,
  // a retry-reset RPC, a seeded prior observation or manual activation.
  await sql("BEGIN;" +
    "INSERT INTO public.autospy_collection_runs(dealer_id,provider,run_key,started_at,completed_at,status,row_count) " +
    "SELECT dealer_id,provider,'scratch-baseline:'||run_key,started_at,completed_at,status,row_count FROM public.autospy_collection_runs " +
    "WHERE dealer_id IN (" + [first, second].map(q).join(",") + ") AND run_key='v2:'||dealer_id||':'||(now() AT TIME ZONE 'UTC')::date::text;" +
    "UPDATE public.autospy_v2_run_observations m SET run_key='scratch-baseline:'||m.run_key FROM public.autospy_collection_runs r " +
    "WHERE m.run_key=r.run_key AND r.dealer_id IN (" + [first, second].map(q).join(",") + ") AND r.run_key='v2:'||r.dealer_id||':'||(now() AT TIME ZONE 'UTC')::date::text;" +
    "DELETE FROM public.autospy_collection_runs WHERE dealer_id IN (" + [first, second].map(q).join(",") + ") AND run_key='v2:'||dealer_id||':'||(now() AT TIME ZONE 'UTC')::date::text;" +
    "UPDATE public.autospy_v2_page_ledger g SET run_day=g.run_day-1 FROM public.autospy_v2_daily_claim c WHERE c.claim_id=g.claim_id AND c.run_day=g.run_day " +
    "AND c.watchlist_id=" + q(f.watch) + " AND g.run_day=(now() AT TIME ZONE 'UTC')::date;" +
    "UPDATE public.autospy_v2_daily_claim SET run_day=run_day-1 WHERE watchlist_id=" + q(f.watch) + " AND run_day=(now() AT TIME ZONE 'UTC')::date;COMMIT;");
  f.listings.forEach(listing => { listing.price -= 1000; listing.last_seen_at = new Date(now.getTime() - 300000).toISOString(); });
  const fresh = await collect(f);
  check(fresh.result.claimed === 2 && fresh.fetches === 1 && Object.values(fresh.result.summaries).every(run => run.status === "fresh" && run.persisted && run.rows === 1 && run.events === 1),
    "subsequent complete collection becomes fresh using the actual stored first baseline");
  const current = await evidence(f, first);
  check(current?.dealerId === first && current.rows.length === 1 && await evidence(f, first, true) === null,
    "current fresh evidence is readable for the active initiating member while the sibling stays pending");
  const after = await member(f.watch, first), totals = await counts(first);
  check(after.baselineAt === firstActive.baselineAt && after.revision === firstActive.revision && totals.observations === 2 && totals.runs === 2 && totals.manifest === 2 && totals.events === 1,
    "fresh run preserves the original baseline transition and persists the real price change");
}

async function rejectedCollection(label: string, options: { response?: "failed" | "incomplete" | "empty"; budget?: number;
  expectedState?: string; mutate?: (f: Fixture, args: Record<string, unknown>) => Promise<Record<string, unknown> | void>; sibling?: boolean }) {
  const f = await setup(label, { budget: options.budget, sibling: options.sibling });
  const before = await member(f.watch, f.dealers[0]);
  const attempt = await collect(f, { response: options.response,
    beforePersist: options.mutate ? args => options.mutate!(f, args) : undefined });
  const state = await member(f.watch, f.dealers[0]), stored = await counts(f.dealers[0]);
  check(attempt.result.summaries[f.dealers[0]].persisted === false && state.state === (options.expectedState ?? "pending") && state.baselineAt === null,
    label + " cannot advance the pending baseline");
  check(stored.observations === 0 && stored.runs === 0 && stored.manifest === 0 && stored.events === 0 && stored.claims === 1,
    label + " keeps the durable attempt but commits no partial evidence");
  if (options.mutate) check(attempt.result.summaries[f.dealers[0]].reason === "transactional_persistence_failed",
    label + " is refused by the actual transactional scoped writer");
  else check(!attempt.calls.some(call => call.name === "autospy_v2_persist_scoped_run"), label + " never calls persistence for failed or incomplete coverage");
  if (options.budget === 0) check(attempt.fetches === 0, label + " refuses before fixture transport");
  if (f.sibling) check((await member(f.sibling, f.dealers[0])).state === "pending" && (await member(f.sibling, f.dealers[0])).baselineAt === null,
    label + " cannot advance the sibling watchlist either");
  const retry = await collect(f);
  check(retry.fetches === 0 && retry.result.claimed === 0, label + " cannot blindly retry the same day's claim");
  return { before, after: state };
}

try {
  check(await sql("SELECT NOT has_function_privilege('anon','public.autospy_v2_persist_scoped_run(uuid,text,text,text,text,jsonb,jsonb)','EXECUTE') " +
    "AND NOT has_function_privilege('authenticated','public.autospy_v2_persist_scoped_run(uuid,text,text,text,text,jsonb,jsonb)','EXECUTE') " +
    "AND has_function_privilege('service_role','public.autospy_v2_persist_scoped_run(uuid,text,text,text,text,jsonb,jsonb)','EXECUTE');") === "t",
    "proposed replacement preserves service-only persistence privileges");
  await firstBaselineAndFreshRun();
  await rejectedCollection("provider-failure", { response: "failed" });
  await rejectedCollection("incomplete-provider-page", { response: "incomplete" });
  await rejectedCollection("unverified-empty-dealer", { response: "empty" });
  await rejectedCollection("budget-refusal", { budget: 0 });
  await rejectedCollection("pause-before-persist", { expectedState: "paused", mutate: async f => {
    await sql("UPDATE public.autospy_watchlist_members SET state='paused' WHERE watchlist_id=" + q(f.watch) + " AND dealer_id=" + q(f.dealers[0]) + ";");
  } });
  const aba = await rejectedCollection("pause-resume-ABA", { mutate: async f => {
    await sql("UPDATE public.autospy_watchlist_members SET state='paused' WHERE watchlist_id=" + q(f.watch) + ";" +
      "UPDATE public.autospy_watchlist_members SET state='pending' WHERE watchlist_id=" + q(f.watch) + ";");
  } });
  check(aba.before.changedAt === aba.after.changedAt && aba.before.watchlistVersion === aba.after.watchlistVersion && aba.before.revision !== aba.after.revision,
    "database membership revision detects ABA even when application timestamps and version are unchanged");
  const reinsert = await rejectedCollection("removed-reinserted-membership", { mutate: async f => {
    await sql("WITH removed AS (DELETE FROM public.autospy_watchlist_members WHERE watchlist_id=" + q(f.watch) + " RETURNING *) " +
      "INSERT INTO public.autospy_watchlist_members SELECT * FROM removed;");
  } });
  check(reinsert.before.changedAt === reinsert.after.changedAt && reinsert.before.revision !== reinsert.after.revision,
    "reinsert cannot restore an old claim's database membership revision");
  const watchlistAba = await rejectedCollection("watchlist-change-ABA", { mutate: async f => {
    await sql("UPDATE public.autospy_watchlists SET status='paused' WHERE id=" + q(f.watch) + ";" +
      "UPDATE public.autospy_watchlists SET status='active' WHERE id=" + q(f.watch) + ";");
  } });
  check(watchlistAba.before.watchlistVersion === watchlistAba.after.watchlistVersion && watchlistAba.before.watchlistRevision !== watchlistAba.after.watchlistRevision,
    "database watchlist revision detects restored configuration without an application version bump");
  await rejectedCollection("provider-rooftop-rebound", { mutate: async f => {
    await sql("UPDATE public.autospy_directory SET provider_dealer_id=" + q(f.providerIds[0] + "-changed") + " WHERE id=" + q(f.dealers[0]) + ";");
  } });
  await rejectedCollection("entitlement-expired", { mutate: async f => {
    await sql("UPDATE public.autospy_entitlements SET paid_through=now()-interval '1 second' WHERE tenant_id=" + q(aTenant) + " AND rooftop_id=" + q(f.store) + " AND oem='CHEVROLET';");
  } });
  await rejectedCollection("wrong-initiating-watchlist", { sibling: true, mutate: async (f, args) => ({ ...args, p_watchlist: f.sibling }) });
  await rejectedCollection("transaction-rollback", { mutate: async (_f, args) => {
    const observations = args.p_observations as Record<string, unknown>[];
    return { ...args, p_observations: [...observations, { ...observations[0], id: String(observations[0].id) + "-invalid",
      listing_instance_id: String(observations[0].listing_instance_id) + "-invalid", dealer_id: "wrong-dealer" }] };
  } });
  const unclaimed = await setup("unclaimed-baseline");
  const currentKey = "v2:" + unclaimed.dealers[0] + ":" + now.toISOString().slice(0, 10);
  check(!!(await rpc("autospy_v2_persist_scoped_run", baselineArgs(unclaimed, currentKey))).error,
    "canonical current-day baseline requires its initiating durable claim");
  check(!(await rpc("autospy_v2_persist_scoped_run", baselineArgs(unclaimed, unclaimed.tag + "-historical"))).error &&
    (await member(unclaimed.watch, unclaimed.dealers[0])).state === "pending" && (await member(unclaimed.watch, unclaimed.dealers[0])).baselineAt === null,
    "legacy historical fixture persistence cannot promote an unclaimed pending member");
  const oldClaim = await setup("pre-upgrade-claim");
  check(!(await rpc("autospy_v2_claim_collection", { p_watchlist: oldClaim.watch, p_contract: contract, p_claim: crypto.randomUUID(), p_run_day: now.toISOString().slice(0, 10) })).error &&
    (await counts(oldClaim.dealers[0])).claims === 1, "a real durable claim exists before simulating a pre-upgrade unsnapshotted claim");
  await sql("UPDATE public.autospy_v2_daily_claim SET scope_snapshot=NULL WHERE watchlist_id=" + q(oldClaim.watch) + ";");
  check(!!(await rpc("autospy_v2_persist_scoped_run", baselineArgs(oldClaim, "v2:" + oldClaim.dealers[0] + ":" + now.toISOString().slice(0, 10)))).error &&
    (await counts(oldClaim.dealers[0])).observations === 0 && (await member(oldClaim.watch, oldClaim.dealers[0])).state === "pending",
    "old claims without a scope revision are never backfilled or used to advance a baseline");
} finally {
  await sql("UPDATE public.autospy_release_controls SET enabled=false WHERE scope='global';");
}
console.log("Pending baseline and subsequent fresh-run scratch certification completed. No external provider calls.");
