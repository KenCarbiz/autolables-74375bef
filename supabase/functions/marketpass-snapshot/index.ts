// marketpass-snapshot: the prepared MarketPASS snapshot service.
//
//   GET  ?rooftop=<AutoFilm rooftop uuid>&vin=<VIN>   signed (x-mp-timestamp, x-mp-signature)
//        200 { ok, scope, revision, sha, expiresAt, snapshot }  or  404 { ok:false, reason }
//   POST (service-role bearer)                         one worker pass; scheduled by Lovable's cron tool
//
// Both halves are OFF unless their switch is exactly "on":
//   MARKETPASS_SNAPSHOT_SERVE, MARKETPASS_SNAPSHOT_PRODUCE
// and the database holds a second, independent pause for each
// (mp_snapshot_controls, seeded paused). The read never queues work, never
// calls a provider and never generates an image: a miss is a 404 and the
// caller keeps its current governed route. The tenant and store are derived
// from the rooftop mapping in the database, never from the request.
// Not deployed: Lovable owns deploys, and each one needs the owner's approval.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { validateSharedSnapshot } from "./contract.ts";
import { type GovernedPage, type ProducerDeps, runSnapshotTick } from "./produce.ts";
import { parseSnapshotRequest, sameString, usableSecret, verifySnapshotRequest } from "./signing.ts";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const on = (name: string) => Deno.env.get(name) === "on";

async function sha256Hex(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

serve(async (req) => {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(500, { error: "supabase_not_configured" });

  if (req.method === "GET") {
    if (!on("MARKETPASS_SNAPSHOT_SERVE")) return json(503, { error: "disabled" });
    const secret = Deno.env.get("MARKETPASS_SNAPSHOT_HMAC_SECRET");
    if (!usableSecret(secret)) return json(503, { error: "not_configured" });
    const url = new URL(req.url);
    const target = parseSnapshotRequest(url.searchParams.get("rooftop"), url.searchParams.get("vin"));
    if (!target) return json(400, { error: "bad_request" });
    const sig = await verifySnapshotRequest(secret, target, req.headers.get("x-mp-timestamp"), req.headers.get("x-mp-signature"), Date.now());
    if (!sig.ok) return json(401, { error: "unauthorized" });
    const admin = createClient(supabaseUrl, serviceKey);
    const { data, error } = await admin.rpc("mp_read_rooftop_snapshot", { p_rooftop: target.rooftopId, p_vin: target.vin });
    if (error) { console.error("[marketpass-snapshot] read", error.message); return json(502, { ok: false, reason: "read_failed" }); }
    if (!Array.isArray(data) || data.length !== 1) return json(404, { ok: false, reason: "not_ready" });
    const row = data[0];
    const scope = { tenantId: row.tenant_id, storeId: row.store_id, instanceId: row.instance_id, vin: target.vin };
    const checked = validateSharedSnapshot(row.body, scope);
    if (!checked.ok) return json(404, { ok: false, reason: `contract_${checked.reason}` });
    return json(200, { ok: true, scope, revision: row.revision, sha: row.sha, expiresAt: row.expires_at, snapshot: checked.snapshot });
  }

  if (req.method === "POST") {
    if (!on("MARKETPASS_SNAPSHOT_PRODUCE")) return json(503, { error: "disabled" });
    const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!sameString(bearer, serviceKey)) return json(401, { error: "unauthorized" });
    const lookup = Deno.env.get("AUTOLABELS_LOOKUP_SECRET") ?? "";
    if (!lookup) return json(503, { error: "not_configured" });
    const admin = createClient(supabaseUrl, serviceKey);
    const deps: ProducerDeps = {
      rpc: (fn, args) => admin.rpc(fn, args),
      sha256Hex,
      now: () => Date.now(),
      fetchPage: async (tenantId, vin): Promise<GovernedPage> => {
        const u = `${supabaseUrl}/functions/v1/marketpass-assessment?view=page&tenant_id=${encodeURIComponent(tenantId)}&vin=${encodeURIComponent(vin)}`;
        const res = await fetch(u, { headers: { "x-lookup-secret": lookup, Authorization: `Bearer ${serviceKey}` }, signal: AbortSignal.timeout(8000) });
        if (res.status === 404) return { kind: "none" };
        if (!res.ok) return { kind: "failed", detail: `http_${res.status}` };
        const b = await res.json().catch(() => null);
        if (!b || typeof b.page !== "object" || b.page === null || typeof b.revision !== "string" || !b.revision) return { kind: "failed", detail: "shape" };
        return { kind: "page", page: b.page, assessment: b.marketpass ?? null, revision: b.revision };
      },
    };
    const result = await runSnapshotTick(deps, { limit: 10, budgetMs: 40_000 });
    console.log("[marketpass-snapshot] tick", JSON.stringify(result));
    return json(200, { ok: true, ...result });
  }
  return json(405, { error: "method_not_allowed" });
});
