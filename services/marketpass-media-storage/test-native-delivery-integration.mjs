// Database-backed: the real delivery authority, the signed exchange and the private byte gateway over rows PostgreSQL
// returns to the service_role, through one psql session. Each plant runs inside a transaction that is rolled back.
// Needs ALX_DB, a scratch database prepared by scripts/test-marketpass-native-delivery-reads.sh.
// Emulated: the Supabase client and the SQL driver (psql), private storage (a map), and the historical manifest (one
// synthetic record; the real one is in a private repository). Keys are test keys.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { EXISTING_READS, createNativeDeliveryAuthority } from "./native-delivery-authority.mjs";
import { validPins } from "./native-delivery-contract.mjs";
import { createNativeDeliveryRequest, verifyNativeDeliveryReply } from "./native-delivery-exchange.mjs";
import { createNativeDeliveryService } from "./native-delivery-runtime.mjs";
import { ENVIRONMENT, ORIGIN, TEST_KEY, createWorld, keyBytes, send } from "./native-delivery-test-fixtures.mjs";
import { syntheticWebp } from "./webp-inspect.mjs";

const DB = process.env.ALX_DB;
if (!DB || !/^alx_[A-Za-z0-9_]+$/.test(DB)) { console.error("ERROR set ALX_DB to a scratch database named alx_*"); process.exit(3); }

const psql = spawn("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=0", "-d", DB], { stdio: ["pipe", "pipe", "pipe"] });
let out = "", err = "", poke = () => {}, n = 0, queue = Promise.resolve();
psql.stdout.on("data", (d) => { out += d; poke(); }); psql.stderr.on("data", (d) => { err += d; poke(); });
const run = (sql) => (queue = queue.catch(() => {}).then(() => new Promise((resolve, reject) => {
  const mark = `@@${++n}@@`; out = ""; err = "";
  const timer = setTimeout(() => reject(Error("psql timeout")), 30000);
  poke = () => { if (!out.includes(`${mark}\n`) || !err.includes(`${mark}\n`)) return; clearTimeout(timer); poke = () => {}; if (err.includes("ERROR")) reject(Error(err.split("\n").find((l) => l.includes("ERROR")))); else resolve(out.slice(0, out.indexOf(mark)).trim()); };
  psql.stdin.write(`${sql};\n\\echo ${mark}\n\\warn ${mark}\n`);
})));
const lit = (v) => (v === null ? "NULL" : Array.isArray(v) ? `ARRAY[${v.map(lit).join(",")}]::text[]` : `'${String(v).replace(/'/g, "''")}'`);
const asServer = async (sql) => JSON.parse(await run(`SET ROLE service_role;SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb)::text FROM (${sql}) t;RESET ROLE`));
const execute = (sql, params) => asServer(sql.replace(/\$(\d+)/g, (_, k) => lit(params[k - 1])));
const SCALAR = new Set(["mp_effective_dealer_media_preferences", "mp_composition_resolve", "mp_rendition_approvals_current", "mp_claim_artwork_exchange_nonce"]);
const called = new Set();
// Named arguments, as the hosted client sends them, so a wrong parameter name fails here too.
const rpc = async (name, args) => {
  called.add(name);
  const call = `public.${name}(${Object.entries(args).map(([k, v]) => `${k}=>${lit(v)}`).join(",")})`;
  const rows = await asServer(`SELECT * FROM ${call}`);
  return SCALAR.has(name) ? Object.values(rows[0])[0] : rows;
};

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; };
const base = { ...createWorld().config, deadlineMs: 10000 };
const COLUMNS = ["tenant", "store", "stay", "instance", "version", "rendition", "grant", "approval", "photograph", "object", "master", "source", "background", "composition"];
const requestKey = keyBytes(TEST_KEY.requestKey), responseKey = keyBytes(TEST_KEY.responseKey), storage = new Map();
const sha256 = async (b) => createHash("sha256").update(b).digest("hex");
const ports = { rpc, execute, now: Date.now, sha256, readPrivate: async (_, key) => (storage.has(key) ? { private: true, mime: "image/webp", bytes: storage.get(key) } : null) };
const authority = createNativeDeliveryAuthority(base, ports), service = createNativeDeliveryService(base, ports);

