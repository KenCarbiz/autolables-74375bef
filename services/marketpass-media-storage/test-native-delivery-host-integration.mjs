// Database to image, through the real host. Needs ALX_DB (a scratch database prepared by
// scripts/test-marketpass-native-delivery-reads.sh) and the `postgres` driver (ALX_POSTGRES_DRIVER).
// Real: HTTP in and out, the host and every module behind it, the driver signing in over TCP as the proposed login,
// PostgreSQL, each row, both signatures, the storage adapter and its requests, the gateway and the reference consumer.
// Fake: the storage service (a local HTTP server that checks the key), the address rewrite that reaches it, the keys,
// the one-record historical manifest, and the pictures (valid WebP headers, no photographs).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { approvedFunctions } from "./native-delivery-test-allowlist.mjs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createAdminCommandHandler } from "./admin-command-routes.mjs";
import { loadHistoricalDigests } from "./historical-digest-gate.mjs";
import { createNativeDeliveryRequest, verifyNativeDeliveryReply } from "./native-delivery-exchange.mjs";
import { NATIVE_RPC, createNativeDeliveryServer, createNativeDeliveryDatabase } from "./native-delivery-server.mjs";
import { ENVIRONMENT, ORIGIN, TEST_KEY, TEST_MEDIA_KEYS, keyBytes } from "./native-delivery-test-fixtures.mjs";
import { packageNativeDelivery } from "./package-native-delivery-edge.mjs";
import { syntheticWebp } from "./webp-inspect.mjs";

const DB = process.env.ALX_DB;
if (!DB || !/^alx_[A-Za-z0-9_]+$/.test(DB)) { console.error("ERROR set ALX_DB to a scratch database named alx_*"); process.exit(3); }
const postgres = (await import(process.env.ALX_POSTGRES_DRIVER || "postgres")).default;
const psql = (sql) => { const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", DB], { input: sql, encoding: "utf8" }); if (r.status !== 0) throw Error(r.stderr); return r.stdout.trim(); };
const lit = (v) => (v === null ? "NULL" : `'${String(v).replace(/'/g, "''")}'`);
const sha = (b) => createHash("sha256").update(b).digest("hex");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; };

// The proposed login, exactly as its migration creates it. Until the owner's private step it cannot sign in. That step is
// done here with a password that exists only in this run, and undone at the end.
const password = randomBytes(24).toString("hex"), serviceKey = `TEST-ONLY-${randomBytes(24).toString("hex")}`;
ok(psql("SELECT rolcanlogin FROM pg_roles WHERE rolname='mp_native_delivery_login'") === "f", "as the migration leaves it, the login cannot sign in");
psql(`ALTER ROLE mp_native_delivery_login LOGIN PASSWORD '${password}'`);
// pg_virtualenv listens on PGHOST:PGPORT; CI's service container does the same.
const database = { host: (process.env.PGHOST || "").startsWith("/") || !process.env.PGHOST ? "127.0.0.1" : process.env.PGHOST, port: Number(process.env.PGPORT || 5432), database: DB, user: "mp_native_delivery_login", password, ssl: false };

// Nothing below may write to the console: the two credentials and the rows stay out of every log.
const printed = [], say = console.log;
for (const k of ["log", "warn", "error", "info", "debug"]) console[k] = (...a) => printed.push(a.map(String).join(" "));

