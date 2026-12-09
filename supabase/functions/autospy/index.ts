// AutoSpy staff API. One POST endpoint, one `op` per call. Every op except
// `capabilities` answers 404 not_found to a caller without live paid access,
// the same answer an unknown op gets, so the response never says whether a
// dealer subscribes. Nothing paid is read before resolveCaller grants.
import { json, preflight } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";
import { resolveCaller, type CallerContext } from "./context.ts";
import { NO_CAPABILITIES } from "../_shared/factorySticker/lib/autospy/contracts.ts";
import { OPS } from "./ops.ts";

const NOT_FOUND = () => json(404, { error: "not_found" });

Deno.serve(async (req) => {
  const pf = preflight(req);
  if (pf) return pf;
  if (req.method !== "POST") return NOT_FOUND();

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json(400, { error: "invalid_json" });
  }
  const op = typeof body.op === "string" ? body.op : "";
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const admin = adminClient();

  let ctx: CallerContext | null = null;
  try {
    ctx = await resolveCaller(admin, bearer, { tenantId: body.tenantId, rooftopId: body.rooftopId });
  } catch (e) {
    console.error("[autospy] resolve failed", (e as Error).message);
    ctx = null;
  }

  if (op === "capabilities") return json(200, { capabilities: ctx?.caps ?? NO_CAPABILITIES });
  if (!ctx || !ctx.caps.available) return NOT_FOUND();

  const handler = OPS[op];
  if (!handler) return NOT_FOUND();
  try {
    return await handler({ ctx, body, admin });
  } catch (e) {
    console.error(`[autospy] ${op} failed`, (e as Error).message);
    return json(500, { error: "internal_error" });
  }
});