async function world(condition, beside = null) {
  const bytes = syntheticWebp(1920, 1080, `database ${storage.size}`), object = await sha256(bytes);
  const w = Object.fromEntries((await run(`SELECT * FROM nd_test.world(${lit(condition)},${lit(object)},${bytes.length},${lit(beside)})`)).split("|").map((v, i) => [COLUMNS[i], v]));
  storage.set(`${w.tenant}/${object}.webp`, bytes);
  const [grantRevision, mappingRevision, vin] = (await run(`SELECT (SELECT revision FROM public.mp_artwork_placement_grants WHERE id='${w.grant}'),(SELECT revision FROM public.mp_autofilm_rooftop_stores WHERE store_id='${w.store}'),(SELECT vin FROM public.mp_inventory_stays WHERE id='${w.stay}')`)).split("|");
  const target = (over = {}) => ({ environment: ENVIRONMENT, producerOrigin: ORIGIN, operation: "authorize", scope: { tenantId: w.tenant, storeId: w.store, instanceId: w.instance, vin }, channel: "marketpass", profile: "wide-16x9",
    grantId: w.grant, grantRevision, mappingRevision, mediaGrantId: null, mediaAccessRevision: null, composition: { layout: "01-overview", lighting: "daylight", position: "center" }, registryRevision: null, pinsDigest: null, ...over });
  return { ...w, vin, bytes, target, derive: (over) => authority.derive(target(over)) };
}

const fresh = await world("new"), used = await world("used"), cpo = await world("cpo"), other = await world("new"), sister = await world("used", used.tenant);
for (const [name, w, kind] of [["new", fresh, "factory"], ["used", used, "actual-enhanced"], ["cpo", cpo, "actual-enhanced"]]) {
  const d = await w.derive();
  ok(d.ok && validPins(d.pins), `${name} derives pins from database rows (${d.reason})`);
  ok(d.pins.identity.sourceKind === kind && d.pins.rendition.objectSha === w.object && d.pins.rendition.width === 1920 && d.pins.rendition.height === 1080 && d.pins.composition.code === "MP-03" && d.pins.revisions.head === "1", `${name} pins are the stored ones`);
  ok(d.fallback === (kind === "factory" ? "neutral-scenery" : "actual-vin-photo"), `${name} fallback is ${d.fallback}`);
}
ok((await fresh.derive({ composition: { layout: "07-dealership", lighting: "daylight", position: "center" } })).ok, "a second allowed and approved layout derives");

// The signed exchange and the bytes, over the same rows.
const exchange = async (target, stored) => {
  const request = await createNativeDeliveryRequest({ target, keyId: TEST_KEY.id, requestKey, nowMs: Date.now(), nonce: randomUUID() }), reply = await send(service, request);
  return { request, reply, verdict: reply && await verifyNativeDeliveryReply({ request, reply, target, stored, responseKey, nowMs: Date.now() }) };
};
// The existing authority cap (mp_authority_cap) moves every 20 seconds, and the gateway answers 404 when its two reads
// see different caps. The suite stays clear of that moment so a 404 here always means the plant.
const steady = async () => { const left = 20000 - ((Date.now() + 10000) % 20000); if (left < 3000) await new Promise((r) => setTimeout(r, left + 50)); };
const fetchBytes = async (gateway) => { await steady(); return serve(gateway); };
const serve = (gateway) => service.media(new Request(ORIGIN + gateway.path, { headers: gateway.headers }));
async function delivered(w) {
  const a = (await exchange(w.target())).verdict;
  ok(a?.ok && a.kind !== "delivery", `authorize envelope verifies (${a?.reason})`);
  const mediaGrantId = await run(`SELECT public.mp_issue_media_request_grant('${ENVIRONMENT}','${w.tenant}','${w.store}','${w.stay}','wide-16x9','${w.version}',now()+interval '1 hour')`);
  const mediaAccessRevision = await run(`SELECT revision FROM public.mp_media_request_grants WHERE id='${mediaGrantId}'`);
  const target = w.target({ operation: "deliver", mediaGrantId, mediaAccessRevision, registryRevision: a.pins.revisions.head, pinsDigest: a.pinsDigest });
  return { target, stored: a.pins, ...(await exchange(target, a.pins)) };
}
const open = {};
for (const [name, w] of [["new", fresh], ["used", used], ["cpo", cpo]]) {
  const d = open[name] = await delivered(w);
  ok(d.verdict?.ok && d.verdict.kind === "delivery" && d.verdict.publicationAuthorized === false, `${name}: the deliver envelope built from database rows verifies (${d.verdict?.reason})`);
  const r = await fetchBytes(d.verdict.gateway);
  ok(r.status === 200 && Buffer.from(await r.arrayBuffer()).equals(Buffer.from(w.bytes)), `${name}: the gateway serves exactly the pinned bytes (${r.status})`);
  ok(await send(service, d.request) === null, `${name}: the same request again is refused by the database nonce`);
}

