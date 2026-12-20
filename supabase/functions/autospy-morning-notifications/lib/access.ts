// GENERATED — do not edit.
// Mirror of src/lib/autospy/access.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import { AUTOSPY_SCHEMA, NO_CAPABILITIES, type AutospyPlan, type StaffCapabilities } from "./contracts.ts";
export type EntitlementStatus = "active" | "pending_payment" | "past_due" | "canceled" | "expired" | "revoked";
export interface EntitlementRecord {
    tenantId: string;
    rooftopId: string;
    oem: string;
    plan: AutospyPlan;
    status: EntitlementStatus;
    paidThrough: string | null;
    cancelAtPeriodEnd: boolean;
    source: "billing" | "operator_pilot";
}
export type AccessRefusal = "release_off" | "lookup_failed" | "not_member" | "rooftop_not_in_tenant" | "no_entitlement" | "pending_payment" | "past_due" | "expired" | "revoked" | "no_paid_period";
export type AccessDecision = {
    kind: "granted";
    plan: AutospyPlan;
    oems: string[];
    paidThrough: string;
} | {
    kind: "absent";
    reason: AccessRefusal;
};
export interface AccessInput {
    now: Date;
    releaseEnabled: boolean;
    tenantId: string;
    rooftopId: string;
    tenantRooftopIds: string[];
    memberRole: string | null | undefined;
    memberLookupFailed?: boolean;
    entitlements: EntitlementRecord[] | null;
}
const isPaidThrough = (paidThrough: string | null, now: Date): boolean => {
    if (!paidThrough)
        return false;
    const t = Date.parse(paidThrough);
    return Number.isFinite(t) && t > now.getTime();
};
export function isEntitlementLive(e: EntitlementRecord, now: Date): AccessRefusal | null {
    if (e.status === "revoked")
        return "revoked";
    if (e.status === "pending_payment")
        return "pending_payment";
    if (e.status === "past_due")
        return "past_due";
    if (e.status === "expired")
        return "expired";
    if (!isPaidThrough(e.paidThrough, now))
        return e.paidThrough ? "expired" : "no_paid_period";
    if (e.status === "canceled" && !e.cancelAtPeriodEnd)
        return "expired";
    return null;
}
const PLAN_ORDER: Record<AutospyPlan, number> = { autospy: 1, autospy_premium: 2 };
export function decideAccess(input: AccessInput): AccessDecision {
    if (!input.releaseEnabled)
        return { kind: "absent", reason: "release_off" };
    if (input.entitlements === null || input.memberLookupFailed)
        return { kind: "absent", reason: "lookup_failed" };
    if (!input.memberRole)
        return { kind: "absent", reason: "not_member" };
    if (!input.rooftopId || !input.tenantRooftopIds.includes(input.rooftopId))
        return { kind: "absent", reason: "rooftop_not_in_tenant" };
    const scoped = input.entitlements.filter((e) => e.tenantId === input.tenantId && e.rooftopId === input.rooftopId);
    if (scoped.length === 0)
        return { kind: "absent", reason: "no_entitlement" };
    const live = scoped.filter((e) => isEntitlementLive(e, input.now) === null);
    if (live.length === 0) {
        const reasons = scoped.map((e) => isEntitlementLive(e, input.now) as AccessRefusal);
        const order: AccessRefusal[] = ["revoked", "past_due", "pending_payment", "expired", "no_paid_period"];
        return { kind: "absent", reason: order.find((r) => reasons.includes(r)) ?? "no_entitlement" };
    }
    const plan = live.reduce<AutospyPlan>((best, e) => (PLAN_ORDER[e.plan] > PLAN_ORDER[best] ? e.plan : best), "autospy");
    const oems = Array.from(new Set(live.map((e) => e.oem))).sort();
    const paidThrough = live.map((e) => e.paidThrough as string).sort()[0];
    return { kind: "granted", plan, oems, paidThrough };
}
const VIEW = new Set(["owner", "general_manager", "gsm", "admin", "manager", "sales_manager", "salesperson", "inventory_manager"]);
const REPORTS = new Set(["owner", "general_manager", "gsm", "admin", "manager", "sales_manager", "inventory_manager"]);
const MANAGE = new Set(["owner", "general_manager", "gsm", "admin", "manager", "sales_manager"]);
const SUBSCRIPTION = new Set(["owner", "general_manager", "admin", "biller"]);
const TERRITORY = new Set(["owner", "general_manager"]);
export const AUTOSPY_ROLE_SETS: Readonly<Record<"view" | "reports" | "manage" | "subscription" | "territory", readonly string[]>> = {
    view: [...VIEW],
    reports: [...REPORTS],
    manage: [...MANAGE],
    subscription: [...SUBSCRIPTION],
    territory: [...TERRITORY],
};
export function capabilitiesFor(decision: AccessDecision, role: string | null | undefined, setupRequired: boolean): StaffCapabilities {
    if (decision.kind !== "granted" || !role)
        return NO_CAPABILITIES;
    const r = role.trim().toLowerCase();
    const canViewComparisons = VIEW.has(r);
    const canViewReports = REPORTS.has(r);
    const canManageCompetitors = MANAGE.has(r);
    const anything = canViewComparisons || canViewReports || canManageCompetitors || SUBSCRIPTION.has(r);
    if (!anything)
        return NO_CAPABILITIES;
    return {
        schemaVersion: AUTOSPY_SCHEMA,
        available: true,
        setupRequired,
        plan: decision.plan,
        oems: decision.oems,
        canViewComparisons,
        canViewReports,
        canManageCompetitors,
        canManageRecipients: MANAGE.has(r),
        canRequestReview: canViewComparisons,
        canManageSubscription: SUBSCRIPTION.has(r),
        canManageTerritory: decision.plan === "autospy_premium" && TERRITORY.has(r),
    };
}
export function isAutospyNewCondition(condition: string | null | undefined): boolean {
    const v = (condition ?? "").toString().trim().toLowerCase();
    return v === "new";
}
export interface OwnListingFacts {
    condition: string | null | undefined;
    archived?: boolean | null;
    status?: string | null;
}
const CLOSED_STATUSES = new Set(["sold", "archived", "removed", "deleted", "retired", "delivered"]);
export function isAutospyEligibleListing(l: OwnListingFacts): boolean {
    if (l.archived)
        return false;
    if (l.status && CLOSED_STATUSES.has(l.status.toLowerCase()))
        return false;
    return isAutospyNewCondition(l.condition);
}
