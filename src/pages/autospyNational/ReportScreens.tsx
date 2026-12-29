import { Link, useParams } from "react-router-dom";
import { formatMoney } from "@/lib/autospyNational/engine";
import { DealerShell, PageTitle, Wordmark } from "@/components/autospyNational/Shell";
import { DivergingChart, StatusLegend } from "@/components/autospyNational/charts";
import { Btn, Card, CardHeader, Icon, Kpi, Money, Notice, StatusChip, VehicleArt, fmtDate, fmtTime } from "@/components/autospyNational/ui";
import { StateBanner, groupRowsToChart } from "./DashboardScreens";
import { MODE_LABEL, usePreview } from "./data";

const HISTORY = [
  { id: "RPT-20270112-r1", date: "2027-01-12T07:00:00-05:00", material: null as number | null, note: "This snapshot" },
  { id: "RPT-20270111-r1", date: "2027-01-11T07:00:00-05:00", material: 5, note: "Published 7:00 AM" },
  { id: "RPT-20270110-r2", date: "2027-01-10T07:42:00-05:00", material: 6, note: "Revision 2 after delayed source (revision 1 kept)" },
  { id: "RPT-20270109-r1", date: "2027-01-09T07:00:00-05:00", material: 7, note: "Published 7:00 AM" },
];

