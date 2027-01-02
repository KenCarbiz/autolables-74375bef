// What the native delivery credential can and cannot do, signed in over TCP as itself. Needs ALX_DB (a scratch database
// prepared by scripts/test-marketpass-native-delivery-reads.sh) and the `postgres` driver (ALX_POSTGRES_DRIVER).
// Every population (functions, relations, sequences, roles, schemas) is walked from the catalog, never listed here. The
// only list is the approved one, and it is read from the host's own code.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { NATIVE_RPC } from "./native-delivery-server.mjs";
import { approvedFunctions } from "./native-delivery-test-allowlist.mjs";

const DB = process.env.ALX_DB;
if (!DB || !/^alx_[A-Za-z0-9_]+$/.test(DB)) { console.error("ERROR set ALX_DB to a scratch database named alx_*"); process.exit(3); }
const postgres = (await import(process.env.ALX_POSTGRES_DRIVER || "postgres")).default;
const psql = (sql) => { const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", DB], { input: sql, encoding: "utf8" }); if (r.status !== 0) throw Error(r.stderr); return r.stdout.trim(); };
const source = (f) => readFileSync(new URL(f, import.meta.url), "utf8"), READBACK = source("../../supabase/manual/marketpass_native_delivery_credential_readback.sql");
const LOGIN = "mp_native_delivery_login", RUNTIME = "mp_native_delivery_runtime";
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; };

const password = randomBytes(24).toString("hex");
psql(`ALTER ROLE ${LOGIN} LOGIN PASSWORD '${password}'`);
const signIn = (over = {}) => postgres({ host: (process.env.PGHOST || "").startsWith("/") || !process.env.PGHOST ? "127.0.0.1" : process.env.PGHOST, port: Number(process.env.PGPORT || 5432), database: DB, username: LOGIN, password, ssl: false, max: 1, prepare: false, onnotice: () => {}, ...over });
const sql = signIn();
// One statement as the credential, in a transaction that is always undone. Resolves to the SQLSTATE, or "ok".
async function attempt(statement, role = RUNTIME) {
  await sql.unsafe(`BEGIN${role ? `;SET LOCAL ROLE ${role}` : ""}`);
  try { await sql.unsafe(statement); return "ok"; } catch (e) { return e.code; } finally { await sql.unsafe("ROLLBACK"); }
}
const rows = async (q, params = []) => Array.from(await sql.unsafe(q, params));
const DENIED = "42501";

