// TEST ONLY. A local server for the screenshot run: the built harness, and the real route handler over the real SQL
// functions through one psql session, as test-admin-system-integration.mjs drives them. The session verifier and the
// Supabase client are stand-ins.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createAdminCommandHandler } from "../../services/marketpass-media-storage/admin-command-routes.mjs";

const DB = process.env.ALX_DB;
if (!DB || !/^alx_[A-Za-z0-9_]+$/.test(DB)) throw new Error("set ALX_DB to a scratch database named alx_*");
const ORIGIN = "https://dealer.example.test";

const psql = spawn("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=0", "-v", "VERBOSITY=verbose", "-d", DB], { stdio: ["pipe", "pipe", "pipe"] });
let out = "", err = "", poke = () => {}, n = 0, queue = Promise.resolve();
psql.stdout.on("data", (d) => { out += d; poke(); }); psql.stderr.on("data", (d) => { err += d; poke(); });
export const run = (sql) => (queue = queue.catch(() => {}).then(() => new Promise((resolve, reject) => {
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
export const stop = () => psql.stdin.end();

const userOf = (t) => { const m = /^test\.session\.([0-9a-f]{32})$/.exec(t); return m ? m[1].replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-") : null; };
const handle = createAdminCommandHandler({ enabled: true, origin: ORIGIN }, {
  now: Date.now,
  verifySession: async (t) => (userOf(t) ? { verified: true, userId: userOf(t), expiresAt: new Date(Date.now() + 60000).toISOString() } : null),
  rpc: async (t, fn, args) => {
    const call = `SELECT to_jsonb(public.${fn}(${Object.entries(args).map(([k, v]) => `${k}=>${lit(v)}`).join(",")}))`;
    try {
      const data = await run(`SELECT set_config('request.jwt.claims','{"sub":"${userOf(t)}"}',false) \\g /dev/null\nSET ROLE authenticated;\n${call}`);
      return { data: data === "" ? null : JSON.parse(data), error: null };
    } catch (e) { return { data: null, error: { code: e.code, message: e.message } }; }
    finally { await run("RESET ROLE;SELECT set_config('request.jwt.claims','',false) \\g /dev/null\nSELECT 1"); }
  },
});

/** Calls one route as one account, without the browser. */
export const call = async (user, route, body) => {
  const response = await handle(new Request(`${ORIGIN}/api/marketpass/admin/${route}`, {
    method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "sec-fetch-site": "same-origin", authorization: `Bearer test.session.${user.replaceAll("-", "")}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
  }));
  if (response.status !== 200) throw new Error(`${route}: ${response.status} ${await response.text()}`);
  return (await response.json()).result;
};

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
export const log = [];
export const serve = (dist) => new Promise((resolve) => {
  let local = "";
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, local);
    if (url.pathname.startsWith("/api/")) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const headers = { ...req.headers };
      delete headers.host; delete headers.connection; delete headers["content-length"];
      if (headers.origin === local) headers.origin = ORIGIN;
      const response = await handle(new Request(ORIGIN + req.url, { method: req.method, headers, body: req.method === "POST" ? Buffer.concat(chunks) : undefined }));
      log.push(`${req.method} ${url.pathname} ${response.status}`);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    const file = path.join(dist, url.pathname.startsWith("/assets/") ? path.normalize(url.pathname) : "index.html");
    try { const data = await readFile(file); res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }); res.end(data); }
    catch { res.writeHead(404); res.end(); }
  });
  server.listen(0, "127.0.0.1", () => { local = `http://127.0.0.1:${server.address().port}`; resolve({ server, local }); });
});
