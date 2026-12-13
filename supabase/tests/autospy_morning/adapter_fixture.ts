// Real PostgreSQL publication/read/lease RPCs through the production TypeScript
// adapters. Authentication is an explicit synthetic identity. No HTTP transport,
// provider key, paid request, hosted project, notification sender or service grant.
import { morningReportsV2Request, morningReportsV2HttpResponse } from "../../../src/lib/autospy/morningReportsV2.ts";
import { publishMorningReportAfterCollection } from "../../../src/lib/autospy/morningReportPublicationV2.ts";
import { NO_CAPABILITIES } from "../../../src/lib/autospy/contracts.ts";

if (Deno.env.get("TEST_DB") !== "autospy_test" || Deno.env.get("PGHOST") !== "localhost" ||
    Deno.env.get("PGPORT") !== "5432" || Deno.env.get("PGUSER") !== "postgres") {
  throw Error("scratch_database_required");
}
const tenant = "e8100000-0000-4000-8000-000000000001";
const store = "e8100000-0000-4000-8000-000000000011";
const watchlist = "e8100000-0000-4000-8000-000000000041";
const publisher = "e8100000-0000-4000-8000-000000000031";
const reader = "e8100000-0000-4000-8000-000000000032";
const recipient = "e8100000-0000-4000-8000-000000000033";
const ungranted = "e8100000-0000-4000-8000-000000000034";
const contract = "morning-v2-synthetic-contract";
const decoder = "morning-v2-synthetic-decoder";
const scope = { tenantId: tenant, rooftopId: store, oem: "CHEVROLET" };
const expectedVins = [1, 2, 3, 4].map(i => "1GCZZZZ00TF81000" + i);
const q = (value: unknown) => "'" + String(value).replaceAll("'", "''") + "'";
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error("FAILED: " + message);
  console.log("ok  " + message);
}
async function sql(statement: string): Promise<string> {
  const command = new Deno.Command("psql", {
    args: ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-h", "localhost", "-p", "5432",
      "-U", "postgres", "-d", "autospy_test", "-c", statement],
    stdout: "piped", stderr: "piped",
  });
  const result = await command.output();
  if (!result.success) throw Error(new TextDecoder().decode(result.stderr));
  return new TextDecoder().decode(result.stdout).trim();
}
const calls: string[] = [];
async function rpc(name: string, a: Record<string, unknown>) {
  calls.push(name);
  const base = [q(a.p_user) + "::uuid", q(a.p_tenant) + "::uuid", q(a.p_store) + "::uuid",
    q(a.p_oem), q(a.p_contract), q(a.p_decoder)];
  let args: string[];
  switch (name) {
    case "autospy_morning_report_publish_candidate":
      args = [q(a.p_watchlist) + "::uuid", q(a.p_contract), q(a.p_decoder)]; break;
    case "autospy_morning_report_list_candidate": args = base; break;
    case "autospy_morning_report_read_candidate": args = [...base, q(a.p_report) + "::uuid"]; break;
    case "autospy_morning_report_lease_candidate":
      args = [...base, q(a.p_report) + "::uuid", q(a.p_source_fingerprint)]; break;
    case "autospy_morning_report_list_lease_candidate":
      args = [...base, q(a.p_catalog_fingerprint)]; break;
    default: throw Error("unexpected_fixture_rpc");
  }
  try {
    const value = await sql("SELECT public." + name + "(" + args.join(",") + ");");
    return { data: value ? JSON.parse(value) : null, error: null };
  } catch (error) { return { data: null, error: String(error) }; }
}
const env: Record<string, string> = {
  AUTOSPY_RELEASE_ENABLED: "true", AUTOSPY_V2_MORNING_REPORTS_ENABLED: "true",
  AUTOSPY_V2_MORNING_PUBLICATION_ENABLED: "true", AUTOSPY_V2_PILOT_WATCHLIST_ID: watchlist,
  AUTOSPY_V2_CERTIFIED_CONTRACT_REF: contract, AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION: decoder,
};
const caps = { ...NO_CAPABILITIES, available: true, canViewReports: true,
  canViewComparisons: true, oems: ["CHEVROLET"] };
const listBody = { op: "morning_reports_list", tenantId: tenant, rooftopId: store };
const readBody = (reportId: string) => ({ op: "morning_report_read", tenantId: tenant, rooftopId: store, reportId });
async function request(body: unknown, userId = reader, beforeLease?: () => Promise<void>) {
  let mutated = false;
  return await morningReportsV2Request(body, "scratch-authenticated-manager", {
    getEnv: key => env[key], now: () => new Date(),
    authenticate: async (token, requested) => token === "scratch-authenticated-manager" &&
      requested.tenantId === tenant && requested.rooftopId === store ?
      { userId, tenantId: tenant, rooftopId: store, caps } : null,
    rpc: async (name, args) => {
      check(args.p_user === userId && args.p_tenant === tenant && args.p_store === store &&
        args.p_oem === "CHEVROLET" && args.p_contract === contract && args.p_decoder === decoder,
      "adapter binds authenticated user, physical store, OEM and certified source");
      if (!mutated && beforeLease && name.includes("_lease_candidate")) {
        mutated = true; await beforeLease();
      }
      return await rpc(name, args);
    },
  });
}
const publish = () => publishMorningReportAfterCollection({ watchlistId: watchlist, contractRef: contract }, {
  getEnv: key => env[key], now: () => new Date(), rpc: (name, args) => rpc(name, args),
});
const original = JSON.parse(await sql("SELECT jsonb_build_object('id',report_id,'published',published_at,'expires',expires_at) " +
  "FROM public.autospy_morning_reports_v2_candidate WHERE watchlist_id=" + q(watchlist) + " ORDER BY published_at LIMIT 1;"));
