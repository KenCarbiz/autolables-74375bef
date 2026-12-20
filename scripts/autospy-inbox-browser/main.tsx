import React from "react";
import { createRoot } from "react-dom/client";
import { MorningNotificationsV2 } from "@/components/autospy/MorningNotificationsV2";
import { MorningReportsV2 } from "@/components/autospy/MorningReportsV2";

// Isolated browser harness only. Every input is synthetic; no authenticated
// endpoint, provider or persistence exists in this harness. Actual production
// components and decoders above are imported without replacing their source.
const scope = { tenantId: "11111111-1111-4111-8111-111111111111", rooftopId: "22222222-2222-4222-8222-222222222222", oem: "CHEVROLET" as const };
const userId = "33333333-3333-4333-8333-333333333333";
const reportId = "44444444-4444-4444-8444-444444444444";
const otherReportId = "44444444-4444-4444-8444-444444444445";
const params = new URLSearchParams(location.search);
const scenario = params.get("scenario") ?? "ready";
const audit = { listCalls: 0, seenCalls: 0, reportCalls: [] as string[], listSignals: [] as AbortSignal[], seenSignals: [] as AbortSignal[], actions: [] as unknown[], events: [] as string[] };
Object.assign(window, { __audit: audit });
let markedSeen: string | null = null;
const item = (overrides = {}) => ({ reportId, itemVersion: "a".repeat(64), reportDate: "2026-12-13", timezone: "America/New_York", publishedAt: "2026-12-13T10:02:00.000Z", dueAt: "2026-12-13T10:00:00.000Z", expiresAt: "2026-12-13T13:00:00.000Z", seenAt: markedSeen, ...overrides });
const lease = () => ({ asOf: new Date(Date.now()).toISOString(), validUntil: new Date(Date.now() + 15_000).toISOString() });
const list = () => {
  const items = scenario === "empty" ? [] : scenario === "mixed" ? [item(), item({ reportId: otherReportId, reportDate: "2026-12-12", seenAt: "2026-12-13T10:30:00.000Z" })] : [item()];
  return { schema: "autospy-morning-notifications/2", scope, ...lease(), items, unseenCount: items.filter(row => row.seenAt === null).length };
};
const loadList = async (signal: AbortSignal) => {
  audit.listCalls++; audit.listSignals.push(signal); audit.events.push("list:start");
  if (scenario === "invalid") return { ...list(), unseenCount: 9 };
  if (scenario === "revoked" && audit.listCalls > 1) throw Error("synthetic denied");
  if (scenario === "hung-renewal" && audit.listCalls > 1) return new Promise(() => {});
  audit.events.push("list:end"); return list();
};
const markSeen = async (action: { reportId: string; commandId: string }, signal: AbortSignal) => {
  audit.seenCalls++; audit.seenSignals.push(signal); audit.actions.push(action); audit.events.push("seen:start");
  const receipt = () => ({ schema: "autospy-morning-notification-seen/2", scope, ...lease(), reportId: action.reportId, commandId: action.commandId, seenAt: new Date(Date.now()).toISOString(), replayed: false });
  if (scenario === "ack-failed") throw Error("synthetic unknown mutation outcome");
  if (scenario === "ack-hung") return new Promise(resolve => { Object.assign(window, { __resolveAck: () => resolve(receipt()) }); });
  if (scenario === "ack-delayed") return new Promise(resolve => { Object.assign(window, { __resolveAck: () => { markedSeen = new Date(Date.now()).toISOString(); audit.events.push("seen:end"); resolve(receipt()); } }); });
  markedSeen = new Date(Date.now()).toISOString(); audit.events.push("seen:end"); return receipt();
};
const dealers = [1, 2, 3, 4, 5].map(value => `55555555-5555-4555-8555-55555555555${value}`);
const metadata = (id = reportId) => ({ reportId: id, publishedAt: "2026-12-13T10:02:00.000Z", reportAsOf: "2026-12-13T10:00:00.000Z", expiresAt: "2026-12-14T10:00:00.000Z", localDate: "2026-12-13", timezone: "America/New_York", deliveryRequestedLocalTime: "07:00", status: "ready", notificationState: "held" });
const reportList = async () => { audit.listCalls++; return { schema: "autospy-morning-reports/2", scope, ...lease(), reports: [metadata()] }; };
const loadReport = async (id: string) => {
  audit.reportCalls.push(id);
  if (scenario === "report-denied") throw Error("synthetic denied report");
  const observedAt = "2026-12-13T09:45:00.000Z";
  const offer = { evidenceId: "synthetic-evidence", rooftopId: dealers[0], vin: "1GCZZZZ00T0000002", observedAt, advertisedCents: 4_899_500, offerTermsVerified: false };
  const headline = { basis: "advertised_headline", coverage: "partial", ownCents: 4_999_500, lowestCompetitor: offer, highestCompetitorCents: 4_899_500, medianCompetitorCents: 4_899_500, gapToLowestCents: 100_000, vinRank: { position: 2, denominatorIncludesSubject: 2, tiedCount: 0 }, dealerRank: { position: 2, denominatorIncludesSubjectDealer: 2, tiedCount: 0 }, comparableVinCount: 1, contributingDealerCount: 1, rankScope: "observed_subset", offers: [offer] };
  const data = { schema: "autospy-live-dashboard-candidate/1", scope, ...lease(), strategicRecommendations: "not_authorized", unclassifiedOwnInventory: 0,
    totals: { inventory: 1, ranked: 1, aboveLowest: 1, atLowest: 0, belowLowest: 0, insufficientEvidence: 0, rankedPercent: 100, fullSelectedCoverageRanked: 0 },
    coverage: { state: "partial", freshDealers: 1, selectedDealers: 5, selectedDealerIds: dealers, freshDealerIds: dealers.slice(0, 1), excludedDuplicateOrAmbiguousVins: 0, excludedStaleUnavailableOrUnadmitted: 4 },
    dealerNames: { [dealers[0]]: "Synthetic selected Chevrolet dealer" },
    rows: [{ listingInstanceId: "synthetic-listing", stockNumber: "CHEVY-01", vin: "1GCZZZZ00T0000001", year: 2026, model: "Silverado 1500", trim: "LT", ownAdvertisedCents: 4_999_500, priceObservedAt: observedAt, subjectPriceCurrent: true, position: "above_lowest", headline, reasons: ["partial", "headline_offer_terms_unverified"] }],
  };
  return { schema: "autospy-morning-report/2", scope, asOf: data.asOf, validUntil: data.validUntil, metadata: metadata(id), data };
};
const selections = params.getAll("report");
const initialReportId = selections.length === 0 ? undefined : selections.length === 1 && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(selections[0]) ? selections[0].toLowerCase() : null;
const isReport = location.pathname.includes("morning-reports");
createRoot(document.getElementById("root")!).render(<main className="mx-auto w-full max-w-[1200px] space-y-4 p-4 text-adm-ink sm:p-6">
  <p className="text-sm text-adm-muted">Synthetic inputs · Isolated component verification</p>
  {isReport ? <MorningReportsV2 userId={userId} scope={scope} initialReportId={initialReportId} loadList={reportList} loadReport={loadReport} /> :
    <MorningNotificationsV2 userId={userId} scope={scope} loadList={loadList} markSeen={markSeen} />}
</main>);
