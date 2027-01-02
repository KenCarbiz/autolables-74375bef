// The host's entry: closed by default, its configuration, the Node service and the packaged edge files. Synthetic values
// only; no database, no network beyond loopback.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createNativeDeliveryApp, readNativeDeliverySettings } from "./native-delivery-app.mjs";
import { ENVIRONMENT, ORIGIN, TEST_KEY, TEST_MEDIA_KEYS } from "./native-delivery-test-fixtures.mjs";
import { nativeDeliveryClosure, packageNativeDelivery } from "./package-native-delivery-edge.mjs";

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; };
const here = (f) => fileURLToPath(new URL(f, import.meta.url)), secret = (n) => `TEST-ONLY-${n}-${randomBytes(20).toString("hex")}`;
const REF = "synthetictestproject", ownerPassword = secret("owner"), dbPassword = secret("db"), serviceKey = secret("storage");
const manifest = new TextEncoder().encode(JSON.stringify({ record_count: 1, records: [{ sha256: "a".repeat(64) }] })), pin = { schema: "mp-artwork-repository-pin-v1", manifest_sha256: createHash("sha256").update(manifest).digest("hex"), expected_records: 1 };
const env = {
  MARKETPASS_NATIVE_DELIVERY: "enabled", MARKETPASS_NATIVE_DELIVERY_ENVIRONMENT: ENVIRONMENT, MARKETPASS_NATIVE_DELIVERY_ORIGIN: ORIGIN, MARKETPASS_NATIVE_DELIVERY_BRAND: "INFINITI",
  MARKETPASS_HISTORICAL_MANIFEST_OBJECT: "system/historical-originals.json", MARKETPASS_ARTWORK_EXCHANGE_KEYS: JSON.stringify([TEST_KEY]), MARKETPASS_MEDIA_PROOF_KEYS: TEST_MEDIA_KEYS,
  MP_NATIVE_DELIVERY_DB_PASSWORD: dbPassword, SUPABASE_URL: `https://${REF}.supabase.co`, SUPABASE_SERVICE_ROLE_KEY: serviceKey,
  SUPABASE_DB_URL: `postgresql://postgres.${REF}:${ownerPassword}@aws-0.pooler.supabase.com:6543/postgres`,
};
const never = () => { throw Error("used"); };
const post = (path) => new Request(ORIGIN + path, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
const EXCHANGE = "/artwork-exchange/native/v1", MEDIA = "/private-marketpass-media/v1/00000000-0000-4000-8000-000000000001";
const values = [ownerPassword, dbPassword, serviceKey, TEST_KEY.requestKey, TEST_KEY.responseKey, ...Object.values(JSON.parse(TEST_MEDIA_KEYS)).map((k) => k.secret)];
const clean = (lines) => lines.every((l) => values.every((v) => !l.includes(v)));

// 1. Off unless the switch is exactly "enabled".
for (const v of [undefined, "", "true", "on", "1", "Enabled", "enabled "]) {
  const said = [], app = createNativeDeliveryApp({ env: { ...env, MARKETPASS_NATIVE_DELIVERY: v }, postgres: never, fetch: never, report: (m) => said.push(m) });
  ok(!app.enabled && (await app.fetch(post(EXCHANGE))).status === 404 && (await app.fetch(new Request(ORIGIN + MEDIA))).status === 404 && said[0] === "native delivery is off", `switch ${JSON.stringify(v)}: off, and nothing is built`);
}
ok(readNativeDeliverySettings(undefined).off === true && readNativeDeliverySettings({}).off === true, "no environment at all is off");

// 2. Switched on, each missing or malformed value closes it and is named, never shown.
const closes = async (over, name) => {
  const said = [], app = createNativeDeliveryApp({ env: { ...env, ...over }, postgres: never, fetch: never, report: (m) => said.push(m), pin });
  ok(!app.enabled && (await app.fetch(post(EXCHANGE))).status === 404 && said.length === 1 && said[0].includes(name) && clean(said), `closed without ${name}: ${said}`);
};
for (const k of Object.keys(env).filter((k) => !["MARKETPASS_NATIVE_DELIVERY", "SUPABASE_DB_URL"].includes(k))) { await closes({ [k]: undefined }, k); await closes({ [k]: "" }, k); }
await closes({ SUPABASE_DB_URL: undefined }, "MP_NATIVE_DELIVERY_DB_ADDRESS");
await closes({ MP_NATIVE_DELIVERY_DB_ADDRESS: `user:${ownerPassword}@db.example:5432/postgres` }, "MP_NATIVE_DELIVERY_DB_ADDRESS");
await closes({ MARKETPASS_NATIVE_DELIVERY_BASE_PATH: "no-slash" }, "MARKETPASS_NATIVE_DELIVERY_BASE_PATH");
for (const m of ["../originals.json", "/originals.json", "originals.json", "a/../b.json"]) await closes({ MARKETPASS_HISTORICAL_MANIFEST_OBJECT: m }, "MARKETPASS_HISTORICAL_MANIFEST_OBJECT");

// 3. The owner's connection string gives an address and nothing else.
const d = readNativeDeliverySettings(env).settings.config.database;
ok(d.host === "aws-0.pooler.supabase.com" && d.port === 6543 && d.database === "postgres" && d.user === `mp_native_delivery_login.${REF}` && d.password === dbPassword && d.ssl === true, "through the pooler, as the dedicated login with its own password over TLS");
ok(!JSON.stringify(readNativeDeliverySettings(env)).includes(ownerPassword), "the owner's password is dropped");
ok(readNativeDeliverySettings({ ...env, SUPABASE_DB_URL: `postgresql://postgres:${ownerPassword}@db.${REF}.supabase.co:5432/postgres` }).settings.config.database.user === "mp_native_delivery_login", "directly, without a suffix");
ok(readNativeDeliverySettings({ ...env, SUPABASE_DB_URL: undefined, MP_NATIVE_DELIVERY_DB_ADDRESS: `db.example:5432/postgres#${REF}` }).settings.config.database.user === `mp_native_delivery_login.${REF}`, "an address of its own can name the project");

// 4. Built once, on the first request to one of its own paths, and only with the pinned list of excluded artwork.
const serving = (bytes, log, status = 200) => async (url, init) => { log.push(url); assert.equal(init.headers.apikey, serviceKey); assert.equal(init.redirect, "error"); return new Response(status === 200 ? bytes : null, { status }); };
{
  const log = [], drivers = [], said = [], app = createNativeDeliveryApp({ env, pin, postgres: (o) => { drivers.push(o); return { unsafe: async () => { throw Error("no database"); }, end: async () => {} }; }, fetch: serving(manifest, log), report: (m) => said.push(m) });
  ok(app.enabled && log.length === 0, "switched on, nothing is read until a request comes");
  ok((await app.fetch(new Request(`${ORIGIN}/`))).status === 404 && (await app.fetch(post("/artwork-exchange/v1"))).status === 404 && log.length === 0, "another path, the v1 exchange among them, builds nothing");
  await Promise.all([app.fetch(post(EXCHANGE)), app.fetch(post(EXCHANGE)), app.fetch(new Request(ORIGIN + MEDIA))]);
  ok(log.length === 1 && log[0] === `https://${REF}.supabase.co/storage/v1/object/authenticated/marketpass-private-media/system/historical-originals.json`, "three requests read the list once");
  ok(drivers.every((o) => o.username === `mp_native_delivery_login.${REF}` && o.ssl === "require") && clean(said), "and the driver is only ever given the dedicated login");
  await app.close();
}
for (const [name, bytes, status] of [["another list", new TextEncoder().encode("{}"), 200], ["an unreadable list", null, 400]]) {
  const log = [], said = []; let at = 1.8e12;
  const app = createNativeDeliveryApp({ env, pin, postgres: never, fetch: serving(bytes, log, status), report: (m) => said.push(m), now: () => at });
  ok((await app.fetch(post(EXCHANGE))).status === 404 && (await app.fetch(post(EXCHANGE))).status === 404 && log.length === 1 && said[0].includes("historical manifest") && clean(said), `${name}: closed, and not asked for again at once`);
  at += 30001; await app.fetch(post(EXCHANGE)); ok(log.length === 2, `${name}: tried again after thirty seconds`);
}
{
  const log = [], app = createNativeDeliveryApp({ env: { ...env, MARKETPASS_NATIVE_DELIVERY_BASE_PATH: "/some-function" }, pin, postgres: () => ({ end: async () => {} }), fetch: serving(manifest, log) });
  await app.fetch(post(EXCHANGE)); await app.fetch(post(`/some-functionx${EXCHANGE}`)); ok(log.length === 0, "under a base path, the bare path and a longer name are not served");
  await app.fetch(post(`/some-function${EXCHANGE}`)); ok(log.length === 1, "and the path below it is");
}

// 5. What can be reached from the entry: no generation, no provider, no paid call, no environment.
const closure = new Map([...nativeDeliveryClosure()].map(([p, t]) => [p, t.replace(/^\s*\/\/.*$/gm, "")])), names = [...closure.keys()].map((p) => p.split("/").pop());
ok(names.length === 19 && !names.some((n) => /generation|provider|worker|pilot|intake|admin|customer/.test(n)), `nineteen modules, none of generation, provider, intake or administration: ${names.sort().join(" ")}`);
ok([...closure].filter(([, t]) => /process\.env|Deno\./.test(t)).map(([p]) => p.split("/").pop()).join() === "image-decoder.mjs", "only the unused full decoder names an environment variable");
ok([...closure].every(([p, t]) => p.endsWith(".json") || !/node:fs|node:child_process|https?:\/\/(?!closed)[a-z]/.test(t)), "no module opens a file, starts a process or names an address");

// 6. The packaged edge files.
const dir = mkdtempSync(join(tmpdir(), "alx-nd-"));
try {
  const files = packageNativeDelivery(dir);
  ok(files.length === 20 && readdirSync(dir).length === 20 && readFileSync(join(dir, "index.ts"), "utf8") === readFileSync(here("./native-delivery-edge.ts"), "utf8"), "twenty files, index.ts is the proposed entry");
  const changed = files.filter((f) => f.name !== "index.ts" && f.name !== "artwork-repository-pin.json" && readFileSync(join(dir, f.name), "utf8") !== readFileSync(here(`./${f.name}`), "utf8")).map((f) => f.name);
  ok(changed.join() === "native-delivery-app.mjs,native-delivery-authority.mjs", "only the two files that import the pin differ, by that path");
  const packaged = await import(pathToFileURL(join(dir, "native-delivery-app.mjs")).href), app = packaged.createNativeDeliveryApp({ env: {}, postgres: never, fetch: never });
  ok((await app.fetch(post(EXCHANGE))).status === 404, "the packaged copy loads on its own and is off");
  assert.throws(() => packageNativeDelivery(dir), /empty/); pass++;
} finally { rmSync(dir, { recursive: true, force: true }); }

// 7. The Node service with an empty environment: no driver is needed and every path is the same 404.
{
  const child = spawn(process.execPath, [here("./native-delivery-node.mjs")], { env: { PATH: process.env.PATH, PORT: "0" }, stdio: ["ignore", "ignore", "pipe"] });
  let said = "";
  const port = await new Promise((resolve, reject) => { child.stderr.on("data", (b) => { said += b; const m = /listening on (\d+); closed/.exec(said); if (m) resolve(m[1]); }); child.on("exit", () => reject(Error(said))); });
  const answers = await Promise.all([fetch(`http://127.0.0.1:${port}${EXCHANGE}`, { method: "POST", body: "{}" }), fetch(`http://127.0.0.1:${port}${MEDIA}`), fetch(`http://127.0.0.1:${port}/`)]);
  ok(said.includes("native delivery is off") && answers.every((r) => r.status === 404), "the Node service starts closed and says so");
  const gone = new Promise((r) => child.on("exit", r)); child.kill("SIGTERM"); ok(await gone === 0, "and stops cleanly");
}
console.log(`native-delivery-app: ${pass} passed`);
