// POST /autospy/staff-projection: the scoped, staff-only read AutoFilm shows
// beside its own inventory. Server to server with the same shared secret as
// autofilm-feed. AutoFilm resolves its caller's rooftop from its own bearer and
// sends only the tenant and store it already maps to; this side re-decides
// access exactly as a dealer request would (release switches plus a paid
// entitlement for that store) and answers entitled:false with nothing else
// when it is not granted, so an unpaid store learns nothing. No customer,
// recipient or other-tenant data is in the payload. Contract:
// AutoFilm docs/integrations (autospy-staff/1).
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { json } from "../_shared/http.ts";
import { releaseEnvEnabled, storeIdsFromProfile } from "./context.ts";
import { decideAccess, type EntitlementRecord } from "./lib/access.ts";
import type { MorningReport, PricePosition } from "./lib/contracts.ts";
import { projectVehicle, type ProjectionVehicle } from "./lib/projection.ts";

const SCHEMA = "autospy-staff/1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APP_ORIGIN = "https://autolabels.io";

export const timingSafeEqual = (a: string, b: string): boolean => {
  if (!a || a.length !== b.length) return false;
  let m = 0;
  for (let i = 0; i < a.length; i++) m |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return m === 0;
};

export async function staffProjection(req: Request, admin: SupabaseClient, now = new Date()): Promise<Response> {
  const secret = (Deno.env.get("AUTOLABELS_LOOKUP_SECRET") ?? "").trim();
  if (!secret) return json(503, { error: "projection_not_enabled" });
  const key = req.headers.get("x-lookup-secret") ?? req.headers.get("x-autofilm-key") ?? "";
  if (!timingSafeEqual(key, secret)) return json(401, { error: "unauthorized" });

  let body: Record<string, unknown>;
  try { body = (await req.json()) as Record<string, unknown>; } catch { return json(400, { error: "invalid_json" }); }
  const tenantId = typeof body.tenant_id === "string" ? body.tenant_id : "";
  const storeId = typeof body.store_id === "string" ? body.store_id.trim() : "";
  if (!UUID.test(tenantId) || !storeId || storeId.length > 200) return json(400, { error: "tenant_id and store_id required" });

  const [profile, controls, ents] = await Promise.all([
    admin.from("onboarding_profiles").select("stores").eq("tenant_id", tenantId).maybeSingle(),
    admin.from("autospy_release_controls").select("scope, enabled").in("scope", ["global", `tenant:${tenantId}`]),
    admin.from("autospy_entitlements").select("tenant_id, rooftop_id, oem, plan, status, paid_through, cancel_at_period_end, source").eq("tenant_id", tenantId).eq("rooftop_id", storeId),
  ]);
  if (profile.error || controls.error || ents.error) return json(503, { error: "unavailable" });
  const storeIds = storeIdsFromProfile(tenantId, profile.data?.stores);
  if (!profile.data || !storeIds.includes(storeId)) return json(404, { error: "store_not_found" });

  const rows = (controls.data ?? []) as { scope: string; enabled: boolean }[];
  const releaseEnabled = releaseEnvEnabled() && rows.some((c) => c.scope === "global" && c.enabled) && !rows.some((c) => c.scope !== "global" && c.enabled === false);
  const entitlements: EntitlementRecord[] = ((ents.data ?? []) as Record<string, unknown>[]).map((e) => ({
    tenantId: String(e.tenant_id), rooftopId: String(e.rooftop_id), oem: String(e.oem),
    plan: e.plan === "autospy_premium" ? "autospy_premium" : "autospy",
    status: e.status as EntitlementRecord["status"], paidThrough: (e.paid_through as string | null) ?? null,
    cancelAtPeriodEnd: e.cancel_at_period_end === true, source: e.source === "operator_pilot" ? "operator_pilot" : "billing",
  }));
  const decision = decideAccess({ now, releaseEnabled, tenantId, rooftopId: storeId, tenantRooftopIds: storeIds, memberRole: "autofilm_staff_projection", entitlements });
  if (decision.kind !== "granted") return json(200, { schemaVersion: SCHEMA, entitled: false });
  const oem = decision.oems[0] ?? null;

  const { data: wl } = await admin.from("autospy_watchlists").select("id, oem").eq("tenant_id", tenantId).eq("rooftop_id", storeId).eq("oem", oem).maybeSingle();
  const { data: members } = wl ? await admin.from("autospy_watchlist_members").select("dealer_id, state, autospy_directory(name)").eq("watchlist_id", wl.id).neq("state", "removed") : { data: [] };
  const active = (members ?? []).filter((m) => m.state !== "paused");
  const names: Record<string, string> = Object.fromEntries((members ?? []).map((m) => [String(m.dealer_id), String((m.autospy_directory as { name?: string } | null)?.name ?? "Selected dealer")]));

  const [{ data: positions }, { data: report }] = await Promise.all([
    admin.from("autospy_positions").select("position, calculated_at").eq("tenant_id", tenantId).eq("rooftop_id", storeId).eq("oem", oem).limit(2000),
    admin.from("autospy_reports").select("id, report, generated_at").eq("tenant_id", tenantId).eq("rooftop_id", storeId).order("generated_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const rep = (report?.report ?? null) as (MorningReport & { events: MorningReport["events"] }) | null;

  const dropByListing = new Map<string, ProjectionVehicle["latestDrop"]>();
  for (const e of rep?.events ?? []) {
    if (e.classification !== "price_decrease") continue;
    for (const id of e.affectedOwnListingIds) {
      const cur = dropByListing.get(id);
      if (!cur || e.observedWindow.to > cur.observedAt) {
        dropByListing.set(id, { competitorName: names[e.competitorRooftopId] ?? null, previousCents: e.oldCents, currentCents: e.newCents, observedAt: e.observedWindow.to });
      }
    }
  }
  const vehicles = (positions ?? []).map((r) => {
    const p = r.position as PricePosition;
    return projectVehicle(p, names, dropByListing.get(p.subject.listingInstanceId) ?? null);
  });
  const calc = (positions ?? []).map((r) => String(r.calculated_at)).sort().pop() ?? null;

  return json(200, {
    schemaVersion: SCHEMA,
    entitled: true,
    oem,
    selectedCompetitorCount: active.length,
    freshCompetitorCount: rep ? rep.freshDealerIds.filter((d) => active.some((m) => String(m.dealer_id) === d)).length : 0,
    calculatedAt: calc,
    briefing: rep && report ? {
      reportId: rep.id, localDate: rep.localDate, coverage: rep.coverage,
      priceDropCount: rep.events.filter((e) => e.classification === "price_decrease").length,
      affectedVehicleCount: rep.distinctAffectedOwnListingIds.length, generatedAt: report.generated_at,
    } : null,
    reportUrl: rep ? `${APP_ORIGIN}/autospy/reports/${encodeURIComponent(rep.id)}` : null,
    manageUrl: `${APP_ORIGIN}/autospy/competitors/manage`,
    vehicles,
  });
}
