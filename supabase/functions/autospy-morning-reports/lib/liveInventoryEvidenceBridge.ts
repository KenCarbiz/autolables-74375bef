// GENERATED — do not edit.
// Mirror of src/lib/autospy/liveInventoryEvidenceBridge.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import { buildInventoryPositionReport, type InventoryPositionInput } from "./inventoryPositionReportV2.ts";
import type { AutospyScope, ObservationPrice } from "./contracts.ts";
import type { BuildEvidence } from "./intelligenceV2.ts";
import type { BuildIdentity } from "./match.ts";
import { OEM_RUNTIME, runtimeOem } from "./oemRuntime.ts";
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Obj : {};
const str = (v: unknown): string | null => typeof v === "string" && v.trim() ? v.trim() : null;
const cents = (v: unknown): number | null => typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 1000000000 ? v : null;
const nonnegative = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
const time = (v: unknown) => typeof v === "string" ? Date.parse(v) : NaN;
const fail = () => { throw Error("invalid_live_evidence_packet"); };
function list(v: unknown, max: number): unknown[] { if (!Array.isArray(v) || v.length > max)
    return fail(); return v; }
function required(v: unknown): string { return str(v) ?? fail(); }
function build(v: unknown): BuildIdentity {
    const b = obj(v);
    return { year: typeof b.year === "number" && Number.isSafeInteger(b.year) ? b.year : null, make: str(b.make), model: str(b.model), trim: str(b.trim), drivetrain: str(b.drivetrain), powertrain: str(b.powertrain), body: str(b.body), options: null };
}
function factory(v: unknown, vin: string, expiry: unknown, at: number): BuildEvidence | null {
    const b = obj(v);
    if (b.vin !== vin || b.verified !== true || b.optionsComplete !== true || !str(b.version) || !str(b.buildCode) ||
        !Array.isArray(b.optionCodes) || !b.optionCodes.every(x => typeof x === "string" && !!x.trim()) || !(time(expiry) > at))
        return null;
    return { vin, version: str(b.version), buildCode: str(b.buildCode), optionCodes: b.optionCodes as string[], verified: true, optionsComplete: true };
}
function ownPrice(n: number | null, basis: unknown): ObservationPrice {
    return { currency: "USD", advertisedCents: n, comparableTotalCents: null, scenario: basis === "advertised_cash" ? "cash" : "unknown", mandatoryChargesOutsideHeadlineCents: null, conditionalDiscountsEmbeddedCents: null, basis: n === null ? "invalid" : "ambiguous", basisVersion: "own-admission-candidate/1", reasons: ["cash_terms_not_verified"], governmentFeesIncluded: false };
}
function competitorPrice(v: unknown): ObservationPrice {
    const p = obj(v);
    const n = cents(p.advertisedCents), total = cents(p.comparableTotalCents), fee = nonnegative(p.mandatoryChargesOutsideHeadlineCents), conditional = nonnegative(p.conditionalDiscountsEmbeddedCents);
    const scenario = p.scenario === "cash" || p.scenario === "lease" || p.scenario === "finance" ? p.scenario : "unknown";
    const verified = p.basis === "verified" && scenario === "cash" && p.currency === "USD" && p.governmentFeesIncluded === false && n !== null && total !== null && fee !== null && conditional === 0 && total === n + fee;
    return { currency: "USD", advertisedCents: p.currency === "USD" ? n : null, comparableTotalCents: verified ? total : null, scenario, mandatoryChargesOutsideHeadlineCents: fee, conditionalDiscountsEmbeddedCents: conditional, basis: p.currency !== "USD" || !n || p.basis === "invalid" ? "invalid" : verified ? "verified" : "ambiguous", basisVersion: str(p.basisVersion) ?? "unknown", reasons: verified ? [] : ["cash_terms_not_verified"], governmentFeesIncluded: false };
}
export function projectLiveChevroletEvidence(raw: unknown, scope: AutospyScope, now: Date) {
    const p = obj(raw), s = obj(p.scope), stamp = time(p.asOf), at = now.getTime(), licenseEnd = time(p.licenseExpiresAt);
    if (p.state !== "ready" || p.schema !== "autospy-live-evidence-candidate/1" ||
        s.tenantId !== scope.tenantId || s.rooftopId !== scope.rooftopId || s.oem !== scope.oem || runtimeOem(scope.oem) === null ||
        !Number.isFinite(at) || !Number.isFinite(stamp) || stamp > at || at - stamp > 300000 || !(licenseEnd > at))
        return fail();
    const unclassified = nonnegative(p.unclassifiedOwnInventory);
    if (unclassified === null || nonnegative(p.watchlistVersion) === null)
        return fail();
    const selectedDealers: InventoryPositionInput["selectedDealers"][number][] = [], dealerNames: Record<string, string> = Object.create(null);
    for (const v of list(p.selectedDealers, 10)) {
        const d = obj(v), id = required(d.rooftopId);
        if (d.oem !== scope.oem || id === scope.rooftopId || Object.prototype.hasOwnProperty.call(dealerNames, id) || !(d.status === "fresh" || d.status === "failed" || d.status === "pending" || d.status === "stale"))
            return fail();
        dealerNames[id] = required(d.name);
        selectedDealers.push({ rooftopId: id, oem: scope.oem, status: d.status });
    }
    const codes = OEM_RUNTIME[runtimeOem(scope.oem)!].decoderOptionCodes;
    const subjects: InventoryPositionInput["subjects"][number][] = list(p.own, 2000).map(v => {
        const o = obj(v), vin = typeof o.vin === "string" ? o.vin : "", n = cents(o.advertisedCents), r = obj(o.rawBuild);
        const ymm = str(o.ymm)?.match(/^(\d{4})\s+(\S+)\s+(.+)$/);
        const b = build({ year: r.year ?? (ymm ? Number(ymm[1]) : null), make: r.make ?? ymm?.[2], model: r.model ?? ymm?.[3], trim: o.trim ?? r.trim, drivetrain: r.drivetrain, powertrain: r.powertrain ?? r.fuel_type, body: r.body_type ?? r.body });
        if (b.make?.toUpperCase() !== scope.oem)
            return fail();
        const f = codes ? factory(o.factory, vin, o.factoryExpiresAt, at) : null;
        const priceCurrent = time(o.priceObservedAt) <= stamp && stamp - time(o.priceObservedAt) <= 86400000 && at - time(o.priceObservedAt) <= 86400000 && time(o.priceExpiresAt) > at;
        return { subject: { ...scope, listingInstanceId: required(o.listingId), vin, build: { ...b, options: f?.optionCodes ? [...f.optionCodes] : null }, price: ownPrice(n, priceCurrent ? o.priceBasis : "unknown") }, stockNumber: str(o.stockNumber), priceObservedAt: priceCurrent ? str(o.priceObservedAt) : null, factory: f, msrpCents: null };
    });
    const competitors: InventoryPositionInput["competitors"][number][] = list(p.competitors, 30000).map(v => {
        const o = obj(v), e = obj(o.evidence), id = required(e.rooftopId), vin = required(e.vin), b = build(e.build);
        if (!selectedDealers.some(d => d.rooftopId === id && d.status === "fresh") || b.make?.toUpperCase() !== scope.oem || o.availability !== "active")
            return fail();
        const f = codes ? factory(o.factory, vin, o.factoryExpiresAt, at) : null;
        return { evidence: { evidenceId: required(e.evidenceId), rooftopId: id, listingInstanceId: required(e.listingInstanceId), vin, build: { ...b, options: f?.optionCodes ? [...f.optionCodes] : null }, price: competitorPrice(e.price), observedAt: str(e.observedAt) }, factory: f, msrpCents: cents(o.msrpCents), availability: "active", expiresAt: str(o.expiresAt) };
    });
    const report = buildInventoryPositionReport({ ...scope, asOf: now.toISOString(), maxObservationAgeMs: 86400000, subjects, selectedDealers, competitors });
    return { schema: "autospy-live-position-candidate/1" as const, report, dealerNames, unclassifiedOwnInventory: unclassified, inventoryClassificationComplete: unclassified === 0, watchlistVersion: p.watchlistVersion, strategicRecommendations: "not_authorized" as const };
}