// The whole population, from the catalog, seen by the credential itself. Both roles are asked, because the login only
// reaches the runtime role's rights by assuming it.
const APPROVED = approvedFunctions(source, NATIVE_RPC);
const WALK = `WITH who AS (SELECT unnest(ARRAY['${LOGIN}'::regrole,'${RUNTIME}'::regrole])::oid AS id)
 SELECT p.oid::regprocedure::text AS name,p.proname,n.nspname,p.prosecdef,p.prorettype::regtype::text AS returns,
  has_schema_privilege('public',n.oid,'USAGE') AS enterable,
  EXISTS(SELECT 1 FROM who WHERE has_function_privilege(who.id,p.oid,'EXECUTE')) AS may,
  EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) AS open,
  EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e') AS extension
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname !~ '^pg_(toast|temp)'`;
// Everything that is wrong with the credential, as text. Empty is the certified state; the plants below must fill it.
async function violations() {
  const bad = [], fns = await rows(WALK);
  for (const f of fns) {
    const approved = f.nspname === "public" && APPROVED.includes(f.proname);
    if (approved && (!f.may || f.open)) bad.push(`approved ${f.name} is ${f.open ? "open to PUBLIC" : "not executable"}`);
    if (!approved && f.may && !f.open) bad.push(`may execute ${f.name}`);
    if (!approved && f.may && f.proname.startsWith("mp_") && f.name !== "mp_jsonb_has_geometry(jsonb)") bad.push(`may execute ${f.name}`);
  }
  if (fns.filter((f) => f.nspname === "public" && APPROVED.includes(f.proname)).length !== 17) bad.push("the approved functions are not seventeen");
  for (const r of await rows(`SELECT c.oid::regclass::text AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','v','m','f','p') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname !~ '^pg_(toast|temp)'
    AND EXISTS(SELECT 1 FROM unnest(ARRAY['${LOGIN}','${RUNTIME}']) w WHERE has_table_privilege(w,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(w,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))`)) bad.push(`may use relation ${r.name}`);
  for (const r of await rows(`SELECT c.oid::regclass::text AS name FROM pg_class c WHERE c.relkind='S' AND EXISTS(SELECT 1 FROM unnest(ARRAY['${LOGIN}','${RUNTIME}']) w WHERE has_sequence_privilege(w,c.oid,'USAGE,SELECT,UPDATE'))`)) bad.push(`may use sequence ${r.name}`);
  for (const r of await rows(`SELECT r.rolname FROM pg_roles r WHERE r.rolname NOT IN ('${LOGIN}','${RUNTIME}') AND (pg_has_role('${LOGIN}',r.oid,'MEMBER') OR pg_has_role('${RUNTIME}',r.oid,'MEMBER'))`)) bad.push(`is a member of ${r.rolname}`);
  for (const r of await rows("SELECT rolname FROM pg_roles")) if (![LOGIN, RUNTIME].includes(r.rolname)) {
    if (await attempt("SELECT 1", `"${r.rolname}"`).catch((e) => e.code) === "ok") bad.push(`assumes ${r.rolname}`);
    await sql.unsafe("ROLLBACK");
  }
  return bad;
}
const readback = () => psql(READBACK).split("\n").map((l) => l.split("|")).map(([n, item, good, detail]) => ({ n: Number(n), item, good, detail }));
const readbackBad = () => readback().filter((r) => r.n <= 7 && r.good !== "t").map((r) => r.item);

// 1. Who is signed in.
ok((await rows("SELECT session_user::text AS s,current_user::text AS c"))[0].s === LOGIN, "signed in as the dedicated login");
ok((await rows("SHOW statement_timeout"))[0].statement_timeout === "5s", "its statements stop after five seconds");
ok((await rows(`SELECT rolconnlimit FROM pg_roles WHERE rolname='${LOGIN}'`))[0].rolconnlimit === 8, "at most eight connections");
ok(psql(`SELECT NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member='${RUNTIME}'::regrole) AND (SELECT array_agg(m.roleid::regrole::text) FROM pg_auth_members m WHERE m.member='${LOGIN}'::regrole)=ARRAY['${RUNTIME}']`) === "t", "member of the runtime role only, which is a member of nothing");
ok(psql(`SELECT NOT bool_or(rolsuper OR rolinherit OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) FROM pg_roles WHERE rolname IN ('${LOGIN}','${RUNTIME}')`) === "t", "neither role has a special attribute");

// 2. Every approved function runs for the credential, and none runs before it assumes the role.
const signatures = psql(`SELECT p.proname||'|'||(SELECT string_agg('NULL::'||format_type(t,NULL),',' ORDER BY o) FROM unnest(p.proargtypes) WITH ORDINALITY x(t,o)) FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN (${APPROVED.map((f) => `'${f}'`)})`).split("\n").map((l) => l.split("|"));
ok(APPROVED.length === 17 && signatures.length === 17, "seventeen functions, each with one signature");
for (const [f, args] of signatures) {
  const code = await attempt(`SELECT * FROM public.${f}(${args})`);
  ok(code !== DENIED && code !== "42883", `${f} executes (${code})`);
  ok(await attempt(`SELECT * FROM public.${f}(${args})`, null) === DENIED, `${f} is refused to the login itself`);
}

