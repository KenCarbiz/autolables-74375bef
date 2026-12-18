// Database-backed test of the staging intake edge function (staging-intake-app,
// -connect, -globals). Real: PostgreSQL through the `postgres` driver the edge
// entry point uses, connected as mp_manual_intake_login (member of the worker
// role only); the real handler, verifier, ports and storage adapter. Emulated:
// the project's JWKS endpoint and Storage REST API (create-only private bucket),
// reached through the injected fetch. Synthetic rasters and keys only.
// Runs under Node and Deno (the edge runtime). Needs ALX_DB and libpq env.
import "./staging-intake-globals.mjs";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign, randomUUID, randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";
import process from "node:process";
import { createIntakeApp, STAGING_REF } from "./staging-intake-app.mjs";
import { createWorkerQuery } from "./staging-intake-connect.mjs";

// The edge entry imports npm:postgres@3.4.9; Deno runs the same specifier here.
const postgres = (await import(globalThis.Deno ? "npm:postgres@3.4.9" : process.env.ALX_POSTGRES_DRIVER || "postgres")).default;
const DB = process.env.ALX_DB;
const psql = (sql) => spawnSync("psql", ["-X", "-At", "-v", "ON_ERROR_STOP=1", "-d", DB, "-c", sql], { encoding: "utf8" });
if (!DB || !/^alx_[A-Za-z0-9_]+$/.test(DB) || psql("select 1").status !== 0) {
  console.error("SKIPPED: no scratch PostgreSQL available (set ALX_DB to a database named alx_*, plus PGHOST/PGPORT/PGUSER).");
  process.exit(3);
}
const one = (sql) => { const r = psql(sql); if (r.status !== 0) throw Error(r.stderr); return r.stdout.trim().split("\n")[0]; };
const lit = (v) => v === null ? "NULL" : "'" + String(v).replace(/'/g, "''") + "'";

const ORIGIN = "https://" + STAGING_REF + ".supabase.co", ISS = ORIGIN + "/auth/v1";
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const JWK = { ...keys.publicKey.export({ format: "jwk" }), kid: "stg-edge-1", alg: "ES256", use: "sig" };
function token(user, session, claims = {}) {
  const b = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const t = Math.floor(Date.now() / 1000);
  const data = b({ alg: "ES256", kid: "stg-edge-1", typ: "JWT" }) + "." + b({ iss: ISS, aud: "authenticated", role: "authenticated", sub: user, session_id: session, aal: "aal2", iat: t - 1, exp: t + 600, ...claims });
  return data + "." + sign("sha256", Buffer.from(data), { key: keys.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
}

const store = { objects: new Map(), public: false, puts: 0, jwks: 0, other: 0, auth: new Set() };
async function transport(url, init = {}) {
  const u = new URL(url);
  if (u.origin !== ORIGIN) { store.other++; return new Response(null, { status: 404 }); }
  if (u.pathname === "/auth/v1/.well-known/jwks.json") { store.jwks++; return new Response(JSON.stringify({ keys: [JWK] }), { status: 200 }); }
  store.auth.add(init.headers?.authorization);
  if (u.pathname === "/storage/v1/bucket/marketpass-private-media")
    return new Response(JSON.stringify({ id: "marketpass-private-media", public: store.public, file_size_limit: 2097152 }), { status: 200, headers: { "content-type": "application/json" } });
  const put = "/storage/v1/object/marketpass-private-media/", get = "/storage/v1/object/authenticated/marketpass-private-media/";
  if (init.method === "POST" && u.pathname.startsWith(put)) {
    store.puts++;
    assert.equal(init.headers["x-upsert"], "false");
    const key = u.pathname.slice(put.length);
    if (store.objects.has(key)) return new Response(null, { status: 409 });
    store.objects.set(key, Buffer.from(init.body));
    return new Response(null, { status: 201 });
  }
  if (init.method === "GET" && u.pathname.startsWith(get)) {
    const b = store.objects.get(u.pathname.slice(get.length));
    return b ? new Response(Buffer.from(b), { status: 200, headers: { "content-type": "image/png", "content-length": String(b.length) } }) : new Response(null, { status: 400 });
  }
  return new Response(null, { status: 404 });
}

function chunk(type, payload) {
  const n = Buffer.alloc(4), c = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, "ascii"), payload]);
  let crc = 0xffffffff;
  for (const byte of body) { crc ^= byte; for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1; }
  n.writeUInt32BE(payload.length); c.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([n, body, c]);
}
const SALT = randomBytes(12); // fresh digests on every run against a reused scratch database
function png(seed) {
  const raster = Buffer.alloc((1920 * 3 + 1) * 1280);
  for (let y = 0; y < 1280; y++) { const row = y * (1920 * 3 + 1); raster.fill((seed * 37 + y) & 255, row + 1, row + 1 + 1920 * 3); }
  SALT.copy(raster, 1);
  const ih = Buffer.alloc(13); ih.writeUInt32BE(1920, 0); ih.writeUInt32BE(1280, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", deflateSync(raster, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
const sha = (b) => createHash("sha256").update(b).digest("hex");

// The worker login, as created on staging by STEP-D2 (password local and random here).
const PASSWORD = "synthetic-" + randomUUID() + randomUUID();
one(`DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mp_manual_intake_login') THEN
 CREATE ROLE mp_manual_intake_login LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; END IF; END $$;
 ALTER ROLE mp_manual_intake_login PASSWORD ${lit(PASSWORD)}; GRANT mp_manual_intake_worker TO mp_manual_intake_login`);
const host = (process.env.PGHOST ?? "").startsWith("/") || !process.env.PGHOST ? "127.0.0.1" : process.env.PGHOST;
const env = {
  MP_MANUAL_INTAKE_ENABLED: "staging", SUPABASE_URL: ORIGIN, SUPABASE_SERVICE_ROLE_KEY: "fixture-service-key-not-real-0000",
  SUPABASE_DB_URL: `postgresql://postgres:owner-not-used@${host}:${process.env.PGPORT ?? 5432}/${DB}?sslmode=disable`, MP_MANUAL_INTAKE_DB_PASSWORD: PASSWORD,
};
const clients = [];
const driver = (o) => { const c = postgres(o); clients.push(c); return c; };
const query = createWorkerQuery(env, driver);
const app = createIntakeApp({ env, fetch: transport, query });
const BASE = ORIGIN + "/functions/v1/marketpass-manual-intake/";
const call = async (path, init = {}) => {
  const res = await app(new Request(BASE + path, init));
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
};
const same = { origin: ORIGIN, "sec-fetch-site": "same-origin" };
const issue = (who, evidenceId, rev = "1", headers = same) => call("issue", { method: "POST", headers: { ...headers, "content-type": "application/json", authorization: "Bearer " + who }, body: JSON.stringify({ evidenceId, evidenceRevision: rev }) });
const upload = (ticket, bytes, who, headers = same) => call("upload/" + ticket, { method: "POST", body: bytes, headers: { ...headers, "content-type": "image/png", authorization: "Bearer " + who } });
const count = (table, where) => Number(one(`SELECT count(*) FROM public.${table} WHERE ${where}`));

let cases = 0;
async function check(name, fn) { await fn(); cases++; console.log("ok  " + name); }
try {
  const tenant = one("SELECT tenant FROM alx_test.world()");
  const user = randomUUID(), session = randomUUID(), other = randomUUID(), otherSession = randomUUID();
  one(`INSERT INTO public.mp_test_global_admins(id) VALUES(${lit(user)}),(${lit(other)});
   INSERT INTO auth.sessions(id,user_id,aal) VALUES(${lit(session)},${lit(user)},'aal2'),(${lit(otherSession)},${lit(other)},'aal2')`);
  const A = token(user, session), B = token(other, otherSession);
  const img = png(7), digest = sha(img);
  const ev = one(`INSERT INTO public.mp_manual_bg_evidence(tenant_id,uploader_id,reviewed_by,catalog_revision,slot_revision,rights_revision,expected_sha,oem,
   profile,geometry_id,collection_revision,rights_ref,facility_ref,lineage_ref,rights_until,lineage_verified_by,lineage_verified_at)
   VALUES(${lit(tenant)},${lit(user)},${lit(randomUUID())},3,2,1,${lit(digest)},'INFINITI','inventory-oem-classic-3x2','geo-synthetic','synthetic-collection-1',
   'synthetic-licence-1','synthetic-facility','synthetic-lineage',clock_timestamp()+interval '1 day',${lit(randomUUID())},clock_timestamp()-interval '1 minute') RETURNING id`);

  await check("refuses to start outside AutoLabels staging or without the switch, before any database or network call", async () => {
    for (const bad of [{ MP_MANUAL_INTAKE_ENABLED: "on" }, { MP_MANUAL_INTAKE_ENABLED: undefined }, { SUPABASE_URL: "https://onnbmmdbrsgytfozfozn.supabase.co" }, { SUPABASE_SERVICE_ROLE_KEY: "" }]) {
      let touched = 0;
      const off = createIntakeApp({ env: { ...env, ...bad }, fetch: async () => { touched++; return new Response(null); }, query: async () => { touched++; return []; } });
      const res = await off(new Request(BASE + "health"));
      assert.equal(res.status, 503); assert.deepEqual(await res.json(), { error: "intake-disabled" }); assert.equal(touched, 0);
    }
    assert.equal(createWorkerQuery({ ...env, MP_MANUAL_INTAKE_DB_PASSWORD: "short" }, driver), null);
  });

  await check("health reports the signing keys, the worker login identity and the private bucket", async () => {
    const h = await call("health");
    assert.equal(h.status, 200); assert.deepEqual(h.body, { ready: true, jwks: true, database: true, bucket: true });
    assert.match(h.headers.get("cache-control"), /no-store/);
    assert.deepEqual((await query("SELECT current_user::text AS r, session_user::text AS s", [])).map(r => [r.r, r.s]), [["mp_manual_intake_login", "mp_manual_intake_login"]]);
    store.public = true;
    const bad = await call("health");
    assert.equal(bad.status, 503); assert.equal(bad.body.bucket, false);
    store.public = false;
    assert.equal(store.jwks, 1, "signing keys are read once per isolate");
  });

  await check("the worker login cannot read evidence, write the catalog or become the owner", async () => {
    for (const sql of ["SELECT count(*) FROM public.mp_manual_bg_evidence", "SELECT count(*) FROM public.mp_media_objects", "SET ROLE postgres",
      "SELECT public.mp_manual_bg_session_ok(gen_random_uuid(),gen_random_uuid())"])
      await assert.rejects(query(sql, []), /permission denied/, sql);
  });

  let ticket;
  await check("issue is refused cross-site, without aal2, for another uploader's evidence and for a stale revision", async () => {
    assert.equal((await issue(A, ev, "1", { origin: "https://evil.example", "sec-fetch-site": "cross-site" })).status, 403);
    assert.equal((await issue(token(user, session, { aal: "aal1" }), ev)).status, 403);
    assert.equal((await issue(B, ev)).status, 403);
    assert.equal((await issue(A, ev, "2")).status, 403);
    assert.equal((await call("issue", { method: "POST", headers: { ...same, "content-type": "application/json", authorization: "Bearer " + A }, body: JSON.stringify({ evidenceId: ev, evidenceRevision: "1", tenantId: tenant }) })).status, 400);
    assert.equal(count("mp_manual_bg_ticket", `evidence_id=${lit(ev)}`), 0);
    const r = await issue(A, ev);
    assert.equal(r.status, 201); ticket = r.body.ticketId; assert.match(ticket, /^[0-9a-f-]{36}$/);
  });

  await check("wrong bytes for the ticket are refused with no storage write or intent", async () => {
    const r = await upload(ticket, png(8), A);
    assert.equal(r.status, 422); assert.equal(store.puts, 0); assert.equal(count("mp_manual_bg_storage_intent", `ticket_id=${lit(ticket)}`), 0);
    assert.equal((await upload(ticket, img, B)).status, 404, "another administrator's session is denied");
    assert.equal(store.puts, 0);
  });

  await check("the exact bytes create one private, pending, unapproved candidate; the same upload replays the same receipt", async () => {
    const r = await upload(ticket, img, A);
    assert.equal(r.status, 201); assert.equal(r.body.sha256, digest); assert.equal(r.body.state, "pending-review"); assert.equal(r.body.replayed, false);
    assert.ok(store.objects.get(tenant + "/" + digest + ".png").equals(img));
    assert.equal(count("mp_manual_bg_admission", `ticket_id=${lit(ticket)}`), 1);
    const again = await upload(ticket, img, A);
    assert.equal(again.status, 200); assert.equal(again.body.replayed, true); assert.equal(again.body.candidateId, r.body.candidateId);
    assert.equal(count("mp_manual_bg_admission", `ticket_id=${lit(ticket)}`), 1);
    assert.equal((await issue(A, ev)).status, 403, "a catalogued digest cannot be ticketed again");
    assert.deepEqual([...store.auth], ["Bearer fixture-service-key-not-real-0000"]);
    assert.equal(store.other, 0);
  });

  await check("unknown routes, query strings and wrong methods are refused", async () => {
    assert.equal((await call("upload/" + ticket + "?x=1", { method: "POST", body: img, headers: { ...same, "content-type": "image/png", authorization: "Bearer " + A } })).status, 404);
    assert.equal((await call("upload/" + ticket)).status, 405);
    assert.equal((await call("health", { method: "POST" })).status, 405);
    assert.equal((await call("reconcile", { method: "POST" })).status, 404);
    assert.equal((await call("upload/not-a-ticket", { method: "POST" })).status, 404);
  });
} finally {
  await Promise.all(clients.map(c => c.end({ timeout: 1 })));
}
console.log(`staging intake edge: ${cases} cases passed`);
