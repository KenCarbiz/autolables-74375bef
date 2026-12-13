import { useEffect, useId, useState } from "react";
import type { AutospyScope } from "@/lib/autospy/contracts";
import { oemLabel, runtimeOem } from "@/lib/autospy/oemRuntime";
import type { LiveDashboardData } from "@/lib/autospy/liveChevroletDashboardCandidate";
import {
  decodeMorningReportReadV2,
  decodeMorningReportsListV2,
  type MorningReportReadV2,
  type MorningReportsListV2,
} from "@/lib/autospy/morningReportsV2Contract";

export type MorningReportsV2Props = {
  userId: string;
  scope: AutospyScope;
  // Undefined opens the list; null represents an invalid direct-link selection.
  initialReportId?: string | null;
  loadList: (signal: AbortSignal) => Promise<unknown>;
  loadReport: (reportId: string, signal: AbortSignal) => Promise<unknown>;
};
type View = { kind: "list" } | { kind: "report"; reportId: string } | { kind: "invalid" };
type CurrentResponse =
  | { kind: "list"; value: MorningReportsListV2 }
  | { kind: "report"; value: MorningReportReadV2 };
type ReadState = "loading" | "ready" | "unavailable" | "expired" | "paused";
type ReportMetadata = MorningReportsListV2["reports"][number];
const REQUEST_TIMEOUT_MS = 15_000;
const RENEW_BEFORE_EXPIRY_MS = 2_000;
const MIN_RENEWAL_DELAY_MS = 1_000;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const positionLabels = {
  above_lowest: "Above lowest",
  at_lowest: "Tied at lowest",
  below_lowest: "Below lowest",
  insufficient_evidence: "Needs evidence",
} as const;
const statusLabels = { ready: "Ready", unavailable: "Unavailable", expired: "Expired", superseded: "Superseded" } as const;
const statusDescriptions = {
  ready: "Opening this report rechecks access and source evidence.",
  unavailable: "Current source evidence is unavailable for this publication.",
  expired: "This publication’s evidence window has expired.",
  superseded: "This publication no longer matches the current report settings or selected dealer group.",
} as const;
const reasonLabels: Record<string, string> = {
  subject_price_not_current: "The store’s advertised price is not current.",
  subject_identity_or_price_unavailable: "The vehicle identity or advertised price is unavailable.",
  factory_identity_unverified: "Factory build evidence is not verified.",
  no_qualified_comparables: "No qualified comparable vehicles are available.",
  excluded_price_basis_or_conditions: "Some offers have an unqualified price basis or conditions.",
};
const money = (cents: number | null | undefined) => cents == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const visibleAndOnline = () => document.visibilityState === "visible" && navigator.onLine !== false;
function dateTime(value: string, timezone = "UTC") {
  try {
    return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "medium", timeZone: timezone }).format(new Date(value));
  } catch {
    return new Date(value).toISOString();
  }
}
function responseDeadline(response: CurrentResponse) {
  return response.kind === "list" ? Date.parse(response.value.validUntil) : Math.min(
    Date.parse(response.value.validUntil), Date.parse(response.value.metadata.expiresAt), Date.parse(response.value.data.validUntil),
  );
}
function initialView(reportId: string | null | undefined): View {
  if (reportId === undefined) return { kind: "list" };
  return typeof reportId === "string" && UUID.test(reportId) ? { kind: "report", reportId: reportId.toLowerCase() } : { kind: "invalid" };
}

// Mount only within authenticated, capability-gated navigation. Each user/store
// gets a new instance. Responses stay in component memory and are never placed
// in the fixture source, query cache, browser storage, or a report download.
export function MorningReportsV2(props: MorningReportsV2Props) {
  return <ScopedMorningReports key={JSON.stringify([props.userId, props.scope.tenantId, props.scope.rooftopId, props.scope.oem, props.initialReportId === undefined, props.initialReportId ?? null])} {...props} />;
}

