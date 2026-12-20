import { Link, useParams, useSearchParams } from "react-router-dom";
import type { MorningReport, PriceChange, StaffCapabilities } from "@/lib/autospy/contracts";
import { formatCents } from "@/lib/autospy/money";
import { escapeCsvCell } from "@/lib/csvSafe";
import { useAutospyQuery } from "@/hooks/useAutospyCapabilities";
import { SpyArtwork, SpyIcon } from "@/components/autospy/NativeAsset";
import { Banner, COVERAGE_LABEL, DropChip, SpyCard, SpyHeader, SpyPage, SpyStat, fmtDateTime, shortVin } from "@/components/autospy/ui";

export type Build = { year?: number | null; make?: string | null; model?: string | null; trim?: string | null; stock?: string | null };
type ReportDoc = MorningReport & { allClear?: boolean };

const COVERAGE_STATUS: Record<string, { text: string; cls: string }> = {
  fresh: { text: "Fresh", cls: "text-[#15803D]" },
  stale: { text: "Older data · excluded from current rank", cls: "text-[#B45309]" },
  no_new_observation: { text: "No new observation · excluded from current rank", cls: "text-[#B45309]" },
  failed: { text: "Collection failed · excluded from current rank", cls: "text-[#B91C1C]" },
  baseline_pending: { text: "Monitoring pending", cls: "text-adm-muted" },
  paused: { text: "Paused", cls: "text-adm-muted" },
};
interface ReportResponse {
  report: ReportDoc;
  version: number;
  generatedAt: string;
  delivery: Array<{ channel: string; status: string; attempts: number; sent_at: string | null; recipient_user_id: string }>;
  builds: Record<string, Build>;
  dealerNames: Record<string, string>;
}
interface ReportListRow { id: string; version: number; local_date: string; coverage: MorningReport["coverage"]; generated_at: string }

const tzAbbr = (tz: string, at: Date) =>
  new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? tz;

function deliveryLabel(r: ReportDoc) {
  const [y, m, d] = r.localDate.split("-").map(Number);
  const [hh, mm] = r.deliveryRequestedLocalTime.split(":").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, 12));
  const day = date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const time = `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${hh < 12 ? "AM" : "PM"}`;
  return `${day}, ${time} ${tzAbbr(r.timezone, date)}`;
}

const buildTitle = (b: Build | undefined) => ({
  model: [b?.model, b?.trim].filter(Boolean).join(" ").toUpperCase() || "Vehicle",
  line: [b?.year, b?.make].filter(Boolean).join(" ").toUpperCase(),
});

function exportCsv(r: ReportDoc, builds: Record<string, Build>, names: Record<string, string>) {
  const rows = [
    ["Report", "Version", "Competitor", "VIN", "Vehicle", "Previous", "Current", "Change", "Observed from", "Observed to", "Your matching vehicles"],
    ...r.events.map((e) => {
      const b = builds[e.newObservationId];
      return [r.id, r.version, names[e.competitorRooftopId] ?? e.competitorRooftopId, e.vin, [b?.year, b?.make, b?.model, b?.trim].filter(Boolean).join(" "),
        (e.oldCents / 100).toFixed(2), (e.newCents / 100).toFixed(2), ((e.newCents - e.oldCents) / 100).toFixed(2), e.observedWindow.from, e.observedWindow.to, e.affectedOwnListingIds.length];
    }),
  ];
  const url = URL.createObjectURL(new Blob([rows.map((r2) => r2.map((c) => escapeCsvCell(c)).join(",")).join("\n")], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `autospy-report-${r.localDate}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function ReportBadges({ reportId, version }: { reportId: string; version?: number }) {
  const q = useAutospyQuery<ReportResponse>("report_get", version ? { reportId, version } : { reportId });
  if (!q.data) return null;
  const r = q.data.report;
  const fresh = r.freshDealerIds.length;
  const total = r.selectedDealerIds.length;
  return (
    <div className="flex flex-col items-end gap-2">
      <span className="inline-flex min-h-[52px] items-center gap-3 rounded-xl border border-adm-border bg-adm-surface px-5 text-[18px] font-bold"><SpyIcon name="calendar" size={24} /> {deliveryLabel(r)}</span>
      <span className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[17px] font-bold ${fresh === total ? "bg-[#DCF5E3] text-[#15803D]" : "bg-[#FDF0D5] text-[#7A3E00]"}`}><SpyIcon name="refresh" size={20} /> {fresh} of {total} competitors updated</span>
    </div>
  );
}