export function Reports() {
  const { groups, summary, snapshot, keep, mode } = usePreview();
  const reportId = `RPT-${snapshot.businessDate.replace(/-/g, "")}-r${snapshot.revision}`;
  return (
    <DealerShell title="Daily Reports">
      <PageTitle title="Daily Reports" sub="Immutable morning reports. Each revision is read-only and pinned to one snapshot." />
      <div className="grid gap-3">
        <StateBanner />
        <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Card className="p-4">
            <CardHeader
              title={`Morning report · ${fmtDate(snapshot.asOf)}`}
              sub={`${reportId} · snapshot ${snapshot.id} rev ${snapshot.revision} · published ${fmtTime(snapshot.asOf)}`}
              right={
                <Btn to={keep(`/reports/${reportId}/mobile`)} icon="mail">
                  Mobile email view
                </Btn>
              }
            />
            <div className="mt-3 grid grid-cols-2 gap-3 2xl:grid-cols-4">
              <Kpi icon="alert" iconTone="red" accent="#B4233C" label="Vehicles to review" value={summary.material} valueClass="text-[#B4233C]" sub="In this snapshot" />
              <Kpi icon="coins" iconTone="gold" accent="#B7862B" label="Gross opportunity (est.)" value={formatMoney(summary.grossOpportunity)} valueClass="text-[#7A5713]" sub="Not realized" />
              <Kpi icon="target" iconTone="teal" label="Competitive" value={`${summary.competitive} / ${summary.eligible}`} valueClass="text-[#112535]" sub="Eligible vehicles" />
              <Kpi icon="shield" label="Coverage" value={`${snapshot.sourceCoverage.checked} / ${snapshot.sourceCoverage.approved}`} valueClass="text-[#112535]" sub="Approved competitors" />
            </div>
            <div className="mt-3">
              <DivergingChart compact rows={groupRowsToChart(groups, (g) => keep(`/inventory/model/${encodeURIComponent(g.key)}`), MODE_LABEL[mode].short)} metricLabel={MODE_LABEL[mode].short} />
            </div>
            <StatusLegend className="mt-2" />
            <Notice>The report publishes without waiting for manager decisions. Delivery by email or notification is a separate, authorized step and is off in this preview.</Notice>
          </Card>
          <Card className="p-4">
            <CardHeader title="Report history" sub="Read-only revisions" level={3} />
            <ul className="mt-2 grid gap-1">
              {HISTORY.map((h, i) => (
                <li key={h.id} className="flex items-start justify-between gap-2 border-b border-[#EEF0F3] py-3 text-[15px] last:border-0">
                  <span className="flex items-start gap-2">
                    <Icon name="calendar" tone="muted" size={20} />
                    <span>
                      <span className="block text-[16px] font-bold text-[#112535]">{fmtDate(h.date)}</span>
                      <span className="block text-[12px] text-[#5B6676]">
                        {h.id} · {h.note}
                      </span>
                    </span>
                  </span>
                  <span className="text-right text-[13px] tabular-nums">{i === 0 ? `${summary.material} to review` : `${h.material} to review`}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[12px] text-[#5B6676]">Earlier entries are synthetic history rows for the preview.</p>
          </Card>
        </div>
      </div>
    </DealerShell>
  );
}

export function MobileEmail() {
  const { reportId = "" } = useParams();
  const { groups, summary, snapshot, keep } = usePreview();
  const top = [...groups.filter((g) => g.status === "behind"), ...groups.filter((g) => g.status === "gross")];
  return (
    <div className="min-h-screen bg-[#E9EDF0] py-4" style={{ fontFamily: "Inter, -apple-system, system-ui, sans-serif" }}>
      <div className="mx-auto w-full max-w-[430px] overflow-hidden bg-white text-[#263746] sm:rounded-xl sm:border sm:border-[#D0D5DD]">
        <div className="flex items-center justify-between bg-[#112535] px-4 py-3">
          <Wordmark size={22} />
          <span className="rounded bg-white/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-white">Demo</span>
        </div>
        <div className="p-4">
          <p className="text-[13px] text-[#5B6676]">
            {fmtDate(snapshot.asOf)} · {snapshot.rooftopName}
          </p>
          <h1 className="mt-1 text-[26px] font-extrabold leading-8 tracking-tight text-[#112535]">
            {summary.material} vehicles need pricing review, with {formatMoney(summary.grossOpportunity)} in potential gross retention.
          </h1>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-[#D0D5DD] p-3">
              <Icon name="alert" tone="red" size={28} />
              <div className="mt-1 text-[32px] font-extrabold leading-10 tabular-nums text-[#B4233C]">{summary.material}</div>
              <div className="text-[14px] font-semibold text-[#344054]">To review</div>
            </div>
            <div className="rounded-lg border border-[#D0D5DD] p-3">
              <Icon name="coins" tone="gold" size={28} />
              <div className="mt-1 text-[32px] font-extrabold leading-10 tabular-nums text-[#7A5713]">{formatMoney(summary.grossOpportunity)}</div>
              <div className="text-[14px] font-semibold text-[#344054]">Estimated, not realized</div>
            </div>
          </div>
          <h2 className="mt-4 text-[20px] font-extrabold text-[#112535]">Priorities</h2>
          <ul className="mt-2 grid gap-2">
            {top.map((g) => (
              <li key={g.key}>
                <Link to={keep(`/inventory/model/${encodeURIComponent(g.key)}`)} className="grid min-h-[44px] grid-cols-[104px_minmax(0,1fr)_20px] items-center gap-3 rounded-xl border border-[#D0D5DD] p-2.5">
                  <VehicleArt art={g.worst?.vehicle.art ?? null} size="thumbnail" label={g.key} className="w-[104px]" />
                  <span>
                    <span className="flex items-center justify-between gap-1">
                      <span className="text-[17px] font-bold text-[#112535]">{g.key}</span>
                      <Money cents={g.worstGap} signed className="text-[18px] font-extrabold" />
                    </span>
                    <StatusChip status={g.status} compact />
                  </span>
                  <Icon name="chevron" tone="muted" size={20} />
                </Link>
              </li>
            ))}
          </ul>
          <Link to={keep("/reports")} className="mt-4 flex min-h-[56px] items-center justify-center gap-2 rounded-xl bg-[#006B60] text-[17px] font-bold text-white">
            Open full report
            <Icon name="external" tone="white" size={20} />
          </Link>
          <p className="mt-3 text-[12px] leading-4 text-[#5B6676]">
            Links open the signed-in report. This email carries no customer details, costs or gross figures beyond the estimate above. {reportId} · {snapshot.sourceCoverage.checked} of {snapshot.sourceCoverage.approved} approved competitors checked. Synthetic preview; not sent.
          </p>
        </div>
      </div>
    </div>
  );
}
