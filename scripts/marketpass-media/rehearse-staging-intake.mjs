// One synthetic rehearsal of the private manual artwork intake on AutoLabels
// STAGING. Ken runs it on his own PC with Node 22: node rehearse-staging-intake.mjs
// It signs in to staging (email, password, authenticator code, typed here only),
// issues one ticket for the evidence row Ken created in the SQL editor, then:
// a wrong file must be refused, the exact synthetic file must create one
// pending, unapproved candidate, and the same upload must replay the same receipt.
// The image is a synthetic test pattern (not artwork). Tokens are never printed.
// Usage: node rehearse-staging-intake.mjs [--png]   (--png only writes the image and its SHA-256)
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import process from "node:process";

const SUPABASE = "https://uakiwvigsmrlyfpsalai.supabase.co";
const PUBLISHABLE = "sb_publishable__jZ1SW8PPTdlJ4-oOhL_4Q_zRJI7LWg";
const FN = SUPABASE + "/functions/v1/marketpass-manual-intake/";

function chunk(type, payload) {
  const n = Buffer.alloc(4), c = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, "ascii"), payload]);
  let crc = 0xffffffff;
  for (const byte of body) { crc ^= byte; for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1; }
  n.writeUInt32BE(payload.length); c.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([n, body, c]);
}
// 1920 x 1280 opaque 8-bit RGB test pattern: horizontal bands, no metadata.
export function rehearsalPng(variant = 0) {
  const stride = 1920 * 3 + 1, raster = Buffer.alloc(stride * 1280);
  for (let y = 0; y < 1280; y++) {
    const row = y * stride;
    for (let x = 0; x < 1920; x++) { const i = row + 1 + x * 3; raster[i] = (y >> 3) & 255; raster[i + 1] = (x >> 3) & 255; raster[i + 2] = (96 + variant * 64) & 255; }
  }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(1920, 0); ih.writeUInt32BE(1280, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", deflateSync(raster, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
const sha = b => createHash("sha256").update(b).digest("hex");

const good = rehearsalPng(0), wrong = rehearsalPng(1);
if (process.argv.includes("--png")) {
  writeFileSync("rehearsal.png", good);
  console.log("rehearsal.png", good.length, "bytes, SHA-256", sha(good));
  process.exit(0);
}

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
const ask = (q, hidden = false) => new Promise(resolve => {
  if (hidden) { const write = rl._writeToOutput.bind(rl); rl._writeToOutput = s => write(s.startsWith(q) ? s : ""); }
  rl.question(q, a => { if (hidden) { rl._writeToOutput = s => rl.output.write(s); process.stdout.write("\n"); } resolve(a.trim()); });
});
async function api(path, init) {
  const res = await fetch(SUPABASE + path, { ...init, headers: { apikey: PUBLISHABLE, "content-type": "application/json", ...init.headers } });
  const text = await res.text();
  let body = null; try { body = text ? JSON.parse(text) : null; } catch {}
  return { status: res.status, body };
}
const results = [];
const record = (name, pass, detail) => { results.push({ name, pass }); console.log((pass ? "PASS  " : "FAIL  ") + name + (detail ? "  (" + detail + ")" : "")); };

try {
  console.log("Synthetic file SHA-256:", sha(good));
  const evidenceId = await ask("Evidence id from the SQL editor: ");
  const email = await ask("Staging email: ");
  const password = await ask("Staging password (hidden): ", true);
  const signIn = await api("/auth/v1/token?grant_type=password", { method: "POST", body: JSON.stringify({ email, password }) });
  if (signIn.status !== 200) throw Error("sign-in failed (" + signIn.status + ")");
  let token = signIn.body.access_token;
  const user = await api("/auth/v1/user", { method: "GET", headers: { authorization: "Bearer " + token } });
  const factor = (user.body?.factors ?? []).find(f => f.factor_type === "totp" && f.status === "verified");
  if (!factor) throw Error("this account has no verified authenticator on staging");
  const challenge = await api(`/auth/v1/factors/${factor.id}/challenge`, { method: "POST", headers: { authorization: "Bearer " + token }, body: "{}" });
  const code = await ask("6-digit authenticator code: ");
  const verified = await api(`/auth/v1/factors/${factor.id}/verify`, { method: "POST", headers: { authorization: "Bearer " + token }, body: JSON.stringify({ challenge_id: challenge.body?.id, code }) });
  if (verified.status !== 200) throw Error("authenticator code refused (" + verified.status + ")");
  token = verified.body.access_token;
  console.log("Signed in with two-factor (aal2).");

  const base = { authorization: "Bearer " + token, origin: SUPABASE, "sec-fetch-site": "same-origin", apikey: PUBLISHABLE };
  const call = async (path, init) => { const r = await fetch(FN + path, { ...init, headers: { ...base, ...init.headers } }); const t = await r.text(); let b = null; try { b = t ? JSON.parse(t) : null; } catch {} return { status: r.status, body: b }; };

  const health = await call("health", { method: "GET", headers: {} });
  record("worker is ready (signing keys, worker login, private bucket)", health.status === 200 && health.body?.ready === true, JSON.stringify(health.body));
  const issued = await call("issue", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ evidenceId, evidenceRevision: "1" }) });
  record("ticket issued for the evidence row", issued.status === 201, "status " + issued.status);
  const ticket = issued.body?.ticketId;
  if (ticket) {
    const bad = await call("upload/" + ticket, { method: "POST", headers: { "content-type": "image/png" }, body: wrong });
    record("a different file is refused before anything is stored", bad.status === 422, "status " + bad.status);
    const first = await call("upload/" + ticket, { method: "POST", headers: { "content-type": "image/png" }, body: good });
    record("the exact file creates one pending, unapproved candidate", first.status === 201 && first.body?.state === "pending-review" && first.body?.sha256 === sha(good), "status " + first.status + ", state " + first.body?.state);
    const again = await call("upload/" + ticket, { method: "POST", headers: { "content-type": "image/png" }, body: good });
    record("the same upload replays the same receipt", again.status === 200 && again.body?.replayed === true && again.body?.candidateId === first.body?.candidateId, "status " + again.status);
    const noToken = await fetch(FN + "upload/" + ticket, { method: "POST", headers: { origin: SUPABASE, "sec-fetch-site": "same-origin", "content-type": "image/png", apikey: PUBLISHABLE }, body: good });
    record("an upload without a signed-in session is refused", noToken.status === 404 || noToken.status === 401 || noToken.status === 403, "status " + noToken.status);
    if (first.body?.candidateId) console.log("Candidate id:", first.body.candidateId);
  }
} catch (error) {
  record("rehearsal stopped", false, error.message);
} finally {
  rl.close();
  const passed = results.filter(r => r.pass).length;
  console.log(`\n${passed} of ${results.length} checks passed.`);
}
