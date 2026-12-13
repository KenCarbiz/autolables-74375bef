// GENERATED — do not edit.
// Mirror of supabase/functions/autospy/context.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { capabilitiesFor, decideAccess, type AccessDecision, type EntitlementRecord, } from "./lib/access.ts";
import { NO_CAPABILITIES, type StaffCapabilities } from "./lib/contracts.ts";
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
export const storeIdsFromProfile = (tenantId: string, stores: unknown): string[] => {
    const ids = new Set<string>();
    if (Array.isArray(stores)) {
        stores.forEach((raw, i) => {
            const r = (raw ?? {}) as Record<string, unknown>;
            ids.add(String(r.id || r.slug || `store-${i}`));
        });
    }
    if (ids.size === 0)
        ids.add(tenantId);
    return Array.from(ids);
};
export async function resolveCaller(admin: SupabaseClient, bearer: string, requested: {
    tenantId?: unknown;
    rooftopId?: unknown;
}, now = new Date()): Promise<CallerContext | null> {
    if (!bearer)
        return null;
    const { data: who } = await admin.auth.getUser(bearer).catch(() => ({ data: null }));
    const userId = who?.user?.id ?? null;
    if (!userId)
        return null;
    const { data: memberships, error: memberErr } = await admin
        .from("tenant_members").select("tenant_id, role").eq("user_id", userId);
    if (memberErr)
        return null;
    const rows = (memberships ?? []) as {
        tenant_id: string;
        role: string | null;
    }[];
    const wantTenant = typeof requested.tenantId === "string" ? requested.tenantId : null;
    const member = wantTenant ? rows.find((m) => m.tenant_id === wantTenant) : rows.length === 1 ? rows[0] : undefined;
    if (!member)
        return null;
    const tenantId = member.tenant_id;
    const rooftopId = typeof requested.rooftopId === "string" && requested.rooftopId ? requested.rooftopId : tenantId;
    const [profile, controls, ents] = await Promise.all([
        admin.from("onboarding_profiles").select("stores").eq("tenant_id", tenantId).maybeSingle(),
        admin.from("autospy_release_controls").select("scope, enabled").in("scope", ["global", `tenant:${tenantId}`]),
        admin.from("autospy_entitlements")
            .select("tenant_id, rooftop_id, oem, plan, status, paid_through, cancel_at_period_end, source")
            .eq("tenant_id", tenantId).eq("rooftop_id", rooftopId),
    ]);
    const controlRows = (controls.data ?? []) as {
        scope: string;
        enabled: boolean;
    }[];
    const releaseEnabled = releaseEnvEnabled() &&
        !controls.error &&
        controlRows.some((c) => c.scope === "global" && c.enabled === true) &&
        !controlRows.some((c) => c.scope !== "global" && c.enabled === false);
    const entitlements: EntitlementRecord[] | null = ents.error || profile.error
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
    const decision = decideAccess({
        now,
        releaseEnabled,
        tenantId,
        rooftopId,
        tenantRooftopIds: storeIdsFromProfile(tenantId, profile.data?.stores),
        memberRole: member.role,
        entitlements,
    });
    let setupRequired = true;
    if (decision.kind === "granted") {
        const { count, error } = await admin.from("autospy_watchlists")
            .select("id", { count: "exact", head: true })
            .eq("tenant_id", tenantId).eq("rooftop_id", rooftopId).eq("status", "active");
        setupRequired = error ? true : (count ?? 0) === 0;
    }
    const caps = decision.kind === "granted" ? capabilitiesFor(decision, member.role, setupRequired) : NO_CAPABILITIES;
    return { userId, tenantId, rooftopId, role: member.role, decision, caps };
}
