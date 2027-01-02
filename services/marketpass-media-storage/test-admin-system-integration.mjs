// Database-backed: the administration routes over the real functions, called as the signed-in account through one psql
// session (role authenticated, the account's id in the claims). The authorization matrix is the database's own answer.
// Needs ALX_DB, a scratch copy of the native delivery fixture database with 20270102110000 applied, prepared by
// scripts/test-marketpass-native-delivery-reads.sh. Emulated: the session verifier and the Supabase client (psql).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createAdminCommandHandler } from "./admin-command-routes.mjs";
import { createNativeDeliveryAuthority } from "./native-delivery-authority.mjs";
import { ENVIRONMENT, ORIGIN as PRODUCER_ORIGIN, createWorld } from "./native-delivery-test-fixtures.mjs";

const DB = process.env.ALX_DB;
if (!DB || !/^alx_[A-Za-z0-9_]+$/.test(DB)) { console.error("ERROR set ALX_DB to a scratch database named alx_*"); process.exit(3); }

const psql = spawn("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=0", "-v", "VERBOSITY=verbose", "-d", DB], { stdio: ["pipe", "pipe", "pipe"] });
let out = "", err = "", poke = () => {}, n = 0, queue = Promise.resolve();
psql.stdout.on("data", (d) => { out += d; poke(); }); psql.stderr.on("data", (d) => { err += d; poke(); });
const run = (sql) => (queue = queue.catch(() => {}).then(() => new Promise((resolve, reject) => {
  const mark = `@@${++n}@@`; out = ""; err = "";
  const timer = setTimeout(() => reject(Error("psql timeout")), 30000);
  poke = () => {
    if (!out.includes(`${mark}\n`) || !err.includes(`${mark}\n`)) return;
    clearTimeout(timer); poke = () => {};
    const e = /ERROR:\s+([0-9A-Z]{5}): (.*)/.exec(err);
    if (e) reject(Object.assign(Error(e[2]), { code: e[1] })); else resolve(out.slice(0, out.indexOf(mark)).trim());
  };
  psql.stdin.write(`${sql};\n\\echo ${mark}\n\\warn ${mark}\n`);
})));
const lit = (v) => (v === null ? "NULL" : typeof v === "boolean" || typeof v === "number" ? String(v)
  : Array.isArray(v) ? `ARRAY[${v.map(lit).join(",")}]::text[]` : `'${(typeof v === "object" ? JSON.stringify(v) : String(v)).replace(/'/g, "''")}'`);

