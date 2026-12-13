// Premium territory, subscription and plan-offer ops, plus the platform
// operator console. Three gates, checked in index.ts before any of these run:
//   TERRITORY_OPS  paid access (same as OPS); each handler checks its permission.
//   OFFER_OPS      a tenant member with a subscription role AND an unexpired
//                  operator offer row for this rooftop; otherwise 404, so an
//                  unpaid dealer without an offer still sees nothing.
//   OPERATOR_OPS   platform operator (user_roles.role = 'admin') only.
// Nothing here takes a payment, grants an entitlement or invents a term: a plan
// choice is a request, and amounts are operator-entered text shown verbatim.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { json } from "../_shared/http.ts";
import { loadTenantRooftops, type CallerContext } from "./context.ts";
import { canonicalOem } from "./lib/directory.ts";

interface Args { ctx: CallerContext; body: Record<string, unknown>; admin: SupabaseClient }
interface OperatorArgs { userId: string; body: Record<string, unknown>; admin: SupabaseClient }
type Handler = (a: Args) => Promise<Response>;
type OperatorHandler = (a: OperatorArgs) => Promise<Response>;

const ok = (body: Record<string, unknown>) => json(200, { schemaVersion: "autospy/1", ...body });
const notFound = () => json(404, { error: "not_found" });
const forbidden = () => json(403, { error: "forbidden" });
const bad = (error: string) => json(400, { error });
const str = (v: unknown, max = 200): string | null => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZIP = /^\d{5}$/;

const SUBSCRIPTION_ROLES = new Set(["owner", "general_manager", "admin", "biller"]);

// Ken's list prices, USD cents per rooftop per month (Dec 10). Stripe holds the
// charged amount; AutoCurb refuses a subscription whose price differs.
export const LIST_PRICES = { standalone: 99_500, addon: 59_900, exclusive: 219_500 } as const;
const APP_ORIGIN = () => (Deno.env.get("AUTOSPY_APP_ORIGIN") ?? "https://autolabels.io").replace(/\/+$/, "");

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
export const billingConfigured = () =>
  !!(Deno.env.get("AUTOCURB_AUTOSPY_BILLING_URL") ?? "").trim() && (Deno.env.get("AUTOSPY_BILLING_SECRET") ?? "").trim().length >= 32;

/** A signed call to AutoCurb's autospy-billing function; AutoCurb alone talks to Stripe. */
async function autocurbBilling(route: "checkout" | "portal", payload: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
  const base = (Deno.env.get("AUTOCURB_AUTOSPY_BILLING_URL") ?? "").trim().replace(/\/+$/, "");
  const secret = (Deno.env.get("AUTOSPY_BILLING_SECRET") ?? "").trim();
  if (!base || secret.length < 32) return { status: 503, body: { error: "billing_not_configured" } };
  const raw = JSON.stringify(payload);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  try {
    const res = await fetch(`${base}/${route}`, { method: "POST", headers: { "content-type": "application/json", "x-autospy-signature": `sha256=${sig}` }, body: raw, signal: AbortSignal.timeout(10_000) });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, body };
  } catch {
    return { status: 502, body: { error: "billing_unavailable" } };
  }
}