export function ReportView({ caps, reportId, version, hideTitle = false }: { caps: StaffCapabilities; reportId: string; version?: number; hideTitle?: boolean }) {
  const q = useAutospyQuery<ReportResponse>("report_get", version ? { reportId, version } : { reportId });
  if (q.isPending) return <p className="text-[15px] text-adm-muted">Loading report...</p>;
  if (q.isError || !q.data) return <Banner tone="warning">This report could not be loaded. Nothing was changed.</Banner>;
  const { report: r, builds, dealerNames } = q.data;
  const nameOf = (id: string) => dealerNames[id] ?? "Selected dealer";
  const fresh = r.freshDealerIds.length;
  const total = r.selectedDealerIds.length;
  const behind = [...r.staleDealerIds, ...r.failedDealerIds];
  const drops = r.events.filter((e) => e.classification === "price_decrease");
  const other = r.events.length - drops.length;
  const windowFrom = r.events.map((e) => e.observedWindow.from).sort()[0];
  const windowTo = r.events.map((e) => e.observedWindow.to).sort().pop();

  return (
    <div className="flex flex-col gap-5">
      {!hideTitle && <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-[32px] font-bold leading-[40px] tracking-[-0.01em] sm:text-[40px] sm:leading-[48px]">Competitor price movement</h2>
          <p className="mt-1 text-[18px] text-adm-muted">Changes since the previous fresh observation — supporting intelligence, not your current inventory price position</p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <span className="inline-flex min-h-[52px] items-center gap-3 rounded-xl border border-adm-border bg-adm-surface px-5 text-[18px] font-bold">
            <SpyIcon name="calendar" size={24} /> {deliveryLabel(r)}
          </span>
          <span className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[17px] font-bold ${fresh === total ? "bg-[#DCF5E3] text-[#15803D]" : "bg-[#FDF0D5] text-[#7A3E00]"}`}>
            <SpyIcon name="refresh" size={20} /> {fresh} of {total} competitors updated
          </span>
        </div>
      </div>}

      <section aria-label="Current competitive price position" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-adm-border bg-adm-surface p-4">
        <div><h3 className="text-[18px] font-bold">Current inventory price position</h3><p className="text-[15px] text-adm-muted">Compare your current new-vehicle prices against your selected same-OEM dealerships, even when no competitor prices changed.</p></div>
        {caps.canViewComparisons && <Link to="/inventory?condition=new&view=autospy" className="inline-flex min-h-[44px] items-center rounded-lg bg-adm-primary px-4 font-semibold text-white hover:bg-adm-primary-hover">View current price position</Link>}
      </section>
      {r.coverage !== "complete" && (
        <Banner tone="warning">
          {r.coverage === "baseline_pending"
            ? "The first observation is still being taken. Changes start with the next fresh observation."
            : behind.length
              ? `${behind.map(nameOf).join(", ")} ${behind.length === 1 ? "has" : "have"} older data. Competitor change coverage is incomplete; current inventory price position must be assessed separately.`
              : "No competitor returned new data. Competitor change coverage is incomplete; current inventory price position must be assessed separately."}
        </Banner>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <SpyStat label="Observed price drops" value={drops.length} tone="info" icon="down" />
        <SpyStat label="Distinct affected vehicles" value={r.distinctAffectedOwnListingIds.length} tone="success" icon="car" />
        <SpyStat label="Other observed changes" value={other} tone="warning" icon="alert" hint="Increases and changed offers" />
      </div>

      {r.events.length === 0 ? (
        <SpyCard className="flex flex-col items-center gap-3 py-10 text-center">
          <SpyArtwork name={r.allClear ? "no-changes" : "coverage-incomplete"} />
          <p className="text-[18px] font-bold">{r.allClear ? "No new price changes at your selected competitors." : "No changes found in the data that arrived."}</p>
          <p className="max-w-[560px] text-[15px] text-adm-muted">No new price changes does not establish competitive pricing. Review every current inventory price against comparable vehicles at your selected same-OEM dealerships.</p>
          {!r.allClear && <p className="max-w-[560px] text-[15px] text-adm-muted">Not every selected competitor returned fresh data; the change report is incomplete.</p>}
        </SpyCard>
      ) : (
        <>
          <Banner>
            {r.events.length} competitor VIN{r.events.length === 1 ? "" : "s"} changed; {r.distinctAffectedOwnListingIds.length} distinct vehicle{r.distinctAffectedOwnListingIds.length === 1 ? "" : "s"} on your lot match{r.distinctAffectedOwnListingIds.length === 1 ? "es" : ""} those offers.
          </Banner>
          <div className="overflow-x-auto rounded-xl border border-adm-border bg-adm-surface">
            <table className="w-full min-w-[980px] border-collapse text-left">
              <caption className="sr-only">Competitor price changes in this report</caption>
              <thead className="text-[17px] font-bold">
                <tr className="border-b border-adm-border">
                  <th scope="col" className="px-5 py-3">Competitor VIN</th>
                  <th scope="col" className="px-4 py-3">Vehicle</th>
                  <th scope="col" className="px-4 py-3">Previous</th>
                  <th scope="col" className="px-4 py-3">Current</th>
                  <th scope="col" className="px-4 py-3">Change</th>
                  <th scope="col" className="px-4 py-3">Your matches</th>
                  <th scope="col" className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {r.events.map((e: PriceChange) => {
                  const t = buildTitle(builds[e.newObservationId]);
                  return (
                    <tr key={e.id} className="border-b border-adm-border last:border-b-0">
                      <td className="px-5 py-3">
                        <span className="block text-[17px] font-bold">{nameOf(e.competitorRooftopId)}</span>
                        <span className="text-[15px] text-adm-muted">VIN {shortVin(e.vin)}</span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <span className="inline-flex h-[50px] w-[80px] items-center justify-center rounded-md bg-[#EEF1F5]"><SpyIcon name="car" size={24} /></span>
                          <div>
                            <span className="block text-[16px] font-bold">{t.model}</span>
                            <span className="text-[14px] text-adm-muted">{t.line}</span>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[19px] font-bold tabular-nums">{formatCents(e.oldCents)}</td>
                      <td className="px-4 py-3 text-[19px] font-bold tabular-nums">{formatCents(e.newCents)}</td>
                      <td className="px-4 py-3">
                        {e.classification === "price_decrease" ? <DropChip cents={-e.decreaseCents} /> : <span className="text-[15px] font-semibold">{e.classification === "price_increase" ? `Up ${formatCents(e.newCents - e.oldCents)}` : "Changed offer"}</span>}
                      </td>
                      <td className="px-4 py-3 text-[15px] leading-[20px]">
                        {e.affectedOwnListingIds.length === 0 ? "No matching vehicles" : `${e.affectedOwnListingIds.length} matching vehicle${e.affectedOwnListingIds.length === 1 ? "" : "s"}`}
                      </td>
                      <td className="px-4 py-3">
                        <Link to={`/autospy/changes/${encodeURIComponent(e.id)}`} className="inline-flex min-h-[44px] items-center rounded-lg bg-adm-primary px-5 text-[16px] font-semibold text-white hover:bg-adm-primary-hover">View impact</Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <SpyCard title="Competitor coverage">
        <ul className="flex flex-col divide-y divide-adm-border">
          {(r.dealerCoverage ?? r.selectedDealerIds.map((d) => ({ dealerId: d, status: r.freshDealerIds.includes(d) ? "fresh" : r.failedDealerIds.includes(d) ? "failed" : "stale", latestObservationAt: null, reason: null }))).map((c) => {
            const label = COVERAGE_STATUS[c.status] ?? COVERAGE_STATUS.stale;
            return (
              <li key={c.dealerId} className="grid gap-1 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-center">
                <span className="text-[16px] font-medium">{nameOf(c.dealerId)}</span>
                <span className="text-[14px] text-adm-muted">{c.latestObservationAt ? `Latest observation ${fmtDateTime(c.latestObservationAt, r.timezone)}` : "No observation yet"}</span>
                <span className={`text-[14px] font-medium ${label.cls}`}>{label.text}</span>
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-[13px] text-adm-muted">Totals cover observed data from your selected competitors only, not the whole market.</p>
      </SpyCard>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-[15px] text-adm-muted">
          <SpyIcon name="clock" size={20} />
          {windowFrom ? `Latest source observations ${fmtDateTime(windowFrom, r.timezone)} to ${fmtDateTime(windowTo, r.timezone)}` : "No new source observations in this report"} · Generated {fmtDateTime(r.generatedAt, r.timezone)}
        </p>
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={() => exportCsv(r, builds, dealerNames)} className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-adm-primary bg-adm-surface px-5 text-[16px] font-semibold text-adm-primary hover:bg-adm-selected">
            <SpyIcon name="export" size={20} /> Download report
          </button>
          {caps.canManageRecipients && (
            <Link to="/autospy/settings" className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-adm-primary bg-adm-surface px-5 text-[16px] font-semibold text-adm-primary hover:bg-adm-selected">
              <SpyIcon name="settings" size={20} /> Alert settings
            </Link>
          )}
        </div>
      </div>

      {caps.canManageRecipients && q.data.delivery.length > 0 && (
        <SpyCard title="Delivery">
          <ul className="grid gap-2 text-[15px] sm:grid-cols-2">
            {q.data.delivery.map((d, i) => (
              <li key={i} className="flex items-center justify-between rounded-lg border border-adm-border px-3 py-2">
                <span>{d.channel === "email" ? "Email digest" : "In-app"}</span>
                <span className="font-semibold">{d.status === "held" ? "Held (delivery off)" : d.status === "suppressed" ? "Suppressed" : d.status === "sent" ? `Sent ${fmtDateTime(d.sent_at)}` : d.status === "failed" ? "Failed" : "Queued"}</span>
              </li>
            ))}
          </ul>
        </SpyCard>
      )}
    </div>
  );
}

export default function AutospyReports({ caps }: { caps: StaffCapabilities }) {
  const { reportId } = useParams<{ reportId?: string }>();
  const [sp] = useSearchParams();
  const list = useAutospyQuery<{ reports: ReportListRow[] }>("reports_list");
  const current = reportId ? decodeURIComponent(reportId) : list.data?.reports[0]?.id;
  const version = sp.get("v") ? Number(sp.get("v")) : undefined;
  return (
    <SpyPage>
      {current ? (
        <>
          <SpyHeader caps={caps} eyebrow="Reports" title="Competitor price movement" description="Changes since the previous fresh observation — supporting intelligence, not your current inventory price position" actions={<ReportBadges reportId={current} version={version} />} />
          <ReportView caps={caps} reportId={current} version={version} hideTitle />
        </>
      ) : list.isPending ? (
        <p className="text-[15px] text-adm-muted">Loading reports...</p>
      ) : list.isError ? (
        <Banner tone="warning">Reports could not be loaded.</Banner>
      ) : (
        <SpyCard className="flex flex-col items-center gap-3 py-10 text-center">
          <SpyArtwork name="baseline" />
          <p className="text-[18px] font-bold">No reports yet</p>
          <p className="max-w-[520px] text-[15px] text-adm-muted">The first report follows the first fresh observation after monitoring starts.</p>
        </SpyCard>
      )}
      {(list.data?.reports.length ?? 0) > 0 && (
        <SpyCard title="Report history">
          <ul className="divide-y divide-adm-border">
            {list.data!.reports.map((r) => (
              <li key={`${r.id}:${r.version}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <Link to={`/autospy/reports/${encodeURIComponent(r.id)}?v=${r.version}`} className="inline-flex min-h-[44px] items-center text-[16px] font-semibold text-adm-primary hover:underline" aria-current={current === r.id ? "page" : undefined}>
                  {new Date(`${r.local_date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}
                  {r.version > 1 ? ` · version ${r.version}` : ""}
                </Link>
                <span className={`rounded-md px-2.5 py-1 text-[14px] font-semibold ${r.coverage === "complete" ? "bg-[#DCF5E3] text-[#15803D]" : "bg-[#FDF0D5] text-[#7A3E00]"}`}>{COVERAGE_LABEL[r.coverage]}</span>
              </li>
            ))}
          </ul>
        </SpyCard>
      )}
    </SpyPage>
  );
}