function ScopedMorningReports({ userId, scope, initialReportId, loadList, loadReport }: MorningReportsV2Props) {
  const [view, setView] = useState<View>(() => initialView(initialReportId));
  const [response, setResponse] = useState<CurrentResponse | null>(null);
  const [state, setState] = useState<ReadState>("loading");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [canRead, setCanRead] = useState(visibleAndOnline);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const reportId = view.kind === "report" ? view.reportId : null;

  useEffect(() => {
    let alive = true, pending = false;
    let controller: AbortController | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    let renewalTimer: ReturnType<typeof setTimeout> | undefined;
    let requestTimer: ReturnType<typeof setTimeout> | undefined;
    const clearResponseTimers = () => {
      if (expiryTimer) clearTimeout(expiryTimer);
      if (renewalTimer) clearTimeout(renewalTimer);
    };
    const clearTimers = () => {
      clearResponseTimers();
      if (requestTimer) clearTimeout(requestTimer);
    };
    const environmentChanged = () => {
      const available = visibleAndOnline();
      setCanRead(available);
      if (available) return;
      alive = false;
      clearTimers();
      controller?.abort();
      setResponse(null);
      setState("paused");
      setBusy(false);
    };
    setResponse(null);
    setState("loading");
    setBusy(false);
    setCanRead(visibleAndOnline());
    if (view.kind === "invalid" || !userId || !scope.tenantId || !scope.rooftopId || runtimeOem(scope.oem) === null) {
      setState("unavailable");
      return;
    }

    const read = async () => {
      if (!alive || pending) return;
      environmentChanged();
      if (!alive) return;
      pending = true;
      setBusy(true);
      const requestController = new AbortController();
      controller = requestController;
      requestTimer = setTimeout(() => {
        if (!alive || controller !== requestController) return;
        alive = false;
        clearTimers();
        requestController.abort();
        setResponse(null);
        setState("unavailable");
        setBusy(false);
      }, REQUEST_TIMEOUT_MS);
      try {
        const raw = reportId ? await loadReport(reportId, requestController.signal) : await loadList(requestController.signal);
        if (!alive || requestController.signal.aborted) return;
        environmentChanged();
        if (!alive) return;
        const at = Date.now();
        let decoded: CurrentResponse | null = null;
        if (reportId) {
          const value = decodeMorningReportReadV2(raw, scope, at, reportId);
          if (value) decoded = { kind: "report", value };
        } else {
          const value = decodeMorningReportsListV2(raw, scope, at);
          if (value) decoded = { kind: "list", value };
        }
        clearResponseTimers();
        if (!decoded) {
          setResponse(null);
          setState("unavailable");
          return;
        }
        setResponse(decoded);
        setState("ready");
        const remaining = responseDeadline(decoded) - at;
        // This independent timer removes the previous response even if its
        // renewal never settles. A pending request cannot extend a lease.
        expiryTimer = setTimeout(() => {
          if (alive) { setResponse(null); setState("expired"); }
        }, remaining);
        if (remaining > MIN_RENEWAL_DELAY_MS) {
          renewalTimer = setTimeout(() => { void read(); }, Math.max(MIN_RENEWAL_DELAY_MS, remaining - RENEW_BEFORE_EXPIRY_MS));
        }
      } catch {
        if (alive && !requestController.signal.aborted) {
          clearResponseTimers();
          setResponse(null);
          setState("unavailable");
        }
      } finally {
        if (requestTimer) clearTimeout(requestTimer);
        pending = false;
        if (alive) setBusy(false);
      }
    };
    document.addEventListener("visibilitychange", environmentChanged);
    window.addEventListener("offline", environmentChanged);
    window.addEventListener("online", environmentChanged);
    void read();
    return () => {
      alive = false;
      clearTimers();
      controller?.abort();
      document.removeEventListener("visibilitychange", environmentChanged);
      window.removeEventListener("offline", environmentChanged);
      window.removeEventListener("online", environmentChanged);
    };
  }, [userId, scope.tenantId, scope.rooftopId, scope.oem, loadList, loadReport, view.kind, reportId, attempt]);

  const now = Date.now();
  const current = response && response.kind === view.kind && state === "ready" &&
    Date.parse(response.value.asOf) <= now && responseDeadline(response) > now ? response : null;
  const list = current?.kind === "list" ? current.value : null;
  const report = current?.kind === "report" ? current.value : null;
  const refresh = () => {
    if (view.kind === "invalid" || busy || !visibleAndOnline()) return;
    setResponse(null);
    setState("loading");
    setAttempt(value => value + 1);
  };
  const changeView = (next: View) => {
    setResponse(null);
    setState("loading");
    setSearch("");
    setFilter("all");
    setView(next);
  };
  const openReport = (metadata: ReportMetadata) => {
    if (busy || !list || !visibleAndOnline() || metadata.status !== "ready" || Date.parse(metadata.expiresAt) <= Date.now()) return;
    changeView({ kind: "report", reportId: metadata.reportId });
  };
  const notice = view.kind === "invalid" ? "This report link is invalid. Return to the morning report list to choose an available report." :
    state === "paused" ? "Report access is paused while this page is hidden or offline. Refresh when you return." :
    state === "loading" ? view.kind === "list" ? "Loading authorized morning reports…" : "Checking report access and current evidence…" :
    state === "expired" || state === "ready" ? busy ? "Report access expired. Rechecking access and current evidence…" : "Report access expired. Refresh to recheck access and current evidence." :
    view.kind === "list" ? "Morning reports are unavailable for this store. Refresh to recheck access." :
    "This report is unavailable. Access or source evidence may have changed. Return to the list to see its current status.";

  const brand = oemLabel(scope.oem);
  return <section aria-label={`${brand} morning reports`} className="min-w-0 space-y-4 rounded-xl border border-adm-border bg-adm-surface p-4">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-widest text-adm-muted">{brand} · Authorized reports</p>
        <h2 className="text-2xl font-bold">Morning reports</h2>
        <p className="text-sm text-adm-muted">Published inventory comparisons with current access and evidence checks.</p>
      </div>
      <button type="button" onClick={refresh} disabled={view.kind === "invalid" || busy || state === "loading" || !canRead} className="min-h-[44px] rounded-lg border border-adm-border px-4 font-semibold">{view.kind === "list" ? "Refresh report list" : "Refresh report"}</button>
    </header>
    {view.kind !== "list" && <button type="button" onClick={() => changeView({ kind: "list" })} className="min-h-[44px] rounded-lg border border-adm-border px-3 text-sm font-semibold">Back to morning reports</button>}
    {!current && <p role="status" className="rounded-lg border border-adm-border p-3 text-sm">{notice}</p>}
    {list && <>
      <p className="text-xs text-adm-muted">List checked <time dateTime={list.asOf}>{dateTime(list.asOf)} UTC</time>. Ready reports can be opened here immediately.</p>
      <div className="space-y-3" aria-label="Published morning reports">
        {list.reports.map(metadata => {
          const status = metadata.status === "ready" && Date.parse(metadata.expiresAt) <= now ? "expired" : metadata.status;
          return <article key={metadata.reportId} className="space-y-3 rounded-lg border border-adm-border p-4">
            <header className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold">Report for {metadata.localDate}</h3><p className="text-xs text-adm-muted">{metadata.timezone}</p></div><span className="rounded-full border border-adm-border px-3 py-1 text-xs font-semibold">{statusLabels[status]}</span></header>
            <PublicationTimes metadata={metadata} />
            <p className="text-sm text-adm-muted">{statusDescriptions[status]}</p>
            {status === "ready" && <button type="button" aria-label={`Open report for ${metadata.localDate}`} onClick={() => openReport(metadata)} disabled={busy || !canRead} className="min-h-[44px] rounded-lg bg-adm-primary px-4 font-semibold text-white">Open report</button>}
          </article>;
        })}
        {!list.reports.length && <p role="status" className="rounded-lg border border-adm-border p-4 text-sm">No morning reports have been published for this store.</p>}
      </div>
    </>}
    {report && <>
      <div className="space-y-2"><h3 className="text-lg font-semibold">Report for {report.metadata.localDate}</h3><PublicationTimes metadata={report.metadata} />
        <p className="text-xs text-adm-muted">Access and sources rechecked <time dateTime={report.data.asOf}>{dateTime(report.data.asOf, report.metadata.timezone)}</time> · {report.metadata.timezone}. Individual price observation times are shown below.</p>
      </div>
      <InventoryReport data={report.data} timezone={report.metadata.timezone} search={search} setSearch={setSearch} filter={filter} setFilter={setFilter} />
    </>}
  </section>;
}