// Only Stripe-hosted pages come back to the browser.
const stripeUrl = (u: unknown): string | null => {
  try {
    const url = new URL(String(u));
    return url.protocol === "https:" && /(^|\.)stripe\.com$/.test(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
};

async function rooftopZip(admin: SupabaseClient, ctx: CallerContext): Promise<string | null> {
  const rooftops = (await loadTenantRooftops(admin, ctx.tenantId)) ?? [];
  const r = rooftops.find((x) => x.id === ctx.rooftopId) ?? (rooftops.length === 1 && rooftops[0].source === "profile" ? rooftops[0] : null);
  return r?.zip && ZIP.test(r.zip) ? r.zip : null;
}

async function staffAudit(admin: SupabaseClient, ctx: CallerContext, action: string, subject: string | null, after: unknown) {
  await admin.from("autospy_audit").insert({
    tenant_id: ctx.tenantId, rooftop_id: ctx.rooftopId, actor_id: ctx.userId, actor_kind: "staff", action, subject, before: null, after,
  });
}

type Status = "preview" | "review_requested" | "hold" | "active" | "expired" | "conflict" | "unavailable";

// ── Dealer: territory (Premium, owner/GM) ───────────────────────────────

const territoryGet: Handler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canManageTerritory) return forbidden();
  const want = canonicalOem(str(body.oem) ?? "");
  const oem = want && ctx.caps.oems.includes(want) ? want : ctx.caps.oems[0];
  if (!oem) return notFound();
  await admin.rpc("autospy_territory_sweep");
  const zip = await rooftopZip(admin, ctx);
  const { data: terrs, error } = await admin.from("autospy_territories")
    .select("id, oem, name, boundary_version, quote_note, term_note").eq("oem", oem).eq("status", "published").order("name");
  if (error) return ok({ oem, state: "unavailable_source", territories: [] });
  const ids = (terrs ?? []).map((t) => String(t.id));
  const [{ data: zips }, { data: allocs }] = await Promise.all([
    ids.length ? admin.from("autospy_territory_zips").select("territory_id, zip").in("territory_id", ids) : Promise.resolve({ data: [] }),
    ids.length
      ? admin.from("autospy_territory_allocations").select("id, territory_id, status, hold_expires_at, effective_at, expires_at, rooftop_ids, updated_at")
          .eq("tenant_id", ctx.tenantId).in("territory_id", ids).order("updated_at", { ascending: false })
      : Promise.resolve({ data: [] }),
  ]);
  const zipsBy = new Map<string, string[]>();
  for (const z of zips ?? []) zipsBy.set(String(z.territory_id), [...(zipsBy.get(String(z.territory_id)) ?? []), String(z.zip)]);
  const out = [];
  for (const t of terrs ?? []) {
    const id = String(t.id);
    const mine = (allocs ?? []).find((a) => String(a.territory_id) === id) as Record<string, unknown> | undefined;
    const { data: avail } = await admin.rpc("autospy_territory_availability", { p_territory: id, p_tenant: ctx.tenantId });
    let status: Status = avail === "available" ? "preview" : "unavailable";
    if (mine && ["review_requested", "hold", "active", "expired"].includes(String(mine.status))) status = mine.status as Status;
    if (mine?.status === "expired" && avail === "available") status = "preview";
    const list = (zipsBy.get(id) ?? []).sort();
    out.push({
      territoryId: id, oem: t.oem, name: t.name, boundaryVersion: String(t.boundary_version), status,
      effectiveAt: status === "active" ? mine?.effective_at ?? null : null,
      expiresAt: status === "active" ? mine?.expires_at ?? null : null,
      holdExpiresAt: status === "hold" ? mine?.hold_expires_at ?? null : null,
      coveredRooftopIds: mine && status !== "preview" ? (mine.rooftop_ids as string[]) : [],
      zips: list, containsHome: zip ? list.includes(zip) : null,
      quoteNote: (t.quote_note as string | null) ?? null, termNote: (t.term_note as string | null) ?? null,
    });
  }
  const standardBlocked = zip ? (await admin.rpc("autospy_zip_blocked", { p_oem: oem, p_zip: zip, p_tenant: ctx.tenantId })).data === true : null;
  return ok({ oem, homeZip: zip, standardBlocked, territories: out });
};

const territoryRequestReview: Handler = async ({ ctx, body, admin }) => {
  if (!ctx.caps.canManageTerritory) return forbidden();
  const id = str(body.territoryId);
  if (!id || !UUID.test(id)) return bad("territory_required");
  const { data: t } = await admin.from("autospy_territories").select("id, oem, status").eq("id", id).maybeSingle();
  if (!t || t.status !== "published" || !ctx.caps.oems.includes(String(t.oem))) return notFound();
  const { data: open } = await admin.from("autospy_territory_allocations").select("id, status")
    .eq("tenant_id", ctx.tenantId).eq("territory_id", id).in("status", ["review_requested", "hold", "active"]).maybeSingle();
  if (open) return ok({ allocationId: open.id, status: open.status, duplicate: true });
  const { data: avail } = await admin.rpc("autospy_territory_availability", { p_territory: id, p_tenant: ctx.tenantId });
  if (avail !== "available") return json(409, { error: "territory_unavailable" });
  const { data, error } = await admin.from("autospy_territory_allocations").insert({
    territory_id: id, oem: t.oem, tenant_id: ctx.tenantId, rooftop_ids: [ctx.rooftopId], status: "review_requested", requested_by: ctx.userId,
  }).select("id").single();
  if (error) return json(409, { error: "request_conflict" });
  await staffAudit(admin, ctx, "territory_review_requested", String(data.id), { territoryId: id });
  return ok({ allocationId: data.id, status: "review_requested", duplicate: false });
};

