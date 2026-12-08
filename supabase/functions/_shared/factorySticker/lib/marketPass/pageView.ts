// GENERATED — do not edit.
// Mirror of src/lib/marketPass/pageView.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { MarketPassPublicContract } from "../intelligence/marketPass/contracts.ts";
import { asPublicMarketPass } from "../intelligence/marketPass/publicContract.ts";
import type { VehicleListing } from "../vehicleListingType.ts";
import { derivePassport, fmt$, historyReportName, suppressPassportMarketClaim, compSampleView, listingEquipment, type PassportData, } from "../passportV2Data.ts";
import { listingGallery } from "../photos.ts";
import { packetVisible } from "../packetModules.ts";
import { buildPassportSaleCard } from "../passport/saleCard.ts";
import { deriveVerificationReport, summarizeVerificationExceptions, isSettledCheck, recallHeadline, verificationScopeLine, verificationStatusCounts, VERIFICATION_STATUS_LABEL, VERIFICATION_CHECK_SHORT_LABEL, type ReportCheck, type VerificationReport, type VerificationStatus, } from "../passport/verificationSummary.ts";
import { resolveMarketComparison } from "../passport/marketComparison.ts";
import { normalizeComparables } from "../passport/comparables.ts";
import { resolveFuelEconomy, FUEL_MODULE_HEADING } from "../passport/fuelEconomy.ts";
import { resolveStickyButtons, type StickyBottomButtons } from "../stickyButtons.ts";
import { CUSTOMER_UNAVAILABLE_MESSAGE, chargeTreatment, formatPayment, estimateAssumptionLine } from "../payment/estimator.ts";
import { identityFromListing } from "../vehicleIdentity.ts";
import { publicMarketClaimForListing, MARKET_CLAIM_NO_SUBJECT_PRICE_MESSAGE } from "../market/publicClaim.ts";
import { oemCoverageRows } from "../oemWarranty.ts";
import { listingFacts } from "../intelligence/readModels/listingFacts.ts";
import { availabilityCopy, readPassportAvailability, PURCHASE_ACTION_KEYS } from "../../../listingDisposition.ts";
import { projectPublicListing } from "../../../publicListingProjection.ts";
import { applyRecallProjection, scrubTitleVerification } from "../../../lotFeedRow.ts";
import { listingPriceProof, checkSourceDisplay, proofDateDisplay } from "../passport/priceProofView.ts";
import { MARKETPASS_PAGE_CONTRACT_VERSION, type MarketPassPageView, type PvAbout, type PvAction, type PvActionCenter, type PvAvailability, type PvConfirmBeforePurchase, type PvDocumentLink, type PvDocuments, type PvEquipment, type PvFooter, type PvFuelEconomy, type PvHeader, type PvHero, type PvHistory, type PvMarketComparison, type PvMarketIntelligence, type PvMoney, type PvOverview, type PvPayment, type PvPhotos, type PvPrice, type PvPriceComparison, type PvPriceProof, type PvSavingsBasis, type PvSimilarVehicles, type PvSpecs, type PvStickyRail, type PvStrengths, type PvTone, type PvVerification, type PvVerifiedCard, type PvWarranty, type PvWarrantyBar, type PvWhyBuy, } from "./pageViewTypes.ts";
export * from "./pageViewTypes.ts";
export interface PageViewWindowSticker {
    pdfUrl: string | null;
    thumbnailUrl: string | null;
    publishedAt: string | null;
}
export interface PageViewOptions {
    nowMs?: number;
    assessment?: MarketPassPublicContract | null;
    windowSticker?: PageViewWindowSticker | null;
    priceHistorySource?: "feed" | "website" | null;
}
type Row = Record<string, unknown>;
const LOCALE = "en-US";
const num = (n: number): string => n.toLocaleString(LOCALE);
const money = (n: number): PvMoney => ({ amount: n, display: fmt$(n) });
const moneyOrNull = (n: number | null | undefined): PvMoney | null => (n == null ? null : money(n));
const dateDisplay = (iso: string | null | undefined): string | null => {
    if (!iso || !Number.isFinite(Date.parse(iso)))
        return null;
    return new Date(iso).toLocaleDateString(LOCALE, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};
export function toPublicListing(row: unknown): Row {
    const shipped = projectPublicListing(row) as Row;
    if (shipped.title_verification)
        shipped.title_verification = scrubTitleVerification(shipped.title_verification);
    applyRecallProjection(shipped);
    return shipped;
}
export interface DealerTrustSummary {
    years: number | null;
    foundedYear: number | null;
    authorizedByMake: boolean;
    benefits: string[];
}
export function summarizeDealerTrust(d: Pick<PassportData, "dealerTrust" | "dealerName">, makeName: string, currentYear: number): DealerTrustSummary {
    const dt = d.dealerTrust;
    const dealerName = d.dealerName || "";
    const n = parseInt(String(dt.yearsInBusiness || "").replace(/[^\d]/g, ""), 10);
    const years = Number.isFinite(n) && n > 0 ? n : null;
    const foundedYear = years != null ? currentYear - years : null;
    const authorizedByMake = !!makeName && (dt.certifications.some((c) => c.toLowerCase().includes(makeName.toLowerCase())) ||
        dealerName.toLowerCase().includes(makeName.toLowerCase()));
    const benefits = ([
        dt.familyOwned ? "Family owned" : null,
        authorizedByMake ? `Authorized ${makeName} retailer` : null,
        dt.serviceLocation === "onsite" ? "On-site service center" : null,
        dt.financing ? "Financing available" : null,
        dt.delivery && dt.delivery !== "none" ? `${dt.delivery.charAt(0).toUpperCase()}${dt.delivery.slice(1)} delivery available` : null,
    ].filter(Boolean)) as string[];
    return { years, foundedYear, authorizedByMake, benefits };
}
const GRID_LABEL: Record<string, string> = {
    vin: "VIN",
    history: "Vehicle history",
    ownership: "Ownership",
    odometer: "Odometer",
    title: "Title & brand",
    recall: "Recall status",
    market: "Market value",
    warranty: "Warranty",
};
const labelFor = (c: ReportCheck): string => GRID_LABEL[c.key] ?? c.name;
const rank = (s: VerificationStatus): number => s === "needs_attention" ? 0 : s === "needs_confirmation" ? 1 : s === "pending" ? 2 : 3;
const toneOf = (c: ReportCheck): "red" | "amber" | "gray" => c.status === "needs_attention" && c.highSeverity ? "red" : c.status === "unavailable" ? "gray" : "amber";
const attentionLine = (c: ReportCheck): string => {
    if (c.key === "recall")
        return recallHeadline(c);
    switch (c.status) {
        case "needs_attention":
            return c.key === "title" ? "Title brand on record" : c.key === "history" ? "Reported accident history" : "Needs attention";
        case "needs_confirmation":
            return c.key === "odometer" ? "Mileage records require review" : c.key === "vin" ? "Identity needs confirmation" : "Needs confirmation";
        case "pending": return "Pending \u00B7 no result yet";
        case "unavailable": {
            const miles = typeof c.facts?.reportedMiles === "number" ? (c.facts.reportedMiles as number) : null;
            if (c.key === "odometer" && miles != null)
                return `${miles.toLocaleString(LOCALE)} mi reported · history not verified`;
            if (c.key === "vin" && c.facts?.formatValid)
                return "VIN on record \u00B7 decode not verified";
            if (c.key === "title" && c.facts?.dealerPolicy)
                return "Not available \u00B7 dealer policy only";
            if (c.key === "market" && c.facts?.assessedBy === "marketpass")
                return "Not rated \u00B7 see MarketPass";
            return "Not available \u00B7 no source data";
        }
        default: return "";
    }
};
export function buildVerifiedCardView(report: VerificationReport): PvVerifiedCard {
    const reviewCount = report.needsAttentionChecks + report.needsConfirmationChecks;
    const allVerified = report.totalChecks > 0 && report.verifiedChecks === report.totalChecks;
    const attention = report.checks
        .filter((c) => !isSettledCheck(c.status))
        .sort((a, b) => rank(a.status) - rank(b.status));
    return {
        title: "Vehicle data verification",
        scopeLine: verificationScopeLine(report),
        badge: allVerified ? "All verified" : reviewCount > 0 ? `${reviewCount} to review` : null,
        allVerified,
        tiles: verificationStatusCounts(report).map((t) => ({ status: t.status, label: t.label, count: t.count })),
        attention: attention.map((c) => ({
            key: c.key,
            label: labelFor(c),
            line: attentionLine(c),
            tone: toneOf(c),
            actionLabel: c.status === "needs_attention" || c.status === "needs_confirmation" ? "Review" : "Details",
        })),
        passed: report.checks.filter((c) => isSettledCheck(c.status)).map((c) => ({
            key: c.key,
            label: c.status === "dealer_attested" && c.key === "title" ? "Title (dealer)" : `${labelFor(c)}${c.status === "dealer_attested" ? " (dealer)" : ""}`,
            dealerAttested: c.status === "dealer_attested",
        })),
        reportLinkLabel: "Open Full Verification Report",
    };
}
const SIGNED_RECORD = /sign|addendum|disclosure|purchase|buyers?_?order|retail_?installment|contract|agreement|credit|financ/i;
export function collectDocumentLinks(listing: Row, d: PassportData): PvDocumentLink[] {
    const rows: PvDocumentLink[] = [];
    const stored = ((listing.documents as {
        type?: string;
        name?: string;
        url?: string;
    }[] | undefined) || [])
        .filter((x) => x?.name && x?.url)
        .filter((x) => (x.type === "window_sticker" ? packetVisible(listing, "oemSticker") : packetVisible(listing, "documents")));
    for (const doc of stored) {
        if (SIGNED_RECORD.test(String(doc.type || "")))
            continue;
        rows.push({
            key: `stored:${doc.type}:${doc.name}`,
            title: doc.name as string,
            source: "Dealer-provided",
            scope: "VIN-specific",
            availability: "Available now",
            url: doc.url as string,
            external: false,
            why: "The dealership attached this record to this specific vehicle.",
        });
    }
    const brand = identityFromListing(listing as never).make;
    const vehicleYear = Number(String(listing.ymm ?? "").match(/\b(19|20)\d{2}\b/)?.[0]) || null;
    const yearLabel = (y: number | undefined) => (!y ? "" : vehicleYear && y !== vehicleYear ? ` (${y} model year, reference)` : ` (${y})`);
    const why = (y: number | undefined, kind: string, own: string) => y && vehicleYear && y !== vehicleYear ? `No ${vehicleYear} ${kind} is on file. This is the ${y} ${kind}, shown for reference; details can differ between model years.` : own;
    const hist = d.historyReport && packetVisible(listing, "historyReport") ? d.historyReport : null;
    if (hist) {
        rows.push({
            key: "history",
            title: `${historyReportName(hist.provider)} Vehicle History Report`,
            source: historyReportName(hist.provider),
            scope: "VIN-specific",
            availability: "External source",
            url: hist.url,
            external: true,
            why: "An independent record of title, ownership, odometer and reported damage for this VIN.",
        });
    }
    const brochure = (listing as {
        oem_brochure?: {
            url?: string;
            year?: number;
        };
    }).oem_brochure;
    if (brochure?.url && packetVisible(listing, "brochure")) {
        rows.push({
            key: "brochure",
            title: `Official ${brand.toUpperCase()} Brochure${yearLabel(brochure.year)}`,
            source: `${brand} (manufacturer)`,
            scope: "Model-level",
            availability: "External source",
            url: brochure.url,
            external: true,
            why: why(brochure.year, "brochure", "The manufacturer's own description of this model year's trims, packages and equipment."),
        });
    }
    const manual = (listing as {
        oem_owners_manual?: {
            url?: string;
            year?: number;
        };
    }).oem_owners_manual;
    const manualStored = stored.some((x) => x.type === "owners_manual");
    if (manual?.url && packetVisible(listing, "ownersManual") && !manualStored) {
        rows.push({
            key: "manual",
            title: `Official ${brand.toUpperCase()} Owner's Manual${yearLabel(manual.year)}`,
            source: `${brand} (manufacturer)`,
            scope: "Model-level",
            availability: "External source",
            url: manual.url,
            external: true,
            why: why(manual.year, "owner's manual", "Operating, maintenance and warning information for this model year."),
        });
    }
    const oemSticker = listing.oem_sticker_url as string | null | undefined;
    if (oemSticker && packetVisible(listing, "oemSticker") && !stored.some((x) => x.type === "window_sticker")) {
        rows.push({
            key: "oem-sticker",
            title: "Original OEM Window Sticker",
            source: "Manufacturer",
            scope: "VIN-specific",
            availability: "External source",
            url: oemSticker,
            external: true,
            why: "The factory Monroney label showing how this exact VIN was built and priced when new.",
        });
    }
    return rows;
}
function warrantyBars(d: PassportData, listing: Row, isNew: boolean, nowMs: number): PvWarrantyBar[] {
    const w = d.warranty;
    const mileage = listing.mileage as number | null | undefined;
    const calc = (months?: number | null, miles?: number | null) => {
        if (!isNew && !w.in_service_date)
            return { pct: null, label: null };
        let timePct: number | null = null, monthsLeft: number | null = null;
        if (w.in_service_date && months) {
            const end = new Date(w.in_service_date);
            end.setMonth(end.getMonth() + months);
            const msLeft = end.getTime() - nowMs;
            monthsLeft = msLeft > 0 ? Math.round(msLeft / (1000 * 60 * 60 * 24 * 30.4)) : 0;
            timePct = Math.max(3, Math.min(100, (monthsLeft / months) * 100));
        }
        const milesLeft = miles != null && miles > 0 && mileage != null ? Math.max(0, miles - mileage) : null;
        const milesPct = miles != null && miles > 0 && mileage != null ? Math.max(3, 100 - Math.min(100, (mileage / miles) * 100)) : null;
        const vals = [timePct, milesPct].filter((x): x is number => x != null);
        const remainPct = vals.length ? Math.round(Math.min(...vals)) : null;
        const yrs = monthsLeft == null ? null : monthsLeft >= 12 ? `${Math.round(monthsLeft / 12)} yr` : `${monthsLeft} mo`;
        const milesLbl = milesLeft == null ? null : `${(milesLeft / 1000).toFixed(0)}K mi`;
        const fullTerm = [months ? `${Math.round(months / 12)} yr` : null, miles === -1 ? "Unlimited" : miles ? `${(miles / 1000).toFixed(0)}K mi` : null].filter(Boolean).join(" / ");
        const remainLbl = [yrs, milesLbl].filter(Boolean).join(" / ");
        return { pct: isNew ? 100 : remainPct, label: isNew ? (fullTerm || null) : (remainLbl ? `${remainLbl} left` : null) };
    };
    const bars: PvWarrantyBar[] = [];
    const b2b = calc(w.factory_months, w.factory_miles);
    if (b2b.pct != null)
        bars.push({ key: "bumper_to_bumper", label: "Bumper-to-Bumper", percent: b2b.pct, text: b2b.label });
    if (w.powertrain_months != null || w.powertrain_miles != null) {
        const ptw = calc(w.powertrain_months, w.powertrain_miles);
        if (ptw.pct != null)
            bars.push({ key: "powertrain", label: "Powertrain", percent: ptw.pct, text: ptw.label });
    }
    return bars;
}
const ASK = "Ask the dealership ";
const UNAVAILABLE_NEXT: Record<string, string> = {
    vin: "Compare the VIN on the vehicle with the VIN on this report.",
    history: `${ASK}for a vehicle history report.`,
    ownership: `${ASK}for a vehicle history report.`,
    odometer: `${ASK}for the odometer record.`,
    title: `${ASK}to show you the title before you buy.`,
    recall: "Check this VIN at nhtsa.gov/recalls or ask the dealership.",
    market: `${ASK}how this price compares with similar vehicles.`,
    warranty: `${ASK}to confirm the in-service date and remaining coverage.`,
};
export function checkNextStep(c: Pick<ReportCheck, "key" | "status">): string | null {
    switch (c.status) {
        case "verified": return null;
        case "dealer_attested": return "This is the dealership's own statement. Ask for the record behind it.";
        case "needs_attention":
        case "needs_confirmation": return "Review this with the dealership before you buy.";
        default: return UNAVAILABLE_NEXT[c.key] ?? `${ASK}to confirm this before you buy.`;
    }
}
export const MARKET_FACTS_TTL_DAYS = 14;
const DAY_MS = 86400000;
export function marketFreshness(checkedAt: string | null | undefined, nowMs: number): NonNullable<PvMarketIntelligence["freshness"]> {
    const t = checkedAt ? Date.parse(checkedAt) : NaN;
    if (!Number.isFinite(t))
        return { state: "unknown", retrievedAt: null, retrievedDisplay: null, ttlDays: MARKET_FACTS_TTL_DAYS };
    const iso = new Date(t).toISOString();
    return { state: nowMs - t <= MARKET_FACTS_TTL_DAYS * DAY_MS ? "current" : "stale", retrievedAt: iso, retrievedDisplay: dateDisplay(iso), ttlDays: MARKET_FACTS_TTL_DAYS };
}
export const marketStaleMessage = (retrievedDisplay: string | null): string => `The market data on record${retrievedDisplay ? ` was retrieved ${retrievedDisplay} and` : ""} is out of date, so no market range or comparison is shown. Vehicle information and dealer pricing remain available.`;
const MARKET_UNDATED_MESSAGE = "The market data on record has no retrieval date, so no market range or comparison is shown. Vehicle information and dealer pricing remain available.";
const unavailableMarket = (message: string, freshness: PvMarketIntelligence["freshness"] = null): PvMarketIntelligence => ({
    unavailable: true,
    unavailableMessage: message,
    pricePosition: null,
    sample: null,
    vsMarket: null,
    estimatedMarketValue: null,
    range: null,
    retrievedLabel: null,
    daysListed: null,
    freshness,
    averageLabel: null,
    rangeLabel: null,
    marketDaysSupply: null,
});
const comparableDaysListedOf = (d: PassportData): PvMarketIntelligence["comparableDaysListed"] => d.marketMeta.avgDom != null && Number.isFinite(d.marketMeta.avgDom) && d.marketMeta.avgDom >= 0
    ? { value: d.marketMeta.avgDom, caption: "average, comparable listings" } : null;
const daysListedOf = (d: PassportData): PvMarketIntelligence["daysListed"] => d.dom != null ? { value: d.dom, caption: "this car, per listing feed" } : d.marketMeta.avgDom != null ? { value: d.marketMeta.avgDom, caption: "avg, comparable listings" } : null;
const daysSupplyOf = (d: PassportData): PvMarketIntelligence["marketDaysSupply"] => d.marketMeta.daysSupply != null && Number.isFinite(d.marketMeta.daysSupply) && d.marketMeta.daysSupply >= 0
    ? { value: Math.round(d.marketMeta.daysSupply), caption: "market days supply for this model, same retrieval" } : null;
export function pageSpecificationRows(d: Pick<PassportData, "specRows" | "keySpecs">): PvSpecs["rows"] {
    const rows: PvSpecs["rows"] = [];
    const seen = new Set<string>();
    for (const [rawLabel, rawValue] of [...d.specRows, ...d.keySpecs]) {
        if (rawValue == null)
            continue;
        let label = String(rawLabel).trim(), value = String(rawValue).trim();
        if (!label || !value)
            continue;
        if (/^seats$/i.test(label)) {
            const count = /^(\d{1,2})(?:[- ](?:passengers?|seats?))?$/i.exec(value);
            if (!count || +count[1] < 2 || +count[1] > 15)
                continue;
            label = "Seating";
            value = `${+count[1]} seats`;
        }
        const key = label.toLowerCase();
        if (seen.has(key))
            continue;
        seen.add(key);
        rows.push({ label, value });
    }
    return rows;
}
export function marketFactsBesideAssessment(d: PassportData, publishable: boolean, unavailableMessage: string, nowMs: number = Date.now()): PvMarketIntelligence {
    if (!publishable || d.marketBasisWeak || d.marketLow == null || d.marketHigh == null || d.marketHigh <= d.marketLow) {
        return unavailableMarket(unavailableMessage);
    }
    const fresh = marketFreshness(d.marketCheckedAt || d.marketMeta.checkedAt, nowMs);
    if (fresh.state === "stale")
        return unavailableMarket(marketStaleMessage(fresh.retrievedDisplay), fresh);
    if (fresh.state === "unknown")
        return unavailableMarket(MARKET_UNDATED_MESSAGE, fresh);
    const sample = compSampleView(d.marketMeta);
    return {
        pricePosition: null,
        vsMarket: null,
        estimatedMarketValue: null,
        unavailable: false,
        unavailableMessage: null,
        sample: { label: sample.analyzed ? "Listings analyzed" : "Matching listings", count: sample.n, caption: sample.caption },
        range: { low: money(d.marketLow), average: moneyOrNull(d.marketAvg), high: money(d.marketHigh) },
        retrievedLabel: fresh.retrievedDisplay ? `Market data retrieved ${fresh.retrievedDisplay}` : null,
        daysListed: daysListedOf(d),
        comparableDaysListed: comparableDaysListedOf(d),
        freshness: fresh,
        rangeLabel: "Provider price estimate range for this VIN",
        averageLabel: d.marketAvg != null ? "Provider price estimate for this VIN" : null,
        marketDaysSupply: daysSupplyOf(d),
    };
}
const fmtPct = (n: number): string => `${n.toFixed(1)}%`;
export function priceComparisonView(pf: Pick<MarketPassPublicContract["priceFairness"], "state" | "deltaDollars" | "benchmarkLabel" | "benchmarkIsEstimate" | "basis"> & {
    comparisonPrice?: number | null;
}, fee: {
    amount: number | null;
    label: string | null;
}): PvPriceComparison | null {
    const price = pf.comparisonPrice;
    const delta = pf.deltaDollars;
    if (pf.state !== "assessed" || price == null || delta == null || !Number.isFinite(price) || !Number.isFinite(delta) || !pf.benchmarkLabel)
        return null;
    const p = Math.round(price);
    const d = Math.round(delta);
    const bench = p - d;
    if (bench <= 0)
        return null;
    const percent = Math.round((Math.abs(d) / bench) * 1000) / 10;
    const direction = d < 0 ? "below" : d > 0 ? "above" : "at";
    const priceLabel = fee.amount != null && fee.amount > 0
        ? `Vehicle price before the ${fmt$(fee.amount)} ${(fee.label || "dealer fee").toLowerCase()}`
        : "Vehicle price";
    const benchLabel = pf.benchmarkLabel;
    const inLine = /^AutoLabels\b/.test(benchLabel) ? benchLabel : benchLabel.charAt(0).toLowerCase() + benchLabel.slice(1);
    const line = direction === "at"
        ? `${priceLabel}, ${fmt$(p)}, equals the ${inLine} of ${fmt$(bench)}.`
        : `${priceLabel}, ${fmt$(p)}, is ${fmt$(Math.abs(d))} (${fmtPct(percent)}) ${direction} the ${inLine} of ${fmt$(bench)}.`;
    return {
        price: money(p),
        priceLabel,
        benchmark: money(bench),
        benchmarkLabel: benchLabel,
        benchmarkIsEstimate: pf.benchmarkIsEstimate,
        difference: money(Math.abs(d)),
        percent,
        percentDisplay: fmtPct(percent),
        direction,
        line,
    };
}
export function savingsBasisView(card: {
    lines: {
        role: string;
        amount: number;
    }[];
    vehicleSellingPrice: number;
    totalAdvertisedPrice: number;
    feeAmount: number | null;
    feeLabel: string | null;
    customerSavings: number | null;
    showSavings: boolean;
}, isNew: boolean, verifiedFactoryMsrp: number | null, market: {
    freshness: {
        state: string;
        retrievedDisplay: string | null;
    };
    weak: boolean;
} = { freshness: { state: "unknown", retrievedDisplay: null }, weak: false }): PvSavingsBasis | null {
    const anchor = card.lines.find((l) => l.role === "anchor")?.amount ?? null;
    if (!card.showSavings || anchor == null || card.customerSavings == null)
        return null;
    const toC = (n: number) => Math.round(n * 100);
    const beforeFees = (toC(anchor) - toC(card.vehicleSellingPrice)) / 100;
    const afterFees = (toC(anchor) - toC(card.totalAdvertisedPrice)) / 100;
    const verified = isNew && verifiedFactoryMsrp != null && Math.abs(verifiedFactoryMsrp - anchor) < 1;
    const anchorWord = isNew ? "MSRP" : "the market value reference";
    const feeIncluded = card.feeAmount != null && card.feeAmount > 0;
    const source = isNew
        ? verified ? "MSRP is the factory figure for this exact build." : "MSRP is the dealership's listed figure and is not verified against this vehicle's factory build."
        : market.weak ? "The market value reference is a model-wide estimate, not a value for this vehicle's configuration."
            : market.freshness.state === "current" && market.freshness.retrievedDisplay ? `The market value reference is a provider estimate retrieved ${market.freshness.retrievedDisplay}, not a transaction price.`
                : market.freshness.state === "stale" && market.freshness.retrievedDisplay ? `The market value reference is a provider estimate retrieved ${market.freshness.retrievedDisplay} and not refreshed since; it is not a transaction price.`
                    : "The market value reference is a provider estimate with no retrieval date; it is not a transaction price.";
    const line = feeIncluded
        ? `You save ${fmt$(afterFees)} off ${anchorWord} after the ${fmt$(card.feeAmount as number)} ${(card.feeLabel || "dealer fee").toLowerCase()} is added (${fmt$(beforeFees)} before the fee). ${source}`
        : `You save ${fmt$(afterFees)} off ${anchorWord}. ${source}`;
    return {
        anchor: isNew ? "msrp" : "market_value",
        anchorSource: verified ? "verified_factory_build" : "listing_record",
        anchorAmount: money(anchor),
        beforeFees: money(beforeFees),
        afterFees: money(afterFees),
        feeIncluded,
        line,
    };
}
const MARKET_UNAVAILABLE = "Market comparison temporarily unavailable. Vehicle information and dealer pricing remain available.";
export function buildMarketPassPageView(row: unknown, opts: PageViewOptions = {}): MarketPassPageView {
    const nowMs = opts.nowMs ?? Date.now();
    const listing = toPublicListing(row);
    const assessment = asPublicMarketPass(opts.assessment, String(listing.vin));
    const L = listing as unknown as VehicleListing;
    const rawSlug = String(listing.slug ?? "");
    const marketClaim = publicMarketClaimForListing(listing as never);
    const marketUnavailableCopy = marketClaim.subjectPriceMissing ? MARKET_CLAIM_NO_SUBJECT_PRICE_MESSAGE : MARKET_UNAVAILABLE;
    const derived = derivePassport(L);
    const d = marketClaim.show && !assessment ? derived : suppressPassportMarketClaim(derived);
    const gallery = listingGallery(listing);
    const pv = (id: string) => packetVisible(listing, id);
    const report = deriveVerificationReport(d, L, assessment ? { state: assessment.priceFairness.state, label: assessment.priceFairness.label, computedAt: assessment.computedAt } : null);
    const vShow = report.valid && report.totalChecks > 0;
    const vTotal = report.totalChecks;
    const vVerified = report.verifiedChecks;
    const vAllVerified = vTotal > 0 && vVerified === vTotal;
    const vSummary = summarizeVerificationExceptions(report);
    const statusOf = (key: string) => report.checks.find((c) => c.key === key)?.status;
    const recallVerified = statusOf("recall") === "verified";
    const marketVerified = statusOf("market") === "verified";
    const titleVerified = statusOf("title") === "verified";
    const historyOnRecord = report.checks.some((c) => (c.key === "history" || c.key === "ownership") && c.status !== "pending" && c.status !== "unavailable");
    const dealer = (listing.dealer_snapshot || {}) as Record<string, unknown>;
    const dealerLogo = (dealer.logo_url as string) || (dealer.logo as string) || "";
    const dealerName = d.dealerName || "";
    const condition = String((listing.condition as string) || "").toLowerCase();
    const isNew = condition === "new";
    const conditionLabel = isNew ? "New" : condition === "cpo" ? "Certified Pre-Owned" : "Used";
    const price = d.price;
    const mileage = (listing.mileage as number | null | undefined) ?? null;
    const title = `${listing.ymm ?? ""}${listing.trim ? ` ${listing.trim}` : ""}`;
    const mcAttr = (listing.mc_attributes || {}) as Record<string, unknown>;
    const stockNumber = [mcAttr.stock_no, mcAttr.stock_number, mcAttr.stock]
        .map((v) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : ""))
        .find((v) => v.length > 0 && v.length <= 32) || null;
    const saleCard = buildPassportSaleCard(d, condition);
    const facts = listingFacts(listing as never, nowMs);
    const verifiedFactoryMsrp = facts.msrp.source === "neovin" && facts.msrp.state === "verified" && facts.identity.factoryVerified
        ? facts.msrp.configuredMsrp : null;
    const marketFresh = marketFreshness(d.marketCheckedAt || d.marketMeta.checkedAt, nowMs);
    const avail = readPassportAvailability(listing);
    const purchasable = avail.purchasable;
    const availCopy = availabilityCopy(avail, dealerName);
    const availAsOf = dateDisplay(avail.as_of);
    const header: PvHeader = {
        brand: "AutoLabels",
        dealerName,
        dealerLogoUrl: dealerLogo || null,
        dealerAddress: d.dealerAddress || null,
        actions: ["save", "share"],
    };
    const titleCheckStatus = statusOf("title");
    const trustBadgesMobile = [
        d.ownerCount === 1 ? "One Owner" : null,
        titleCheckStatus === "verified" ? "Clean Title" : null,
        condition === "cpo" ? "CPO Certified" : null,
    ].filter(Boolean) as string[];
    if (marketVerified && trustBadgesMobile.length < 3)
        trustBadgesMobile.push("Market Data Verified");
    const trustBadgesDesktop = [
        d.ownerCount === 1 ? "One Owner" : null,
        marketVerified ? "Market Data Verified" : null,
    ].filter(Boolean) as string[];
    const hasVideo = Array.isArray(listing.videos) && (listing.videos as unknown[]).length > 0;
    const hero: PvHero = {
        gallery: {
            images: gallery,
            count: gallery.length,
            hasVideo,
            archivedPhotoNote: !purchasable ? "Dealer photos from when this vehicle was advertised. Any sale or promotion shown in them is not a current offer." : null,
        },
        identity: {
            conditionLabel,
            title,
            vin: (listing.vin as string | null | undefined) || null,
            mileage,
            mileageDisplay: mileage != null ? `${num(mileage)} mi` : null,
            stockNumber,
            trustBadgesDesktop,
            trustBadgesMobile,
        },
        verifiedCard: vShow ? buildVerifiedCardView(report) : null,
    };
    let priceView: PvPrice;
    if (!purchasable) {
        priceView = {
            mode: "last_advertised",
            label: availCopy?.priceLabel ?? "Last advertised price",
            amount: moneyOrNull(price),
            note: `Not a current offer${availAsOf ? ` · listing ended ${availAsOf}` : ""}`,
        };
    }
    else if (saleCard && saleCard.reconciles && Number.isFinite(saleCard.totalAdvertisedPrice)) {
        priceView = {
            mode: "breakdown",
            heading: "Today's Sale Price",
            mobileHeading: "Current Price",
            total: money(saleCard.totalAdvertisedPrice),
            lines: saleCard.lines.map((l) => ({
                key: l.key,
                role: l.role,
                label: l.label,
                mobileLabel: l.label === "Market Value" ? "Market Reference" : l.label,
                amount: l.amount,
                display: l.role === "discount" ? `−${fmt$(l.amount)}` : fmt$(l.amount),
            })),
            vehicleSellingPrice: money(saleCard.vehicleSellingPrice),
            fee: saleCard.feeAmount != null && saleCard.feeLabel
                ? { label: `+ ${saleCard.feeLabel}`, amount: saleCard.feeAmount, display: fmt$(saleCard.feeAmount) }
                : null,
            totalAdvertisedPrice: money(saleCard.totalAdvertisedPrice),
            youSave: saleCard.showSavings && saleCard.customerSavings != null ? money(saleCard.customerSavings) : null,
            reconciles: true,
            savings: savingsBasisView(saleCard, isNew, verifiedFactoryMsrp, { freshness: marketFresh, weak: d.marketBasisWeak }),
        };
    }
    else {
        priceView = {
            mode: "headline",
            heading: "Today's Sale Price",
            mobileHeading: "Current Price",
            total: moneyOrNull(saleCard ? saleCard.totalAdvertisedPrice : price),
        };
    }
    const estimatorOn = purchasable && d.paymentEstimator != null;
    const shownEstimate = !purchasable ? null : (d.paymentEstimate.status === "available" ? d.paymentEstimate : null);
    const payMonthly = shownEstimate ? shownEstimate.monthlyPayment : null;
    const payCharges = chargeTreatment(d.priceIncludesDoc);
    const payment: PvPayment = payMonthly != null
        ? {
            state: "available",
            unavailableMessage: null,
            monthly: { amount: payMonthly, display: formatPayment(payMonthly) },
            assumptions: shownEstimate ? estimateAssumptionLine(shownEstimate) || null : null,
            chargesSummary: payCharges.summary,
            disclaimer: `Estimated payment for illustration only, using the dealership's assumed APR. Not a credit approval, a guaranteed rate or a financing offer. ${payCharges.summary}`,
            isCustomized: false,
        }
        : {
            state: estimatorOn ? "unavailable" : "off",
            unavailableMessage: estimatorOn ? CUSTOMER_UNAVAILABLE_MESSAGE : null,
            monthly: null,
            assumptions: null,
            chargesSummary: null,
            disclaimer: null,
            isCustomized: false,
        };
    const watchEnabled = purchasable && (listing as {
        price_drop_watch?: boolean;
    }).price_drop_watch !== false;
    const actions: PvAction[] = [];
    if (purchasable) {
        actions.push({ key: "test_drive", label: "Schedule Test Drive", group: "primary" });
        actions.push({ key: "reserve", label: "Request Vehicle Hold", group: "secondary" });
    }
    actions.push({ key: "value_trade", label: "Value My Trade", group: "tool" });
    if (estimatorOn)
        actions.push({ key: "build_payment", label: "Build My Payment", group: "tool" });
    actions.push({ key: "ask_question", label: "Ask a Question", group: "tool" });
    actions.push({ key: "documents", label: "Documents", group: "tool" });
    actions.push({ key: "save", label: "Save", group: "utility" });
    actions.push({ key: "share", label: "Share", group: "utility" });
    if (watchEnabled)
        actions.push({ key: "watch_price", label: "Watch Price", group: "utility" });
    const nextSteps: PvActionCenter["nextSteps"] = [];
    if (purchasable)
        nextSteps.push({ key: "reserve", label: "Request Hold" }, { key: "test_drive", label: "Schedule Test Drive" });
    nextSteps.push({ key: "contact", label: "Contact Dealer" }, { key: "print", label: "Print Passport" });
    const actionCenter: PvActionCenter = {
        heading: "Customer Action Center",
        price: priceView,
        payment,
        taxNote: purchasable ? "Sales tax, title, registration and dealer-installed options are not included." : null,
        actions,
        watchPrice: { offered: watchEnabled, formEnabled: watchEnabled },
        dealerCard: dealerName
            ? {
                name: dealerName,
                address: d.dealerAddress || null,
                phone: d.dealerPhone || null,
                availabilityNote: "Confirm current availability with the dealership.",
                meetLabel: `Meet ${dealerName}`,
            }
            : null,
        privacyNote: "Your information is only shared when you choose to contact the dealership.",
        nextSteps,
    };
    const verification: PvVerification | null = vShow
        ? {
            heading: "Verified Vehicle Data",
            allVerified: vAllVerified,
            totalChecks: vTotal,
            verifiedChecks: vVerified,
            summaryLine: vAllVerified ? `All ${vTotal} checks verified` : `${vVerified} of ${vTotal} checks independently verified · ${vSummary}`,
            checks: report.checks.map((c) => ({
                key: c.key,
                name: VERIFICATION_CHECK_SHORT_LABEL[c.key] || c.name,
                status: c.status,
                statusLabel: VERIFICATION_STATUS_LABEL[c.status],
                ...checkSourceDisplay(c),
                finding: c.finding,
                nextStep: checkNextStep(c),
            })),
            footnote: "AutoLabels Data-Verified Report \u2014 records aggregated across data sources. A pending check is never shown as verified.",
        }
        : null;
    const marketPos = (() => {
        if (d.price == null || d.marketAvg == null || d.marketBasisWeak)
            return null;
        if (d.marketLow == null || d.marketHigh == null || d.marketHigh <= d.marketLow)
            return null;
        if (marketFresh.state !== "current")
            return null;
        const span = Math.max(1, d.marketHigh - d.marketLow);
        const t = Math.max(0, Math.min(1, (d.price - d.marketLow) / span));
        return { t, label: d.belowMarket != null && d.belowMarket > 250 ? "Below Est. Market" : d.belowMarket != null && d.belowMarket < -250 ? "Above Est. Market" : "Near Est. Market" };
    })();
    const compSample = compSampleView(d.marketMeta);
    const aboveMarket = !d.marketBasisWeak ? d.aboveMarket : null;
    const marketCheckedLabel = dateDisplay(d.marketCheckedAt || d.marketMeta.checkedAt);
    let marketIntelligence: PvMarketIntelligence | null = null;
    if (pv("marketValue")) {
        if (marketPos) {
            const below = d.belowMarket != null && d.belowMarket > 0;
            marketIntelligence = {
                unavailable: false,
                unavailableMessage: null,
                pricePosition: {
                    fraction: marketPos.t,
                    percent: Math.round(marketPos.t * 100),
                    label: marketPos.label,
                    lowLabel: "Below est. market",
                    highLabel: "Above est. market",
                },
                sample: { label: compSample.analyzed ? "Listings analyzed" : "Matching listings", count: compSample.n, caption: compSample.caption },
                vsMarket: {
                    display: below ? fmt$(d.belowMarket) : aboveMarket != null ? fmt$(aboveMarket) : "\u2014",
                    caption: below ? "below est. value" : aboveMarket != null ? "above est. value" : "vs est. value",
                    tone: below ? "positive" : aboveMarket != null ? "caution" : "neutral",
                },
                estimatedMarketValue: {
                    display: d.marketAvg != null ? fmt$(d.marketAvg) : "\u2014",
                    caption: d.marketCheckedAt ? "Provider estimate for this VIN" : "\u2014",
                },
                range: d.marketLow != null && d.marketHigh != null
                    ? {
                        low: { amount: d.marketLow, display: fmt$(d.marketLow) },
                        average: d.marketAvg != null ? { amount: d.marketAvg, display: fmt$(d.marketAvg) } : null,
                        high: { amount: d.marketHigh, display: fmt$(d.marketHigh) },
                    }
                    : null,
                retrievedLabel: marketCheckedLabel ? `Market data retrieved ${marketCheckedLabel}` : null,
                daysListed: {
                    value: d.dom != null ? d.dom : d.marketMeta.avgDom != null ? d.marketMeta.avgDom : null,
                    caption: d.dom != null ? "this car, per listing feed" : "avg, comparable listings",
                },
                comparableDaysListed: comparableDaysListedOf(d),
                freshness: marketFresh,
                rangeLabel: "Provider price estimate range for this VIN",
                averageLabel: d.marketAvg != null ? "Provider price estimate for this VIN" : null,
                marketDaysSupply: daysSupplyOf(d),
            };
        }
        else {
            const staleOnRecord = d.marketLow != null && d.marketHigh != null && marketFresh.state !== "current";
            marketIntelligence = unavailableMarket(staleOnRecord ? (marketFresh.state === "stale" ? marketStaleMessage(marketFresh.retrievedDisplay) : MARKET_UNDATED_MESSAGE) : marketUnavailableCopy, staleOnRecord ? marketFresh : null);
        }
    }
    const hasInService = !!(d.warranty && (d.warranty as {
        in_service_date?: string;
    }).in_service_date);
    const warrantyHead = d.warrantyStr ? "Factory warranty terms found" : "Confirm warranty with dealer";
    const warrantySub = hasInService ? (d.warrantyStr || "Coverage on record") : "Remaining eligibility requires confirmation of the in-service date";
    const showWarranty = !!d.warrantyStr && (!d.warrantyExpired || d.dealerCoverage.length > 0);
    const warranty: PvWarranty | null = pv("warranty")
        ? {
            card: { title: "Warranty", head: d.warrantyExpired ? "Coverage ended" : warrantyHead, sub: warrantySub },
            heading: !d.warrantyExpired ? "Factory Warranty" : "Warranty Coverage",
            expired: !!d.warrantyExpired,
            summary: d.warrantyStr || null,
            bars: showWarranty && !d.warrantyExpired ? warrantyBars(d, listing, isNew, nowMs) : [],
            coverageRows: d.oemWarranty ? oemCoverageRows(d.oemWarranty).map((r) => ({ key: r.key, label: r.label, sub: r.sub, term: r.term })) : [],
            dealerCoverage: d.dealerCoverage.map((c) => ({
                title: c.title,
                coverage: c.coverage,
                termYears: c.termYears,
                termMiles: c.termMiles,
                lifetime: c.lifetime,
                mode: c.mode,
                offer: c.offer,
                disclosure: c.disclosure,
            })),
        }
        : null;
    const equipItems = listingEquipment(L);
    const accessories = ((listing.available_accessories as {
        name?: string;
    }[] | undefined) || [])
        .map((a) => String(a?.name || "").trim()).filter(Boolean);
    const equipment: PvEquipment = {
        card: { title: "Features & Equipment", head: "Equipment analyzed", sub: "Premium, safety, tech & more" },
        items: equipItems,
        count: equipItems.length,
        availableAccessories: pv("warranty") ? accessories : [],
    };
    const ownershipStatus = statusOf("ownership");
    const ownershipCheck = report.checks.find((c) => c.key === "ownership");
    const ownershipSub = ownershipStatus === "verified" && ownershipCheck ? `Verified · ${checkSourceDisplay(ownershipCheck).sourceLabel}`
        : ownershipStatus === "dealer_attested" ? "Dealer attested, not independently verified"
            : "Reported, not independently verified";
    const mfgYear = (listing.ymm as string || "").split(" ")[0];
    const timeline = ([
        /^\d{4}$/.test(mfgYear) ? { when: mfgYear, title: "Manufactured", detail: "Factory production" } : null,
        d.warranty.in_service_date ? { when: dateDisplay(d.warranty.in_service_date) || String(d.warranty.in_service_date), title: "Placed in service", detail: "Factory warranty begins" } : null,
        d.ownerCount != null ? {
            when: d.ownerCount === 0 ? "New" : d.ownerCount === 1 ? "Single owner" : `${d.ownerCount} owners`,
            title: d.ownerCount === 0 ? "You'd be the first owner" : "Ownership",
            detail: d.ownerCount === 0 ? "No prior owners" : ownershipSub,
        } : null,
        d.serviceCount > 0 ? { when: `${d.serviceCount} records`, title: "Regular service", detail: "Maintenance on record" } : null,
        { when: "Today", title: "Ready for you", detail: "Available at the dealership" },
    ].filter(Boolean)) as PvHistory["timeline"];
    const histSource = d.historyReport ? historyReportName(d.historyReport.provider) : null;
    const checkVerified = (key: string) => statusOf(key) === "verified";
    const historyFacts = ([
        d.ownerCount != null && d.ownerCount > 0 ? {
            key: "owners" as const,
            label: d.ownerCount === 1 ? "1 Owner" : `${d.ownerCount} Owners`,
            sub: ownershipSub,
            verified: checkVerified("ownership"),
        } : null,
        d.accidentCount != null ? {
            key: "accidents" as const,
            label: d.accidentCount === 0 ? "No Accidents" : `${d.accidentCount} Accident${d.accidentCount === 1 ? "" : "s"}`,
            sub: d.accidentCount === 0 ? "None reported" : "Reported on history",
            verified: d.accidentCount === 0 && checkVerified("history"),
        } : null,
        d.titleStatus !== "unknown" ? {
            key: "title" as const,
            label: d.titleStatus === "clean" ? "Clean Title" : "Title Brand",
            sub: d.titleStatus === "clean" ? (titleVerified ? "Verified" : "Reported") : "Reported on title",
            verified: d.titleStatus === "clean" && titleVerified,
        } : null,
    ].filter(Boolean)) as PvHistory["facts"];
    const history: PvHistory = {
        card: {
            title: "History & Ownership",
            head: titleVerified ? "Clean title on record" : historyOnRecord ? "History records found" : "No history report on file",
            sub: d.ownerCount != null ? `${d.ownerCount === 1 ? "One owner" : `${d.ownerCount} owners`} on record` : "View reported results",
        },
        ownerCount: d.ownerCount,
        timeline: (pv("historyReport") || pv("insights")) && timeline.length > 1 ? timeline : [],
        facts: pv("historyReport") || pv("insights") ? historyFacts : [],
    };
    const specs: PvSpecs = {
        card: { title: "Specifications", head: "Detailed specs", sub: "Engine, dimensions, capacity" },
        rows: pageSpecificationRows(d),
    };
    const strengthItems = ([
        d.ownerCount != null && d.ownerCount > 0
            ? `${d.ownerCount === 1 ? "One owner" : `${d.ownerCount} owners`}${ownershipStatus === "verified" && ownershipCheck ? ` (${checkSourceDisplay(ownershipCheck).sourceLabel})` : ownershipStatus === "dealer_attested" ? ", as stated by the dealership" : " reported"}`
            : null,
        mileage != null ? `${num(mileage)} reported miles` : null,
        listing.trim ? `${listing.trim} trim` : null,
        recallVerified ? "No open recalls for this VIN" : null,
        d.warrantyStr ? "Factory warranty terms found \u2014 remaining coverage requires confirmation" : null,
    ].filter(Boolean) as string[]);
    const strengths: PvStrengths = {
        heading: "Vehicle Strengths",
        mobileHeading: "Why This Vehicle Checks Out",
        items: strengthItems.length ? strengthItems : ["Details confirmed at the dealership"],
        reportLinkLabel: "Open Full Buying Report",
    };
    const mc = resolveMarketComparison({
        valueHistory: d.valueHistory,
        advertisedPrice: price,
        normalizedMarketValue: d.marketBasisWeak || marketFresh.state !== "current" ? null : d.marketAvg,
        sampleSize: d.marketMeta.analyzedCount,
        radiusMiles: d.marketMeta.radius,
        checkedAt: d.marketCheckedAt,
    });
    const cur = (n: number) => fmt$(n) || `$${n}`;
    const seriesSource: PvMarketComparison["seriesSource"] = opts.priceHistorySource ?? (d.valueHistory.length ? "listing_history" : null);
    const seriesSourceLabel = seriesSource === "feed" ? "Price changes recorded from the dealership's inventory feed, one point per dated change"
        : seriesSource === "website" ? "Prices recorded from the dealership's website, one point per dated check"
            : seriesSource === "listing_history" ? "Prices recorded on this vehicle's listing history" : null;
    const marketComparison: PvMarketComparison = mc.mode === "unavailable"
        ? {
            mode: "unavailable",
            unavailableMessage: marketUnavailableCopy,
            thisVehicle: null,
            marketValueLabel: null,
            marketValue: null,
            diffText: null,
            diffTone: null,
            diffPercent: null,
            listingSeries: [],
            marketSeries: [],
            hasMarketSeries: false,
            periodLabel: null,
            chartSummary: null,
            staticPosition: null,
            staticPositionNote: null,
            sampleLine: null,
            retrievedLine: null,
            limitation: null,
        }
        : (() => {
            const lbl = mc.marketValueLabel.toLowerCase();
            const first = mc.listingSeries[0], last = mc.listingSeries[mc.listingSeries.length - 1];
            const showPos = !!marketPos && (mc.mode === "static" || (mc.mode === "trend" && !mc.hasMarketSeries));
            return {
                mode: mc.mode,
                unavailableMessage: null,
                thisVehicle: moneyOrNull(mc.advertisedPrice),
                marketValueLabel: mc.marketValueLabel,
                marketValue: moneyOrNull(mc.normalizedMarketValue),
                diffText: mc.diff == null ? null : mc.diff < 0 ? `${fmt$(-mc.diff)} below ${lbl}` : mc.diff > 0 ? `${fmt$(mc.diff)} above ${lbl}` : `At ${lbl}`,
                diffTone: mc.diff == null ? null : (mc.diff < 0 ? "positive" : "neutral") as PvTone,
                diffPercent: mc.diff != null && mc.diffPct != null ? Math.abs(mc.diffPct) : null,
                listingSeries: mc.mode === "trend" ? mc.listingSeries : [],
                marketSeries: mc.mode === "trend" && mc.marketSeries.length >= 2 ? mc.marketSeries : [],
                hasMarketSeries: mc.hasMarketSeries,
                periodLabel: mc.mode === "trend" ? mc.periodLabel : null,
                chartSummary: mc.mode === "trend" && first && last
                    ? `This vehicle's listed price moved from ${cur(first.value)} on ${first.at} to ${cur(last.value)} on ${last.at}${mc.marketSeries.length >= 2 ? "; the estimated market value is also shown." : "."}`
                    : null,
                staticPosition: showPos && marketPos ? { fraction: marketPos.t, percent: Math.round(marketPos.t * 100), label: marketPos.label } : null,
                staticPositionNote: mc.mode === "trend" && !mc.hasMarketSeries && marketPos
                    ? "The line above is this vehicle's advertised-price history. A normalized market-value trend line is not yet available, so the bar below shows its current market position."
                    : null,
                sampleLine: mc.sampleSize != null ? `${mc.sampleSize} comparables analyzed${mc.radiusMiles ? ` · ${mc.radiusMiles} mi` : ""}` : null,
                retrievedLine: mc.checkedAt ? `Market data retrieved ${mc.checkedAt.slice(0, 10)}` : null,
                limitation: mc.limitations.length > 0 ? mc.limitations[0] : null,
                seriesSource,
                seriesSourceLabel: mc.mode === "trend" ? seriesSourceLabel : null,
            };
        })();
    const subjectYear = Number((listing.ymm as string || "").match(/\b(19|20)\d{2}\b/)?.[0]) || null;
    const sims = normalizeComparables({ vin: (listing.vin as string | null) ?? null, year: subjectYear, trim: (listing.trim as string | null) ?? null, advertisedPrice: price }, ((listing as unknown as {
        group_similar?: typeof d.comparables;
    }).group_similar) ?? []);
    const similarVehicles: PvSimilarVehicles = {
        count: sims.length,
        items: sims.map((c) => ({
            ref: c.id,
            title: c.ymm || "Comparable listing",
            trim: c.trim,
            miles: c.miles,
            distanceMiles: c.dist != null ? Math.round(c.dist) : null,
            detailLine: [c.trim, c.miles != null ? `${num(c.miles)} mi` : null, c.dist != null ? `${Math.round(c.dist)} mi away` : null].filter(Boolean).join(" \u00B7 "),
            price: money(c.price),
            priceDelta: c.priceDelta,
            priceDeltaLabel: c.priceDeltaLabel,
            matchLabel: c.matchLabel,
            image: c.image,
        })),
        emptyHeadline: sims.length === 0 ? "No close matches found" : null,
        emptyBody: sims.length === 0
            ? (compSample.n != null
                ? `We ${compSample.analyzed ? "analyzed" : "found"} ${compSample.n} ${compSample.analyzed ? "listings" : "matching listings"}, but none met the current year, trim, condition and mileage requirements.`
                : "None met the current year, trim, condition and mileage requirements.")
            : null,
    };
    const fuel = resolveFuelEconomy(d.epa);
    const epaChecked = (listing as {
        epa_checked_at?: string;
    }).epa_checked_at;
    const fuelEconomy: PvFuelEconomy = {
        heading: FUEL_MODULE_HEADING,
        available: fuel.available,
        note: fuel.note,
        source: fuel.available ? fuel.source : null,
        checkedAt: fuel.available && fuel.source && epaChecked ? epaChecked.slice(0, 10) : null,
        annualFuelCost: fuel.available && fuel.annualFuelCost != null && fuel.annualFuelCostLabel
            ? { label: fuel.annualFuelCostLabel, amount: money(fuel.annualFuelCost) } : null,
        combinedMpg: fuel.available ? fuel.combinedMpg : null,
        cityMpg: fuel.available ? fuel.cityMpg : null,
        highwayMpg: fuel.available ? fuel.highwayMpg : null,
        rangeMiles: fuel.available ? fuel.rangeMiles : null,
        fuelType: fuel.available ? fuel.fuelType : null,
    };
    const dt = d.dealerTrust;
    const trust = summarizeDealerTrust(d, identityFromListing(L).make, new Date(nowMs).getUTCFullYear());
    const whyBuy: PvWhyBuy | null = dealerName
        ? {
            heading: `Why Buy From ${dealerName}`,
            dealerName,
            servingSinceYear: trust.foundedYear,
            yearsInBusiness: trust.years,
            storefrontImageUrl: dt.storefrontUrl || null,
            benefits: trust.benefits,
            benefitsDesktop: trust.benefits.slice(0, 4),
            reviewRating: d.reviewRating,
            reviewCount: d.reviewCount,
            certifications: dt.certifications.slice(0, 4).map((name) => ({ name, caption: "Dealer-reported recognition" })),
            ctaLabel: `Learn more about ${dealerName}`,
            ctaLabelDesktop: `Meet ${dealerName}`,
        }
        : null;
    const recallStatus = statusOf("recall");
    const recallNeedsReview = recallStatus === "needs_confirmation" || recallStatus === "needs_attention";
    const confirmRows = ([
        recallNeedsReview ? {
            title: recallStatus === "needs_confirmation" ? "Recall status needs confirmation" : "Open safety recall reported",
            detail: recallStatus === "needs_confirmation" ? "Sources disagree on this vehicle \u2014 confirm the recall status with the dealer before purchase." : "Ask the dealer about the recall remedy before purchase.",
        } : null,
        d.accidentCount != null && d.accidentCount > 0 ? { title: `${d.accidentCount} reported accident${d.accidentCount === 1 ? "" : "s"}`, detail: "Review the full history report and reconditioning work with the dealer." } : null,
        d.titleStatus === "branded" ? { title: "Title brand reported", detail: "Review the title history with the dealer before purchase." } : null,
    ].filter(Boolean)) as {
        title: string;
        detail: string;
    }[];
    const histLink = d.historyReport && pv("historyReport") ? d.historyReport : null;
    const confirmBeforePurchase: PvConfirmBeforePurchase | null = confirmRows.length > 0 || histLink
        ? {
            rows: confirmRows,
            historyReport: histLink
                ? {
                    url: histLink.url,
                    label: histLink.source === "vin" ? `View the ${historyReportName(histLink.provider)} record` : `View the free ${historyReportName(histLink.provider)} Report`,
                    providedBy: histLink.source !== "vin" && dealerName ? `Provided at no cost by ${dealerName}` : null,
                }
                : null,
        }
        : null;
    const about: PvAbout | null = d.highlights.length > 0
        ? { highlights: d.highlights.slice(0, 6).map((h) => ({ key: h.key, label: h.label, sub: h.sub || null })) }
        : null;
    const overview: PvOverview | null = d.overview
        ? { text: d.overview.length > 320 ? `${d.overview.slice(0, 320).trimEnd()}…` : d.overview, fullText: d.overview, truncated: d.overview.length > 320 }
        : null;
    const photos: PvPhotos | null = gallery.length > 1 ? { heading: "Photos", images: gallery.slice(0, 6), total: gallery.length } : null;
    const ws = opts.windowSticker && opts.windowSticker.pdfUrl ? opts.windowSticker : null;
    const documents: PvDocuments = {
        windowSticker: ws
            ? {
                title: "Original Equipment & MSRP Window Sticker",
                description: "VIN-specific manufacturer equipment, options, pricing, fuel-economy, warranty and assembly information.",
                verifiedLabel: "Verified vehicle data",
                format: "PDF",
                updatedAt: ws.publishedAt || null,
                updatedDisplay: dateDisplay(ws.publishedAt),
                pdfUrl: ws.pdfUrl as string,
                thumbnailUrl: ws.thumbnailUrl || null,
                ctaLabel: "View Window Sticker",
            }
            : null,
        links: collectDocumentLinks(listing, d),
    };
    const availability: PvAvailability | null = availCopy
        ? {
            disposition: avail.disposition,
            purchasable,
            label: availCopy.label,
            message: availCopy.message,
            priceLabel: availCopy.priceLabel,
            asOf: avail.as_of && Number.isFinite(Date.parse(avail.as_of)) ? avail.as_of : null,
            asOfDisplay: availAsOf,
        }
        : null;
    const stickyResolved = resolveStickyButtons((listing as unknown as {
        sticky_bottom_buttons?: StickyBottomButtons;
    }).sticky_bottom_buttons);
    const stickyItems = stickyResolved.items.filter((b) => (estimatorOn || b.key !== "calculate_payment") && (purchasable || !PURCHASE_ACTION_KEYS.has(b.key)));
    const stickyRail: PvStickyRail | null = stickyResolved.enabled && stickyItems.length > 0
        ? { mobileOnly: true, items: stickyItems.map((b) => ({ key: b.key, label: b.label, primary: b.primary })) }
        : null;
    const footer: PvFooter = {
        helpLine: d.dealerPhone ? `Need help? Call ${d.dealerPhone}` : null,
        dealerPhone: d.dealerPhone || null,
        offeredBy: dealerName ? `Vehicle offered by ${dealerName}. Confirm current availability, price and details with the dealership.` : null,
        links: [
            { label: "Terms of Service", path: "/terms" },
            { label: "Privacy Policy", path: "/privacy" },
            { label: "SMS Terms", path: "/sms-terms" },
            { label: "Cookie Notice", path: "/cookies" },
            { label: "Your Privacy Choices", path: "/privacy-choices" },
        ],
    };
    const proof = listingPriceProof(listing);
    const priceProof: PvPriceProof | null = proof
        ? {
            state: proof.state,
            sourceLabel: proof.source_label,
            checkedAt: proof.checked_at,
            checkedDisplay: proof.state === "verified" ? proofDateDisplay(proof.checked_at) : null,
            governmentChargesNote: proof.state === "verified" || proof.state === "unverified" ? actionCenter.taxNote : null,
        }
        : null;
    return {
        assessment: (() => {
            const a = assessment;
            if (!a)
                return null;
            const indicator = (i: Pick<MarketPassPublicContract["vehicleConfidence"], "label" | "explanation" | "state" | "segmentIndex" | "segments" | "ariaLabel">) => ({
                label: i.label,
                explanation: i.explanation,
                state: i.state,
                segmentIndex: i.segmentIndex,
                segments: i.segments.map(s => ({ index: s.index, label: s.label, color: s.color })),
                ariaLabel: i.ariaLabel,
            });
            const cp = a.priceFairness.comparisonPrice;
            const comparison = purchasable && saleCard && cp != null && Math.round(saleCard.vehicleSellingPrice) === Math.round(cp)
                ? priceComparisonView(a.priceFairness, { amount: saleCard.feeAmount ?? null, label: saleCard.feeLabel ?? null })
                : null;
            return { rulesStatus: a.rulesStatus, computedAt: a.computedAt, priceFairness: { ...indicator(a.priceFairness), comparison }, vehicleConfidence: indicator(a.vehicleConfidence) };
        })(),
        contractVersion: MARKETPASS_PAGE_CONTRACT_VERSION,
        audience: "public",
        vin: String(listing.vin ?? ""),
        slug: rawSlug,
        generatedAt: new Date(nowMs).toISOString(),
        sourceUpdatedAt: (listing.updated_at as string | null | undefined) ?? null,
        header,
        hero,
        actionCenter,
        verification,
        marketIntelligence: assessment ? marketFactsBesideAssessment(derived, marketClaim.show && pv("marketValue"), marketUnavailableCopy, nowMs) : marketIntelligence,
        warranty,
        equipment,
        history,
        specs,
        strengths,
        marketComparison: assessment
            ? price != null && marketComparison.listingSeries.length >= 2
                ? {
                    ...marketComparison,
                    marketValueLabel: null,
                    marketValue: null,
                    diffText: null,
                    diffTone: null,
                    diffPercent: null,
                    marketSeries: [],
                    hasMarketSeries: false,
                    staticPosition: null,
                    staticPositionNote: null,
                    chartSummary: seriesSourceLabel ? `${seriesSourceLabel}.` : "Recorded advertised prices for this vehicle.",
                }
                : null
            : marketComparison,
        similarVehicles,
        fuelEconomy,
        whyBuy,
        confirmBeforePurchase,
        about,
        overview,
        photos,
        documents,
        availability,
        priceProof,
        stickyRail,
        footer,
    };
}
