import { Link, useParams } from "react-router-dom";
import { formatMoney } from "@/lib/autospyNational/engine";
import { DealerShell, PageTitle, Wordmark } from "@/components/autospyNational/Shell";
import { DivergingChart, StatusLegend } from "@/components/autospyNational/charts";
import { Btn, Card, CardHeader, Icon, Kpi, Money, Notice, StatusChip, VehicleArt, fmtDate, fmtTime } from "@/components/autospyNational/ui";
import { StateBanner, groupRowsToChart } from "./DashboardScreens";
import { MODE_LABEL, usePreview } from "./data";
import { M_FOCUS, MButton, MCard, MStack, useIsMobile } from "@/components/autospyNational/mobile";
import { MInfo, MLinkList, MSection, MStats, MTitle, MVehicleList } from "@/components/autospyNational/mobileDealer";

const HISTORY = [
  { id: "RPT-20270112-r1", date: "2027-01-12T07:00:00-05:00", material: null as number | null, note: "This snapshot" },
  { id: "RPT-20270111-r1", date: "2027-01-11T07:00:00-05:00", material: 5, note: "Published 7:00 AM" },
  { id: "RPT-20270110-r2", date: "2027-01-10T07:42:00-05:00", material: 6, note: "Revision 2 after delayed source (revision 1 kept)" },
  { id: "RPT-20270109-r1", date: "2027-01-09T07:00:00-05:00", material: 7, note: "Published 7:00 AM" },
];

export function Reports() {
  const { groups, summary, snapshot, keep, mode } = usePreview();
  const reportId = `RPT-${snapshot.businessDate.replace(/-/g, "")}-r${snapshot.revision}`;
  const isMobile = useIsMobile();
  if (isMobile) {
    const mobileUrl = keep(`/reports/${reportId}/mobile`);
    return (
      <DealerShell title="Daily Reports">
        <MTitle title="Daily reports" sub={`${fmtDate(snapshot.asOf)} · ${fmtTime(snapshot.asOf)}`} />
        <MStack>
          <StateBanner />
          <MStats
            items={[
              { label: "Needs review", value: summary.material, sub: "Vehicles", valueClass: "text-[#B4233C]", to: keep("/decisions") },
              { label: "Gross opportunity", value: formatMoney(summary.grossOpportunity), sub: "Estimated", valueClass: "text-[#8A6418]" },
            ]}
          />
          <MLinkList
            label="Reports"
            height={58}
            rows={[
              { key: "report", icon: "report", title: "Morning pricing report", sub: `Current snapshot · ${summary.total} vehicles`, to: mobileUrl },
              { key: "history", icon: "history", title: "Report history", sub: "No earlier snapshots in demo" },
              { key: "mail", icon: "mail", title: "Mobile email preview", sub: "Delivery disabled in demo", to: mobileUrl },
            ]}
          />
          <MSection title="Top group disadvantages" />
          <MVehicleList
            label="Top group disadvantages"
            items={groups
              .filter((g) => g.status === "behind" && g.worst)
              .slice(0, 3)
              .map((g) => ({
                key: g.key,
                art: g.worst!.vehicle.art,
                name: g.key,
                sub: `${g.worst!.vehicle.stock} · ${formatMoney(g.worst!.vehicle.advertised)}`,
                value: g.worstGap,
                to: keep(`/inventory/model/${encodeURIComponent(g.key)}`),
              }))}
          />
          <MButton to={mobileUrl}>Open morning report</MButton>
        </MStack>
      </DealerShell>
    );
  }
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
  const isMobile = useIsMobile();
  if (isMobile)
    return (
      <DealerShell title="Morning pricing report">
        <MTitle title="Morning pricing report" sub={`${fmtDate(snapshot.asOf)} · ${fmtTime(snapshot.asOf)}`} />
        <MStack>
          <StateBanner />
          <MStats
            items={[
              { label: "Review", value: summary.material, sub: "Vehicles", valueClass: "text-[#B4233C]" },
              { label: "Gross opportunity", value: formatMoney(summary.grossOpportunity), sub: "Estimated", valueClass: "text-[#8A6418]" },
            ]}
          />
          <MSection title="Your priorities" />
          {groups
            .filter((g) => g.status === "behind")
            .slice(0, 3)
            .map((g) => (
              <MCard key={g.key} className="overflow-hidden">
                <Link to={keep(`/inventory/model/${encodeURIComponent(g.key)}`)} className={`relative block h-[92px] px-3.5 pt-[9px] ${M_FOCUS}`}>
                  <span aria-hidden="true" className="absolute bottom-[9px] left-0 top-[9px] w-1 rounded-r-full bg-[#B4233C]" />
                  <span className="flex justify-between gap-2">
                    <span className="text-[14.5px] font-bold leading-5 text-[#112535]">{g.key}</span>
                    <Money cents={g.worstGap} signed className="text-[16px] font-bold leading-5 text-[#B4233C]" />
                  </span>
                  <span className="mt-1 block pr-6 text-[12.5px] leading-[17px] text-[#5B6676]">
                    Worst eligible VIN is behind. Review {g.total} vehicles in this group and compare source evidence.
                  </span>
                </Link>
              </MCard>
            ))}
          <MButton to={keep("/decisions")}>Review today’s decisions</MButton>
          <MInfo>Email preview only. No delivery or live notifications.</MInfo>
        </MStack>
      </DealerShell>
    );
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