// ── Dealer: subscription (subscription admins) ──────────────────────────

const subscriptionGet: Handler = async ({ ctx, admin }) => {
  if (!ctx.caps.canManageSubscription) return forbidden();
  const [{ data: ents }, { data: log }] = await Promise.all([
    admin.from("autospy_entitlements").select("oem, plan, status, paid_through, cancel_at_period_end, source, updated_at")
      .eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).order("oem"),
    admin.from("autospy_audit").select("action, actor_kind, created_at, after")
      .eq("tenant_id", ctx.tenantId).in("action", ["billing_event_applied", "billing_event_ignored", "territory_review_requested", "territory_hold", "territory_accept", "territory_release", "activation_requested"])
      .order("created_at", { ascending: false }).limit(25),
  ]);
  return ok({
    rooftopId: ctx.rooftopId,
    entitlements: (ents ?? []).map((e) => ({
      oem: e.oem, plan: e.plan, status: e.status, paidThrough: e.paid_through, cancelAtPeriodEnd: e.cancel_at_period_end, source: e.source, updatedAt: e.updated_at,
    })),
    history: (log ?? []).map((l) => ({ action: l.action, actorKind: l.actor_kind, at: l.created_at })),
  });
};

// Stores manage payment method, invoices and cancellation in Stripe's portal.
// Reachable without live access on purpose: a past-due store must be able to
// fix its card. Subscription roles only; AutoCurb answers 404 with no account.
const billingPortal: Handler = async ({ ctx }) => {
  if (!ctx.role || !SUBSCRIPTION_ROLES.has(ctx.role.trim().toLowerCase())) return notFound();
  const r = await autocurbBilling("portal", { tenantId: ctx.tenantId, returnUrl: `${APP_ORIGIN()}/autospy/subscription` });
  const url = stripeUrl(r.body.portalUrl);
  if (r.status !== 200 || !url) return json(r.status === 404 ? 404 : 503, { error: String(r.body.error ?? "billing_unavailable") });
  return ok({ portalUrl: url });
};

export const TERRITORY_OPS: Record<string, Handler> = {
  territory_get: territoryGet,
  territory_request_review: territoryRequestReview,
  subscription_get: subscriptionGet,
};

// ── Dealer: plan offer (before purchase) ────────────────────────────────

async function liveOffer(admin: SupabaseClient, ctx: CallerContext) {
  if (!ctx.role || !SUBSCRIPTION_ROLES.has(ctx.role.trim().toLowerCase())) return null;
  const { data } = await admin.from("autospy_offers").select("id, oem, standard_note, premium_note, premium_offered, expires_at")
    .eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).gt("expires_at", new Date().toISOString());
  return (data ?? []) as Record<string, unknown>[];
}

const offerGet: Handler = async ({ ctx, admin }) => {
  const offers = await liveOffer(admin, ctx);
  if (!offers || offers.length === 0) return notFound();
  const zip = await rooftopZip(admin, ctx);
  const { data: reqs } = await admin.from("autospy_activation_requests").select("oem, plan, status, created_at")
    .eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).in("status", ["requested", "in_review"]);
  const out = [];
  for (const o of offers) {
    const blocked = zip ? (await admin.rpc("autospy_zip_blocked", { p_oem: o.oem, p_zip: zip, p_tenant: ctx.tenantId })).data === true : null;
    out.push({
      oem: o.oem, standardNote: o.standard_note ?? null, premiumNote: o.premium_note ?? null, premiumOffered: o.premium_offered === true,
      expiresAt: o.expires_at, standardEligibility: blocked == null ? "review_required" : blocked ? "review_required" : "eligible",
      openRequest: (reqs ?? []).find((r) => r.oem === o.oem) ?? null,
    });
  }
  return ok({ rooftopId: ctx.rooftopId, offers: out, checkout: { available: billingConfigured(), exclusive: false }, listPrices: LIST_PRICES });
};

