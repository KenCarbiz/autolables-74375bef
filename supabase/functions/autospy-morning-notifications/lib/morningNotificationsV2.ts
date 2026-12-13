// GENERATED — do not edit.
// Mirror of src/lib/autospy/morningNotificationsV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { AutospyScope, StaffCapabilities } from "./contracts.ts";
export interface MorningNotificationItemV2 {
    reportId: string;
    itemVersion: string;
    reportDate: string;
    timezone: string;
    publishedAt: string;
    dueAt: string;
    expiresAt: string;
    seenAt: string | null;
}
export interface MorningNotificationsV2 {
    schema: "autospy-morning-notifications/2";
    scope: AutospyScope;
    asOf: string;
    validUntil: string;
    items: MorningNotificationItemV2[];
    unseenCount: number;
}
export interface MorningNotificationSeenV2 {
    schema: "autospy-morning-notification-seen/2";
    scope: AutospyScope;
    asOf: string;
    validUntil: string;
    reportId: string;
    seenAt: string;
    commandId: string;
    replayed: boolean;
}
type RequestedScope = {
    tenantId: string;
    rooftopId: string;
};
type Identity = RequestedScope & {
    userId: string;
    role: string | null;
    caps: StaffCapabilities;
};
export interface MorningNotificationsV2Dependencies {
    getEnv: (key: string) => string | undefined;
    authenticate: (bearer: string, scope: RequestedScope) => Promise<Identity | null>;
    rpc: (name: string, args: Record<string, unknown>) => Promise<{
        data: unknown;
        error: unknown;
    }>;
    now: () => Date;
}
type SuccessBody = MorningNotificationsV2 | MorningNotificationSeenV2;
export type MorningNotificationsV2Result = {
    status: 200;
    headers: Record<string, string>;
    body: SuccessBody;
} | {
    status: 404 | 503;
    headers: Record<string, string>;
    body: {
        error: "not_found" | "morning_notification_unavailable";
    };
};
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const REPORT_ROLES = new Set(["owner", "general_manager", "gsm", "admin", "manager", "sales_manager", "inventory_manager"]);
const ITEM_KEYS = ["reportId", "itemVersion", "reportDate", "timezone", "publishedAt", "dueAt", "expiresAt", "seenAt"];
const MAX_RESPONSE_BYTES = 256000;
const noCache = { "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", Vary: "Authorization" };
const denied = (): MorningNotificationsV2Result => ({ status: 404, headers: { ...noCache }, body: { error: "not_found" } });
const unavailable = (): MorningNotificationsV2Result => ({ status: 503, headers: { ...noCache }, body: { error: "morning_notification_unavailable" } });
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const keysAre = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key));
const uuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
const digest = (value: unknown): value is string => typeof value === "string" && SHA256.test(value);
function date(value: unknown): value is string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
        return false;
    const at = Date.parse(`${value}T00:00:00Z`);
    return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === value;
}
function stamp(value: unknown): number {
    return typeof value === "string" && ISO.test(value) && date(value.slice(0, 10)) ? Date.parse(value) : NaN;
}
function timezone(value: unknown): value is string {
    if (typeof value !== "string" || value.length > 100 || !/^[A-Za-z][A-Za-z0-9._+-]*(?:\/[A-Za-z0-9._+-]+)*$/.test(value))
        return false;
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: value }).format(0);
        return true;
    }
    catch {
        return false;
    }
}
const on = (value: string | undefined) => value?.trim().toLowerCase() === "true";
function config(get: MorningNotificationsV2Dependencies["getEnv"]) {
    if (!on(get("AUTOSPY_RELEASE_ENABLED")) || !on(get("AUTOSPY_V2_MORNING_REPORTS_ENABLED")) ||
        !on(get("AUTOSPY_V2_MORNING_NOTIFICATIONS_ENABLED")))
        return null;
    const contract = get("AUTOSPY_V2_CERTIFIED_CONTRACT_REF")?.trim();
    const decoder = get("AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION")?.trim();
    return contract && decoder && contract.length <= 500 && decoder.length <= 500 ? { contract, decoder } : null;
}
function allowed(identity: Identity | null, scope: RequestedScope): identity is Identity {
    return !!identity && uuid(identity.userId) && identity.tenantId === scope.tenantId && identity.rooftopId === scope.rooftopId &&
        typeof identity.role === "string" && REPORT_ROLES.has(identity.role.trim().toLowerCase()) &&
        identity.caps?.available === true && identity.caps.canViewReports === true && identity.caps.canViewComparisons === true &&
        Array.isArray(identity.caps.oems) && identity.caps.oems.includes("CHEVROLET");
}
function sameScope(value: unknown, scope: AutospyScope): boolean {
    const s = object(value);
    return !!s && keysAre(s, ["tenantId", "rooftopId", "oem"]) &&
        s.tenantId === scope.tenantId && s.rooftopId === scope.rooftopId && s.oem === "CHEVROLET";
}
function item(value: unknown, at: number): MorningNotificationItemV2 | null {
    const row = object(value);
    if (!row || !keysAre(row, ITEM_KEYS) || !uuid(row.reportId) || !digest(row.itemVersion) ||
        !date(row.reportDate) || !timezone(row.timezone) || typeof row.publishedAt !== "string" ||
        typeof row.dueAt !== "string" || typeof row.expiresAt !== "string" ||
        (row.seenAt !== null && typeof row.seenAt !== "string"))
        return null;
    const published = stamp(row.publishedAt), due = stamp(row.dueAt), end = stamp(row.expiresAt), seen = stamp(row.seenAt);
    if (![published, due, end, at].every(Number.isFinite) || published > at || due > at || end <= at ||
        end <= published || end <= due ||
        (row.seenAt !== null && (!Number.isFinite(seen) || seen < published || seen < due || seen > at)))
        return null;
    return { reportId: row.reportId, itemVersion: row.itemVersion, reportDate: row.reportDate, timezone: row.timezone, publishedAt: row.publishedAt, dueAt: row.dueAt, expiresAt: row.expiresAt, seenAt: row.seenAt };
}
function leaseEnd(value: unknown): number {
    const lease = object(value);
    return lease && keysAre(lease, ["validUntil"]) ? stamp(lease.validUntil) : NaN;
}
export async function morningNotificationsV2Request(body: unknown, bearer: string, deps: MorningNotificationsV2Dependencies): Promise<MorningNotificationsV2Result> {
    try {
        const request = object(body), cfg = config(deps.getEnv);
        if (!request || typeof bearer !== "string" || !bearer.trim() || !cfg || !uuid(request.tenantId) || !uuid(request.rooftopId))
            return denied();
        const marking = request.op === "morning_notification_seen";
        const keys = marking ? ["op", "tenantId", "rooftopId", "reportId", "itemVersion", "commandId"] : ["op", "tenantId", "rooftopId"];
        if ((!marking && request.op !== "morning_notifications_list") || !keysAre(request, keys) ||
            (marking && (!uuid(request.reportId) || !digest(request.itemVersion) || !uuid(request.commandId))))
            return denied();
        const requested = { tenantId: request.tenantId, rooftopId: request.rooftopId };
        const scope = { ...requested, oem: "CHEVROLET" };
        const reportId = marking ? request.reportId as string : null;
        const itemVersion = marking ? request.itemVersion as string : null;
        const commandId = marking ? request.commandId as string : null;
        const unchanged = () => {
            const current = config(deps.getEnv);
            return !!current && current.contract === cfg.contract && current.decoder === cfg.decoder;
        };
        const first = await deps.authenticate(bearer, { ...requested });
        if (!allowed(first, requested) || !unchanged())
            return denied();
        const userId = first.userId;
        const args = () => ({ p_user: userId, p_tenant: requested.tenantId, p_store: requested.rooftopId, p_oem: "CHEVROLET", p_contract: cfg.contract, p_decoder: cfg.decoder });
        const result = await deps.rpc(marking ? "autospy_morning_inbox_seen_candidate" : "autospy_morning_inbox_list_candidate", marking ? { ...args(), p_report: reportId, p_item_version: itemVersion, p_command: commandId } : args());
        const current = await deps.authenticate(bearer, { ...requested });
        if (!allowed(current, requested) || current.userId !== userId || !unchanged())
            return denied();
        if (result.error)
            return unavailable();
        if (result.data === null)
            return denied();
        const value = object(result.data), beforeLease = deps.now().getTime();
        const sqlKeys = marking ? ["state", "scope", "reportId", "seenAt", "commandId", "replayed", "catalogFingerprint", "validUntil"] :
            ["state", "scope", "items", "catalogFingerprint", "validUntil"];
        if (!value || !keysAre(value, sqlKeys) || value.state !== (marking ? "seen" : "ready") || !sameScope(value.scope, scope) ||
            !digest(value.catalogFingerprint) || !Number.isFinite(beforeLease))
            return unavailable();
        const firstEnd = stamp(value.validUntil);
        if (!(firstEnd > beforeLease))
            return unavailable();
        const items: MorningNotificationItemV2[] = [];
        if (marking) {
            const seen = stamp(value.seenAt);
            if (value.reportId !== reportId || value.commandId !== commandId || typeof value.replayed !== "boolean" ||
                !Number.isFinite(seen) || seen > beforeLease)
                return unavailable();
        }
        else {
            if (!Array.isArray(value.items) || value.items.length > 50)
                return unavailable();
            const ids = new Set<string>();
            for (const raw of value.items) {
                const row = item(raw, beforeLease);
                if (!row || ids.has(row.reportId.toLowerCase()))
                    return unavailable();
                ids.add(row.reportId.toLowerCase());
                items.push(row);
            }
        }
        const proof = await deps.rpc("autospy_morning_inbox_lease_candidate", {
            ...args(),
            p_catalog_fingerprint: value.catalogFingerprint,
        });
        if (!unchanged())
            return denied();
        if (proof.error || proof.data === null)
            return denied();
        const authorityEnd = leaseEnd(proof.data), now = deps.now(), at = now.getTime();
        if (![authorityEnd, at].every(Number.isFinite) || at < beforeLease || authorityEnd <= at)
            return denied();
        const expiry = Math.min(at + 15000, authorityEnd, firstEnd, ...items.map(row => stamp(row.expiresAt)));
        if (!Number.isFinite(expiry) || expiry <= at)
            return unavailable();
        const common = { scope, asOf: now.toISOString(), validUntil: new Date(expiry).toISOString() };
        const responseBody: SuccessBody = marking ? {
            schema: "autospy-morning-notification-seen/2",
            ...common,
            reportId: reportId!,
            seenAt: value.seenAt as string,
            commandId: commandId!,
            replayed: value.replayed as boolean,
        } : {
            schema: "autospy-morning-notifications/2",
            ...common,
            items,
            unseenCount: items.filter(row => row.seenAt === null).length,
        };
        if (new TextEncoder().encode(JSON.stringify(responseBody)).byteLength > MAX_RESPONSE_BYTES)
            return unavailable();
        const finished = deps.now().getTime();
        if (!unchanged())
            return denied();
        if (!Number.isFinite(finished) || finished < at || finished >= expiry)
            return unavailable();
        return { status: 200, headers: { ...noCache }, body: responseBody };
    }
    catch {
        return unavailable();
    }
}
export function morningNotificationsV2HttpResponse(result: MorningNotificationsV2Result, makeResponse: (status: number, body: unknown, headers: Record<string, string>) => Response, now: () => Date): Response {
    const response = makeResponse(result.status, result.body, result.headers);
    if (result.status === 200) {
        const bytes = new TextEncoder().encode(JSON.stringify(result.body)).byteLength;
        const at = now().getTime(), start = stamp(result.body.asOf), end = stamp(result.body.validUntil);
        if (![at, start, end].every(Number.isFinite) || at < start || at >= end || end <= start || end - start > 15000 ||
            bytes > MAX_RESPONSE_BYTES) {
            return makeResponse(503, { error: "morning_notification_unavailable" }, { ...noCache });
        }
    }
    return response;
}
