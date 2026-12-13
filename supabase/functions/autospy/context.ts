// Resolves who is calling and what AutoSpy they may see. Every AutoSpy read
// and write starts here; nothing paid is read before this says granted.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  capabilitiesFor,
  decideAccess,
  type AccessDecision,
  type EntitlementRecord,
} from "./lib/access.ts";
import { NO_CAPABILITIES, type StaffCapabilities } from "./lib/contracts.ts";
import { tenantRooftops, type RooftopRecord } from "./lib/rooftops.ts";

export interface CallerContext {
  userId: string;
  tenantId: string;
  rooftopId: string;
  role: string | null;
  decision: AccessDecision;
  caps: StaffCapabilities;
}

export function releaseEnvEnabled(get: (k: string) => string | undefined = (k) => Deno.env.get(k)): boolean {
  return (get("AUTOSPY_RELEASE_ENABLED") || "").trim().toLowerCase() === "true";
}

// The tenant's rooftops, or null when either source cannot be read.
export async function loadTenantRooftops(admin: SupabaseClient, tenantId: string): Promise<RooftopRecord[] | null> {
  const [stores, profile] = await Promise.all([
    admin.from("dealer_stores").select("id, display_name, legal_name, street, city, state, zip, status").eq("tenant_id", tenantId),
    admin.from("onboarding_profiles").select("stores").eq("tenant_id", tenantId).maybeSingle(),
  ]);
  if (stores.error || profile.error) return null;
  return tenantRooftops(tenantId, stores.data ?? [], profile.data?.stores);
}

interface CallerBasis {
  userId: string;
  tenantId: string;
  role: string | null;
  rooftops: RooftopRecord[] | null;
  releaseEnabled: boolean;
  entitlements: EntitlementRecord[] | null;
}

// Who is calling, which tenant they belong to, the tenant's rooftops, the
// release switch and every AutoSpy entitlement row of the tenant: the shared
// inputs of one rooftop's decision and of the list of rooftops a member may open.
async function loadCallerBasis(
  admin: SupabaseClient,
  bearer: string,
  requestedTenantId: unknown,
): Promise<CallerBasis | null> {
  if (!bearer) return null;
  const { data: who } = await admin.auth.getUser(bearer).catch(() => ({ data: null }));
  const userId = who?.user?.id ?? null;
  if (!userId) return null;

  const { data: memberships, error: memberErr } = await admin
    .from("tenant_members").select("tenant_id, role").eq("user_id", userId);
  if (memberErr) return null;
  const rows = (memberships ?? []) as { tenant_id: string; role: string | null }[];
  const wantTenant = typeof requestedTenantId === "string" ? requestedTenantId : null;
  const member = wantTenant ? rows.find((m) => m.tenant_id === wantTenant) : rows.length === 1 ? rows[0] : undefined;
  if (!member) return null;
  const tenantId = member.tenant_id;

  const [rooftops, controls, ents] = await Promise.all([
    loadTenantRooftops(admin, tenantId),
    admin.from("autospy_release_controls").select("scope, enabled").in("scope", ["global", `tenant:${tenantId}`]),
    admin.from("autospy_entitlements")
      .select("tenant_id, rooftop_id, oem, plan, status, paid_through, cancel_at_period_end, source")
      .eq("tenant_id", tenantId),
  ]);

  const controlRows = (controls.data ?? []) as { scope: string; enabled: boolean }[];
  const releaseEnabled =
    releaseEnvEnabled() &&
    !controls.error &&
    controlRows.some((c) => c.scope === "global" && c.enabled === true) &&
    !controlRows.some((c) => c.scope !== "global" && c.enabled === false);

  const entitlements: EntitlementRecord[] | null = ents.error || rooftops === null
    ? null
    : ((ents.data ?? []) as Record<string, unknown>[]).map((e) => ({
        tenantId: String(e.tenant_id),
        rooftopId: String(e.rooftop_id),
        oem: String(e.oem),
        plan: e.plan === "autospy_premium" ? "autospy_premium" : "autospy",
        status: e.status as EntitlementRecord["status"],
        paidThrough: (e.paid_through as string | null) ?? null,
        cancelAtPeriodEnd: e.cancel_at_period_end === true,
        source: e.source === "operator_pilot" ? "operator_pilot" : "billing",
      }));

  return { userId, tenantId, role: member.role, rooftops, releaseEnabled, entitlements };
}

const decideFor = (b: CallerBasis, rooftopId: string, now: Date): AccessDecision => decideAccess({
  now,
  releaseEnabled: b.releaseEnabled,
  tenantId: b.tenantId,
  rooftopId,
  tenantRooftopIds: (b.rooftops ?? []).map((r) => r.id),
  memberRole: b.role,
  entitlements: b.entitlements,
});

export interface OpenableRooftop {
  id: string;
  name: string | null;
  city: string | null;
  state: string | null;
}

// The rooftops this member may open AutoSpy for right now. A rooftop without
// live access is left out entirely, so an unsubscribed store is never named.
export async function openableRooftops(
  admin: SupabaseClient,
  bearer: string,
  requestedTenantId: unknown,
  now = new Date(),
): Promise<OpenableRooftop[] | null> {
  const basis = await loadCallerBasis(admin, bearer, requestedTenantId);
  if (!basis || basis.rooftops === null || basis.entitlements === null) return null;
  return basis.rooftops
    .filter((r) => decideFor(basis, r.id, now).kind === "granted")
    .map((r) => ({ id: r.id, name: r.name, city: r.city, state: r.state }));
}

export async function resolveCaller(
  admin: SupabaseClient,
  bearer: string,
  requested: { tenantId?: unknown; rooftopId?: unknown },
  now = new Date(),
): Promise<CallerContext | null> {
  const basis = await loadCallerBasis(admin, bearer, requested.tenantId);
  if (!basis) return null;
  const { userId, tenantId } = basis;
  const rooftopId = typeof requested.rooftopId === "string" && requested.rooftopId ? requested.rooftopId : tenantId;
  const decision = decideFor(basis, rooftopId, now);

  let setupRequired = true;
  if (decision.kind === "granted") {
    const { count, error } = await admin.from("autospy_watchlists")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenantId).eq("rooftop_id", rooftopId).eq("status", "active");
    setupRequired = error ? true : (count ?? 0) === 0;
  }

  const caps = decision.kind === "granted" ? capabilitiesFor(decision, basis.role, setupRequired) : NO_CAPABILITIES;
  return { userId, tenantId, rooftopId, role: basis.role, decision, caps };
}