// Pay by card for this rooftop. One subscription covers every brand AutoLabels
// offered this rooftop. Exclusive is proposed only: no checkout until Ken
// finalizes it. AutoCurb re-checks everything (add-on needs the rooftop's own
// active AutoFilm, no second subscription) and access starts only when the
// signed billing event reports a paid invoice.
const checkoutStart: Handler = async ({ ctx, body, admin }) => {
  const offers = await liveOffer(admin, ctx);
  if (!offers || offers.length === 0) return notFound();
  const offer = body.offer === "standalone" || body.offer === "addon" ? body.offer : body.offer === "exclusive" ? "exclusive" : null;
  if (!offer) return bad("offer_invalid");
  if (offer === "exclusive") return json(403, { error: "exclusive_not_offered" });
  if (!billingConfigured()) return json(503, { error: "billing_not_configured" });
  const oems = [...new Set(offers.map((o) => canonicalOem(String(o.oem))).filter(Boolean))];
  const { data: who } = await admin.auth.admin.getUserById(ctx.userId).catch(() => ({ data: null }));
  const requestId = crypto.randomUUID().replace(/-/g, "");
  const r = await autocurbBilling("checkout", {
    requestId, tenantId: ctx.tenantId, rooftopId: ctx.rooftopId, oems, offer,
    customerEmail: who?.user?.email ?? null,
    successUrl: `${APP_ORIGIN()}/autospy/subscription?checkout=returned`,
    cancelUrl: `${APP_ORIGIN()}/autospy/plans?checkout=canceled`,
  });
  const url = stripeUrl(r.body.checkoutUrl);
  await staffAudit(admin, ctx, "checkout_started", requestId, { offer, oems, status: r.status, error: r.body.error ?? null });
  if (r.status === 200 && url) return ok({ checkoutUrl: url });
  const known = ["autofilm_required", "already_subscribed", "exclusive_not_offered", "price_not_configured", "billing_not_configured"];
  const err = String(r.body.error ?? "");
  return json(r.status >= 400 && r.status < 500 ? r.status : 503, { error: known.includes(err) ? err : "billing_unavailable" });
};

const activationRequest: Handler = async ({ ctx, body, admin }) => {
  const offers = await liveOffer(admin, ctx);
  const oem = canonicalOem(str(body.oem) ?? "");
  const offer = (offers ?? []).find((o) => o.oem === oem);
  if (!offer) return notFound();
  const plan = body.plan === "autospy_premium" ? "autospy_premium" : body.plan === "autospy" ? "autospy" : null;
  if (!plan || (plan === "autospy_premium" && offer.premium_offered !== true)) return bad("plan_invalid");
  const { data: open } = await admin.from("autospy_activation_requests").select("id, plan, status")
    .eq("tenant_id", ctx.tenantId).eq("rooftop_id", ctx.rooftopId).eq("oem", oem).in("status", ["requested", "in_review"]).maybeSingle();
  if (open) return ok({ requestId: open.id, plan: open.plan, status: open.status, duplicate: true });
  const { data, error } = await admin.from("autospy_activation_requests").insert({
    tenant_id: ctx.tenantId, rooftop_id: ctx.rooftopId, oem, plan, requested_by: ctx.userId,
  }).select("id").single();
  if (error) return json(409, { error: "request_conflict" });
  await staffAudit(admin, ctx, "activation_requested", String(data.id), { oem, plan });
  return ok({ requestId: data.id, plan, status: "requested", duplicate: false });
};

// The subscription-required screen an unpaid store sees on a direct link.
// Answers only which approved artwork to draw and which action the caller's
// role allows; it reads no competitor, billing or customer data. A store that
// is entitled is told so and the client routes normally.
const VARIANTS = ["spy-gear", "cover-blown", "rooftop", "mission-control"];
const accessScreen: Handler = async ({ ctx, body, admin }) => {
  if (ctx.caps.available) return ok({ entitled: true });
  const visitId = str(body.visitId, 40);
  if (!visitId || !UUID.test(visitId)) return bad("visit_required");
  const { data, error } = await admin.rpc("autospy_access_allocate", { p_visit: visitId, p_user: ctx.userId, p_scope: `${ctx.tenantId}:${ctx.rooftopId}` });
  if (error) console.error("[autospy] access allocate failed", error.message);
  const variantId = !error && VARIANTS.includes(String(data)) ? String(data) : "spy-gear";
  const offers = await liveOffer(admin, ctx);
  const billingRole = !!ctx.role && SUBSCRIPTION_ROLES.has(ctx.role.trim().toLowerCase());
  return ok({ entitled: false, variantId, action: offers && offers.length ? "view_plans" : billingRole ? "contact_sales" : "ask_admin" });
};