// Every plant is undone by ROLLBACK. su runs a command as the synthetic Super Admin, look as the independent reviewer.
const as = (n, sql) => `SELECT nd_test.act('66000000-0000-4000-8000-00000000000${n}');${sql};SELECT nd_test.act(NULL)`;
const su = (sql) => as(1, sql), look = (sql) => as(2, sql);
const review = (w, column, table, sha) => `INSERT INTO public.mp_media_review_decisions(tenant_id,${column},object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision) SELECT tenant_id,id,object_sha,2,'revoked',gen_random_uuid(),'synthetic','policy' FROM public.${table} WHERE tenant_id='${w.tenant}' AND object_sha='${sha}'`;
const flag = (sha) => su(`SELECT public.mp_admin_flag_calibration_digest('${sha}','synthetic')`);
const unrecord = (sha) => `ALTER TABLE public.mp_artwork_digest_verifications DISABLE TRIGGER USER;ALTER TABLE public.mp_artwork_digest_provenance DISABLE TRIGGER USER;DELETE FROM public.mp_artwork_digest_verifications WHERE sha256='${sha}';DELETE FROM public.mp_artwork_digest_provenance WHERE sha256='${sha}'`;
const at = (layout, lighting = "daylight", position = "center") => ({ composition: { layout, lighting, position } });
const scope = (t, s, i) => ({ scope: { tenantId: t.tenant, storeId: s.store, instanceId: i.instance, vin: i.vin } });
const PLANTS = [
  ["another tenant's scope", fresh, "", "grant", scope(other, fresh, fresh)],
  ["another store's scope", fresh, "", "grant", scope(fresh, other, fresh)],
  ["a store in the same tenant", used, "", "grant", scope(used, sister, used)],
  ["sold", fresh, `UPDATE public.vehicle_instances SET custody_state='sold' WHERE id='${fresh.instance}'`, "custody"],
  ["layout Super Admin does not allow", fresh, "", "permission", at("03-verified")],
  ["layout withdrawn by Super Admin", fresh, su("SELECT public.mp_admin_set_marketpass_layouts('new',1,ARRAY['07-dealership'],'synthetic')"), "permission"],
  ["layout Super Admin allows but this artwork is not approved for", fresh, su("SELECT public.mp_admin_set_marketpass_layouts('new',1,ARRAY['01-overview','02-advisor'],'synthetic')"), "composition", at("02-advisor")],
  ["delivery approval revoked", fresh, su(`SELECT public.mp_admin_revoke_artwork_delivery('${fresh.approval}','synthetic')`), "composition"],
  ["lighting the rooftop did not choose", fresh, "", "composition", at("01-overview", "dusk")],
  ["position the rooftop did not choose", fresh, "", "composition", at("01-overview", "daylight", "right")],
  ["background revoked", fresh, review(fresh, "background_id", "mp_background_masters", fresh.background), null],
  ["background slot withdrawn", fresh, "UPDATE public.mp_generation_slots SET status='withdrawn'", "lineage"],
  ["vehicle source excluded", fresh, `INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES('${fresh.source}','derivative','synthetic')`, "vehicle"],
  ["vehicle photograph revoked", used, su(`SELECT public.mp_admin_revoke_vehicle_photograph('${used.photograph}','synthetic')`), "registry"],
  ["vehicle master flagged as a calibration render", fresh, flag(fresh.master), "calibration"],
  ["object flagged as a calibration render", fresh, flag(fresh.object), "calibration"],
  ["reviewer saw a calibration render", fresh, look(`SELECT public.mp_reviewer_verify_digest('${fresh.master}',true,1920,1080,'synthetic')`), "calibration"],
  ["object never recorded", fresh, unrecord(fresh.object), "calibration"],
  ["ancestor never recorded", fresh, unrecord(fresh.master), "lineage"],
  ["nothing independently verified", fresh, "ALTER TABLE public.mp_artwork_digest_verifications DISABLE TRIGGER USER;DELETE FROM public.mp_artwork_digest_verifications", "calibration"],
  ["background missing from the ancestry", fresh, `ALTER TABLE public.mp_generation_lineage_edges DISABLE TRIGGER USER;DELETE FROM public.mp_generation_lineage_edges WHERE parent_sha='${fresh.background}'`, "lineage"],
  ["configuration document never recorded", fresh, "ALTER TABLE public.mp_artwork_configuration_documents DISABLE TRIGGER USER;DELETE FROM public.mp_artwork_configuration_documents", "vehicle"],
  ["object recorded at 2560x1440", fresh, `ALTER TABLE public.mp_media_objects DISABLE TRIGGER USER;UPDATE public.mp_media_objects SET width=2560,height=1440 WHERE sha256='${fresh.object}'`, null],
  ["registry asked about a superseded version", fresh, `SELECT public.mp_stage_media_assignment('${fresh.tenant}','${fresh.store}','${fresh.stay}','marketpass','wide-16x9',1,(SELECT revision FROM public.mp_snapshot_state WHERE stay_id='${fresh.stay}'),'assign','${fresh.rendition}',NULL,gen_random_uuid(),'synthetic','policy',(SELECT settings_revision FROM public.mp_media_control_context_candidate('${fresh.tenant}','${fresh.store}','${fresh.stay}','marketpass')),'s1','p1','m1')`, null],
  ["used vehicle relabelled new", used, `UPDATE public.store_inventory SET condition='new' WHERE store_id='${used.store}'`, null],
];
const seen = [];
for (const [name, w, sql, reason, over] of PLANTS) {
  await run("BEGIN");
  if (sql) await run(sql);
  const d = await w.derive(over);
  await run("ROLLBACK");
  ok(d.ok === false && (reason === null || d.reason === reason), `${name}: expected ${reason ?? "a refusal"}, got ${d.ok ? "pins" : d.reason}`);
  seen.push(`${name} -> ${d.reason}`);
}
// After a valid envelope: the bytes and a second deliver both stop.
const AFTER = [
  ["background excluded", `INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES('${fresh.background}','derivative','synthetic')`],
  ["vehicle master flagged as calibration", flag(fresh.master)],
  ["background slot withdrawn", "UPDATE public.mp_generation_slots SET status='withdrawn'"],
];
const reopen = async () => { await steady(); return (await exchange(open.new.target, open.new.stored)).verdict; };
for (const [name, sql] of AFTER) {
  const { gateway } = await reopen();
  ok((await fetchBytes(gateway)).status === 200, `before ${name} the bytes are served`);
  await run("BEGIN");
  await run(sql);
  const r = await fetchBytes(gateway), again = await exchange(open.new.target, open.new.stored);
  await run("ROLLBACK");
  ok(r.status === 404, `after the envelope, ${name}: the gateway answers ${r.status}`);
  ok(again.verdict?.ok !== true || again.verdict.kind !== "delivery", `after the envelope, ${name}: deliver is refused`);
  ok((await fetchBytes(gateway)).status === 200, `with ${name} undone the same envelope serves again`);
  seen.push(`after the envelope, ${name} -> 404, ${again.verdict?.reason ?? "404"}`);
}
// The same states again without the planted change, so nothing above was refused by a broken world.
for (const w of [fresh, used]) ok((await w.derive()).ok, "the world still derives after every rollback");
ok(EXISTING_READS.every((r) => called.has(r)), `all ${EXISTING_READS.length} authority reads were made against the database`);
psql.stdin.end();
console.log(seen.map((s) => `    ${s}`).join("\n"));
console.log(`ok  native delivery over PostgreSQL, rows to signed envelope to bytes: ${pass} assertions, ${PLANTS.length + AFTER.length} plants`);
