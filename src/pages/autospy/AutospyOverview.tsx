import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import type { ReportCoverage, StaffCapabilities } from "@/lib/autospy/contracts";
import type { MonitoringSettings } from "@/lib/autospy/settings";
import { useAutospyQuery } from "@/hooks/useAutospyCapabilities";
import { SpyArtwork, SpyIcon } from "@/components/autospy/NativeAsset";
import { Banner, COVERAGE_LABEL, SpyCard, SpyHeader, SpyPage, SpyStat, fmtDateTime } from "@/components/autospy/ui";
import { MEMBER_STATE, RUN_LABEL, type MemberRow } from "./AutospyCompetitors";
import { MonitoringForm, defaultsFrom } from "./MonitoringForm";

interface OverviewResponse {
  oem: string;
  watchlist: { status: string; version: number; radiusMiles: number; activatedAt: string | null } | null;
  dealers: MemberRow[];
  counts: { eligible: number; competitive: number; reviewPrice: number; needsEvidence: number };
  lastReport: { id: string; version: number; localDate: string; coverage: ReportCoverage; eventCount: number; impactCount: number } | null;
}

export function AutospyOverview({ caps }: { caps: StaffCapabilities }) {
  const q = useAutospyQuery<OverviewResponse>("overview");
  const d = q.data;
  const setup = caps.setupRequired || !d?.watchlist || d.watchlist.status !== "active";
  const monitored = (d?.dealers ?? []).filter((m) => m.state === "active");
  const pending = (d?.dealers ?? []).filter((m) => m.state === "pending");
  const behind = monitored.filter((m) => m.lastRun && m.lastRun.status !== "fresh" && m.lastRun.status !== "no_new_observation");

  return (
    <SpyPage>
      <SpyHeader caps={caps} eyebrow={d?.oem} title="Overview" description="Competitor pricing for your new vehicles, from the dealerships you selected."
        actions={caps.canViewComparisons && !setup ? <Link to="/inventory?condition=new&view=autospy" className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-adm-primary px-5 text-[16px] font-semibold text-white hover:bg-adm-primary-hover"><SpyIcon name="compare" size={20} /> Open pricing view</Link> : undefined} />
      {q.isPending ? <p className="text-[15px] text-adm-muted">Loading overview...</p> : q.isError ? <Banner tone="warning">The overview could not be loaded.</Banner> : setup ? (
        <SpyCard className="flex flex-col items-center gap-3 py-10 text-center">
          <SpyArtwork name="baseline" />
          <h2 className="text-[24px] font-bold">{d?.watchlist ? "Finish setup to start monitoring" : "Set up your competitor watchlist"}</h2>
          <p className="max-w-[600px] text-[16px] text-adm-muted">Choose the dealerships to watch, set your morning briefing, then start. The first observation sets a baseline; changes start with the next one.</p>
          {caps.canManageCompetitors ? <Link to="/autospy/setup" className="inline-flex min-h-[52px] items-center rounded-xl bg-adm-primary px-7 text-[18px] font-semibold text-white">Start setup</Link> : <p className="text-[15px]">Ask a manager to finish setup.</p>}
        </SpyCard>
      ) : (
        <>
          {d!.lastReport && caps.canViewReports && (
            <Link to={`/autospy/reports/${encodeURIComponent(d!.lastReport.id)}?v=${d!.lastReport.version}`} className="flex flex-wrap items-center gap-4 rounded-xl border border-[#C9D8F6] bg-[#EEF3FD] px-5 py-4 hover:bg-[#E3ECFC]">
              <SpyIcon name="sunrise" size={32} />
              <div className="min-w-0 flex-1">
                <p className="text-[18px] font-bold">Morning briefing, {new Date(`${d!.lastReport.localDate}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}</p>
                <p className="text-[15px]">{d!.lastReport.eventCount} competitor price change{d!.lastReport.eventCount === 1 ? "" : "s"} · {d!.lastReport.impactCount} of your vehicles affected</p>
              </div>
              <span className={cn("rounded-lg px-3 py-1 text-[15px] font-semibold", d!.lastReport.coverage === "complete" ? "bg-[#DCF5E3] text-[#15803D]" : "bg-[#FDF0D5] text-[#7A3E00]")}>{COVERAGE_LABEL[d!.lastReport.coverage]}</span>
              <SpyIcon name="chevron-right" size={20} />
            </Link>
          )}
          {behind.length > 0 && <Banner tone="warning">{behind.map((m) => m.autospy_directory?.name).join(", ")} returned older or no data on the last collection. Positions that depend on them are marked.</Banner>}
          {caps.canViewComparisons && (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <SpyStat label="New vehicles" value={d!.counts.eligible} tone="info" href="/inventory?condition=new&view=autospy" />
              <SpyStat label="Competitive" value={d!.counts.competitive} tone="success" href="/inventory?condition=new&view=autospy" />
              <SpyStat label="Review price" value={d!.counts.reviewPrice} tone="warning" href="/inventory?condition=new&view=autospy" />
              <SpyStat label="Needs evidence" value={d!.counts.needsEvidence} tone="neutral" href="/inventory?condition=new&view=autospy" />
            </div>
          )}
          <SpyCard title="Watchlist health" action={caps.canManageCompetitors ? <Link to="/autospy/competitors" className="text-[15px] font-semibold text-adm-primary hover:underline">Manage competitors</Link> : undefined}>
            <p className="mb-3 text-[15px] text-adm-muted">{monitored.length} monitoring · {pending.length} baseline pending · {(d!.dealers.length - monitored.length - pending.length)} paused · {d!.watchlist!.radiusMiles}-mile search</p>
            <ul className="divide-y divide-adm-border">
              {d!.dealers.map((m) => (
                <li key={m.dealer_id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <Link to={`/autospy/competitors/${encodeURIComponent(m.dealer_id)}`} className="flex min-h-[44px] items-center gap-3 text-[16px] font-semibold hover:underline"><SpyIcon name="dealership" size={24} />{m.autospy_directory?.name}</Link>
                  <span className="flex flex-wrap items-center gap-2 text-[14px]">
                    <span className={cn("rounded-md px-2 py-0.5 font-semibold", MEMBER_STATE[m.state].cls)}>{MEMBER_STATE[m.state].label}</span>
                    <span className="text-adm-muted">{m.lastRun ? `${RUN_LABEL[m.lastRun.status] ?? m.lastRun.status}, ${fmtDateTime(m.lastRun.completed_at)}` : "Not yet collected"}</span>
                  </span>
                </li>
              ))}
            </ul>
          </SpyCard>
        </>
      )}
    </SpyPage>
  );
}

export function AutospySettings({ caps }: { caps: StaffCapabilities }) {
  const q = useAutospyQuery<{ watchlist: { version: number; status: string } | null; settings: Partial<MonitoringSettings> }>("watchlist_get");
  return (
    <SpyPage>
      <SpyHeader caps={caps} eyebrow="Settings" title="Set your morning briefing" description="When the briefing arrives, what it includes and which staff receive it."
        actions={<Link to="/autospy/settings/admin" className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-adm-primary bg-adm-surface px-4 text-[15px] font-semibold text-adm-primary hover:bg-adm-selected"><SpyIcon name="settings" size={20} /> Administration</Link>} />
      {q.isPending ? <p className="text-[15px] text-adm-muted">Loading settings...</p> : q.isError ? <Banner tone="warning">Settings could not be loaded.</Banner> : !q.data?.watchlist ? (
        <Banner action={<Link to="/autospy/setup" className="min-h-[44px] rounded-lg bg-adm-primary px-4 py-2.5 text-white">Start setup</Link>}>Choose competitors first. Settings belong to a watchlist.</Banner>
      ) : (
        <MonitoringForm key={q.data.watchlist.version} caps={caps} initial={defaultsFrom(q.data.settings)} version={q.data.watchlist.version} footer={(save, dirty, saving) => (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-adm-border pt-4">
            <p className="flex items-center gap-2 text-[15px] text-adm-muted"><SpyIcon name="info" size={20} /> Report includes the latest available source observations. An overnight check may return older data.</p>
            <button type="button" disabled={!dirty || saving} onClick={() => void save()} className="inline-flex min-h-[52px] items-center rounded-xl bg-adm-primary px-7 text-[18px] font-semibold text-white disabled:opacity-60">{saving ? "Saving..." : dirty ? "Save settings" : "Saved"}</button>
          </div>
        )} />
      )}
    </SpyPage>
  );
}