export const OFFER_OPS: Record<string, Handler> = {
  offer_get: offerGet,
  activation_request: activationRequest,
  checkout_start: checkoutStart,
  billing_portal: billingPortal,
  access_screen: accessScreen,
};

// ── Platform operator console ───────────────────────────────────────────

export async function isPlatformOperator(admin: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await admin.from("user_roles").select("role").eq("user_id", userId).eq("role", "admin").maybeSingle();
  return !error && !!data;
}

const RPC_ERRORS = new Set([
  "not_found", "wrong_state", "territory_conflict", "existing_subscriber_conflict", "territory_not_published", "hold_hours_invalid",
  "hold_expired", "premium_entitlement_missing", "claims_incomplete", "contract_ref_required", "term_invalid",
]);
const rpcResult = (result: unknown, error: { message: string } | null) => {
  if (error) return json(500, { error: "internal_error" });
  const r = String(result);
  return r === "ok" ? ok({ result: "ok" }) : json(RPC_ERRORS.has(r) ? 409 : 500, { error: r });
};

const opTerritoriesList: OperatorHandler = async ({ admin }) => {
  await admin.rpc("autospy_territory_sweep");
  const [{ data: t }, { data: z }, { data: a }] = await Promise.all([
    admin.from("autospy_territories").select("*").order("oem").order("name"),
    admin.from("autospy_territory_zips").select("territory_id, zip"),
    admin.from("autospy_territory_allocations").select("id, territory_id, oem, tenant_id, rooftop_ids, status, hold_expires_at, effective_at, expires_at, contract_ref, updated_at, tenants(name)")
      .order("updated_at", { ascending: false }).limit(200),
  ]);
  const zipsBy = new Map<string, string[]>();
  for (const r of z ?? []) zipsBy.set(String(r.territory_id), [...(zipsBy.get(String(r.territory_id)) ?? []), String(r.zip)]);
  return ok({ territories: (t ?? []).map((r) => ({ ...r, zips: (zipsBy.get(String(r.id)) ?? []).sort() })), allocations: a ?? [] });
};

const opTerritorySave: OperatorHandler = async ({ userId, body, admin }) => {
  const oem = canonicalOem(str(body.oem) ?? "");
  const name = str(body.name, 120);
  const zips = Array.isArray(body.zips) ? [...new Set(body.zips.map((z) => String(z).trim()))] : [];
  if (!oem || !name) return bad("name_required");
  if (zips.length === 0 || zips.length > 400 || !zips.every((z) => ZIP.test(z))) return bad("zips_invalid");
  const { data: prior } = await admin.from("autospy_territories").select("boundary_version").eq("oem", oem).eq("name", name)
    .order("boundary_version", { ascending: false }).limit(1).maybeSingle();
  const { data, error } = await admin.from("autospy_territories").insert({
    oem, name, boundary_version: (Number(prior?.boundary_version) || 0) + 1, status: "draft",
    quote_note: str(body.quoteNote, 200), term_note: str(body.termNote, 200), created_by: userId,
  }).select("id, boundary_version").single();
  if (error) return json(409, { error: "save_conflict" });
  const { error: zErr } = await admin.from("autospy_territory_zips").insert(zips.map((zip) => ({ territory_id: data.id, zip })));
  if (zErr) {
    await admin.from("autospy_territories").delete().eq("id", data.id);
    return json(500, { error: "internal_error" });
  }
  await admin.from("autospy_audit").insert({ actor_id: userId, actor_kind: "operator", action: "territory_drafted", subject: String(data.id), after: { oem, name, version: data.boundary_version, zips: zips.length } });
  return ok({ territoryId: data.id, boundaryVersion: data.boundary_version });
};