check(!!original.id, "setup published through actual SQL owner candidate");
const replay = await publish();
check(replay.state === "replayed", "collector publication adapter replays existing durable evidence");
if (replay.state !== "replayed") throw Error("publication_refused");
check(replay.reportId === original.id && Date.parse(replay.publishedAt) === Date.parse(original.published) &&
  Date.parse(replay.expiresAt) === Date.parse(original.expires) && replay.notificationsHeld === 1,
"replay preserves report identity, original timestamps and exactly one held intent");

const catalog = await request(listBody);
check(catalog.status === 200 && catalog.body.schema === "autospy-morning-reports/2" &&
  catalog.body.reports.length === 1 && catalog.body.reports[0].reportId === original.id,
"non-recipient with explicit current authority can list the current report");
check(!/sourceFingerprint|watchlistFingerprint|publisherUserId|recipientUserId|advertisedCents/.test(JSON.stringify(catalog.body)),
  "catalog returns minimized metadata without prices, source digests or recipient identities");
const response = await request(readBody(original.id));
check(response.status === 200 && response.body.schema === "autospy-morning-report/2", "real SQL report materializes through the request adapter");
if (response.status !== 200 || response.body.schema !== "autospy-morning-report/2") throw Error("read_unavailable");
const report = response.body;
check(report.data.rows.length === 4 && report.data.totals.inventory === 4 &&
  JSON.stringify(report.data.rows.map(row => row.vin).sort()) === JSON.stringify(expectedVins),
"full eligible own inventory appears exactly once");
check(report.data.totals.ranked === 3 && report.data.totals.aboveLowest === 1 &&
  report.data.totals.atLowest === 1 && report.data.totals.belowLowest === 1 &&
  report.data.totals.insufficientEvidence === 1 &&
  report.data.rows.find(row => row.vin === expectedVins[3])?.position === "insufficient_evidence",
"above, tied, below and unadmitted inventory remain visible with honest status");
check(report.data.coverage.state === "partial" && report.data.coverage.selectedDealers === 5 &&
  report.data.coverage.freshDealers === 1 && report.data.totals.fullSelectedCoverageRanked === 0 &&
  report.data.rows.filter(row => row.position !== "insufficient_evidence").every(row => row.headline.rankScope === "observed_subset"),
"one fresh and four pending competitors remain partial observed-subset coverage");
check(report.data.strategicRecommendations === "not_authorized" &&
  report.data.rows.filter(row => row.position !== "insufficient_evidence").every(row => row.reasons.includes("headline_offer_terms_unverified")),
"advertised position does not invent verified offer terms or price-change authority");
check(Number(await sql("SELECT count(*) FROM public.autospy_change_events WHERE dealer_id LIKE 'morning-v2-dealer-%';")) === 0,
  "full report does not require any competitor price-change event");
check(Date.parse(report.metadata.publishedAt) === Date.parse(original.published) &&
  Date.parse(report.metadata.expiresAt) === Date.parse(original.expires) &&
  Date.parse(report.validUntil) <= Date.parse(original.expires) &&
  Date.parse(report.validUntil) - Date.parse(report.asOf) <= 15_000,
"fresh authorization lease never refreshes publication or evidence expiry");
const http = morningReportsV2HttpResponse(response,
  (status, body, headers) => new Response(JSON.stringify(body), { status, headers }), () => new Date());
check(http.status === 200 && http.headers.get("Cache-Control")?.includes("no-store"),
  "actual serialized report response uses private no-store");

const beforeForged = calls.length;
check((await request({ ...readBody(original.id), userId: publisher })).status === 404 && calls.length === beforeForged,
  "browser-supplied actor is rejected before SQL");
check((await request({ ...readBody(original.id), rooftopId: "e8100000-0000-4000-8000-000000000012" })).status === 404,
  "sibling physical store cannot reuse the selected report");
const noGrant = await request(readBody(original.id), ungranted);
check(noGrant.status === 404 && JSON.stringify(noGrant.body) === '{"error":"not_found"}',
  "role and notification preference without an explicit grant expose no metadata");
check((await request(readBody(original.id), recipient)).status === 200,
  "explicitly authorized notification recipient reads through the same authority path");