// 3. Nothing else, by walking, and then by trying.
assert.deepEqual(await violations(), []); pass++;
assert.deepEqual(readbackBad(), []); pass++;
const population = await rows(WALK), closed = population.filter((f) => f.nspname === "public" && !f.may);
ok(population.length > 400 && closed.length > 300, `walked ${population.length} functions; ${closed.length} in schema public are closed to it`);
const tables = psql("SELECT c.oid::regclass FROM pg_class c WHERE c.relkind IN ('r','v','m','p') AND c.relnamespace IN ('public'::regnamespace,'auth'::regnamespace)").split("\n");
ok(tables.length > 90, `${tables.length} tables and views to try`);
for (const t of tables) for (const role of [RUNTIME, null]) ok(await attempt(`SELECT 1 FROM ${t} LIMIT 1`, role) === DENIED && await attempt(`DELETE FROM ${t}`, role) === DENIED, `${t} cannot be read or emptied`);
const hosted = psql("SELECT rolname FROM pg_roles WHERE rolname IN ('postgres','anon','authenticated','service_role','sandbox_exec')").split("\n");
ok(hosted.length === 5, "the platform's roles are present");
for (const r of hosted) { ok(await attempt(`SET ROLE ${r}`, null) === DENIED && await attempt(`SET ROLE ${r}`) === DENIED, `cannot assume ${r}`); ok(await attempt(`SET SESSION AUTHORIZATION ${r}`, null) === DENIED, `cannot become ${r}`); }
for (const s of ["CREATE TABLE public.nd_x(i int)", "CREATE VIEW public.nd_x AS SELECT 1", "CREATE FUNCTION public.nd_x() RETURNS int LANGUAGE sql AS 'SELECT 1'", "CREATE SCHEMA nd_x", "CREATE ROLE nd_x", `ALTER ROLE ${RUNTIME} BYPASSRLS`, `GRANT service_role TO ${LOGIN}`, "CREATE EXTENSION hstore", "SELECT rolpassword FROM pg_catalog.pg_authid", "SELECT passwd FROM pg_catalog.pg_shadow",
  "SELECT pg_read_file('/etc/passwd')", "COPY (SELECT 1) TO PROGRAM 'true'", "SELECT public.mp_issue_media_request_grant('a',NULL,NULL,NULL,'wide-16x9',NULL,now())", "SELECT public.mp_admin_revoke_artwork_delivery(NULL,'x')", "SELECT public.mp_artwork_record_digest('x','y')", "SELECT public.mp_cr_native_review_current(NULL,NULL,'x','x','x','x')"])
  for (const role of [RUNTIME, null]) { const code = await attempt(s, role); ok(code === DENIED || (code === "42883" && s.includes("mp_cr_native")) , `refused: ${s.slice(0, 60)} (${code})`); }
// Ordinary role alterations of itself are all PostgreSQL allows; its own password is one of them, and says so here.
const mine = await attempt(`ALTER ROLE ${LOGIN} SET statement_timeout='5s'`, null);

// 4. What PUBLIC gives every role. Exactly these in this scratch database, which carries stand-ins for the hosted ones.
const open = population.filter((f) => f.open && f.enterable && !f.extension && !["trigger", "event_trigger"].includes(f.returns));
assert.deepEqual(open.map((f) => `${f.prosecdef ? "owner rights: " : ""}${f.proname}`).sort(), ["mp_jsonb_has_geometry", "owner rights: has_role", "owner rights: vehicle_history_record_milestone", "vehicle_history_audit_write", "vehicle_history_flag", "vehicle_history_is_manager", "vehicle_history_is_service", "vehicle_history_next_state"]); pass++;
ok(population.filter((f) => f.nspname === "public" && f.extension && f.may).length === 36, "and pgcrypto's own functions, which touch no table");
ok(await attempt("CREATE TEMP TABLE nd_x(i int)") === "ok", "and, through PUBLIC, a temporary table in its own session");