const opTerritoryStatus: OperatorHandler = async ({ userId, body, admin }) => {
  const id = str(body.territoryId);
  const to = body.status === "published" ? "published" : body.status === "retired" ? "retired" : null;
  if (!id || !UUID.test(id) || !to) return bad("invalid");
  const { data: t } = await admin.from("autospy_territories").select("status").eq("id", id).maybeSingle();
  if (!t) return notFound();
  if (!((t.status === "draft" && to === "published") || (t.status === "published" && to === "retired"))) return json(409, { error: "wrong_state" });
  if (to === "retired") {
    const { count } = await admin.from("autospy_territory_allocations").select("id", { count: "exact", head: true }).eq("territory_id", id).in("status", ["hold", "active"]);
    if ((count ?? 0) > 0) return json(409, { error: "territory_in_use" });
  }
  await admin.from("autospy_territories").update({ status: to }).eq("id", id).eq("status", t.status);
  await admin.from("autospy_audit").insert({ actor_id: userId, actor_kind: "operator", action: `territory_${to}`, subject: id, before: { status: t.status }, after: { status: to } });
  return ok({ result: "ok" });
};

const opHold: OperatorHandler = async ({ userId, body, admin }) => {
  const id = str(body.allocationId);
  if (!id || !UUID.test(id)) return bad("allocation_required");
  const { data, error } = await admin.rpc("autospy_territory_hold", { p_allocation: id, p_hold_hours: Number(body.holdHours), p_actor: userId });
  return rpcResult(data, error);
};

const opAccept: OperatorHandler = async ({ userId, body, admin }) => {
  const id = str(body.allocationId);
  if (!id || !UUID.test(id)) return bad("allocation_required");
  const { data, error } = await admin.rpc("autospy_territory_accept", {
    p_allocation: id, p_contract_ref: str(body.contractRef, 80), p_effective: str(body.effectiveAt, 40), p_expires: str(body.expiresAt, 40), p_actor: userId,
  });
  return rpcResult(data, error);
};

const opRelease: OperatorHandler = async ({ userId, body, admin }) => {
  const id = str(body.allocationId);
  if (!id || !UUID.test(id)) return bad("allocation_required");
  const { data, error } = await admin.rpc("autospy_territory_release", { p_allocation: id, p_actor: userId });
  return rpcResult(data, error);
};

const opOffersList: OperatorHandler = async ({ admin }) => {
  const [{ data: offers }, { data: reqs }] = await Promise.all([
    admin.from("autospy_offers").select("*, tenants(name)").order("created_at", { ascending: false }).limit(200),
    admin.from("autospy_activation_requests").select("*, tenants(name)").order("created_at", { ascending: false }).limit(200),
  ]);
  return ok({ offers: offers ?? [], requests: reqs ?? [] });
};

const opOfferSave: OperatorHandler = async ({ userId, body, admin }) => {
  const tenantId = str(body.tenantId);
  const rooftopId = str(body.rooftopId, 120);
  const oem = canonicalOem(str(body.oem) ?? "");
  const days = Number(body.validDays);
  if (!tenantId || !UUID.test(tenantId) || !rooftopId || !oem) return bad("scope_required");
  if (!Number.isInteger(days) || days < 1 || days > 90) return bad("valid_days_invalid");
  const row = {
    tenant_id: tenantId, rooftop_id: rooftopId, oem, standard_note: str(body.standardNote, 200), premium_note: str(body.premiumNote, 200),
    premium_offered: body.premiumOffered === true, expires_at: new Date(Date.now() + days * 86_400_000).toISOString(), created_by: userId,
  };
  const { error } = await admin.from("autospy_offers").upsert(row, { onConflict: "tenant_id,rooftop_id,oem" });
  if (error) return json(500, { error: "internal_error" });
  await admin.from("autospy_audit").insert({ tenant_id: tenantId, rooftop_id: rooftopId, actor_id: userId, actor_kind: "operator", action: "offer_saved", subject: oem, after: { premiumOffered: row.premium_offered, days } });
  return ok({ result: "ok" });
};