const listing = "e8100000-0000-4000-8000-000000000051";
const changeSource = () => sql("UPDATE public.vehicle_listings SET price=50300 WHERE id=" + q(listing) + ";");
const changedDuringRead = await request(readBody(original.id), reader, async () => { await changeSource(); });
check(changedDuringRead.status === 404 && JSON.stringify(changedDuringRead.body) === '{"error":"not_found"}',
  "source change after payload read fails the final SQL lease without exposing cached prices");
const unavailableCatalog = await request(listBody);
check(unavailableCatalog.status === 200 && unavailableCatalog.body.schema === "autospy-morning-reports/2" &&
  unavailableCatalog.body.reports[0].status === "unavailable",
"superseded source preserves only unavailable publication metadata");
check((await request(readBody(original.id))).status === 404, "old report never substitutes a newer source packet");
const next = await publish();
check(next.state === "published" && next.reportId !== original.id && next.notificationsHeld === 1,
  "changed durable source creates one new immutable full-inventory report");
if (next.state !== "published") throw Error("new_publication_refused");
const nextRead = await request(readBody(next.reportId));
check(nextRead.status === 200 && nextRead.body.schema === "autospy-morning-report/2" &&
  nextRead.body.data.totals.inventory === 4 && nextRead.body.data.totals.ranked === 2,
"changed own price without new admitted receipt stays visible and becomes unranked");
const nextReplay = await publish();
check(nextReplay.state === "replayed" && nextReplay.reportId === next.reportId &&
  nextReplay.publishedAt === next.publishedAt && nextReplay.expiresAt === next.expiresAt,
"second publication replay does not refresh or duplicate the changed-source report");

const actor = "SELECT set_config('request.jwt.claims'," + q(JSON.stringify({ sub: publisher })) + ",true);";
const revoked = await request(readBody(next.reportId), reader, async () => {
  await sql("BEGIN;" + actor + "SELECT public.autospy_management_grant_revoke_candidate(" +
    [q(tenant), q(store), q(reader), q("read_management"), "1", q(crypto.randomUUID()), q("Synthetic adapter revocation race")].join(",") + ");COMMIT;");
});
check(revoked.status === 404 && JSON.stringify(revoked.body) === '{"error":"not_found"}',
  "actual explicit-grant revocation between read and lease returns only generic denial");
check((await request(listBody)).status === 404, "revoked manager cannot list historical metadata");
await sql("BEGIN;" + actor + "SELECT public.autospy_management_grant_provision_candidate(" +
  [q(tenant), q(store), q("CHEVROLET"), q("e8100000-0000-4000-8000-000000000022"), q("read_management"),
    "now()+interval '1 day'", "2", q(crypto.randomUUID()), q("Synthetic adapter explicit current regrant")].join(",") + ");COMMIT;");
check((await request(readBody(next.reportId))).status === 200,
  "new explicit grant restores current report access without being inferred from role");

const policyRevoked = await request(readBody(next.reportId), reader, async () => {
  await sql("BEGIN;" + actor + "SELECT public.autospy_morning_policy_configure_candidate(" +
    [q(watchlist), "false", q(contract), q(decoder), q(publisher),
      "ARRAY[" + q(recipient) + "," + q(ungranted) + "]::uuid[]", q("America/New_York"), q("07:00"),
      "ARRAY[1,2,3,4,5,6,7]", "now()+interval '12 hours'", "1", q(crypto.randomUUID()),
      q("Synthetic adapter policy disable race")].join(",") + ");COMMIT;");
});
check(policyRevoked.status === 404 && JSON.stringify(policyRevoked.body) === '{"error":"not_found"}',
  "new disabled policy revision invalidates an in-flight report read");
check((await publish()).state === "unavailable", "disabled database policy refuses publication even when runtime flags are on");
const history = await request(listBody);
check(history.status === 200 && history.body.schema === "autospy-morning-reports/2" &&
  history.body.reports.length === 2 && history.body.reports.every(row => row.status === "superseded"),
"authorized history contains only immutable metadata after policy replacement");
env.AUTOSPY_V2_MORNING_REPORTS_ENABLED = "false";
const beforeOff = calls.length;
check((await request(listBody)).status === 404 && calls.length === beforeOff,
  "default-off read control denies before database access");
check(await sql("SELECT NOT has_function_privilege('service_role'," +
  q("public.autospy_morning_report_publish_candidate(uuid,text,text)") + ",'EXECUTE') AND " +
  "NOT has_function_privilege('authenticated'," +
  q("public.autospy_morning_report_read_candidate(uuid,uuid,uuid,text,text,text,uuid)") + ",'EXECUTE');") === "t",
"integration fixture creates no application execution grant");
check(Number(await sql("SELECT count(*) FROM public.autospy_morning_notification_intents_v2_candidate i " +
  "JOIN public.autospy_morning_reports_v2_candidate r USING(report_id) WHERE r.watchlist_id=" + q(watchlist) +
  " AND i.state='held' AND i.channel='in_app';")) === 2,
"both immutable notification intents remain held without any transport");
console.log("PASS real PostgreSQL-to-TypeScript V2 morning publication, inventory, authority and lease fixture");
