// Real PostgreSQL inbox/seen/lease functions through the production TypeScript
// adapter. Authentication is an explicit synthetic identity. No provider,
// outbound transport, hosted project, application grant or production activation.
import { morningNotificationsV2Request, morningNotificationsV2HttpResponse,
  type MorningNotificationsV2Result } from "../../../src/lib/autospy/morningNotificationsV2.ts";
import { decodeMorningNotificationsV2, decodeMorningNotificationSeenV2 } from "../../../src/lib/autospy/morningNotificationsV2Contract.ts";
import { NO_CAPABILITIES } from "../../../src/lib/autospy/contracts.ts";

if (Deno.env.get("TEST_DB") !== "autospy_test" || Deno.env.get("PGHOST") !== "localhost" ||
    Deno.env.get("PGPORT") !== "5432" || Deno.env.get("PGUSER") !== "postgres") {
  throw Error("scratch_database_required");
}
const tenant = "f8100000-0000-4000-8000-000000000001";
const store = "f8100000-0000-4000-8000-000000000011";
const watchlist = "f8100000-0000-4000-8000-000000000041";
const publisher = "f8100000-0000-4000-8000-000000000031";
const reader = "f8100000-0000-4000-8000-000000000032";
const recipient = "f8100000-0000-4000-8000-000000000033";
const recipientMember = "f8100000-0000-4000-8000-000000000023";
const contract = "inbox-v2-synthetic-contract", decoder = "inbox-v2-synthetic-decoder";
const scope = { tenantId: tenant, rooftopId: store, oem: "CHEVROLET" };
const q = (value: unknown) => "'" + String(value).replaceAll("'", "''") + "'";
// Rerun after autospy_runtime_permission_boundary.sql: entry points are then
// executable by service_role only, and everything else stays withheld.
const boundary = (() => { try { return Deno.env.get("AUTOSPY_RUNTIME_BOUNDARY") === "installed"; } catch { return false; } })();
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error("FAILED: " + message);
  console.log("ok  " + message);
}
async function sql(statement: string): Promise<string> {
  const result = await new Deno.Command("psql", {
    args: ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-h", "localhost", "-p", "5432",
      "-U", "postgres", "-d", "autospy_test", "-c", statement], stdout: "piped", stderr: "piped",
  }).output();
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
    case "autospy_morning_inbox_list_candidate": args = base; break;
    case "autospy_morning_inbox_lease_candidate": args = [...base, q(a.p_catalog_fingerprint)]; break;
    case "autospy_morning_inbox_seen_candidate":
      args = [...base, q(a.p_report) + "::uuid", q(a.p_item_version), q(a.p_command) + "::uuid"]; break;
    default: throw Error("unexpected_fixture_rpc");
  }
  try {
    const raw = await sql("SELECT public." + name + "(" + args.join(",") + ");");
    return { data: raw ? JSON.parse(raw) : null, error: null };
  } catch (error) { return { data: null, error: String(error) }; }
}
const env: Record<string, string> = {
  AUTOSPY_RELEASE_ENABLED: "true", AUTOSPY_V2_MORNING_REPORTS_ENABLED: "true",
  AUTOSPY_V2_MORNING_NOTIFICATIONS_ENABLED: "true",
  AUTOSPY_V2_CERTIFIED_CONTRACT_REF: contract, AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION: decoder,
};
const caps = { ...NO_CAPABILITIES, available: true, canViewReports: true,
  canViewComparisons: true, oems: ["CHEVROLET"] };
const listRequest = { op: "morning_notifications_list", tenantId: tenant, rooftopId: store };
async function request(body: unknown, userId = recipient, beforeLease?: () => Promise<void>) {
  let mutated = false;
  return await morningNotificationsV2Request(body, "scratch-authenticated-manager", {
    getEnv: key => env[key], now: () => new Date(),
    authenticate: async (token, wanted) => token === "scratch-authenticated-manager" &&
      wanted.tenantId === tenant && wanted.rooftopId === store ?
      { userId, tenantId: tenant, rooftopId: store, role: "sales_manager", caps } : null,
    rpc: async (name, args) => {
      check(args.p_user === userId && args.p_tenant === tenant && args.p_store === store &&
        args.p_oem === "CHEVROLET" && args.p_contract === contract && args.p_decoder === decoder,
      "adapter binds verified recipient, physical scope and certified source");
      if (!mutated && beforeLease && name === "autospy_morning_inbox_lease_candidate") {
        mutated = true; await beforeLease();
      }
      return await rpc(name, args);
    },
  });
}
function inbox(result: MorningNotificationsV2Result) {
  check(result.status === 200 && result.body.schema === "autospy-morning-notifications/2", "current inbox response is available");
  if (result.status !== 200 || result.body.schema !== "autospy-morning-notifications/2") throw Error("expected_inbox");
  return result.body;
}
function receipt(result: MorningNotificationsV2Result) {
  check(result.status === 200 && result.body.schema === "autospy-morning-notification-seen/2", "explicit seen receipt is available");
  if (result.status !== 200 || result.body.schema !== "autospy-morning-notification-seen/2") throw Error("expected_seen_receipt");
  return result.body;
}
const firstResult = await request(listRequest), first = inbox(firstResult);
check(first.items.length === 1 && first.unseenCount === 1 && first.items[0].seenAt === null,
  "a new due publication appears once, initially unseen, for its original recipient");
