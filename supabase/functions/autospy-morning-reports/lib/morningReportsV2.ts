// GENERATED — do not edit.
// Mirror of src/lib/autospy/morningReportsV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { AutospyScope, StaffCapabilities } from "./contracts.ts";
import type { LiveDashboardData } from "./liveChevroletDashboardCandidate.ts";
import { projectLiveChevroletEvidence } from "./liveInventoryEvidenceBridge.ts";
export type MorningReportStatusV2 = "ready" | "expired" | "superseded" | "unavailable";
export interface MorningReportMetadataV2 {
    reportId: string;
    publishedAt: string;
    reportAsOf: string;
    expiresAt: string;
    localDate: string;
    timezone: string;
    deliveryRequestedLocalTime: string;
    notificationState: "held";
    status: MorningReportStatusV2;
}
export interface MorningReportsListV2 {
    schema: "autospy-morning-reports/2";
    scope: AutospyScope;
    asOf: string;
    validUntil: string;
    reports: MorningReportMetadataV2[];
}
export interface MorningReportReadV2 {
    schema: "autospy-morning-report/2";
    scope: AutospyScope;
    asOf: string;
    validUntil: string;
    metadata: MorningReportMetadataV2 & {
        status: "ready";
    };
    data: LiveDashboardData;
}
type RequestedScope = {
    tenantId: string;
    rooftopId: string;
};
type Identity = RequestedScope & {
    userId: string;
    caps: StaffCapabilities;
};
export interface MorningReportsV2Dependencies {
    getEnv: (key: string) => string | undefined;
    authenticate: (bearer: string, scope: RequestedScope) => Promise<Identity | null>;
    rpc: (name: string, args: Record<string, unknown>) => Promise<{
        data: unknown;
        error: unknown;
    }>;
    now: () => Date;
}
type InternalMetadata = MorningReportMetadataV2 & {
    scope: AutospyScope;
    watchlistId: string;
    policyRevision: number;
    dueAt: string | null;
    watchlistVersion: number;
    watchlistFingerprint: string;
    sourceFingerprint: string;
};
type SuccessBody = MorningReportsListV2 | MorningReportReadV2;
export type MorningReportsV2Result = {
    status: 200;
    headers: Record<string, string>;
    body: SuccessBody;
} | {
    status: 404 | 503;
    headers: Record<string, string>;
    body: {
        error: "not_found" | "morning_report_unavailable";
    };
};
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const MD5 = /^[0-9a-f]{32}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const STATUSES = new Set<unknown>(["ready", "expired", "superseded", "unavailable"]);
const reportStatus = (value: unknown): value is MorningReportStatusV2 => STATUSES.has(value);
const noCache = { "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", Vary: "Authorization" };
const denied = (): MorningReportsV2Result => ({ status: 404, headers: noCache, body: { error: "not_found" } });
const unavailable = (): MorningReportsV2Result => ({ status: 503, headers: noCache, body: { error: "morning_report_unavailable" } });
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const stamp = (value: unknown) => typeof value === "string" ? Date.parse(value) : NaN;
const positiveInteger = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const uuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
const on = (value: string | undefined) => value?.trim().toLowerCase() === "true";
function config(get: MorningReportsV2Dependencies["getEnv"]) {
    if (!on(get("AUTOSPY_RELEASE_ENABLED")) || !on(get("AUTOSPY_V2_MORNING_REPORTS_ENABLED")))
        return null;
    const contract = get("AUTOSPY_V2_CERTIFIED_CONTRACT_REF")?.trim();
    const decoder = get("AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION")?.trim();
    return contract && decoder && contract.length <= 500 && decoder.length <= 500 ? { contract, decoder } : null;
}
function allowed(identity: Identity | null, scope: RequestedScope): identity is Identity {
    return !!identity && uuid(identity.userId) && identity.tenantId === scope.tenantId && identity.rooftopId === scope.rooftopId &&
        identity.caps?.available === true && identity.caps.canViewReports === true && identity.caps.canViewComparisons === true &&
        Array.isArray(identity.caps.oems) && identity.caps.oems.includes("CHEVROLET");
}
function sameScope(value: unknown, scope: AutospyScope) {
    const s = object(value);
    return !!s && s.tenantId === scope.tenantId && s.rooftopId === scope.rooftopId && s.oem === scope.oem;
}
function timezone(value: unknown): value is string {
    if (typeof value !== "string" || !value.trim() || value.length > 100)
        return false;
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: value }).format(0);
        return true;
    }
    catch {
        return false;
    }
}
function parseMetadata(value: unknown, scope: AutospyScope, at: number): InternalMetadata | null {
    const m = object(value);
    if (!m || !uuid(m.reportId) || !sameScope(m.scope, scope) || !uuid(m.watchlistId) ||
        !positiveInteger(m.policyRevision) || !positiveInteger(m.watchlistVersion) ||
        typeof m.watchlistFingerprint !== "string" || !MD5.test(m.watchlistFingerprint) ||
        typeof m.sourceFingerprint !== "string" || !SHA256.test(m.sourceFingerprint) ||
        !reportStatus(m.status) || m.notificationState !== "held" ||
        typeof m.publishedAt !== "string" || typeof m.reportAsOf !== "string" || typeof m.expiresAt !== "string" ||
        (m.dueAt !== null && typeof m.dueAt !== "string") ||
        typeof m.localDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(m.localDate) ||
        !timezone(m.timezone) ||
        typeof m.deliveryRequestedLocalTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(m.deliveryRequestedLocalTime))
        return null;
    const published = stamp(m.publishedAt), observed = stamp(m.reportAsOf), end = stamp(m.expiresAt), due = stamp(m.dueAt);
    if (![published, observed, end].every(Number.isFinite) || (m.dueAt !== null && !Number.isFinite(due)) ||
        observed > published || published > at || end <= published ||
        (m.status === "ready" && end <= at))
        return null;
    return { reportId: m.reportId, scope: { ...scope }, watchlistId: m.watchlistId, policyRevision: m.policyRevision, dueAt: m.dueAt, watchlistVersion: m.watchlistVersion, watchlistFingerprint: m.watchlistFingerprint, sourceFingerprint: m.sourceFingerprint, publishedAt: m.publishedAt, reportAsOf: m.reportAsOf, expiresAt: m.expiresAt, localDate: m.localDate, timezone: m.timezone, deliveryRequestedLocalTime: m.deliveryRequestedLocalTime, notificationState: "held", status: m.status };
}
function displayMetadata(m: InternalMetadata): MorningReportMetadataV2 {
    return { reportId: m.reportId, publishedAt: m.publishedAt, reportAsOf: m.reportAsOf, expiresAt: m.expiresAt, localDate: m.localDate, timezone: m.timezone, deliveryRequestedLocalTime: m.deliveryRequestedLocalTime, notificationState: "held", status: m.status };
}
function leaseEnd(value: unknown): number {
    const lease = object(value);
    return lease && Object.keys(lease).length === 1 ? stamp(lease.validUntil) : NaN;
}
function packetExpiry(packet: Record<string, unknown>, at: number, reportEnd: number, authorityEnd: number): number {
    const ends = [at + 15000, reportEnd, authorityEnd, stamp(packet.licenseExpiresAt)];
    const include = (row: Record<string, unknown>, keys: string[], observed: unknown) => {
        for (const key of keys) {
            const end = stamp(row[key]);
            if (end > at)
                ends.push(end);
        }
        const ageEnd = stamp(observed) + 86400000;
        if (ageEnd >= at)
            ends.push(ageEnd);
    };
    for (const raw of Array.isArray(packet.own) ? packet.own : []) {
        const row = object(raw);
        if (row)
            include(row, ["priceExpiresAt", "factoryExpiresAt"], row.priceObservedAt);
    }
    for (const raw of Array.isArray(packet.competitors) ? packet.competitors : []) {
        const row = object(raw);
        if (row)
            include(row, ["expiresAt", "factoryExpiresAt"], object(row.evidence)?.observedAt);
    }
    return Math.min(...ends);
}
export async function morningReportsV2Request(body: unknown, bearer: string, deps: MorningReportsV2Dependencies): Promise<MorningReportsV2Result> {
    try {
        const request = object(body), cfg = config(deps.getEnv);
        if (!request || !bearer.trim() || !cfg || !uuid(request.tenantId) || !uuid(request.rooftopId))
            return denied();
        const reading = request.op === "morning_report_read";
        const keys = reading ? ["op", "tenantId", "rooftopId", "reportId"] : ["op", "tenantId", "rooftopId"];
        if ((!reading && request.op !== "morning_reports_list") || Object.keys(request).length !== keys.length ||
            Object.keys(request).some(key => !keys.includes(key)) || (reading && !uuid(request.reportId)))
            return denied();
        const requested = { tenantId: request.tenantId, rooftopId: request.rooftopId };
        const scope = { ...requested, oem: "CHEVROLET" };
        const unchanged = () => {
            const current = config(deps.getEnv);
            return !!current && current.contract === cfg.contract && current.decoder === cfg.decoder;
        };
        const first = await deps.authenticate(bearer, requested);
        if (!allowed(first, requested) || !unchanged())
            return denied();
        const args = { p_user: first.userId, p_tenant: requested.tenantId, p_store: requested.rooftopId, p_oem: "CHEVROLET", p_contract: cfg.contract, p_decoder: cfg.decoder };
        const result = await deps.rpc(reading ? "autospy_morning_report_read_candidate" : "autospy_morning_report_list_candidate", reading ? { ...args, p_report: request.reportId } : args);
        const current = await deps.authenticate(bearer, requested);
        if (!allowed(current, requested) || current.userId !== first.userId || !unchanged())
            return denied();
        if (result.error)
            return unavailable();
        if (result.data === null)
            return denied();
        const value = object(result.data), beforeLease = deps.now().getTime();
        if (!value || value.state !== "ready" || !Number.isFinite(beforeLease))
            return unavailable();
        let report: InternalMetadata | null = null;
        let reports: InternalMetadata[] = [];
        let packet: Record<string, unknown> | null = null;
        let firstListEnd = NaN;
        let leaseArgs: Record<string, unknown>;
        if (reading) {
            report = parseMetadata(value.metadata, scope, beforeLease);
            packet = object(value.packet);
            if (!report || report.status !== "ready" || report.reportId !== request.reportId || !packet ||
                packet.watchlistVersion !== report.watchlistVersion || packet.watchlistFingerprint !== report.watchlistFingerprint)
                return unavailable();
            leaseArgs = { ...args, p_report: report.reportId, p_source_fingerprint: report.sourceFingerprint };
        }
        else {
            if (!sameScope(value.scope, scope) || !Array.isArray(value.reports) || value.reports.length > 50 ||
                typeof value.catalogFingerprint !== "string" || !SHA256.test(value.catalogFingerprint))
                return unavailable();
            for (const raw of value.reports) {
                const metadata = parseMetadata(raw, scope, beforeLease);
                if (!metadata || reports.some(row => row.reportId === metadata.reportId))
                    return unavailable();
                reports.push(metadata);
            }
            firstListEnd = stamp(value.validUntil);
            if (!(firstListEnd > beforeLease))
                return unavailable();
            leaseArgs = { ...args, p_catalog_fingerprint: value.catalogFingerprint };
        }
        const proof = await deps.rpc(reading ? "autospy_morning_report_lease_candidate" : "autospy_morning_report_list_lease_candidate", leaseArgs);
        if (!unchanged())
            return denied();
        if (proof.error || proof.data === null)
            return denied();
        const authorityEnd = leaseEnd(proof.data), now = deps.now(), at = now.getTime();
        if (![authorityEnd, at].every(Number.isFinite) || at < beforeLease || authorityEnd <= at)
            return denied();
        let responseBody: SuccessBody;
        if (reading && report && packet) {
            const expiry = packetExpiry(packet, at, stamp(report.expiresAt), authorityEnd);
            if (!Number.isFinite(expiry) || expiry <= at)
                return unavailable();
            const projected = projectLiveChevroletEvidence(packet, scope, now), r = projected.report;
            const data: LiveDashboardData = {
                schema: "autospy-live-dashboard-candidate/1",
                scope: r.scope,
                asOf: r.asOf,
                validUntil: new Date(expiry).toISOString(),
                totals: r.totals,
                coverage: r.coverage,
                unclassifiedOwnInventory: projected.unclassifiedOwnInventory,
                dealerNames: projected.dealerNames,
                strategicRecommendations: "not_authorized",
                rows: r.rows.map(row => ({ listingInstanceId: row.listingInstanceId, stockNumber: row.stockNumber, vin: row.vin, year: row.year, model: row.model, trim: row.trim, ownAdvertisedCents: row.ownAdvertisedCents, priceObservedAt: row.priceObservedAt, subjectPriceCurrent: row.subjectPriceCurrent, position: row.position, headline: row.headline, reasons: row.reasons })),
            };
            responseBody = { schema: "autospy-morning-report/2", scope, asOf: data.asOf, validUntil: data.validUntil, metadata: { ...displayMetadata(report), status: "ready" }, data };
        }
        else {
            const expiry = Math.min(at + 15000, authorityEnd, firstListEnd, ...reports.filter(row => row.status === "ready").map(row => stamp(row.expiresAt)));
            if (!Number.isFinite(expiry) || expiry <= at)
                return unavailable();
            responseBody = { schema: "autospy-morning-reports/2", scope, asOf: now.toISOString(), validUntil: new Date(expiry).toISOString(), reports: reports.map(displayMetadata) };
        }
        if (new TextEncoder().encode(JSON.stringify(responseBody)).byteLength > 2000000)
            return unavailable();
        const finished = deps.now().getTime();
        if (!unchanged())
            return denied();
        if (!Number.isFinite(finished) || finished < at || finished >= stamp(responseBody.validUntil))
            return unavailable();
        return { status: 200, headers: noCache, body: responseBody };
    }
    catch {
        return unavailable();
    }
}
export function morningReportsV2HttpResponse(result: MorningReportsV2Result, make: (status: number, body: unknown, headers: Record<string, string>) => Response, now: () => Date): Response {
    const response = make(result.status, result.body, result.headers);
    if (result.status === 200) {
        const at = now().getTime(), start = stamp(result.body.asOf), end = stamp(result.body.validUntil);
        if (![at, start, end].every(Number.isFinite) || at < start || at >= end || end <= start || end - start > 15000) {
            return make(503, { error: "morning_report_unavailable" }, noCache);
        }
    }
    return response;
}
