// Staging-only host for the private manual artwork intake worker: a dedicated,
// single-purpose edge function (never the shared Edge bundle). Lovable Cloud
// allows no outside database connection, so the worker runs inside the staging
// project and connects as its own login (mp_manual_intake_login, a member of
// mp_manual_intake_worker only). It refuses to start unless the project is the
// AutoLabels staging project and MP_MANUAL_INTAKE_ENABLED=staging.
//
// Routes (under /marketpass-manual-intake/):
//   GET  health          readiness booleans only: signing keys, worker login, private bucket
//   POST issue           {evidenceId, evidenceRevision}: the verified aal2 administrator issues
//                        a ticket for their own evidence row (mp_manual_bg_issue)
//   POST upload/:ticket  the reviewed intake handler, unchanged
// Storage uses the project's service key because Lovable Cloud offers no other
// server credential for a private bucket; the database never sees it.
import { createManualArtworkIntakeHandler } from "./manual-artwork-intake.mjs";
import { createPrivateStorageAdapter } from "./private-storage-adapter.mjs";
import { createSupabaseSessionVerifier, createManualIntakePorts } from "./manual-intake-runtime.mjs";

export const STAGING_REF = "uakiwvigsmrlyfpsalai";
const FN = "marketpass-manual-intake";
const ROOT = "/api/marketpass/admin/manual-intake/";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REV = /^[1-9][0-9]{0,18}$/;
const PROBE_TENANT = "00000000-0000-0000-0000-000000000000";
const HEADERS = { "content-type": "application/json", "cache-control": "private, no-store, max-age=0", "x-content-type-options": "nosniff" };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: HEADERS });

export function createIntakeApp({ env, fetch: transport, query }) {
  const origin = env?.SUPABASE_URL;
  const serviceKey = env?.SUPABASE_SERVICE_ROLE_KEY;
  if (env?.MP_MANUAL_INTAKE_ENABLED !== "staging" || origin !== "https://" + STAGING_REF + ".supabase.co"
    || typeof serviceKey !== "string" || serviceKey.length < 20 || typeof transport !== "function" || typeof query !== "function")
    return async () => json(503, { error: "intake-disabled" });
  const issuer = origin + "/auth/v1";
  const makeStorage = async tenant => createPrivateStorageAdapter({ enabled: true, origin, tenant, apiKey: serviceKey, accessToken: serviceKey }, transport);

  // Signing keys are read once per isolate from the project's published JWKS
  // (public keys only); a failed read is retried on the next request.
  let loading = null;
  function runtime() {
    loading ??= (async () => {
      const res = await transport(issuer + "/.well-known/jwks.json", { method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000) });
      if (res.status !== 200) throw Error("jwks");
      const text = await res.text();
      if (text.length > 16384) throw Error("jwks");
      const keys = JSON.parse(text)?.keys;
      const verifier = createSupabaseSessionVerifier({ issuer, keys: Array.isArray(keys) ? keys.filter(k => k?.alg === "ES256" || k?.alg === "RS256") : [] });
      const ports = createManualIntakePorts({ query, verifier, makeStorage });
      const handler = createManualArtworkIntakeHandler({ enabled: true, environment: "staging", origin }, ports);
      return { verifier, handler };
    })().catch(error => { loading = null; throw error; });
    return loading;
  }

  async function health() {
    const out = { jwks: false, database: false, bucket: false };
    await Promise.all([
      runtime().then(() => { out.jwks = true; }, () => {}),
      query("SELECT current_user::text AS r", [], { signal: AbortSignal.timeout(5000) })
        .then(rows => { out.database = rows?.[0]?.r === "mp_manual_intake_login"; }, () => {}),
      makeStorage(PROBE_TENANT).then(s => s.assertPrivateBucket({ signal: AbortSignal.timeout(5000) }))
        .then(() => { out.bucket = true; }, () => {}),
    ]);
    const ready = out.jwks && out.database && out.bucket;
    return json(ready ? 200 : 503, { ready, ...out });
  }

  const sameOrigin = request => request.headers.get("origin") === origin && request.headers.get("sec-fetch-site") === "same-origin";
  const bearer = request => /^Bearer ([A-Za-z0-9._-]{20,8192})$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;

  async function issue(request) {
    if (!sameOrigin(request) || request.headers.get("content-type") !== "application/json") return json(403, { error: "refused" });
    let rt;
    try { rt = await runtime(); } catch { return json(503, { error: "intake-unconfirmed" }); }
    const claims = rt.verifier.verify(bearer(request));
    if (!claims) return json(403, { error: "refused" });
    let body;
    try {
      const text = await request.text();
      if (text.length > 512) throw Error("size");
      body = JSON.parse(text);
    } catch { return json(400, { error: "bad-request" }); }
    if (!body || typeof body !== "object" || Object.keys(body).sort().join() !== "evidenceId,evidenceRevision"
      || typeof body.evidenceId !== "string" || !UUID.test(body.evidenceId) || typeof body.evidenceRevision !== "string" || !REV.test(body.evidenceRevision))
      return json(400, { error: "bad-request" });
    try {
      const rows = await query("SELECT public.mp_manual_bg_issue($1::uuid,$2::bigint,$3::uuid,$4::uuid)::text AS r",
        [body.evidenceId, body.evidenceRevision, claims.userId, claims.sessionId], { signal: AbortSignal.timeout(5000) });
      const ticket = rows?.length === 1 ? rows[0].r : null;
      return typeof ticket === "string" && UUID.test(ticket) ? json(201, { ticketId: ticket }) : json(403, { error: "refused" });
    } catch { return json(503, { error: "intake-unconfirmed" }); }
  }

  return async function app(request) {
    try {
      const url = new URL(request.url);
      const parts = url.pathname.split("/").filter(Boolean);
      const at = parts.indexOf(FN);
      const rest = at < 0 ? null : parts.slice(at + 1);
      if (!rest || url.search || url.hash) return json(404, { error: "not-found" });
      if (rest.length === 1 && rest[0] === "health") return request.method === "GET" ? health() : json(405, { error: "method" });
      if (request.method !== "POST") return json(405, { error: "method" });
      if (rest.length === 1 && rest[0] === "issue") return issue(request);
      if (rest.length === 2 && rest[0] === "upload" && UUID.test(rest[1])) {
        let rt;
        try { rt = await runtime(); } catch { return json(503, { error: "intake-unconfirmed" }); }
        // The reviewed handler sees its canonical path on the project origin.
        return rt.handler(new Request(origin + ROOT + rest[1], { method: "POST", headers: request.headers, body: request.body, duplex: "half", signal: request.signal }));
      }
      return json(404, { error: "not-found" });
    } catch { return json(503, { error: "intake-unconfirmed" }); }
  };
}
