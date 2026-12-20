import { json, preflight } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";
import { resolveCaller } from "./context.ts";
import { morningNotificationsV2Request, morningNotificationsV2HttpResponse } from "./lib/morningNotificationsV2.ts";

const noCache = { "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", Vary: "Authorization" };

// Pull-based, authenticated in-app inbox only. The browser may acknowledge an
// eligible notification; it cannot enable delivery, publish or contact a provider.
Deno.serve(async (req) => {
  const pf = preflight(req);
  if (pf) return pf;
  if (req.method !== "POST") return json(404, { error: "not_found" }, noCache);
  try {
    const raw = await req.text();
    if (raw.length > 4096) return json(404, { error: "not_found" }, noCache);
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return json(404, { error: "not_found" }, noCache); }
    const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    const admin = adminClient();
    const result = await morningNotificationsV2Request(body, bearer, {
      getEnv: (key) => Deno.env.get(key),
      now: () => new Date(),
      authenticate: (token, scope) => resolveCaller(admin, token, scope),
      rpc: async (name, args) => {
        const { data, error } = await admin.rpc(name, args);
        return { data, error };
      },
    });
    return morningNotificationsV2HttpResponse(result, json, () => new Date());
  } catch {
    return json(503, { error: "morning_notification_unavailable" }, noCache);
  }
});