function PublicationTimes({ metadata }: { metadata: ReportMetadata }) {
  return <dl className="grid gap-2 text-sm sm:grid-cols-3">
    <div><dt className="text-xs text-adm-muted">Published</dt><dd><time dateTime={metadata.publishedAt}>{dateTime(metadata.publishedAt, metadata.timezone)}</time></dd></div>
    <div><dt className="text-xs text-adm-muted">Report as of</dt><dd><time dateTime={metadata.reportAsOf}>{dateTime(metadata.reportAsOf, metadata.timezone)}</time></dd></div>
    <div><dt className="text-xs text-adm-muted">Evidence expires</dt><dd><time dateTime={metadata.expiresAt}>{dateTime(metadata.expiresAt, metadata.timezone)}</time></dd></div>
  </dl>;
}

function InventoryReport({ data, timezone, search, setSearch, filter, setFilter }: {
  data: LiveDashboardData; timezone: string; search: string; setSearch: (value: string) => void; filter: string; setFilter: (value: string) => void;
}) {
  const query = search.trim().toLowerCase();
  const rows = data.rows.filter(row => (filter === "all" || row.position === filter) && [row.stockNumber, row.vin, row.model, row.trim].join(" ").toLowerCase().includes(query));
  const brand = oemLabel(data.scope.oem);
  const cards = [
    [`${brand} inventory`, data.totals.inventory], ["Above lowest", data.totals.aboveLowest], ["Tied at lowest", data.totals.atLowest],
    ["Below lowest", data.totals.belowLowest], ["Needs evidence", data.totals.insufficientEvidence], ["Fresh dealers", `${data.coverage.freshDealers} / ${data.coverage.selectedDealers}`],
  ] as const;
  return <>
    <dl className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">{cards.map(([label, value]) => <div key={label} className="rounded-lg border border-adm-border p-3"><dt className="text-xs text-adm-muted">{label}</dt><dd className="text-xl font-bold tabular-nums">{value}</dd></div>)}</dl>
    <p className="text-sm">{data.totals.ranked} of {data.totals.inventory} {brand} vehicles ranked{data.totals.rankedPercent == null ? "" : ` (${data.totals.rankedPercent}%)`}. {data.totals.fullSelectedCoverageRanked} have full selected-dealer coverage.</p>
    <p role="status" className="text-sm">{data.coverage.state === "complete" ? "All selected dealers returned current collections." : data.coverage.state === "setup_incomplete" ? `The selected ${brand} dealer group is incomplete. Displayed ranks cover the observed subset only.` : "Selected competitor coverage is partial. Displayed ranks cover the observed subset only."}
      {data.unclassifiedOwnInventory > 0 && <> {data.unclassifiedOwnInventory} additional new inventory {data.unclassifiedOwnInventory === 1 ? "record has" : "records have"} unclassified OEM identity and {data.unclassifiedOwnInventory === 1 ? "is" : "are"} not counted as confirmed {brand}.</>}
    </p>
    <p className="text-xs text-adm-muted">Advertised headline comparisons may include unverified offer terms. This report does not authorize a price change.</p>
    <div className="flex flex-wrap gap-3">
      <label className="flex min-w-0 flex-col gap-1 text-sm">Find vehicle<input value={search} onChange={event => setSearch(event.target.value)} placeholder="Stock, VIN, model or trim" className="min-w-0 rounded border border-adm-border bg-adm-surface p-2" /></label>
      <label className="flex flex-col gap-1 text-sm">Position filter<select value={filter} onChange={event => setFilter(event.target.value)} className="rounded border border-adm-border bg-adm-surface p-2"><option value="all">All inventory</option>{Object.entries(positionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    </div>
    <p aria-live="polite" className="text-xs">{rows.length} of {data.totals.inventory} {brand} vehicles shown</p>
    {rows.map(row => <VehicleEvidence key={row.listingInstanceId} row={row} dealerNames={data.dealerNames} timezone={timezone} />)}
    {!rows.length && <p className="text-sm">{data.rows.length ? "No vehicles match this filter." : `No confirmed ${brand} vehicles are present in this report.`}</p>}
  </>;
}

function VehicleEvidence({ row, dealerNames, timezone }: { row: LiveDashboardData["rows"][number]; dealerNames: LiveDashboardData["dealerNames"]; timezone: string }) {
  const [expanded, setExpanded] = useState(false);
  const evidenceId = useId();
  const vehicle = row.stockNumber ?? row.vin;
  const reasons = row.reasons.map(reason => reasonLabels[reason]).filter(Boolean);
  return <article aria-label={`Vehicle ${vehicle}`} className="min-w-0 space-y-3 rounded-lg border border-adm-border p-3">
    <header className="flex flex-wrap justify-between gap-2"><div className="min-w-0"><p className="break-all text-xs text-adm-muted">{vehicle} · VIN {row.vin}</p><h4 className="font-semibold">{[row.year, row.model, row.trim].filter(Boolean).join(" ") || "Vehicle identity unavailable"}</h4></div><span className="text-sm font-semibold">{positionLabels[row.position]}</span></header>
    <dl className="grid grid-cols-2 gap-3 text-sm lg:grid-cols-5">
      <div><dt className="text-xs text-adm-muted">Our advertised price{!row.subjectPriceCurrent ? " (unconfirmed)" : ""}</dt><dd className="font-semibold">{money(row.ownAdvertisedCents)}</dd></div>
      <div><dt className="text-xs text-adm-muted">Lowest competitor</dt><dd className="font-semibold">{money(row.headline.lowestCompetitor?.advertisedCents)}</dd></div>
      <div><dt className="text-xs text-adm-muted">Dealer rank</dt><dd className="font-semibold">{row.headline.dealerRank ? `#${row.headline.dealerRank.position} of ${row.headline.dealerRank.denominatorIncludesSubjectDealer}` : "Unranked"}</dd></div>
      <div><dt className="text-xs text-adm-muted">VIN rank</dt><dd className="font-semibold">{row.headline.vinRank ? `#${row.headline.vinRank.position} of ${row.headline.vinRank.denominatorIncludesSubject}` : "Unranked"}</dd></div>
      <div><dt className="text-xs text-adm-muted">Gap to lowest</dt><dd className="font-semibold">{row.headline.gapToLowestCents == null ? "—" : `${row.headline.gapToLowestCents > 0 ? "+" : ""}${money(row.headline.gapToLowestCents)}`}</dd></div>
    </dl>
    <p className="text-xs text-adm-muted">{row.priceObservedAt ? <>Our price observed <time dateTime={row.priceObservedAt}>{dateTime(row.priceObservedAt, timezone)}</time></> : "Our price observation time is unavailable"} · {row.headline.comparableVinCount} comparable {row.headline.comparableVinCount === 1 ? "VIN" : "VINs"} · {row.headline.contributingDealerCount} contributing {row.headline.contributingDealerCount === 1 ? "dealer" : "dealers"}{row.headline.rankScope === "observed_subset" ? " · observed subset only" : ""}.</p>
    {reasons.length > 0 && <p className="text-sm text-adm-muted">{reasons.join(" ")}</p>}
    <button type="button" aria-expanded={expanded} aria-controls={evidenceId} onClick={() => setExpanded(value => !value)} className="min-h-[44px] rounded-lg border border-adm-border px-3 text-sm font-semibold">Dealer evidence — {vehicle}</button>
    {expanded && <div id={evidenceId} role="region" aria-label={`Dealer evidence for ${vehicle}`} className="space-y-3 border-t border-adm-border pt-3">
      {row.headline.offers.length ? <ul className="space-y-3">{row.headline.offers.map(offer => <li key={offer.evidenceId} className="flex flex-wrap justify-between gap-2 text-sm">
        <div className="min-w-0"><p className="font-semibold">{dealerNames[offer.rooftopId] ?? "Selected dealer"}</p><p className="break-all text-xs">VIN {offer.vin}</p><p className="text-xs text-adm-muted">{offer.observedAt ? <>Observed <time dateTime={offer.observedAt}>{dateTime(offer.observedAt, timezone)}</time></> : "Observation time is unavailable"}</p></div>
        <div><p className="font-semibold">{money(offer.advertisedCents)}</p><p className="text-xs text-adm-muted">{offer.offerTermsVerified ? "Verified offer terms" : "Offer terms unverified"}</p></div>
      </li>)}</ul> : <p className="text-sm">No qualified comparable evidence is available for this vehicle.</p>}
    </div>}
  </article>;
}
