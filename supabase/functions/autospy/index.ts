// AutoSpy staff API. One POST endpoint, one `op` per call. Every op except
// `capabilities` answers 404 not_found to a caller without live paid access,
// the same answer an unknown op gets, so the response never says whether a
// dealer subscribes. Nothing paid is read before resolveCaller grants.
// The daily collection pass and the outbox drain are the autospy-jobs
// function; both carry their own copy of the engine library rather than
// putting it in the shared upload.
import { json, preflight } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";
import { openableRooftops, resolveCaller, type CallerContext } from "./context.ts";
import { NO_CAPABILITIES } from "./lib/contracts.ts";
import { OPS } from "./ops.ts";
import { billingEvent } from "./billingEvent.ts";
import { staffProjection, staffReview } from "./staffProjection.ts";
import { isPlatformOperator, OFFER_OPS, OPERATOR_OPS, TERRITORY_OPS } from "./territoryOps.ts";
import { liveChevroletReadEnabled, liveReadOems } from "./lib/liveChevroletRelease.ts";
import { morningReportsV2Enabled, morningReportsV2Oems } from "./lib/morningReportsV2Release.ts";
import { morningNotificationsV2Enabled, morningNotificationsV2Oems } from "./lib/morningNotificationsV2Release.ts";

const NOT_FOUND = () => json(404, { error: "not_found" });

Deno.serve(async (req) => {
  const pf = preflight(req);
  if (pf) return pf;
  if (req.method !== "POST") return NOT_FOUND();

  // The scheduled jobs live in the autospy-jobs function.
  const path = new URL(req.url).pathname;
  if (path.endsWith("/staff-projection")) {
    try {
      return await staffProjection(req, adminClient());
    } catch (e) {
      console.error("[autospy] staff-projection failed", (e as Error).message);
      return json(503, { error: "unavailable" });
    }
  }

  if (path.endsWith("/staff-review")) {
    try {
      return await staffReview(req, adminClient());
    } catch (e) {
      console.error("[autospy] staff-review failed", (e as Error).message);
      return json(503, { error: "unavailable" });
    }
  }
  if (path.endsWith("/billing-event")) {
    try {
      return await billingEvent(req, adminClient());
    } catch (e) {
      console.error("[autospy] billing-event failed", (e as Error).message);
      return json(503, { error: "unavailable" });
    }
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json(400, { error: "invalid_json" });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json(400, { error: "invalid_json" });
  const op = typeof body.op === "string" ? body.op : "";
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const admin = adminClient();

  // Platform operator console: no tenant scope, never reachable by dealer staff.
  if (op.startsWith("operator_")) {
    const handler = OPERATOR_OPS[op];
    if ((!handler && op !== "operator_financial_snapshot") || !bearer) return NOT_FOUND();
    const { data: who } = await admin.auth.getUser(bearer).catch(() => ({ data: null }));
    const userId = who?.user?.id ?? null;
    if (!userId || !(await isPlatformOperator(admin, userId))) return NOT_FOUND();
    try {
      if (op === "operator_financial_snapshot") {
        const month = body.monthStart;
        if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(month) || month > new Date().toISOString().slice(0, 7) + "-01") return json(400, { error: "invalid_month" });
        const { data, error } = await admin.rpc("autospy_v2_financial_snapshot", { p_month: month });
        if (error || !data) return json(503, { error: "financial_snapshot_unavailable" });
        return json(200, { snapshot: data });
      }
      return await handler({ userId, body, admin });
    } catch (e) {
      console.error(`[autospy] ${op} failed`, (e as Error).message);
      return json(500, { error: "internal_error" });
    }
  }

  // Which rooftops the member may open, so a multi-store tenant can pick one.
  if (op === "rooftops") {
    const list = await openableRooftops(admin, bearer, body.tenantId).catch(() => null);
    return list === null ? NOT_FOUND() : json(200, { rooftops: list });
  }

  let ctx: CallerContext | null = null;
  try {
    ctx = await resolveCaller(admin, bearer, { tenantId: body.tenantId, rooftopId: body.rooftopId });
  } catch (e) {
    console.error("[autospy] resolve failed", (e as Error).message);
    ctx = null;
  }

  if (op === "capabilities") {
    const baseCaps = ctx?.caps ?? NO_CAPABILITIES;
    const liveCaps = liveChevroletReadEnabled(baseCaps, (key) => Deno.env.get(key))
      ? { ...baseCaps, liveChevroletReadEnabled: true } : baseCaps;
    const reportCaps = morningReportsV2Enabled(baseCaps, (key) => Deno.env.get(key))
      ? { ...liveCaps, morningReportsV2Enabled: true } : liveCaps;
    const inboxCaps = morningNotificationsV2Enabled(baseCaps, (key) => Deno.env.get(key))
      ? { ...reportCaps, morningNotificationsV2Enabled: true } : reportCaps;
    const env = (key: string) => Deno.env.get(key);
    const liveOems = liveReadOems(baseCaps, env), reportOems = morningReportsV2Oems(baseCaps, env),
      inboxOems = morningNotificationsV2Oems(baseCaps, env);
    const caps = { ...inboxCaps,
      ...(liveOems.length ? { liveReadOems: liveOems } : {}),
      ...(reportOems.length ? { morningReportsV2Oems: reportOems } : {}),
      ...(inboxOems.length ? { morningNotificationsV2Oems: inboxOems } : {}) };
    // The Maps browser key is public by design (it rides in the script URL and is
    // locked to our referrers in Google Cloud); serving it at runtime keeps it out
    // of the repository, and only a caller with live access receives it.
    const mapsBrowserKey = caps.available ? (Deno.env.get("AUTOSPY_MAPS_BROWSER_KEY") ?? "").trim() : "";
    return json(200, mapsBrowserKey ? { capabilities: caps, mapsBrowserKey } : { capabilities: caps });
  }

  // A plan offer is the one thing a not-yet-paying member can open, and only
  // when an operator made one for this rooftop; the handler answers 404 otherwise.
  if (OFFER_OPS[op]) {
    if (!ctx) return NOT_FOUND();
    try {
      return await OFFER_OPS[op]({ ctx, body, admin });
    } catch (e) {
      console.error(`[autospy] ${op} failed`, (e as Error).message);
      return json(500, { error: "internal_error" });
    }
  }
  if (!ctx || !ctx.caps.available) return NOT_FOUND();

  const handler = OPS[op] ?? TERRITORY_OPS[op];
  if (!handler) return NOT_FOUND();
  try {
    return await handler({ ctx, body, admin });
  } catch (e) {
    console.error(`[autospy] ${op} failed`, (e as Error).message);
    return json(500, { error: "internal_error" });
  }
});