// The storage service: private objects behind the service key.
const objects = new Map(); let onObject = null, storageReads = 0, unauthorized = 0;
const storage = createServer((req, res) => {
  const key = req.url.replace("/storage/v1/object/authenticated/marketpass-private-media/", "");
  if (req.headers.authorization !== `Bearer ${serviceKey}` || req.headers.apikey !== serviceKey) { unauthorized++; res.writeHead(400).end(); return; }
  storageReads++; onObject?.(); onObject = null;
  const b = objects.get(key);
  if (req.method !== "GET" || !b) { res.writeHead(400).end(); return; }
  res.writeHead(200, { "content-type": "image/webp", "content-length": b.length }).end(b);
});
const listen = (s) => new Promise((resolve) => s.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${s.address().port}`)));
const STORAGE = "https://synthetictestproject.supabase.co", storageUrl = await listen(storage);
const transport = (url, init) => { assert.ok(url.startsWith(`${STORAGE}/`)); return fetch(storageUrl + url.slice(STORAGE.length), init); };

const COLUMNS = ["tenant", "store", "stay", "instance", "version", "rendition", "grant", "approval", "photograph", "object", "master", "source", "background", "composition"];
const CODES = { "MP-01": ["dusk", "center"], "MP-02": ["dusk", "right"], "MP-03": ["daylight", "center"], "MP-04": ["daylight", "right"] };
let made = 0;
function world(condition = "new", code = "MP-03", beside = null) {
  const bytes = syntheticWebp(1920, 1080, `certified ${randomUUID()} ${made++}`), object = sha(bytes), [lighting, position] = CODES[code];
  const w = Object.fromEntries(psql(`SELECT * FROM nd_test.world(${lit(condition)},${lit(object)},${bytes.length},${lit(beside)},${lit(code)})`).split("\n").pop().split("|").map((v, i) => [COLUMNS[i], v]));
  const [grantRevision, mappingRevision, vin] = psql(`SELECT g.revision,m.revision,s.vin FROM public.mp_artwork_placement_grants g,public.mp_autofilm_rooftop_stores m,public.mp_inventory_stays s WHERE g.id='${w.grant}' AND m.store_id='${w.store}' AND s.id='${w.stay}'`).split("|");
  objects.set(`${w.tenant}/${object}.webp`, bytes);
  const mediaGrantId = psql(`SELECT public.mp_issue_media_request_grant('${ENVIRONMENT}','${w.tenant}','${w.store}','${w.stay}','wide-16x9','${w.version}',now()+interval '1 hour')`);
  const mediaAccessRevision = psql(`SELECT revision FROM public.mp_media_request_grants WHERE id='${mediaGrantId}'`);
  return { ...w, vin, bytes, mediaGrantId, mediaAccessRevision, target: (over = {}) => ({ environment: ENVIRONMENT, producerOrigin: ORIGIN, operation: "authorize", scope: { tenantId: w.tenant, storeId: w.store, instanceId: w.instance, vin }, channel: "marketpass", profile: "wide-16x9",
    grantId: w.grant, grantRevision, mappingRevision, mediaGrantId: null, mediaAccessRevision: null, composition: { layout: "01-overview", lighting, position }, registryRevision: null, pinsDigest: null, ...over }) };
}

const archived = world();
const manifest = new TextEncoder().encode(JSON.stringify({ record_count: 1, records: [{ sha256: archived.master }] })), historicalPin = { schema: "mp-artwork-repository-pin-v1", manifest_sha256: sha(manifest), expected_records: 1 };
const config = { enabled: true, brand: "INFINITI", environment: ENVIRONMENT, producerOrigin: ORIGIN, historicalGate: loadHistoricalDigests(manifest, historicalPin), historicalPin, exchangeKeys: JSON.stringify([TEST_KEY]), mediaProofKeys: TEST_MEDIA_KEYS, database, storage: { origin: STORAGE, serviceKey } };

// 1. What the host refuses to be built from.
const never = () => { throw Error("constructed"); };
for (const off of [undefined, {}, { ...config, enabled: "true" }, { ...config, enabled: false }]) ok((await createNativeDeliveryServer(off, { postgres: never, fetch: never }).fetch(new Request(`${ORIGIN}/artwork-exchange/native/v1`, { method: "POST" }))).status === 404, "off by default: nothing is constructed and the answer is 404");
const refused = (over, why) => { try { createNativeDeliveryServer({ ...config, ...over }, { postgres: never, fetch: never }); } catch (e) { return e.message.includes(why) && !e.message.includes(password) && !e.message.includes(serviceKey); } return false; };
ok(refused({ database: { ...database, password: undefined } }, "credential"), "no database credential, no host");
ok(refused({ database: { ...database, password: "short" } }, "credential"), "a short database credential is refused");
for (const user of ["postgres", "postgres.abcdefghijklmnopqrst", "supabase_admin", "authenticator", "authenticated", "anon", "service_role", "service_role.abcdefghijklmnopqrst", "supabase_storage_admin", "sandbox_exec"]) ok(refused({ database: { ...database, user } }, "dedicated"), `the platform login ${user} is refused`);
ok(refused({ database: { ...database, host: "db.example.supabase.co" } }, "TLS"), "a remote database without TLS is refused");
ok(refused({ storage: { origin: STORAGE } }, "storage credential"), "no storage credential, no host");
ok(refused({ storage: { origin: "https://storage.example", serviceKey } }, "storage origin"), "another storage origin is refused");
ok(refused({ exchangeKeys: "[]" }, "exchange keys") && refused({ mediaProofKeys: TEST_MEDIA_KEYS.replace(ENVIRONMENT, "elsewhere") }, "media proof"), "missing signing keys are refused");

// 2. The database port.
const signatures = JSON.parse(psql(`SELECT jsonb_object_agg(p.proname,jsonb_build_object('args',(SELECT jsonb_object_agg(p.proargnames[i],format_type(p.proargtypes[i-1],NULL)) FROM generate_series(1,p.pronargs) i),'rows',p.proretset,'volatile',p.provolatile='v')) FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN (${Object.keys(NATIVE_RPC).map(lit)})`));
for (const [name, f] of Object.entries(NATIVE_RPC)) { const s = signatures[name]; assert.deepEqual(f.args, s.args, name); ok(s.rows === !f.scalar && s.volatile === (f.writes === true), `${name}: named arguments, shape and volatility are the SQL's`); }
const db = createNativeDeliveryDatabase(database, postgres, { max: 2 }), opts = (signal = AbortSignal.timeout(5000)) => ({ signal, statementTimeoutMs: 5000 });
const fails = async (f) => { try { await f(); return false; } catch (e) { return !String(e.stack).includes(password); } };
ok((await db.execute("SELECT session_user::text AS s,current_user::text AS c", [], opts()))[0].c === "mp_native_delivery_runtime", "every transaction runs as the narrow role");
const bare = postgres({ ...database, username: database.user, max: 1, prepare: false });
ok(await fails(() => bare.unsafe("SELECT * FROM public.mp_native_delivery_trust(ARRAY['x'])")), "the login itself, outside that role, can execute nothing"); await bare.end();
ok(await fails(() => db.execute("UPDATE public.mp_snapshot_controls SET serving_paused=true", [], opts())), "a read transaction cannot write");
ok(await fails(() => db.execute("SELECT * FROM public.mp_artwork_digest_provenance", [], opts())), "the narrow role cannot read the evidence tables");
ok(await fails(() => db.rpc("mp_admin_flag_calibration_digest", {}, opts())) && await fails(() => db.rpc("mp_native_delivery_trust", { p_digest: [] }, opts())) && await fails(() => db.rpc("mp_native_delivery_trust", {}, opts())), "an unlisted function or a wrong argument name is refused");
const stop = new AbortController(), t0 = Date.now(); setTimeout(() => stop.abort(), 100);
ok(await fails(() => db.execute("SELECT pg_sleep(4)", [], opts(stop.signal))) && Date.now() - t0 < 2000, "an abort cancels the running statement");
ok((await Promise.all(Array.from({ length: 6 }, (_, i) => db.execute("SELECT $1::text AS v", [String(i)], opts())))).every((r, i) => r[0].v === String(i)), "and the pool still answers six callers on two connections");
await db.close(); ok(await fails(() => db.execute("SELECT 1", [], opts())), "a closed port answers nothing");
const wrong = createNativeDeliveryDatabase({ ...database, password: randomBytes(24).toString("hex") }, postgres); // pg_hba decides; asserted only where the server asks for a password
const passwordChecked = await fails(() => wrong.execute("SELECT 1", [], opts())); await wrong.close();

// 3. The host over HTTP.
const host = createNativeDeliveryServer(config, { postgres, fetch: transport });
const front = createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const r = await host.fetch(new Request(ORIGIN + req.url, { method: req.method, headers: req.headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }));
  res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
});
const frontUrl = await listen(front);
const key = { keyId: TEST_KEY.id, requestKey: keyBytes(TEST_KEY.requestKey) };
const post = (body) => fetch(`${frontUrl}/artwork-exchange/native/v1`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
async function exchange(target, stored = null, edit = (q) => q) {
  const request = edit(await createNativeDeliveryRequest({ target, ...key, nowMs: Date.now() })), r = await post(request);
  return { request, status: r.status, verdict: r.status === 200 ? await verifyNativeDeliveryReply({ request, reply: await r.json(), target, stored, responseKey: keyBytes(TEST_KEY.responseKey), nowMs: Date.now() }) : null };
}
const media = (g, over = {}) => fetch(frontUrl + g.path, { method: "GET", headers: g.headers, ...over });
const authorize = async (w) => { const { verdict, status } = await exchange(w.target()); assert.ok(verdict?.ok, `authorize: ${verdict?.reason ?? status}`); return verdict; };
const deliver = (w, a) => exchange(w.target({ operation: "deliver", mediaGrantId: w.mediaGrantId, mediaAccessRevision: w.mediaAccessRevision, registryRevision: a.pins.revisions.head, pinsDigest: a.pinsDigest }), a.pins);

const matrix = [];
for (const condition of ["new", "used", "cpo"]) for (const code of Object.keys(CODES)) {
  const w = world(condition, code), a = await authorize(w), d = await deliver(w, a), [lighting, position] = CODES[code];
  ok(d.verdict?.ok && d.verdict.kind === "delivery", `${condition} ${code}: signed delivery verifies (${d.verdict?.reason ?? d.status})`);
  ok(a.pins.composition.code === code && a.pins.composition.lighting === lighting && a.pins.composition.position === position && a.pins.condition === condition && a.pins.identity.sourceKind === (condition === "new" ? "factory" : "actual-enhanced") && a.pins.identity.backgroundSha === w.background, `${condition} ${code}: the pins are this vehicle's rows`);
  const r = await media(d.verdict.gateway), b = Buffer.from(await r.arrayBuffer());
  ok(r.status === 200 && sha(b) === a.pins.rendition.objectSha && b.equals(Buffer.from(w.bytes)) && r.headers.get("cache-control").includes("no-store"), `${condition} ${code}: the bytes are the pinned object (${r.status})`);
  matrix.push(`${condition} ${lighting}/${position}`);
}
ok(new Set(psql("SELECT DISTINCT background_sha FROM public.mp_generation_slots WHERE status='approved'").split("\n")).size === 2, "dusk and daylight are two backgrounds, each shared by both positions");

// 4. Refusals. Each world is new; change is committed, and undo restores what other worlds share.
const su = (sql) => `SELECT nd_test.act('66000000-0000-4000-8000-000000000001');${sql};`;
const at = (layout, lighting = "daylight", position = "center") => ({ composition: { layout, lighting, position } });
const quiet = (table, sql) => `ALTER TABLE public.${table} DISABLE TRIGGER USER;${sql};ALTER TABLE public.${table} ENABLE TRIGGER USER;`;
const REFUSED = [
  ["custody", "sold", "new", (w) => `UPDATE public.vehicle_instances SET custody_state='sold' WHERE id='${w.instance}'`, null],
  ["permission", "a layout Super Admin does not allow", "new", null, "neutral-scenery", at("03-verified")],
  ["vehicle", "the inventory contradicts the year", "new", (w) => `UPDATE public.store_inventory SET year=2026 WHERE store_id='${w.store}'`, "neutral-scenery"],
  ["composition", "dusk asked, daylight selected", "used", null, "actual-vin-photo", at("01-overview", "dusk")],
  ["composition", "the composite's approval revoked", "new", (w) => su(`SELECT public.mp_admin_revoke_artwork_delivery('${w.approval}','synthetic')`), "neutral-scenery"],
  ["unmatched", "the rendition's approval revoked", "used", (w) => `INSERT INTO public.mp_media_review_decisions(tenant_id,rendition_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision) VALUES('${w.tenant}','${w.rendition}','${w.object}',2,'revoked',gen_random_uuid(),'synthetic','policy')`, "actual-vin-photo"],
  ["rendition", "the object is 2560x1440", "new", (w) => quiet("mp_media_objects", `UPDATE public.mp_media_objects SET width=2560,height=1440 WHERE tenant_id='${w.tenant}' AND sha256='${w.object}'`), "neutral-scenery"],
  ["registry", "the photograph was revoked", "used", (w) => su(`SELECT public.mp_admin_revoke_vehicle_photograph('${w.photograph}','synthetic')`), "neutral-scenery"],
  ["historical", "the vehicle master is in the archive", archived, null, "neutral-scenery"],
  ["revoked", "the vehicle master is excluded", "used", (w) => `INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES('${w.master}','derivative','synthetic')`, "actual-vin-photo"],
  ["calibration", "the vehicle master is a calibration render", "cpo", (w) => su(`SELECT public.mp_admin_flag_calibration_digest('${w.master}','synthetic')`), "actual-vin-photo"],
  ["lineage", "the background is missing from the ancestry", "new", (w) => quiet("mp_generation_lineage_edges", `DELETE FROM public.mp_generation_lineage_edges WHERE child_sha='${w.object}' AND parent_sha='${w.background}'`), "neutral-scenery"],
  ["evidence-unavailable", "the database withholds one read", "new", () => "REVOKE EXECUTE ON FUNCTION public.mp_native_delivery_trust(text[]) FROM mp_native_delivery_runtime", "neutral-scenery", {}, "GRANT EXECUTE ON FUNCTION public.mp_native_delivery_trust(text[]) TO mp_native_delivery_runtime"],
];
const seen = [];
for (const [reason, name, where, change, fallback, over, undo] of REFUSED) {
  const w = typeof where === "string" ? world(where) : where;
  if (change) { await authorize(w); psql(change(w)); }
  const { verdict, status } = await exchange(w.target(over));
  if (undo) psql(undo);
  ok(verdict?.kind === "refused" && verdict.reason === reason && verdict.fallback === fallback, `${name}: expected ${reason}/${fallback}, got ${verdict ? `${verdict.kind} ${verdict.reason}/${verdict.fallback}` : status}`);
  seen.push(`${reason}: ${name} -> ${fallback ?? "no artwork"}`);
}
{ // Refusals that need a stored delivery.
  const w = world(), a = await authorize(w);
  psql(`SELECT public.mp_stage_media_assignment('${w.tenant}','${w.store}','${w.stay}','marketpass','wide-16x9',1,(SELECT revision FROM public.mp_snapshot_state WHERE stay_id='${w.stay}'),'assign','${w.rendition}',NULL,gen_random_uuid(),'synthetic','policy',(SELECT settings_revision FROM public.mp_media_control_context_candidate('${w.tenant}','${w.store}','${w.stay}','marketpass')),'s1','p1','m1')`);
  psql(`SELECT public.mp_publish_snapshot('${w.tenant}','${w.store}','${w.stay}',(SELECT revision FROM public.mp_snapshot_state WHERE stay_id='${w.stay}'),'s1','p1','m1',jsonb_build_object('contractVersion','marketpass-shared-1.0.1','vehicle',jsonb_build_object('vin','${w.vin}'),
   'scope',jsonb_build_object('vin','${w.vin}','tenantId','${w.tenant}','storeId','${w.store}','instanceId','${w.instance}'),'media',jsonb_build_object('hero',NULL)),clock_timestamp()+interval '10 minutes')`);
  const stale = (await deliver(w, a)).verdict; ok(stale?.reason === "pins-stale", `the artwork was assigned and published again since authorize: ${stale?.reason}`); seen.push("pins-stale: the artwork was assigned and published again after authorize");
  const x = world(), b = await authorize(x); psql(`SELECT public.mp_revoke_media_request_grant('${x.mediaGrantId}',${x.mediaAccessRevision})`);
  const grant = (await deliver(x, b)).verdict; ok(grant?.reason === "media-grant", `media grant revoked: ${grant?.reason}`); seen.push("media-grant: revoked before deliver");
}
{ // The uniform 404.
  const w = world("used"), sister = world("used", "MP-03", w.tenant), other = world("used");
  const scope = (t, s, i) => ({ scope: { tenantId: t.tenant, storeId: s.store, instanceId: i.instance, vin: i.vin } });
  const first = await exchange(w.target());
  const silent = {
    "the same signed request again": (await post(first.request)).status,
    "a changed signature": (await exchange(w.target(), null, (q) => ({ ...q, signature: q.signature.replace(/^./, (c) => (c === "0" ? "1" : "0")) }))).status,
    "another tenant": (await exchange(w.target(scope(other, w, w)))).status, "another store": (await exchange(w.target(scope(w, other, w)))).status, "a sister store in the same tenant": (await exchange(w.target(scope(w, sister, w)))).status,
  };
  psql(`SELECT public.mp_set_artwork_placement_grant_status('${w.grant}',1,'revoked','synthetic')`);
  silent["the placement grant revoked"] = (await exchange(w.target())).status;
  ok(first.verdict?.ok, "the same world was authorized first");
  for (const [name, status] of Object.entries(silent)) { ok(status === 404, `${name}: ${status}`); seen.push(`404: ${name}`); }
}

// 5. Between the gateway's two reads, from the storage server while it is serving the object.
const served = async (w, during) => { const g = (await deliver(w, await authorize(w))).verdict.gateway; onObject = during; const r = await media(g); const used = onObject === null; onObject = null; ok(used, "the change was made while the bytes were read"); return r.status; };
const cap = psql("SELECT pg_get_functiondef('public.mp_authority_cap()'::regprocedure)");
ok(await served(world(), () => psql(cap.replace("interval '30 seconds'", "interval '50 seconds'"))) === 200, "the authority cap moves: the bytes are still served"); psql(cap);
for (const [name, change] of [
  ["media grant revoked", (w) => `SELECT public.mp_revoke_media_request_grant('${w.mediaGrantId}',${w.mediaAccessRevision})`],
  ["vehicle sold", (w) => `UPDATE public.vehicle_instances SET custody_state='sold' WHERE id='${w.instance}'`],
  ["background slot withdrawn", () => "UPDATE public.mp_generation_slots SET status='withdrawn'", "UPDATE public.mp_generation_slots SET status='approved'"],
  ["vehicle master excluded", (w) => `INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES('${w.master}','derivative','synthetic')`],
]) { const w = world(); const status = await served(w, () => psql(change(w))); ok(status === 404, `${name} while the bytes are read: ${status}`); seen.push(`gateway 404: ${name} while the bytes are read`); if (name === "background slot withdrawn") psql(quiet("mp_generation_slots", "UPDATE public.mp_generation_slots SET status='approved' WHERE status='withdrawn'")); }
// 5b. The composite itself. A signed delivery names one composition digest under one delivery approval. Either can be
// withdrawn after the signature: before the bytes are asked for, or between the gateway's two reads. The request carries
// neither, so the gateway has to read the registry's current composition for this version itself.
const COMPOSITE = [
  ["the composition digest excluded", "revoked", (w) => `INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES('${w.composition}','derivative','synthetic')`],
  ["the composition digest flagged a calibration render", "calibration", (w) => su(`SELECT public.mp_admin_flag_calibration_digest('${w.composition}','synthetic')`)],
  ["the composite's delivery approval revoked", "composition", (w) => su(`SELECT public.mp_admin_revoke_artwork_delivery('${w.approval}','synthetic')`)],
];
for (const [name, reason, change] of COMPOSITE) {
  {
    const w = world(), a = await authorize(w), d = await deliver(w, a), g = d.verdict?.gateway;
    ok(d.verdict?.ok && a.pins.identity.compositionSha === w.composition && psql(`SELECT count(*) FROM public.mp_artwork_delivery_approvals WHERE id='${w.approval}' AND revoked_at IS NULL`) === "1", `${name}: the delivery was signed for this composition digest under a standing approval`);
    psql(change(w));
    const r = await media(g), again = (await exchange(w.target())).verdict;
    ok(again?.kind === "refused" && again.reason === reason, `${name}: a new authorization is refused for it (${again?.reason})`);
    ok(r.status === 404 && Number(r.headers.get("content-length")) === 0, `${name} after the signed delivery, before the bytes: ${r.status}`);
    seen.push(`gateway 404: ${name} after the signed delivery, before the bytes`);
  }
  { const w = world(); const status = await served(w, () => psql(change(w))); ok(status === 404, `${name} while the bytes are read: ${status}`); seen.push(`gateway 404: ${name} while the bytes are read`); }
}
{
  const w = world(), g = (await deliver(w, await authorize(w))).verdict.gateway, path = `${w.tenant}/${w.object}.webp`;
  ok((await media(g, { headers: {} })).status === 404, "no proof, no bytes");
  objects.set(path, syntheticWebp(1920, 1080, "other picture")); ok((await media(g)).status === 404, "other bytes at the same key are refused");
  objects.delete(path); ok((await media(g)).status === 404, "a missing object is refused");
  objects.set(path, w.bytes); ok((await media(g)).status === 200, "the right bytes are served again");
}
// 6. Exact configuration or an honest fallback. The artwork is KAD/G41/W21 AUTOGRAPH 2027; the vehicle differs in one field.
const exact = `nd_test.document('AUTOGRAPH','KAD','G41')`;
const INEXACT = [["model year", "model_year", 2026], ["model", "model", "QX80"], ["trim", "trim", "LUXE"], ["paint", "paint_code", "QAB"], ["roof", "roof_paint_code", "KH3"], ["wheel", "wheel_code", "W22"]];
for (const [name, field, value] of INEXACT) {
  const w = world(), a = await authorize(w), doc = `jsonb_set(${exact},'{identity,${field}}',${lit(JSON.stringify(value))})`, year = field === "model_year" ? value : 2027, model = field === "model" ? value : "QX60";
  const config = psql(`INSERT INTO public.mp_generation_oem_catalogs(oem,model_year,model,catalog_sha256,source_kind,evidence_ref,pinned_by) VALUES('infiniti',${year},'${model}',nd_test.sha('catalog ${year} ${model}'),'oem-order-guide','synthetic','66000000-0000-4000-8000-000000000001') ON CONFLICT DO NOTHING;
   INSERT INTO public.mp_generation_configuration_evidence(configuration_sha,oem,model_year,model,catalog_sha256,source_kind,source_document_sha,registered_by) SELECT public.mp_artwork_configuration_digest(${doc}),'infiniti',${year},'${model}',c.catalog_sha256,'oem-window-sticker',nd_test.sha('sticker ${field}'),'66000000-0000-4000-8000-000000000001' FROM public.mp_generation_oem_catalogs c WHERE c.oem='infiniti' AND c.model_year=${year} AND c.model='${model}' LIMIT 1;
   ${su(`SELECT public.mp_admin_record_configuration_document(${doc})`)}`).split("\n").filter(Boolean).pop();
  psql(`SELECT nd_test.act('66000000-0000-4000-8000-000000000002');SELECT public.mp_review_generation_evidence('catalog',c.catalog_sha256) FROM public.mp_generation_configuration_evidence c WHERE c.configuration_sha='${config}' AND NOT EXISTS(SELECT 1 FROM public.mp_generation_evidence_reviews r WHERE r.subject_kind='catalog' AND r.subject=c.catalog_sha256);SELECT public.mp_review_generation_evidence('configuration','${config}')`);
  const fits = (sha) => quiet("mp_appearance_evidence", `UPDATE public.mp_appearance_evidence SET full_configuration_sha='${sha}' WHERE tenant_id='${w.tenant}'`);
  psql(fits(config));
  const bare = (await exchange(w.target())).verdict, stale = (await deliver(w, a)).verdict;
  ok(bare?.kind === "refused" && bare.fallback === "neutral-scenery" && stale?.kind === "refused", `another ${name}: no artwork, neutral scenery (${bare?.reason}/${bare?.fallback}, ${stale?.reason})`);
  const photo = sha(`own photo ${w.stay}`);
  const id = psql(su(`SELECT public.mp_admin_intake_vehicle_photograph('${w.stay}','${photo}','image/jpeg',5000,4032,3024,'synthetic','synthetic')`)).split("\n").filter(Boolean).pop();
  psql(`SELECT nd_test.act('66000000-0000-4000-8000-000000000002');SELECT public.mp_reviewer_decide_vehicle_photograph('${id}','approved','${w.vin}','synthetic');SELECT nd_test.verify('${photo}')`);
  const own = (await exchange(w.target())).verdict;
  ok(own?.kind === "refused" && own.fallback === "actual-vin-photo", `another ${name}, with its own approved photograph: ${own?.reason}/${own?.fallback}`);
  psql(fits(psql(`SELECT nd_test.cfg()`)));
  ok((await exchange(w.target())).verdict?.ok, `the same vehicle with its exact ${name} is authorized again`);
  seen.push(`${own.reason}: another ${name} -> neutral-scenery, or its own photograph once approved`);
}

// 7. The admin routes, called as the signed-in person. Emulated here: the session check and the hosted data API.
const other = () => world();
const OWNER = "66000000-0000-4000-8000-000000000001", BOSS = randomUUID();
{
  const w = world(); psql(`INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES('${w.tenant}','${BOSS}','owner',now())`);
  const rpc = async (token, name, args) => {
    const type = (v) => (v !== null && typeof v === "object" ? `${lit(JSON.stringify(v))}::jsonb` : typeof v === "boolean" ? String(v) : lit(v));
    const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-d", DB], { encoding: "utf8", input: `SELECT set_config('request.jwt.claims','{"sub":"${token.slice(0, 36)}"}',false) \\g /dev/null\nSET ROLE authenticated;SELECT to_jsonb(public.${name}(${Object.entries(args).map(([k, v]) => `${k}=>${type(v)}`).join(",")}))` });
    return r.status === 0 ? { data: JSON.parse(r.stdout.trim() || "null"), error: null } : { data: null, error: { code: /ERROR:\s+(\w{5}):/.exec(r.stderr)?.[1], message: "refused" } };
  };
  const admin = createAdminCommandHandler({ enabled: true, origin: ORIGIN }, { rpc, now: Date.now, verifySession: async (t) => ({ verified: true, userId: t.slice(0, 36), expiresAt: new Date(Date.now() + 60000).toISOString() }) });
  const call = async (who, path, body) => (await admin(new Request(`${ORIGIN}/api/marketpass/admin/${path}`, { method: "POST", headers: { authorization: `Bearer ${who}`, "sec-fetch-site": "same-origin", "content-type": "application/json" }, body: JSON.stringify(body) }))).status;
  const asset = { tenantId: w.tenant, assetKind: "rendition", assetId: w.rendition, expectedRevision: "1", sha256: w.object, policyRevision: "policy" };
  const approve = { ...asset, validUntil: new Date(Date.now() + 86400000).toISOString(), evidence: "synthetic", reason: "synthetic" }, revoke = { ...asset, reason: "synthetic" };
  const controls = { tenantId: w.tenant, storeId: w.store, expectedRevision: "2", action: "suspend", reason: "synthetic" };
  for (const [path, body] of [["command-center/artwork-approve", approve], ["command-center/artwork-revoke", revoke], ["command-center/rooftop-privilege", controls], ["command-center/composition-enabled", { code: "MP-03", expectedRevision: "1", enabled: false, reason: "synthetic" }]])
    { const status = await call(BOSS, path, body); ok(status === 403, `a dealership owner at ${path}: ${status}`); }
  ok((await exchange(w.target())).verdict?.ok, "and nothing they tried changed the delivery");
  const document = { newMode: "original", usedMode: "original", cpoMode: "original", channels: [], families: { cinematic: false, retailInventory: false }, season: { selection: "year-round", manualSeason: null }, branding: { signage: "none", showroomUltrawide: false }, facades: { marketpass: "default", retailInventory: "default" }, compositions: { marketpass: "default", retailInventory: "default" }, vinOverrides: [] };
  ok(await call(BOSS, `image-studio/${other().store}/document`, { expectedRevision: "3", document, reason: "synthetic" }) === 403, "nor can they save another tenant's rooftop");
  const x = other(); ok(await call(OWNER, "command-center/artwork-revoke", { ...revoke, tenantId: x.tenant, assetId: x.rendition, sha256: x.object }) === 200, "Super Admin revokes through the same route");
  const gone = (await exchange(x.target())).verdict; ok(gone?.kind === "refused", `and delivery stops: ${gone?.reason}`);
  const saved = await call(BOSS, `image-studio/${w.store}/document`, { expectedRevision: "3", document, reason: "synthetic" }); ok(saved === 200, `the rooftop's own administrator turns MarketPASS off: ${saved}`);
  const off = (await exchange(w.target())).verdict; ok(off?.reason === "permission" && off.fallback === null, `and it is off: ${off?.reason}/${off?.fallback}`);
  seen.push("403: a dealership owner approving, revoking, suspending or disabling", "403: a dealership owner saving another tenant's rooftop", "permission: the rooftop turned MarketPASS off -> no artwork");
}
// 8. The allow-list is minimal: with any one of the seventeen grants withdrawn, the exchange or the image fails; with it
// restored, the same vehicle is delivered again.
{
  const allowed = approvedFunctions((f) => readFileSync(new URL(f, import.meta.url), "utf8"), NATIVE_RPC);
  const held = psql("SELECT p.oid::regprocedure FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE a.grantee='mp_native_delivery_runtime'::regrole ORDER BY 1").split("\n");
  ok(held.length === 17 && held.every((f) => allowed.includes(f.replace(/\(.*/, ""))) && allowed.length === 17, "the role holds exactly the functions named in the host's code");
  const w = world();
  const whole = async () => { try { const a = (await exchange(w.target())).verdict; if (!a?.ok) return false; const d = (await deliver(w, a)).verdict; return d?.ok === true && (await media(d.gateway)).status === 200; } catch { return false; } };
  ok(await whole(), "with all seventeen grants the image is delivered");
  for (const f of held) {
    psql(`REVOKE EXECUTE ON FUNCTION public.${f} FROM mp_native_delivery_runtime`);
    const without = await whole();
    psql(`GRANT EXECUTE ON FUNCTION public.${f} TO mp_native_delivery_runtime`);
    ok(!without && await whole(), `${f} is needed: without its grant nothing is delivered, and with it again it is`);
  }
  seen.push(`no delivery: any one of the ${held.length} function grants withdrawn`);
}
// 9. The same delivery through the packaged edge files, configured from an environment, below a function's base path.
{
  const dir = mkdtempSync(join(tmpdir(), "alx-nd-")), object = "system/historical-originals.json", BASE = "/some-function";
  try {
    packageNativeDelivery(dir); objects.set(object, manifest);
    const packaged = await import(pathToFileURL(join(dir, "native-delivery-app.mjs")).href), w = world("used"), said = [];
    const env = { MARKETPASS_NATIVE_DELIVERY: "enabled", MARKETPASS_NATIVE_DELIVERY_ENVIRONMENT: ENVIRONMENT, MARKETPASS_NATIVE_DELIVERY_ORIGIN: ORIGIN, MARKETPASS_NATIVE_DELIVERY_BRAND: "INFINITI", MARKETPASS_NATIVE_DELIVERY_BASE_PATH: BASE,
      MARKETPASS_HISTORICAL_MANIFEST_OBJECT: object, MARKETPASS_ARTWORK_EXCHANGE_KEYS: config.exchangeKeys, MARKETPASS_MEDIA_PROOF_KEYS: config.mediaProofKeys, MP_NATIVE_DELIVERY_DB_PASSWORD: password, MP_NATIVE_DELIVERY_DB_ADDRESS: `${database.host === "::1" ? "127.0.0.1" : database.host}:${database.port}/${DB}`,
      MP_NATIVE_DELIVERY_DB_TLS: "off", SUPABASE_URL: STORAGE, SUPABASE_SERVICE_ROLE_KEY: serviceKey };
    const through = async (env) => {
      const app = packaged.createNativeDeliveryApp({ env, postgres, fetch: transport, pin: historicalPin, report: (m) => said.push(m) });
      const ask = async (target, stored = null) => { const request = await createNativeDeliveryRequest({ target, ...key, nowMs: Date.now() }), r = await app.fetch(new Request(`${ORIGIN}${BASE}/artwork-exchange/native/v1`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request) }));
        return r.status === 200 ? verifyNativeDeliveryReply({ request, reply: await r.json(), target, stored, responseKey: keyBytes(TEST_KEY.responseKey), nowMs: Date.now() }) : { status: r.status }; };
      try {
        const a = await ask(w.target()); if (!a.ok) return a.status;
        const d = await ask(w.target({ operation: "deliver", mediaGrantId: w.mediaGrantId, mediaAccessRevision: w.mediaAccessRevision, registryRevision: a.pins.revisions.head, pinsDigest: a.pinsDigest }), a.pins); if (!d.ok) return d.reason;
        const r = await app.fetch(new Request(`${ORIGIN}${BASE}${d.gateway.path}`, { headers: d.gateway.headers })); return r.status === 200 && Buffer.from(await r.arrayBuffer()).equals(Buffer.from(w.bytes)) ? "delivered" : r.status;
      } finally { await app.close(); }
    };
    ok(await through(env) === "delivered", `the packaged host delivers the pinned bytes: ${said}`);
    for (const k of ["MARKETPASS_NATIVE_DELIVERY", "MP_NATIVE_DELIVERY_DB_PASSWORD", "MARKETPASS_MEDIA_PROOF_KEYS"]) ok(await through({ ...env, [k]: undefined }) === 404, `and without ${k} it is the same 404`);
    ok(said.every((l) => !l.includes(password) && !l.includes(serviceKey)), "what it says about itself holds no value");
  } finally { rmSync(dir, { recursive: true, force: true }); objects.delete(object); }
}
ok(unauthorized === 0 && storageReads > 12, "every storage read carried the service key");

front.close(); storage.close(); await host.close();
psql("ALTER ROLE mp_native_delivery_login NOLOGIN PASSWORD NULL");
ok(printed.length === 0, `nothing was logged: ${printed.slice(0, 2).join(" | ").slice(0, 200)}`);
console.log = say;
console.log(`    delivered: ${matrix.join(", ")}`);
console.log(seen.map((s) => `    ${s}`).join("\n"));
if (!passwordChecked) console.log("note: this server accepts local connections without a password, so a wrong password was not refused here");
console.log(`ok  database to image through the real host: ${pass} assertions, ${matrix.length} deliveries, ${seen.length} refusals`);