const item = first.items[0];
const original = JSON.parse(await sql("SELECT jsonb_build_object('published',published_at,'expires',expires_at) " +
  "FROM public.autospy_morning_reports_v2_candidate WHERE report_id=" + q(item.reportId) + ";"));
check(Date.parse(item.publishedAt) === Date.parse(original.published) &&
  Date.parse(item.expiresAt) <= Date.parse(original.expires) && Date.parse(item.dueAt) <= Date.now() &&
  Date.parse(first.validUntil) <= Date.parse(item.expiresAt) &&
  Date.parse(first.validUntil) - Date.parse(first.asOf) <= 15_000,
"notification preserves publication time and uses a bounded current display lease");
check(!/catalogFingerprint|sourceFingerprint|publisherUserId|recipientUserId|advertisedCents|\"vin\"|packet|grantCommand/i.test(JSON.stringify(first)),
  "inbox returns only minimized metadata and opaque item versions");
check(!!decodeMorningNotificationsV2(first, scope, Date.now()), "actual SQL list passes the strict browser decoder");
const http = morningNotificationsV2HttpResponse(firstResult,
  (status, body, headers) => new Response(JSON.stringify(body), { status, headers }), () => new Date());
check(http.status === 200 && http.headers.get("Cache-Control")?.includes("no-store") &&
  http.headers.get("Vary") === "Authorization", "actual HTTP serialization is private and non-cacheable");
const lateHttp = morningNotificationsV2HttpResponse(firstResult,
  (status, body, headers) => new Response(JSON.stringify(body), { status, headers }), () => new Date(first.validUntil));
check(lateHttp.status === 503, "expired serialization cannot expose protected inbox metadata");
const beforeForged = calls.length;
check((await request({ ...listRequest, userId: publisher })).status === 404 && calls.length === beforeForged,
  "browser-supplied recipient is rejected before SQL");
check((await request({ ...listRequest, rooftopId: "f8100000-0000-4000-8000-000000000012" })).status === 404,
  "another physical store cannot use this inbox");
const nonRecipient = await request(listRequest, reader);
check(nonRecipient.status === 404 || (nonRecipient.status === 200 &&
  nonRecipient.body.schema === "autospy-morning-notifications/2" && nonRecipient.body.items.length === 0),
"an authorized report reader who was not an intended recipient sees no notification metadata");

const listing = "f8100000-0000-4000-8000-000000000051";
const originalPrice = Number(await sql("SELECT price FROM public.vehicle_listings WHERE id=" + q(listing) + ";"));
check(Number.isFinite(originalPrice), "fixture has an actual owned-inventory source row");
const changeSource = () => sql("UPDATE public.vehicle_listings SET price=" + (originalPrice + 100) + " WHERE id=" + q(listing) + ";");
const restoreSource = () => sql("UPDATE public.vehicle_listings SET price=" + originalPrice + " WHERE id=" + q(listing) + ";");
const staleList = await request(listRequest, recipient, async () => { await changeSource(); });
check(staleList.status === 404 && JSON.stringify(staleList.body) === '{"error":"not_found"}',
  "a source change between list and final lease returns generic denial");
await restoreSource();
check(inbox(await request(listRequest)).items[0].itemVersion === item.itemVersion,
  "unchanged current evidence preserves the original item version");
const command = crypto.randomUUID();
const seenRequest = { op: "morning_notification_seen", tenantId: tenant, rooftopId: store,
  reportId: item.reportId, itemVersion: item.itemVersion, commandId: command };
const seen = receipt(await request(seenRequest));
check(!seen.replayed && !!decodeMorningNotificationSeenV2(seen, scope, Date.now(), item.reportId, command),
  "an explicit mark-seen action creates a current decodable receipt");
const afterSeen = inbox(await request(listRequest));
check(afterSeen.unseenCount === 0 && afterSeen.items.length === 1 && afterSeen.items[0].seenAt === seen.seenAt &&
  afterSeen.items[0].itemVersion === item.itemVersion && afterSeen.items[0].expiresAt === item.expiresAt,
"authoritative refresh updates seen state without changing evidence identity or extending availability");
const replay = receipt(await request(seenRequest));
check(replay.replayed && replay.seenAt === seen.seenAt, "same command replay preserves the first acknowledgement time");
const conflict = await request({ ...seenRequest, itemVersion: "0".repeat(64) });
check(conflict.status !== 200 && Object.keys(conflict.body).join(",") === "error",
  "changed command reuse returns no receipt or protected metadata");
const foreignReplay = await request(seenRequest, reader);
check(foreignReplay.status !== 200 && Object.keys(foreignReplay.body).join(",") === "error",
  "a different recipient cannot replay another person's acknowledgement");
