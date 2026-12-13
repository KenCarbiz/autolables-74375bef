import { json, preflight } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";
import { resolveCaller } from "./context.ts";
import { liveChevroletDashboardRequest, liveChevroletDashboardHttpResponse } from "./lib/liveChevroletDashboardRequest.ts";

const noCache = { "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", Vary: "Authorization" };

// A separate read-only package keeps every function inside the existing upload
// budget. No provider calls, grants, price writes or automatic activation.
Deno.serve(async (req) => {
  const pf = preflight(req);
  if (pf) return pf;
  if (req.method !== "POST") return json(404, { error: "not_found" }, noCache);
  try {
    const body: unknown = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return json(400, { error: "invalid_json" }, noCache);
    const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    const admin = adminClient();
    const result = await liveChevroletDashboardRequest(body as Record<string, unknown>, bearer, {
      getEnv: (key) => Deno.env.get(key),
      now: () => new Date(),
      authenticate: (token, scope) => resolveCaller(admin, token, scope),
      rpc: async (name, args) => {
        const { data, error } = await admin.rpc(name, args);
        return { data, error };
      },
    });
    return liveChevroletDashboardHttpResponse(result, json, () => new Date());
  } catch {
    return json(503, { error: "live_evidence_unavailable" }, noCache);
  }
});
