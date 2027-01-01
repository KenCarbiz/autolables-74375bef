// Database-backed: the real delivery authority over rows PostgreSQL returns to the service_role, through one psql
// session. Each plant runs inside a transaction that is rolled back. Needs ALX_DB, a scratch database prepared by
// scripts/test-marketpass-native-delivery-reads.sh.
// Emulated: the Supabase client (psql), the historical manifest (one synthetic record; the real one is in a private
// repository) and the trusted provider receipts, which no table holds yet.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createNativeDeliveryAuthority } from "./native-delivery-authority.mjs";
import { validPins } from "./native-delivery-contract.mjs";
import { ENVIRONMENT, ORIGIN, createWorld, digest } from "./native-delivery-test-fixtures.mjs";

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
const SCALAR = new Set(["mp_effective_dealer_media_preferences", "mp_composition_resolve", "mp_rendition_approvals_current"]);
const called = new Set();
// Named arguments, as the hosted client sends them, so a wrong parameter name fails here too.
const rpc = async (name, args) => {
  called.add(name);
  const call = `public.${name}(${Object.entries(args).map(([k, v]) => `${k}=>${lit(v)}`).join(",")})`;
  const rows = JSON.parse(await run(`SET ROLE service_role;SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb)::text FROM (SELECT * FROM ${call}) t;RESET ROLE`));
  return SCALAR.has(name) ? Object.values(rows[0])[0] : rows;
};

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; };
const base = createWorld().config;
async function world(condition) {
  const keys = ["tenant", "store", "stay", "instance", "version", "rendition", "grant", "object", "master", "source", "background", "composition"];
  const w = Object.fromEntries((await run(`SELECT * FROM nd_test.world(${lit(condition)})`)).split("|").map((v, i) => [keys[i], v]));
  const receipts = new Map([w.source, w.background].map((d) => [digest(`receipt${d}`), d]));
  const authority = createNativeDeliveryAuthority({ ...base, deadlineMs: 10000 }, { rpc, now: Date.now, readTrust: async () => ({ registry: new Set(), receipts }) });
  const [grantRevision, mappingRevision] = (await run(`SELECT (SELECT revision FROM public.mp_artwork_placement_grants WHERE id='${w.grant}'),(SELECT revision FROM public.mp_autofilm_rooftop_stores WHERE store_id='${w.store}')`)).split("|");
  const target = (over = {}) => ({ environment: ENVIRONMENT, producerOrigin: ORIGIN, operation: "authorize", scope: { tenantId: w.tenant, storeId: w.store, instanceId: w.instance, vin: "TESTCAR1234567890" }, channel: "marketpass", profile: "wide-16x9",
    grantId: w.grant, grantRevision, mappingRevision, mediaGrantId: null, mediaAccessRevision: null, composition: { layout: "01-overview", lighting: "daylight", position: "center" }, registryRevision: null, pinsDigest: null, ...over });
  return { ...w, derive: (over) => authority.derive(target(over)) };
}

const fresh = await world("new"), used = await world("used"), cpo = await world("cpo");
for (const [name, w, kind] of [["new", fresh, "factory"], ["used", used, "actual-enhanced"], ["cpo", cpo, "actual-enhanced"]]) {
  const d = await w.derive();
  ok(d.ok && validPins(d.pins), `${name} derives pins from database rows (${d.reason})`);
  ok(d.pins.identity.sourceKind === kind && d.pins.rendition.objectSha === w.object && d.pins.rendition.width === 1920 && d.pins.rendition.height === 1080 && d.pins.composition.code === "MP-03" && d.pins.revisions.head === "1", `${name} pins are the stored ones`);
}
ok((await fresh.derive({ composition: { layout: "07-dealership", lighting: "daylight", position: "center" } })).ok, "a second allowed layout derives");

// Every plant is undone by ROLLBACK. super runs a command as the synthetic Super Admin.
const su = (sql) => `SELECT nd_test.act('66000000-0000-4000-8000-000000000001');${sql};SELECT nd_test.act(NULL)`;
const review = (w, column, table, sha) => `INSERT INTO public.mp_media_review_decisions(tenant_id,${column},object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision) SELECT tenant_id,id,object_sha,2,'revoked',gen_random_uuid(),'synthetic','policy' FROM public.${table} WHERE tenant_id='${w.tenant}' AND object_sha='${sha}'`;
const unrecord = (sha) => `ALTER TABLE public.mp_artwork_digest_provenance DISABLE TRIGGER USER;DELETE FROM public.mp_artwork_digest_provenance WHERE sha256='${sha}'`;
const other = await world("new");
const PLANTS = [
  ["another tenant's scope", fresh, "", "grant", { scope: { tenantId: other.tenant, storeId: fresh.store, instanceId: fresh.instance, vin: "TESTCAR1234567890" } }],
  ["another store's scope", fresh, "", "grant", { scope: { tenantId: fresh.tenant, storeId: other.store, instanceId: fresh.instance, vin: "TESTCAR1234567890" } }],
  ["sold", fresh, `UPDATE public.vehicle_instances SET custody_state='sold' WHERE id='${fresh.instance}'`, "custody"],
  ["layout Super Admin does not allow", fresh, "", "permission", { composition: { layout: "02-advisor", lighting: "daylight", position: "center" } }],
  ["layout withdrawn by Super Admin", fresh, su("SELECT public.mp_admin_set_marketpass_layouts('new',1,ARRAY['07-dealership'],'synthetic')"), "permission"],
  ["lighting the rooftop did not choose", fresh, "", "composition", { composition: { layout: "01-overview", lighting: "dusk", position: "center" } }],
  ["position the rooftop did not choose", fresh, "", "composition", { composition: { layout: "01-overview", lighting: "daylight", position: "right" } }],
  ["background revoked", fresh, review(fresh, "background_id", "mp_background_masters", fresh.background), null],
  ["vehicle source excluded", fresh, `INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES('${fresh.source}','derivative','synthetic')`, "revoked"],
  ["vehicle master flagged as a calibration render", fresh, su(`SELECT public.mp_admin_record_digest_provenance('${fresh.master}',true,'synthetic')`), "calibration"],
  ["object flagged as a calibration render", fresh, su(`SELECT public.mp_admin_record_digest_provenance('${fresh.object}',true,'synthetic')`), "calibration"],
  ["object never recorded", fresh, unrecord(fresh.object), "calibration"],
  ["ancestor never recorded", fresh, unrecord(fresh.master), "lineage"],
  ["background missing from the ancestry", fresh, `ALTER TABLE public.mp_generation_lineage_edges DISABLE TRIGGER USER;DELETE FROM public.mp_generation_lineage_edges WHERE parent_sha='${fresh.background}'`, "lineage"],
  ["configuration codes never recorded", fresh, "ALTER TABLE public.mp_artwork_configuration_codes DISABLE TRIGGER USER;DELETE FROM public.mp_artwork_configuration_codes", "vehicle"],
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
// The same states again without the planted change, so nothing above was refused by a broken world.
for (const w of [fresh, used]) ok((await w.derive()).ok, "the world still derives after every rollback");
ok(called.size === 10, `all ten reads were made against the database (${[...called].join()})`);
psql.stdin.end();
console.log(seen.map((s) => `    ${s}`).join("\n"));
console.log(`ok  native delivery authority over PostgreSQL: ${pass} assertions, ${PLANTS.length} plants`);