const countSeen = () => sql("SELECT count(*) FROM public.autospy_morning_seen_commands_v2_candidate WHERE report_id=" +
  q(item.reportId) + " AND recipient_user_id=" + q(recipient) + ";");
const beforeUncertain = Number(await countSeen()), beforeCalls = calls.filter(name => name.endsWith("_seen_candidate")).length;
const uncertainRequest = { ...seenRequest, commandId: crypto.randomUUID() };
const uncertain = await request(uncertainRequest, recipient, async () => { await changeSource(); });
check(uncertain.status === 404 && Number(await countSeen()) === beforeUncertain + 1 &&
  calls.filter(name => name.endsWith("_seen_candidate")).length === beforeCalls + 1,
"a committed acknowledgement followed by lease denial is not automatically retried");
await restoreSource();
const explicitReplay = receipt(await request(uncertainRequest));
check(explicitReplay.replayed && explicitReplay.seenAt === seen.seenAt,
  "an explicit retry under restored current authority has the original first-seen time");

const actor = "SELECT set_config('request.jwt.claims'," + q(JSON.stringify({ sub: publisher })) + ",true);";
const grantRevision = Number(await sql("SELECT lifecycle_revision FROM public.autospy_accountability_grants WHERE tenant_id=" +
  q(tenant) + " AND store_id=" + q(store) + " AND user_id=" + q(recipient) + " AND action='read_management';"));
const revoked = await request(listRequest, recipient, async () => {
  await sql("BEGIN;" + actor + "SELECT public.autospy_management_grant_revoke_candidate(" +
    [q(tenant), q(store), q(recipient), q("read_management"), String(grantRevision), q(crypto.randomUUID()),
      q("Synthetic inbox recipient revocation race")].join(",") + ");COMMIT;");
});
check(revoked.status === 404 && (await request(seenRequest)).status === 404,
  "grant revocation denies an in-flight list and a previously successful seen replay");
await sql("BEGIN;" + actor + "SELECT public.autospy_management_grant_provision_candidate(" +
  [q(tenant), q(store), q("CHEVROLET"), q(recipientMember), q("read_management"), "now()+interval '1 day'",
    String(grantRevision + 1), q(crypto.randomUUID()), q("Synthetic inbox explicit new grant")].join(",") + ");COMMIT;");
check(inbox(await request(listRequest)).items.length === 0 && (await request(seenRequest)).status !== 200,
  "a newly granted recipient cannot inherit notifications bound to the former grant");

const policyRevision = Number(await sql("SELECT max(revision) FROM public.autospy_morning_policies_v2_candidate WHERE watchlist_id=" + q(watchlist) + ";"));
const deliveryRevision = Number(await sql("SELECT max(revision) FROM public.autospy_morning_delivery_controls_v2_candidate WHERE watchlist_id=" + q(watchlist) + ";"));
const configure = (enabled: boolean, revision: number, reason: string) => sql("BEGIN;" + actor +
  "SELECT public.autospy_morning_delivery_configure_candidate(" +
  [q(watchlist), String(enabled), String(policyRevision), "3600", "now()+interval '1 hour'", String(revision),
    q(crypto.randomUUID()), q(reason)].join(",") + ");COMMIT;");
const stopped = await request(listRequest, recipient, async () => {
  await configure(false, deliveryRevision, "Synthetic inbox delivery stop race");
});
check(stopped.status === 404 && (await request(listRequest)).status === 404,
  "an explicit delivery stop invalidates the final lease and subsequent reads");
await configure(true, deliveryRevision + 1, "Synthetic inbox controlled re-enable");
check(inbox(await request(listRequest)).items.length === 0,
  "re-enabling creates no backlog delivery of old publications");
const beforeOff = calls.length;
delete env.AUTOSPY_V2_MORNING_NOTIFICATIONS_ENABLED;
check((await request(listRequest)).status === 404 && calls.length === beforeOff,
  "missing independent inbox switch denies before database access");
check(await sql("SELECT " + (boundary ? "" : "NOT ") + "has_function_privilege('service_role'," +
  q("public.autospy_morning_inbox_list_candidate(uuid,uuid,uuid,text,text,text)") + ",'EXECUTE') AND " +
  "NOT has_function_privilege('authenticated'," +
  q("public.autospy_morning_inbox_seen_candidate(uuid,uuid,uuid,text,text,text,uuid,text,uuid)") + ",'EXECUTE');") === "t",
"integration fixture installs no application execution grant");
check(Number(await sql("SELECT count(*) FROM public.autospy_morning_notification_intents_v2_candidate i " +
  "JOIN public.autospy_morning_reports_v2_candidate r USING(report_id) WHERE r.watchlist_id=" + q(watchlist) +
  " AND i.state='held' AND i.channel='in_app';")) === 1,
"original held intent remains immutable and no external delivery is attempted");
console.log("PASS real PostgreSQL-to-TypeScript V2 in-app inbox, acknowledgement and lease fixture");
