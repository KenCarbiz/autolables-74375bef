import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutospyScope } from "@/lib/autospy/contracts";
import type { LiveDashboardData } from "@/lib/autospy/liveChevroletDashboardCandidate";
import type { MorningReportReadV2, MorningReportsListV2 } from "@/lib/autospy/morningReportsV2Contract";
import { MorningReportsV2 } from "./MorningReportsV2";

// Synthetic component fixtures only. No provider, hosted function, storage, or
// notification sender is contacted by this suite.
const scope: AutospyScope = { tenantId: "11111111-1111-4111-8111-111111111111", rooftopId: "22222222-2222-4222-8222-222222222222", oem: "CHEVROLET" };
const userId = "33333333-3333-4333-8333-333333333333";
const reportId = "44444444-4444-4444-8444-444444444444";
const otherReportId = "44444444-4444-4444-8444-444444444445";
const dealers = [1, 2, 3, 4, 5].map(value => `55555555-5555-4555-8555-55555555555${value}`);
const publishedAt = "2026-12-13T10:02:00.000Z";
const reportAsOf = "2026-12-13T10:00:00.000Z";
const observedAt = "2026-12-13T09:45:00.000Z";
type Metadata = MorningReportsListV2["reports"][number];

function metadata(overrides: Partial<Metadata> = {}): Metadata {
  return { reportId, publishedAt, reportAsOf, expiresAt: "2026-12-14T10:00:00.000Z", localDate: "2026-12-13", timezone: "America/New_York", deliveryRequestedLocalTime: "07:00", status: "ready", notificationState: "held", ...overrides };
}
function listFixture(reports = [metadata()], currentScope = scope): MorningReportsListV2 {
  const at = Date.now();
  return { schema: "autospy-morning-reports/2", scope: { ...currentScope, oem: "CHEVROLET" }, asOf: new Date(at).toISOString(), validUntil: new Date(at + 15_000).toISOString(), reports };
}
function dashboardFixture(currentScope = scope): LiveDashboardData {
  const at = Date.now();
  const offer = { evidenceId: "synthetic-evidence", rooftopId: dealers[0], vin: "1GCZZZZ00T0000002", observedAt, advertisedCents: 4_899_500, offerTermsVerified: false };
  const headline = {
    basis: "advertised_headline" as const, coverage: "partial" as const, ownCents: 4_999_500, lowestCompetitor: offer,
    highestCompetitorCents: 4_899_500, medianCompetitorCents: 4_899_500, gapToLowestCents: 100_000,
    vinRank: { position: 2, denominatorIncludesSubject: 2, tiedCount: 0 }, dealerRank: { position: 2, denominatorIncludesSubjectDealer: 2, tiedCount: 0 },
    comparableVinCount: 1, contributingDealerCount: 1, rankScope: "observed_subset" as const, offers: [offer],
  };
  return {
    schema: "autospy-live-dashboard-candidate/1", scope: { ...currentScope, oem: "CHEVROLET" },
    asOf: new Date(at).toISOString(), validUntil: new Date(at + 15_000).toISOString(), strategicRecommendations: "not_authorized", unclassifiedOwnInventory: 1,
    totals: { inventory: 2, ranked: 1, aboveLowest: 1, atLowest: 0, belowLowest: 0, insufficientEvidence: 1, rankedPercent: 50, fullSelectedCoverageRanked: 0 },
    coverage: { state: "partial", freshDealers: 4, selectedDealers: 5, selectedDealerIds: dealers, freshDealerIds: dealers.slice(0, 4), excludedDuplicateOrAmbiguousVins: 0, excludedStaleUnavailableOrUnadmitted: 1 },
    dealerNames: { [dealers[0]]: "Synthetic selected Chevrolet dealer" },
    rows: [
      { listingInstanceId: "synthetic-listing-a", stockNumber: "CHEVY-01", vin: "1GCZZZZ00T0000001", year: 2026, model: "Silverado 1500", trim: "LT", ownAdvertisedCents: 4_999_500, priceObservedAt: observedAt, subjectPriceCurrent: true, position: "above_lowest", headline, reasons: ["partial", "headline_offer_terms_unverified"] },
      { listingInstanceId: "synthetic-listing-b", stockNumber: "CHEVY-02", vin: "1GCZZZZ00T0000003", year: 2026, model: "Equinox", trim: "LT", ownAdvertisedCents: null, priceObservedAt: null, subjectPriceCurrent: false, position: "insufficient_evidence", reasons: ["subject_price_not_current", "factory_identity_unverified"], headline: { ...headline, ownCents: null, lowestCompetitor: null, highestCompetitorCents: null, medianCompetitorCents: null, gapToLowestCents: null, vinRank: null, dealerRank: null, comparableVinCount: 0, contributingDealerCount: 0, offers: [] } },
    ],
  };
}
function readFixture(currentScope = scope, id = reportId): MorningReportReadV2 {
  const data = dashboardFixture(currentScope);
  return { schema: "autospy-morning-report/2", scope: { ...currentScope, oem: "CHEVROLET" }, asOf: data.asOf, validUntil: data.validUntil, metadata: { ...metadata({ reportId: id }), status: "ready" }, data };
}
function loaders() {
  return {
    loadList: vi.fn<(_signal: AbortSignal) => Promise<unknown>>(async () => listFixture()),
    loadReport: vi.fn<(_reportId: string, _signal: AbortSignal) => Promise<unknown>>(async () => readFixture()),
  };
}
function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>(done => { resolve = done; });
  return { promise, resolve };
}
async function flush() { await act(async () => { await Promise.resolve(); }); }
async function advance(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }
async function openReport() {
  fireEvent.click(screen.getByRole("button", { name: "Open report for 2026-12-13" }));
  await flush();
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-13T11:00:00.000Z"));
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("authenticated morning report UI", () => {
  it("opens a validated direct selection through the authenticated detail reader without loading another report", async () => {
    const calls = loaders();
    render(<MorningReportsV2 scope={scope} userId={userId} initialReportId={reportId} {...calls} />); await flush();
    expect(calls.loadReport).toHaveBeenCalledWith(reportId, expect.any(AbortSignal));
    expect(calls.loadList).not.toHaveBeenCalled();
    expect(screen.getByText("$49,995.00")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back to morning reports" })).toBeInTheDocument();
  });

  it.each([null, "", "list", "not-a-report", `${reportId}/another-report`])("rejects invalid direct selection %s without silently falling back to a list", async initialReportId => {
    const calls = loaders();
    render(<MorningReportsV2 scope={scope} userId={userId} initialReportId={initialReportId} {...calls} />); await flush();
    expect(screen.getByText(/This report link is invalid/)).toBeInTheDocument();
    expect(calls.loadList).not.toHaveBeenCalled();
    expect(calls.loadReport).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Refresh report" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Back to morning reports" })); await flush();
    expect(calls.loadList).toHaveBeenCalledTimes(1);
    expect(calls.loadReport).not.toHaveBeenCalled();
  });

  it("clears and aborts the previous detail when a direct selection changes, including an invalid selection", async () => {
    const calls = loaders(), oldRead = deferred(); let oldSignal: AbortSignal | undefined;
    calls.loadReport.mockImplementationOnce((_id, signal) => { oldSignal = signal; return oldRead.promise; }).mockImplementationOnce(async () => readFixture(scope, otherReportId));
    const view = render(<MorningReportsV2 scope={scope} userId={userId} initialReportId={reportId} {...calls} />); await flush();
    view.rerender(<MorningReportsV2 scope={scope} userId={userId} initialReportId={otherReportId} {...calls} />); await flush();
    expect(oldSignal?.aborted).toBe(true);
    expect(calls.loadReport).toHaveBeenLastCalledWith(otherReportId, expect.any(AbortSignal));
    oldRead.resolve(readFixture()); await flush();
    expect(screen.getByText("$49,995.00")).toBeInTheDocument();
    view.rerender(<MorningReportsV2 scope={scope} userId={userId} initialReportId={null} {...calls} />); await flush();
    expect(screen.queryByText("$49,995.00")).not.toBeInTheDocument();
    expect(screen.getByText(/This report link is invalid/)).toBeInTheDocument();
    expect(calls.loadList).not.toHaveBeenCalled();
    expect(calls.loadReport).toHaveBeenCalledTimes(2);
    view.rerender(<MorningReportsV2 scope={scope} userId={userId} {...calls} />); await flush();
    expect(calls.loadList).toHaveBeenCalledTimes(1);
    view.rerender(<MorningReportsV2 scope={scope} userId={userId} initialReportId="list" {...calls} />); await flush();
    expect(screen.getByText(/This report link is invalid/)).toBeInTheDocument();
    expect(screen.queryByText("Report for 2026-12-13")).not.toBeInTheDocument();
    expect(calls.loadList).toHaveBeenCalledTimes(1);
  });

  it("fails closed for an unauthorized direct report without opening a different report", async () => {
    const calls = loaders(); calls.loadReport.mockRejectedValue(Error("private report denial"));
    render(<MorningReportsV2 scope={scope} userId={userId} initialReportId={reportId} {...calls} />); await flush();
    expect(screen.getByText(/This report is unavailable/)).toBeInTheDocument();
    expect(calls.loadList).not.toHaveBeenCalled();
    expect(screen.queryByText("$49,995.00")).not.toBeInTheDocument();
    expect(screen.queryByText("private report denial")).not.toBeInTheDocument();
    await advance(60_000);
    expect(calls.loadReport).toHaveBeenCalledTimes(1);
  });

  it("lists historical availability and original publication times without materializing prices", async () => {
    const calls = loaders();
    calls.loadList.mockResolvedValue(listFixture([
      metadata(), metadata({ reportId: otherReportId, status: "unavailable" }),
      metadata({ reportId: "44444444-4444-4444-8444-444444444446", localDate: "2026-12-11", reportAsOf: "2026-12-11T10:00:00.000Z", publishedAt: "2026-12-11T10:02:00.000Z", expiresAt: "2026-12-12T10:00:00.000Z", status: "expired" }),
      metadata({ reportId: "44444444-4444-4444-8444-444444444447", status: "superseded" }),
    ]));
    const view = render(<MorningReportsV2 scope={scope} userId={userId} {...calls} />);
    await flush();
    for (const status of ["Ready", "Unavailable", "Expired", "Superseded"]) expect(screen.getByText(status)).toBeInTheDocument();
    expect(view.container.querySelector(`time[datetime="${publishedAt}"]`)).toBeInTheDocument();
    expect(view.container.querySelector(`time[datetime="${reportAsOf}"]`)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Open report/ })).toHaveLength(1);
    expect(screen.getByText(/Ready reports can be opened here immediately/)).toBeInTheDocument();
    expect(screen.queryByText("$49,995.00")).not.toBeInTheDocument();
    expect(calls.loadReport).not.toHaveBeenCalled();
  });

  it("opens before the notification time and shows full inventory, missing evidence, and dealer details", async () => {
    const calls = loaders();
    const view = render(<MorningReportsV2 scope={scope} userId={userId} {...calls} />);
    await flush(); await openReport();
    expect(calls.loadReport).toHaveBeenCalledWith(reportId, expect.any(AbortSignal));
    expect(screen.getByText(/1 of 2 Chevrolet vehicles ranked \(50%\)/)).toBeInTheDocument();
    expect(screen.getByText("4 / 5")).toBeInTheDocument();
    expect(screen.getByText(/Selected competitor coverage is partial/)).toBeInTheDocument();
    expect(screen.getByText(/1 additional new inventory record has unclassified OEM identity/)).toBeInTheDocument();
    expect(view.container.querySelector(`time[datetime="${publishedAt}"]`)).toBeInTheDocument();
    expect(view.container.querySelector(`time[datetime="${reportAsOf}"]`)).toBeInTheDocument();
    expect(view.container.querySelector(`time[datetime="${observedAt}"]`)).toBeInTheDocument();
    expect(screen.getByText(/Access and sources rechecked/)).toBeInTheDocument();
    const ranked = within(screen.getByRole("article", { name: "Vehicle CHEVY-01" }));
    expect(ranked.getByText("$49,995.00")).toBeInTheDocument();
    expect(ranked.getByText("+$1,000.00")).toBeInTheDocument();
    expect(ranked.getAllByText("#2 of 2")).toHaveLength(2);
    fireEvent.click(ranked.getByRole("button", { name: "Dealer evidence — CHEVY-01" }));
    expect(screen.getByRole("region", { name: "Dealer evidence for CHEVY-01" })).toHaveTextContent("Synthetic selected Chevrolet dealer");
    expect(screen.getByText("Offer terms unverified")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Position filter"), { target: { value: "insufficient_evidence" } });
    expect(screen.getByText("1 of 2 Chevrolet vehicles shown")).toBeInTheDocument();
    expect(screen.queryByText("$49,995.00")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Dealer evidence — CHEVY-02" }));
    expect(screen.getByText("No qualified comparable evidence is available for this vehicle.")).toBeInTheDocument();
    expect(screen.getByText(/Factory build evidence is not verified/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Find vehicle"), { target: { value: "absent VIN" } });
    expect(screen.getByText("No vehicles match this filter.")).toBeInTheDocument();
  });

  it("shows an authorized empty list without a sample or automatic detail request", async () => {
    const calls = loaders(); calls.loadList.mockResolvedValue(listFixture([]));
    render(<MorningReportsV2 scope={scope} userId={userId} {...calls} />); await flush();
    expect(screen.getByText("No morning reports have been published for this store.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Open report/ })).not.toBeInTheDocument();
    expect(calls.loadReport).not.toHaveBeenCalled();
  });

  it("withholds denied and malformed lists without retaining protected metadata", async () => {
    const calls = loaders(); calls.loadList.mockRejectedValueOnce(Error("private server detail")).mockResolvedValueOnce({ ...listFixture(), reports: [null] });
    render(<MorningReportsV2 scope={scope} userId={userId} {...calls} />); await flush();
    expect(screen.getByText(/Morning reports are unavailable for this store/)).toBeInTheDocument();
    expect(screen.queryByText("private server detail")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh report list" })); await flush();
    expect(screen.getByText(/Morning reports are unavailable for this store/)).toBeInTheDocument();
    expect(screen.queryByText("Report for 2026-12-13")).not.toBeInTheDocument();
    expect(calls.loadList).toHaveBeenCalledTimes(2);
    expect(calls.loadReport).not.toHaveBeenCalled();
  });

  it("immediately removes prices and publication metadata after a refused renewal and stops retries", async () => {
    const calls = loaders(); calls.loadReport.mockResolvedValueOnce(readFixture()).mockRejectedValueOnce(Error("403 revoked"));
    render(<MorningReportsV2 scope={scope} userId={userId} {...calls} />); await flush(); await openReport();
    expect(screen.getByText("$49,995.00")).toBeInTheDocument();
    await advance(13_000);
    expect(screen.queryByText("$49,995.00")).not.toBeInTheDocument();
    expect(screen.queryByText("Report for 2026-12-13")).not.toBeInTheDocument();
    expect(screen.getByText(/This report is unavailable/)).toBeInTheDocument();
    expect(screen.queryByText("403 revoked")).not.toBeInTheDocument();
    await advance(60_000);
    expect(calls.loadReport).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Back to morning reports" })); await flush();
    expect(screen.getByRole("button", { name: "Open report for 2026-12-13" })).toBeInTheDocument();
    expect(calls.loadList).toHaveBeenCalledTimes(2);
  });

  it.each(["malformed price", "different report"] as const)("rejects a %s response before storing it", async kind => {
    const calls = loaders();
    const raw = readFixture(scope, kind === "different report" ? otherReportId : reportId);
    calls.loadReport.mockResolvedValue(kind === "different report" ? raw : { ...raw, data: { ...raw.data, rows: [{ ...raw.data.rows[0], ownAdvertisedCents: "4999500" }] } });
    render(<MorningReportsV2 scope={scope} userId={userId} {...calls} />); await flush(); await openReport();
    expect(screen.getByText(/This report is unavailable/)).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Vehicle CHEVY-01" })).not.toBeInTheDocument();
    expect(screen.queryByText("Report for 2026-12-13")).not.toBeInTheDocument();
  });

  it("renews serially, preserves the evidence view, and expires prices during a hung renewal", async () => {
    const calls = loaders(), hung = deferred(); let hungSignal: AbortSignal | undefined;
    calls.loadReport.mockImplementationOnce(async () => readFixture()).mockImplementationOnce(async () => readFixture()).mockImplementationOnce((_id, signal) => { hungSignal = signal; return hung.promise; });
    render(<MorningReportsV2 scope={scope} userId={userId} {...calls} />); await flush(); await openReport();
    fireEvent.change(screen.getByLabelText("Find vehicle"), { target: { value: "CHEVY-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Dealer evidence — CHEVY-01" }));
    await advance(13_000);
    expect(calls.loadReport).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText("Find vehicle")).toHaveValue("CHEVY-01");
    expect(screen.getByRole("button", { name: "Dealer evidence — CHEVY-01" })).toHaveAttribute("aria-expanded", "true");
    await advance(13_000);
    expect(screen.getByText("$49,995.00")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh report" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh report" }));
    expect(calls.loadReport).toHaveBeenCalledTimes(3);
    await advance(2_001);
    expect(screen.queryByText("$49,995.00")).not.toBeInTheDocument();
    expect(screen.getByText(/Report access expired. Rechecking/)).toBeInTheDocument();
    expect(calls.loadReport).toHaveBeenCalledTimes(3);
    await advance(13_000);
    expect(hungSignal?.aborted).toBe(true);
    expect(screen.getByRole("button", { name: "Refresh report" })).toBeEnabled();
    hung.resolve(readFixture()); await flush();
    expect(screen.queryByText("$49,995.00")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh report" })); await flush();
    expect(screen.getByText("$49,995.00")).toBeInTheDocument();
    expect(calls.loadReport).toHaveBeenCalledTimes(4);
    expect(calls.loadList).toHaveBeenCalledTimes(1);
  });

  it("aborts scope and user transitions, ignores old completions, and aborts on unmount", async () => {
    const calls = loaders(), oldRead = deferred(), newUserList = deferred();
    const nextScope = { ...scope, rooftopId: "22222222-2222-4222-8222-222222222223" };
    let oldSignal: AbortSignal | undefined, newUserSignal: AbortSignal | undefined;
    calls.loadList.mockImplementationOnce(async () => listFixture()).mockImplementationOnce(async () => listFixture([metadata()], nextScope)).mockImplementationOnce(signal => { newUserSignal = signal; return newUserList.promise; });
    calls.loadReport.mockImplementationOnce((_id, signal) => { oldSignal = signal; return oldRead.promise; }).mockImplementationOnce(async () => readFixture(nextScope));
    const view = render(<MorningReportsV2 scope={scope} userId={userId} {...calls} />); await flush(); await openReport();
    view.rerender(<MorningReportsV2 scope={nextScope} userId={userId} {...calls} />); await flush();
    expect(oldSignal?.aborted).toBe(true);
    oldRead.resolve(readFixture()); await flush();
    expect(screen.queryByText("$49,995.00")).not.toBeInTheDocument();
    await openReport(); expect(screen.getByText("$49,995.00")).toBeInTheDocument();
    view.rerender(<MorningReportsV2 scope={nextScope} userId="33333333-3333-4333-8333-333333333334" {...calls} />);
    expect(screen.queryByText("$49,995.00")).not.toBeInTheDocument();
    view.unmount(); expect(newUserSignal?.aborted).toBe(true);
    newUserList.resolve(listFixture([metadata()], nextScope)); await flush(); await advance(60_000);
    expect(calls.loadList).toHaveBeenCalledTimes(3);
    expect(calls.loadReport).toHaveBeenCalledTimes(2);
  });

  it.each(["hidden", "offline"] as const)("suppresses initial reads and aborts pending renewal while %s", async mode => {
    const visibility = vi.spyOn(document, "visibilityState", "get"), online = vi.spyOn(navigator, "onLine", "get");
    const changeEnvironment = (available: boolean) => {
      if (mode === "hidden") { visibility.mockReturnValue(available ? "visible" : "hidden"); fireEvent(document, new Event("visibilitychange")); }
      else { online.mockReturnValue(available); fireEvent(window, new Event(available ? "online" : "offline")); }
    };
    changeEnvironment(false);
    const calls = loaders(), hung = deferred(); let signal: AbortSignal | undefined;
    calls.loadReport.mockImplementationOnce(async () => readFixture()).mockImplementationOnce((_id, value) => { signal = value; return hung.promise; });
    render(<MorningReportsV2 scope={scope} userId={userId} {...calls} />); await flush();
    expect(calls.loadList).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Refresh report list" })).toBeDisabled();
    changeEnvironment(true); await flush();
    expect(calls.loadList).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh report list" })); await flush(); await openReport();
    await advance(13_000); changeEnvironment(false); await flush();
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByText("$49,995.00")).not.toBeInTheDocument();
    expect(screen.queryByText("Report for 2026-12-13")).not.toBeInTheDocument();
    await advance(60_000); changeEnvironment(true); await flush();
    expect(calls.loadReport).toHaveBeenCalledTimes(2);
    hung.resolve(readFixture()); await flush();
    expect(screen.queryByText("$49,995.00")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh report" })); await flush();
    expect(screen.getByText("$49,995.00")).toBeInTheDocument();
    expect(calls.loadReport).toHaveBeenCalledTimes(3);
  });

  it("expires list metadata during a hung refresh without starting a report read", async () => {
    const calls = loaders(), hung = deferred(); let signal: AbortSignal | undefined;
    calls.loadList.mockImplementationOnce(async () => listFixture()).mockImplementationOnce(value => { signal = value; return hung.promise; });
    render(<MorningReportsV2 scope={scope} userId={userId} {...calls} />); await flush();
    await advance(13_000);
    expect(screen.getByText("Report for 2026-12-13")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open report for 2026-12-13" })).toBeDisabled();
    await advance(2_001);
    expect(screen.queryByText("Report for 2026-12-13")).not.toBeInTheDocument();
    expect(screen.getByText(/Report access expired/)).toBeInTheDocument();
    await advance(15_000);
    expect(signal?.aborted).toBe(true);
    expect(calls.loadList).toHaveBeenCalledTimes(2);
    expect(calls.loadReport).not.toHaveBeenCalled();
  });
});