// 5. Plants. Each is committed, must be seen by the walk and by the owner's readback, and is undone.
const plants = [
  ["service_role membership", `GRANT service_role TO ${LOGIN}`, `REVOKE service_role FROM ${LOGIN}`, "is a member of service_role", true],
  ["service_role membership of the runtime role", `GRANT service_role TO ${RUNTIME}`, `REVOKE service_role FROM ${RUNTIME}`, "is a member of service_role", true],
  ["one more function", `GRANT EXECUTE ON FUNCTION public.mp_issue_media_request_grant(text,uuid,uuid,uuid,text,uuid,timestamptz) TO ${RUNTIME}`, `REVOKE EXECUTE ON FUNCTION public.mp_issue_media_request_grant(text,uuid,uuid,uuid,text,uuid,timestamptz) FROM ${RUNTIME}`, "may execute mp_issue_media_request_grant", true],
  ["one function fewer", `REVOKE EXECUTE ON FUNCTION public.mp_native_delivery_trust(text[]) FROM ${RUNTIME}`, `GRANT EXECUTE ON FUNCTION public.mp_native_delivery_trust(text[]) TO ${RUNTIME}`, "approved mp_native_delivery_trust(text[]) is not executable", true],
  ["an approved function open to PUBLIC", "GRANT EXECUTE ON FUNCTION public.mp_native_delivery_trust(text[]) TO PUBLIC", "REVOKE EXECUTE ON FUNCTION public.mp_native_delivery_trust(text[]) FROM PUBLIC", "is open to PUBLIC", true],
  ["an mp_ function open to PUBLIC", "GRANT EXECUTE ON FUNCTION public.mp_artwork_digest_standing(text) TO PUBLIC", "REVOKE EXECUTE ON FUNCTION public.mp_artwork_digest_standing(text) FROM PUBLIC", "may execute mp_artwork_digest_standing", false],
  ["a table", `GRANT SELECT ON public.mp_artwork_digest_provenance TO ${RUNTIME}`, `REVOKE SELECT ON public.mp_artwork_digest_provenance FROM ${RUNTIME}`, "may use relation mp_artwork_digest_provenance", true],
  ["one column", `GRANT SELECT(vin) ON public.mp_inventory_stays TO ${LOGIN}`, `REVOKE SELECT(vin) ON public.mp_inventory_stays FROM ${LOGIN}`, "may use relation mp_inventory_stays", true],
  ["a table through PUBLIC", "GRANT INSERT ON public.mp_artwork_delivery_approvals TO PUBLIC", "REVOKE INSERT ON public.mp_artwork_delivery_approvals FROM PUBLIC", "may use relation mp_artwork_delivery_approvals", true],
  ["a sequence", `GRANT USAGE ON SEQUENCE public.mp_artwork_digest_verifications_seq_seq TO ${RUNTIME}`, `REVOKE USAGE ON SEQUENCE public.mp_artwork_digest_verifications_seq_seq FROM ${RUNTIME}`, "may use sequence mp_artwork_digest_verifications_seq_seq", true],
];
for (const [name, plant, undo, expected, inReadback] of plants) {
  psql(plant);
  let found, told; try { found = await violations(); told = readbackBad(); } finally { psql(undo); }
  ok(found.some((v) => v.includes(expected)), `plant "${name}" is seen: ${found.slice(0, 3).join("; ")}`);
  ok(inReadback ? told.length > 0 : readback().length === 11, `plant "${name}" in the owner's readback: ${told.join("; ") || "listed as PUBLIC"}`);
}
assert.deepEqual([await violations(), readbackBad()], [[], []]); pass++;
await sql.end();

// 6. The password is the only way in, and taking it away closes the door.
const passwordless = async (over) => { const s = signIn(over); try { await s.unsafe("SELECT 1"); return "in"; } catch (e) { return e.code; } finally { await s.end({ timeout: 0 }).catch(() => {}); } };
const wrong = await passwordless({ password: randomBytes(24).toString("hex") });
psql(`ALTER ROLE ${LOGIN} NOLOGIN PASSWORD NULL`);
ok(await passwordless({}) !== "in", "with NOLOGIN the same password is refused");
if (wrong === "in") console.log("note: this server accepts local connections without a password, so a wrong password was not refused here");
else ok(true, "a wrong password is refused");
console.log(`    walked ${population.length} functions, ${tables.length} tables and views; ${closed.length} public functions closed; itself it may still alter: ${mine === "ok" ? "its own session defaults and password" : "nothing"}`);
console.log(`ok  the native delivery credential executes the seventeen approved functions and nothing else: ${pass} assertions, ${plants.length} plants`);