const opRequestStatus: OperatorHandler = async ({ userId, body, admin }) => {
  const id = str(body.requestId);
  const to = body.status === "in_review" ? "in_review" : body.status === "closed" ? "closed" : null;
  if (!id || !UUID.test(id) || !to) return bad("invalid");
  const { data, error } = await admin.from("autospy_activation_requests").update({ status: to }).eq("id", id).neq("status", "closed").select("tenant_id").maybeSingle();
  if (error) return json(500, { error: "internal_error" });
  if (!data) return notFound();
  await admin.from("autospy_audit").insert({ tenant_id: data.tenant_id, actor_id: userId, actor_kind: "operator", action: "activation_request_status", subject: id, after: { status: to } });
  return ok({ result: "ok" });
};

const opAppearanceGet: OperatorHandler = async ({ admin }) => {
  const { data, error } = await admin.from("autospy_access_appearance").select("version, mode, selected_variant_id, enabled_variant_ids, updated_at, updated_by").eq("id", 1).maybeSingle();
  if (error) return json(500, { error: "internal_error" });
  return ok({ config: data ?? { version: 0, mode: "default", selected_variant_id: "cover-blown", enabled_variant_ids: VARIANTS, updated_at: null, updated_by: null } });
};

const opAppearanceSave: OperatorHandler = async ({ userId, body, admin }) => {
  const mode = ["default", "round_robin", "selected"].includes(String(body.mode)) ? String(body.mode) : null;
  const selected = VARIANTS.includes(String(body.selectedVariantId)) ? String(body.selectedVariantId) : null;
  const enabled = Array.isArray(body.enabledVariantIds) ? body.enabledVariantIds.map(String) : null;
  const version = Number(body.version);
  if (!mode || !selected || !enabled || !Number.isInteger(version)) return bad("config_invalid");
  const { data, error } = await admin.rpc("autospy_appearance_save", { p_expected_version: version, p_mode: mode, p_selected: selected, p_enabled: enabled, p_actor: userId });
  if (error) return json(500, { error: "internal_error" });
  const r = String(data);
  if (r === "ok") return ok({ result: "ok" });
  return json(r === "version_conflict" ? 409 : 400, { error: r });
};

// Competitor capacity. The operator is the authenticated platform admin; the
// actor is never taken from the body. Each write names the version it read.
const TIER_CODE = /^[a-z][a-z0-9_]{1,47}$/;
const opCompetitorCapacityGet: OperatorHandler = async ({ body, admin }) => {
  const tenantId = str(body.tenantId), rooftopId = str(body.rooftopId, 200), oem = canonicalOem(str(body.oem) ?? "");
  if (!tenantId || !UUID.test(tenantId) || !rooftopId || !oem) return bad("scope_required");
  // The tier and rooftop tables are owner-only; the audited capacity function
  // is the one service read. Its rooftopVersion is the version a save names.
  const { data, error } = await admin.rpc("autospy_v2_competitor_capacity", { p_tenant: tenantId, p_rooftop: rooftopId, p_oem: oem });
  if (error) return json(503, { error: "capacity_unavailable" });
  return ok({ capacity: data ?? null });
};
const opCompetitorCapacitySave: OperatorHandler = async ({ userId, body, admin }) => {
  const tenantId = str(body.tenantId), rooftopId = str(body.rooftopId, 200), tier = str(body.tier, 48), reason = str(body.reason, 1000);
  const override = body.overrideAllowance === null || body.overrideAllowance === undefined ? null : Number(body.overrideAllowance);
  const expected = Number(body.expectedVersion);
  if (!tenantId || !UUID.test(tenantId) || !rooftopId || !tier || !TIER_CODE.test(tier)) return bad("scope_required");
  if (!reason) return bad("reason_required");
  if (override !== null && (!Number.isInteger(override) || override < 1 || override > 1000)) return bad("override_invalid");
  if (!Number.isInteger(expected) || expected < 0) return bad("expected_version_required");
  const { data, error } = await admin.rpc("autospy_set_rooftop_competitor_capacity", {
    p_tenant: tenantId, p_rooftop: rooftopId, p_tier: tier, p_override: override, p_expected_version: expected, p_actor: userId, p_reason: reason,
  });
  if (error) {
    const code = String(error.message ?? "");
    const known = ["competitor_capacity_version_conflict", "rooftop_entitlement_missing", "competitor_tier_unavailable", "invalid_rooftop_capacity"];
    return json(code === "competitor_capacity_version_conflict" ? 409 : known.includes(code) ? 400 : 500, { error: known.includes(code) ? code : "save_failed" });
  }
  return ok({ version: data });
};