const ORIGIN = "https://dealer.example.test";
const SUPER = "66000000-0000-4000-8000-000000000001", REVIEWER = "66000000-0000-4000-8000-000000000002";
const TOKENS = new Map();
const token = (user) => { const t = `test.session.${user.replaceAll("-", "")}`; TOKENS.set(t, user); return t; };
const handle = createAdminCommandHandler({ enabled: true, origin: ORIGIN }, {
  now: Date.now,
  verifySession: async (t) => (TOKENS.has(t) ? { verified: true, userId: TOKENS.get(t), expiresAt: new Date(Date.now() + 60000).toISOString() } : null),
  rpc: async (t, fn, args) => {
    const user = TOKENS.get(t);
    const call = `SELECT to_jsonb(public.${fn}(${Object.entries(args).map(([k, v]) => `${k}=>${lit(v)}`).join(",")}))`;
    try {
      const data = await run(`SELECT set_config('request.jwt.claims','{"sub":"${user}"}',false) \\g /dev/null\nSET ROLE authenticated;\n${call}`);
      return { data: data === "" ? null : JSON.parse(data), error: null };
    } catch (e) { return { data: null, error: { code: e.code, message: e.message } }; }
    finally { await run("RESET ROLE;SELECT set_config('request.jwt.claims','',false) \\g /dev/null\nSELECT 1"); }
  },
});
const call = async (user, path, body) => {
  const response = await handle(new Request(`${ORIGIN}/api/marketpass/admin/${path}`, {
    method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "sec-fetch-site": "same-origin", ...(user ? { authorization: `Bearer ${token(user)}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
  }));
  return { status: response.status, body: response.status === 404 ? null : await response.json() };
};
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; };

const COLUMNS = ["tenant", "store", "stay", "instance", "version", "rendition", "grant", "approval", "photograph", "object", "master", "source", "background", "composition"];
const world = async (condition, beside = null) => Object.fromEntries((await run(`SELECT * FROM nd_test.world(${lit(condition)},NULL,54,${lit(beside)})`)).split("|").map((v, i) => [COLUMNS[i], v]));
const a = await world("used"), b = await world("used", a.tenant), c = await world("new");
const owner = randomUUID(), managerA = randomUUID(), managerB = randomUUID(), groupAdmin = randomUUID(), unassigned = randomUUID();
await run(`INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES('${a.tenant}','${owner}','owner',now()),('${a.tenant}','${managerA}','manager',now()),('${a.tenant}','${managerB}','manager',now()),('${a.tenant}','${groupAdmin}','general_manager',now()),('${a.tenant}','${unassigned}','manager',now())`);
for (const [user, scope, storeId] of [[managerA, "store", a.store], [managerB, "store", b.store], [groupAdmin, "group", null]]) {
  const r = await call(SUPER, "command-center/scope-assign", { tenantId: a.tenant, userId: user, scope, storeId, reason: "synthetic" });
  ok(r.status === 200, `Super Admin assigns ${scope} scope (${r.status} ${r.body?.message ?? ""})`);
}

// The matrix: every dealership route against every kind of account.
const doc = { newMode: null, usedMode: null, cpoMode: null, seasonMode: "year-round", newEligible: null, usedEligible: null, cpoEligible: null };
const save = (revision) => ({ expectedRevision: revision, document: doc, reason: "synthetic" });
const USERS = { super: SUPER, owner, groupAdmin, managerA, managerB, unassigned };
const EXPECT = { super: [true, true, true], owner: [true, true, true], groupAdmin: [true, true, true], managerA: [true, false, false], managerB: [false, true, false], unassigned: [false, false, false] };
for (const [name, user] of Object.entries(USERS)) {
  const [onA, onB, onGroup] = EXPECT[name];
  for (const [store, allowed, label] of [[a.store, onA, "A"], [b.store, onB, "B"]]) {
    const read = await call(user, `settings/stores/${store}`);
    ok(read.status === (allowed ? 200 : 403), `${name} reads store ${label}: ${read.status}`);
    const revision = allowed ? read.body.result.revision : "1";
    const written = await call(user, `settings/stores/${store}`, save(revision));
    ok(written.status === (allowed ? 200 : 403), `${name} saves store ${label}: ${written.status} ${written.body?.message ?? ""}`);
    for (const [path, body] of [[`image-studio/${store}/document`], [`image-studio/${store}/history`]]) {
      const r = await call(user, path, body);
      ok(r.status === (allowed ? 200 : 403), `${name} on ${path.replace(store, label)}: ${r.status}`);
    }
  }
  const group = await call(user, `settings/groups/${a.tenant}`);
  ok(group.status === (onGroup ? 200 : 403), `${name} reads the group: ${group.status}`);
  const groupSave = await call(user, `settings/groups/${a.tenant}`, save(onGroup ? group.body.result.revision : "0"));
  ok(groupSave.status === (onGroup ? 200 : 403), `${name} saves the group: ${groupSave.status}`);
}
ok((await call(managerA, `settings/stores/${c.store}`)).status === 403, "a store of another tenant is refused");
ok((await call(null, `settings/stores/${a.store}`)).status === 404 && (await call(null, "settings/scope")).status === 404, "unauthenticated: a bodiless 404");
const listed = await call(managerA, "settings/scope");
ok(listed.status === 200 && listed.body.result.groups.length === 1 && listed.body.result.groups[0].stores.map((s) => s.storeId).join() === a.store, "a store manager's list is their one store");

// Super Admin only, and reviewer only.
for (const path of ["artwork-controls", "delivery-candidates", "photographs", "calibration", "approval-history", "generation-history", "scope-assignments"]) {
  const mine = await call(SUPER, `command-center/${path}`);
  ok(mine.status === 200 && mine.body.result !== null, `Super Admin reads ${path}: ${mine.status} ${mine.body?.message ?? ""}`);
  for (const user of [owner, groupAdmin, managerA, REVIEWER]) ok((await call(user, `command-center/${path}`)).status === 403, `${path} refuses every other account`);
}
ok((await call(owner, "command-center/delivery-revoke", { approvalId: a.approval, reason: "synthetic" })).status === 403, "a dealership owner cannot revoke an approval");
ok((await call(owner, "command-center/scope-assign", { tenantId: a.tenant, userId: unassigned, scope: "group", storeId: null, reason: "x" })).status === 403, "nor assign scope");
ok((await call(REVIEWER, "review/queue")).status === 200 && (await call(SUPER, "review/queue")).status === 403 && (await call(owner, "review/queue")).status === 403, "the review queue is the independent reviewer's alone");
const layouts = await call(SUPER, "command-center/layouts", { condition: "used", expectedRevision: "1", layouts: ["01-overview", "02-advisor"], reason: "synthetic" });
ok(layouts.status === 200 && layouts.body.result === 2, `layouts save and return the new revision (${layouts.status} ${layouts.body?.message ?? ""})`);
ok((await call(SUPER, "command-center/layouts", { condition: "used", expectedRevision: "1", layouts: ["01-overview"], reason: "synthetic" })).status === 409, "a stale layout revision is 409");

// Delivery with the administration system applied, on a used vehicle none of the saves above touched.
const d = await world("used");
const [grantRevision, mappingRevision, vin] = (await run(`SELECT (SELECT revision FROM public.mp_artwork_placement_grants WHERE id='${d.grant}')||'|'||(SELECT revision FROM public.mp_autofilm_rooftop_stores WHERE store_id='${d.store}')||'|'||(SELECT vin FROM public.mp_inventory_stays WHERE id='${d.stay}')`)).split("|");
const server = async (sql) => JSON.parse(await run(`SET ROLE service_role;SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb)::text FROM (${sql}) t;RESET ROLE`));
const SCALAR = new Set(["mp_effective_dealer_media_preferences", "mp_composition_resolve", "mp_rendition_approvals_current", "mp_claim_artwork_exchange_nonce"]);
const authority = createNativeDeliveryAuthority({ ...createWorld().config, deadlineMs: 10000 }, {
  now: Date.now, sha256: async (bytes) => createHash("sha256").update(bytes).digest("hex"), readPrivate: async () => null,
  execute: (sql, params) => server(sql.replace(/\$(\d+)/g, (_, k) => lit(params[k - 1]))),
  rpc: async (name, args) => { const rows = await server(`SELECT * FROM public.${name}(${Object.entries(args).map(([k, v]) => `${k}=>${lit(v)}`).join(",")})`); return SCALAR.has(name) ? Object.values(rows[0])[0] : rows; },
});
const derive = () => authority.derive({ environment: ENVIRONMENT, producerOrigin: PRODUCER_ORIGIN, operation: "authorize", scope: { tenantId: d.tenant, storeId: d.store, instanceId: d.instance, vin }, channel: "marketpass", profile: "wide-16x9",
  grantId: d.grant, grantRevision, mappingRevision, mediaGrantId: null, mediaAccessRevision: null, composition: { layout: "01-overview", lighting: "daylight", position: "center" }, registryRevision: null, pinsDigest: null });
let result = await derive();
ok(result.ok, `a used vehicle derives with the administration system applied (${result.reason})`);
const off = await call(SUPER, `settings/groups/${d.tenant}`, { expectedRevision: "0", document: { ...doc, seasonMode: null, usedEligible: false }, reason: "synthetic" });
ok(off.status === 200, `the group switches used artwork off (${off.status} ${off.body?.message ?? ""})`);
result = await derive();
ok(!result.ok && result.reason === "permission", `and delivery is refused for permission (${result.reason})`);
ok((await call(SUPER, `settings/groups/${d.tenant}`, { expectedRevision: "1", document: { ...doc, seasonMode: null }, reason: "synthetic" })).status === 200 && (await derive()).ok, "inherit again and it derives again");
const revoked = await call(SUPER, "command-center/photograph-revoke", { photographId: d.photograph, reason: "synthetic revocation" });
ok(revoked.status === 200, `Super Admin revokes the photograph through the route (${revoked.status} ${revoked.body?.message ?? ""})`);
result = await derive();
// One step earlier than without the administration system, where the registry read was what refused it.
ok(!result.ok && result.reason === "unmatched", `a revoked photograph stops delivery: the exchange reference finds no servable version (${result.reason})`);

// Every remaining write route against the real function, so a wrong argument name or type cannot hide behind a mock.
// An unmapped database error (such as a function that does not exist) answers 502.
const e = await world("new");
const H = createHash("sha256").update("integration photograph").digest("hex");
const shas = JSON.parse(await run(`SELECT jsonb_build_object('composition',identity_sha,'object',object_sha,'vehicle',master_sha,'background',background_sha) FROM public.mp_media_renditions WHERE id='${e.rendition}'`));
const expectStatus = async (user, path, body, status, label) => {
  const r = await call(user, path, body);
  ok(r.status === status, `${label}: ${r.status} ${r.body?.error ?? ""} ${r.body?.message ?? ""}`);
  return r.body?.result;
};
await expectStatus(SUPER, "command-center/delivery-revoke", { approvalId: e.approval, reason: "synthetic" }, 200, "delivery approval revoked");
const approveBody = { tenantId: e.tenant, renditionId: e.rendition, compositionSha: shas.composition, objectSha: shas.object, vehicleSha: shas.vehicle, backgroundSha: shas.background, layouts: ["01-overview"], reason: "synthetic" };
await expectStatus(SUPER, "command-center/delivery-approve", approveBody, 200, "the exact composition approved");
await expectStatus(SUPER, "command-center/delivery-approve", approveBody, 409, "a second live approval is a duplicate");
const document = JSON.parse(await run(`SELECT nd_test.document('SENSORY','QX1')`));
await expectStatus(SUPER, "command-center/configuration-document", { document }, 422, "a configuration nobody registered is refused");
await expectStatus(SUPER, "command-center/vehicle-decode", { sourceRecordId: randomUUID() }, 409, "no such decode source");
const photograph = await expectStatus(SUPER, "command-center/photograph-intake", { stayId: e.stay, sha256: H, mimeType: "image/jpeg", byteCount: 5000, width: 4032, height: 3024, sourceRef: "synthetic upload", rightsEvidenceRef: "synthetic rights" }, 200, "photograph taken in");
const queued = await expectStatus(REVIEWER, "review/queue", undefined, 200, "the reviewer reads the queue");
ok(queued.photographs.some((x) => x.id === photograph) && !JSON.stringify(queued).includes("TESTCAR"), "the photograph waits there without its VIN");
const seenVin = await run(`SELECT vin FROM public.mp_inventory_stays WHERE id='${e.stay}'`);
await expectStatus(REVIEWER, "review/photograph-decision", { photographId: photograph, decision: "approved", vinSeen: "TESTCAR12V4567899", evidenceRef: "synthetic look" }, 422, "a different VIN cannot be approved");
await expectStatus(REVIEWER, "review/photograph-decision", { photographId: photograph, decision: "approved", vinSeen: seenVin, evidenceRef: "synthetic look" }, 200, "the reviewer approves the photograph");
const listedPhotos = await expectStatus(SUPER, "command-center/photographs", undefined, 200, "photographs read");
ok(listedPhotos.photographs.find((x) => x.id === photograph).eligible === true, "and it is eligible");
const verdict = await expectStatus(REVIEWER, "review/digest-verification", { sha256: H, calibration: false, width: 4032, height: 3024, evidenceRef: "synthetic look" }, 200, "the reviewer verifies the digest");
ok(verdict === "agrees", "and agrees");
await expectStatus(SUPER, "command-center/calibration-flag", { sha256: createHash("sha256").update("outside render").digest("hex"), reason: "synthetic" }, 200, "a render flagged as calibration");
const camera = await expectStatus(SUPER, "command-center/calibration", undefined, 200, "calibration read");
const profile = camera.cameras.find((x) => x.profile === "mp-locked-straight");
await expectStatus(SUPER, "command-center/camera-evidence", { profile: profile.profile, expectedRevision: profile.revision, geometryFingerprint: profile.geometryFingerprint, evidenceRef: "synthetic sheet", evidenceSha256: H, reason: "synthetic" }, 409, "evidence for this revision already exists");
await expectStatus(SUPER, "command-center/camera-evidence-review", { profile: profile.profile, expectedRevision: profile.revision, geometryFingerprint: profile.geometryFingerprint, decision: "approved", reason: "synthetic" }, 409, "no second decision: nothing is pending");
const assigned = await expectStatus(SUPER, "command-center/scope-assignments", undefined, 200, "assignments read");
const mine = assigned.assignments.find((x) => x.userId === managerA);
await expectStatus(SUPER, "command-center/scope-revoke", { assignmentId: mine.id, reason: "synthetic" }, 200, "assignment revoked");
await expectStatus(managerA, `settings/stores/${a.store}`, undefined, 403, "and the manager is refused at once");

psql.stdin.end();
console.log(`${pass} administration integration checks passed (scratch database; emulated session verifier and client)`);
