import { json, preflight } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";
import { resolveCaller } from "./context.ts";
import { morningReportsV2Request, morningReportsV2HttpResponse } from "./lib/morningReportsV2.ts";

const noCache = { "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", Vary: "Authorization" };

// Isolated authenticated reader. Publication is an internal collector step;
// no browser operation writes reports or starts provider/delivery work.
Deno.serve(async (req) => {
  const pf = preflight(req);
  if (pf) return pf;
  if (req.method !== "POST") return json(404, { error: "not_found" }, noCache);
  try {
    const raw = await req.text();
    if (raw.length > 4096) return json(404, { error: "not_found" }, noCache);
    const body: unknown = JSON.parse(raw);
    const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    const admin = adminClient();
    const result = await morningReportsV2Request(body, bearer, {
      getEnv: (key) => Deno.env.get(key),
      now: () => new Date(),
      authenticate: (token, scope) => resolveCaller(admin, token, scope),
      rpc: async (name, args) => {
        const { data, error } = await admin.rpc(name, args);
        return { data, error };
      },
    });
    return morningReportsV2HttpResponse(result, json, () => new Date());
  } catch {
    return json(503, { error: "morning_report_unavailable" }, noCache);
  }
});