// Complimentary pilot and emergency stop. The SQL functions hold every rule
// (seven-day cap, active store of the tenant, no billing row replaced, global
// release only turned off here) and write the audit; these handlers validate
// shape and map the named refusals.
const PILOT_ERRORS: Record<string, number> = {
  pilot_scope_required: 400, pilot_days_invalid: 400, reason_required: 400, pilot_store_not_active: 400,
  billing_entitlement_exists: 409, pilot_already_active: 409, pilot_not_found: 404,
  stop_scope_invalid: 400, global_release_is_owner_only: 403,
};
const pilotFailure = (error: { message?: string }) => {
  const code = String(error.message ?? "");
  return code in PILOT_ERRORS ? json(PILOT_ERRORS[code], { error: code }) : json(500, { error: "save_failed" });
};
const OEM_CODE = /^[A-Za-z][A-Za-z0-9 -]{1,39}$/;

const opPilotStart: OperatorHandler = async ({ userId, body, admin }) => {
  const tenantId = str(body.tenantId), rooftopId = str(body.rooftopId), oem = str(body.oem, 40), reason = str(body.reason, 500);
  const days = Number(body.days);
  if (!tenantId || !UUID.test(tenantId) || !rooftopId || !UUID.test(rooftopId) || !oem || !OEM_CODE.test(oem)) return bad("pilot_scope_required");
  if (!Number.isInteger(days) || days < 1 || days > 7) return bad("pilot_days_invalid");
  if (!reason || reason.length < 3) return bad("reason_required");
  const { data, error } = await admin.rpc("autospy_operator_pilot_start", {
    p_actor: userId, p_tenant: tenantId, p_rooftop: rooftopId, p_oem: oem, p_days: days, p_reason: reason,
  });
  if (error) return pilotFailure(error);
  return ok({ pilot: data });
};

const opPilotEnd: OperatorHandler = async ({ userId, body, admin }) => {
  const tenantId = str(body.tenantId), rooftopId = str(body.rooftopId), oem = str(body.oem, 40), reason = str(body.reason, 500);
  if (!tenantId || !UUID.test(tenantId) || !rooftopId || !oem || !OEM_CODE.test(oem)) return bad("pilot_scope_required");
  if (!reason || reason.length < 3) return bad("reason_required");
  const { data, error } = await admin.rpc("autospy_operator_pilot_end", {
    p_actor: userId, p_tenant: tenantId, p_rooftop: rooftopId, p_oem: oem, p_reason: reason,
  });
  if (error) return pilotFailure(error);
  return ok({ result: data });
};

const opReleaseStop: OperatorHandler = async ({ userId, body, admin }) => {
  const scope = str(body.scope, 60), reason = str(body.reason, 500);
  if (!scope || !(scope === "global" || /^tenant:[0-9a-f-]{36}$/.test(scope)) || typeof body.enabled !== "boolean") return bad("stop_scope_invalid");
  if (scope === "global" && body.enabled) return json(403, { error: "global_release_is_owner_only" });
  if (!reason || reason.length < 3) return bad("reason_required");
  const { data, error } = await admin.rpc("autospy_operator_release_stop", {
    p_actor: userId, p_scope: scope, p_enabled: body.enabled, p_reason: reason,
  });
  if (error) return pilotFailure(error);
  return ok({ result: data });
};

export const OPERATOR_OPS: Record<string, OperatorHandler> = {
  operator_appearance_get: opAppearanceGet,
  operator_appearance_save: opAppearanceSave,
  operator_territories_list: opTerritoriesList,
  operator_territory_save: opTerritorySave,
  operator_territory_status: opTerritoryStatus,
  operator_hold: opHold,
  operator_accept: opAccept,
  operator_release: opRelease,
  operator_offers_list: opOffersList,
  operator_offer_save: opOfferSave,
  operator_request_status: opRequestStatus,
  operator_competitor_capacity_get: opCompetitorCapacityGet,
  operator_competitor_capacity_save: opCompetitorCapacitySave,
  operator_pilot_start: opPilotStart,
  operator_pilot_end: opPilotEnd,
  operator_release_stop: opReleaseStop,
};
