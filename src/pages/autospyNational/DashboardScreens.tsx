import { useMemo, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { classify, formatMoney, gapFor, STATUS_LABEL, symmetricScale, type GroupRow, type PositionStatus, type VehiclePosition } from "@/lib/autospyNational/engine";
import { DealerShell, PageTitle } from "@/components/autospyNational/Shell";
import { DivergingChart, LedgerChart, StatusLegend, type DivergingRow } from "@/components/autospyNational/charts";
import { Btn, Card, CardHeader, Icon, Kpi, Money, Notice, STATUS_COLOR, Segmented, StatusChip, VehicleArt, fmtDate, fmtTime } from "@/components/autospyNational/ui";
import { MODE_LABEL, usePreview } from "./data";
import { OfferTable } from "./VinScreens";
import { useIsMobile } from "@/components/autospyNational/mobile";
import { MBars, MFacts, MHeroCard, MInfo, MLinkList, MSection, MStats, MTitle, MToggle, MVehicleList, gapText, MStack, MButton, mMoney } from "@/components/autospyNational/mobileDealer";

export function StateBanner() {
  const { state, snapshot, failed, dealerName, source, notices } = usePreview();
  const extra = notices.map((n) => (
    <Notice key={n} tone="unavailable" icon="alert">{n}</Notice>
  ));
  const demo = source === "demo" ? (
    <Notice tone="warn" icon="alert">
      <strong>Demonstration data.</strong> Every dealer, vehicle and price on this page is synthetic and is not a market claim.
    </Notice>
  ) : null;
  let body: ReactNode = null;
  if (state === "error")
    body = (
      <Notice tone="unavailable" icon="alert">
        <strong>Live snapshot unavailable.</strong> The market snapshot could not be read. No positions are shown rather than showing anything not from your market.
      </Notice>
    );
  else if (state === "empty" && source === "live")
    body = (
      <Notice tone="unavailable" icon="alert">
        <strong>No active competitor set.</strong> Approve competitors for this rooftop to see market positions.
      </Notice>
    );
  else if (state === "partial")
    body = (
      <Notice tone="warn" icon="alert">
        <strong>Partial scan:</strong> {snapshot.sourceCoverage.checked} of {snapshot.sourceCoverage.approved} approved competitors checked. Not checked: {failed.map(dealerName).join(", ")}{source === "demo" ? " (source timeout)" : ""}. Positions below use only checked dealers and are not a market-wide claim.
      </Notice>
    );
  else if (state === "stale")
    body = source === "live" ? (
      <Notice tone="unavailable" icon="clock">
        <strong>No current competitor check.</strong> None of the {snapshot.sourceCoverage.approved} approved competitors was checked in the last 36 hours, so no position is shown as current.
      </Notice>
    ) : (
      <Notice tone="unavailable" icon="clock">
        <strong>Today's scan has not published.</strong> Showing the previous snapshot from {fmtDate(snapshot.asOf)} at {fmtTime(snapshot.asOf)}. Nothing here is labeled fresh.
      </Notice>
    );
  if (!demo && !body && !extra.length) return null;
  return (
    <>
      {demo}
      {body}
      {extra}
    </>
  );
}

export function Skeleton({ title }: { title: string }) {
  return (
    <DealerShell title={title}>
      <div aria-busy="true" aria-live="polite">
        <p className="sr-only">Loading snapshot</p>
        <div className="mb-3 h-9 w-72 animate-pulse rounded bg-[#E4E7EC] motion-reduce:animate-none" />
        <div className="grid gap-3 md:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-[120px] animate-pulse rounded-xl bg-[#E4E7EC] motion-reduce:animate-none" />
          ))}
        </div>
        <div className="mt-3 h-[420px] animate-pulse rounded-xl bg-[#E4E7EC] motion-reduce:animate-none" />
      </div>
    </DealerShell>
  );
}

export function groupRowsToChart(groups: GroupRow[], href: (g: GroupRow) => string, metric: string): DivergingRow[] {
  return groups.map((g) => ({
    key: g.key,
    label: g.key,
    sub: `${g.eligible} eligible / ${g.total} in stock`,
    gap: g.worstGap,
    status: g.status,
    href: href(g),
    art: g.worst?.vehicle.art ?? null,
    inStock: g.total,
    tooltip: g.worst
      ? `Worst eligible VIN ${g.worst.vehicle.stock}: ${formatMoney(g.worstGap, { signed: true })} (${metric}). ${g.eligible} of ${g.total} VINs compared.`
      : "No qualifying comparison",
  }));
}

const LEGEND: [PositionStatus, string, string][] = [
  ["behind", "Behind", "(≤ -$300)"],
  ["slight", "Slightly behind", "(-$299 to -$101)"],
  ["inline", "In line", "(-$100 to +$100)"],
  ["competitive", "Competitive", "(+$101 to +$299)"],
  ["gross", "Gross-retention review", "(≥ +$300)"],
];

function MasterLegend() {
  return (
    <ul className="flex flex-wrap items-center justify-between gap-x-1 gap-y-1 text-[11px] font-medium leading-4 tracking-[-0.015em] text-[#263746] min-[1400px]:flex-nowrap" aria-label="Status legend">
      {LEGEND.map(([k, l, d]) => (
        <li key={k} className={`inline-flex items-center gap-1 ${k === "gross" ? "w-[112px] shrink-0" : "whitespace-nowrap"}`}>
          <span aria-hidden="true" className="inline-block h-[14px] w-[14px] shrink-0 rounded-full" style={{ background: STATUS_COLOR[k].bar }} />
          <span>
            {l} {d}
          </span>
        </li>
      ))}
    </ul>
  );
}

function MasterBars({ rows, metric, rowClass, axisClass = "pt-3" }: { rows: DivergingRow[]; metric: string; rowClass: string; axisClass?: string }) {
  const scale = symmetricScale(rows.map((r) => r.gap));
  const pos = (c: number) => 50 + (c / scale.maxAbs) * 50;
  return (
    <div>
      <ul aria-label={metric}>
        {rows.map((r) => {
          const g = r.gap;
          const c = STATUS_COLOR[r.status];
          const left = g === null ? 50 : Math.min(pos(g), 50);
          const width = g === null ? 0 : Math.abs(pos(g) - 50);
          const inside = width >= 16;
          return (
            <li key={r.key} className="border-b border-dashed border-[#D0D5DD]">
              <Link
                to={r.href}
                title={r.tooltip}
                aria-label={`${r.label}, ${r.sub}. ${metric} ${formatMoney(g, { signed: true })}. ${STATUS_LABEL[r.status]}. Open drilldown.`}
                className={`grid ${rowClass} grid-cols-[minmax(120px,210px)_1fr] xl:grid-cols-[187px_1fr] items-center gap-2 rounded-md hover:bg-[#F7F9FA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2FB8A6]`}
              >
                <span className="truncate text-[15px] font-extrabold uppercase tracking-tight text-[#041020] lg:text-[17px]">
                  {r.label}
                  <span className="sr-only">, {STATUS_LABEL[r.status]}</span>
                </span>
                <span className="relative h-full" aria-hidden="true">
                  <span className="absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 bg-[#263746]" />
                  {g !== null && (
                    <span className="absolute top-1/2 h-[27px] -translate-y-1/2 rounded-[5px]" style={{ left: `${left}%`, width: `${width}%`, background: c.bar, minWidth: 8 }} />
                  )}
                  {g !== null && (
                    <span
                      className="absolute top-1/2 -translate-y-1/2 whitespace-nowrap px-2 text-[17px] font-bold tabular-nums lg:text-[19px]"
                      style={
                        g < 0
                          ? inside
                            ? { left: `${left}%`, color: "#FFFFFF" }
                            : { right: `${100 - left}%`, color: r.status === "inline" ? "#263746" : "#B4233C" }
                          : inside
                            ? { right: `${100 - (left + width)}%`, color: "#FFFFFF" }
                            : { left: `${left + width}%`, color: "#17603F" }
                      }
                    >
                      {formatMoney(g, { signed: true })}
                    </span>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <div className={`grid grid-cols-[minmax(120px,210px)_1fr] gap-2 ${axisClass} xl:grid-cols-[187px_1fr]`} aria-hidden="true">
        <span />
        <span className="relative h-9 border-t border-[#263746]">
          {scale.ticks.map((t) => (
            <span key={t} className="absolute top-0 -translate-x-1/2 text-center" style={{ left: `${pos(t)}%` }}>
              <span className="mx-auto block h-2 w-px bg-[#263746]" />
              <span className="block whitespace-nowrap text-[11px] tabular-nums text-[#263746] min-[1400px]:text-[16px]">{formatMoney(t, { signed: true })}</span>
            </span>
          ))}
        </span>
      </div>
    </div>
  );
}

function FooterNote({ children, rule = false }: { children: ReactNode; rule?: boolean }) {
  return (
    <p className={`flex items-center gap-2 text-[15px] text-[#263746] ${rule ? "border-t border-[#D0D5DD] pt-3" : ""}`}>
      <Icon name="info" tone="navy" size={22} />
      {children}
    </p>
  );
}

function KpiRow() {
  const { summary, snapshot, keep } = usePreview();
  const pct = summary.competitiveShare === null ? null : Math.round(summary.competitiveShare * 100);
  const box = "flex h-full min-w-0 flex-col rounded-xl border bg-white px-4 pb-[7px] pt-[8px] min-[1400px]:px-[22px]";
  const label = "flex min-h-[36px] items-center gap-3 whitespace-nowrap text-[15px] font-bold tracking-[-0.02em] text-[#041020] min-[1400px]:text-[18px]";
  const value = "mt-[6px] whitespace-nowrap font-extrabold leading-[50px] tracking-[-0.025em] tabular-nums";
  return (
    <div className="grid grid-cols-2 gap-4 lg:h-[127px] lg:grid-cols-[278fr_281fr_293fr_293fr]">
      <Link to={keep("/decisions")} className={`${box} border-[#E57D8F] hover:bg-[#FFF8F9] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2FB8A6]`} aria-label={`Vehicles to review: ${summary.material}. ${summary.mild} slightly behind. Open decisions.`}>
        <span className={label}>
          <Icon name="alert" tone="red" size={40} />
          Vehicles to review
        </span>
        <span className={`${value} pl-[52px] text-[34px] text-[#C21F34] min-[1400px]:text-[50px]`}>{summary.material}</span>
      </Link>
      <div className={`${box} border-[#D0D5DD]`}>
        <span className={label}>
          <Icon name="coins" tone="gold" size={40} />
          Gross opportunity
        </span>
        <span className={`${value} text-[34px] text-[#B98110] min-[1400px]:pl-[7px] min-[1400px]:text-[51px]`}>{formatMoney(summary.grossOpportunity)}</span>
      </div>
      <div className={`${box} border-[#D0D5DD]`}>
        <span className={label}>
          <Icon name="bars" tone="green" size={40} />
          Competitive
        </span>
        <span className={`${value} text-[30px] text-[#17734F] min-[1400px]:pl-[7px] min-[1400px]:text-[38.5px]`}>
          {summary.competitive} of {summary.eligible} <span className="text-[22px] min-[1400px]:text-[30px]">{pct === null ? "" : `(${pct}%)`}</span>
        </span>
      </div>
      <div className={`${box} border-[#D0D5DD]`}>
        <span className={label}>
          <Icon name="check-box" tone="navy" size={36} />
          Competitor coverage
        </span>
        <span className={`${value} pl-[47px] text-[34px] text-[#041020] min-[1400px]:text-[48px]`}>
          {snapshot.sourceCoverage.checked} of {snapshot.sourceCoverage.approved}
        </span>
      </div>
    </div>
  );
}

export function Dashboard() {
  const { source,  state, summary, groups, mode, keep, positions, snapshot } = usePreview();
  const isMobile = useIsMobile();
  if (state === "loading") return <Skeleton title="Dashboard" />;
  const metric = mode === "price" ? "Comparable selling price" : "Advertised discount depth";
  if (isMobile) {
    const pct = summary.competitiveShare === null ? null : Math.round(summary.competitiveShare * 100);
    return (
      <DealerShell title="Good morning">
        <MTitle title="Good morning." />
        <MStack>
          <StateBanner />
          {summary.total === 0 ? (
            <MInfo>No eligible new inventory in this snapshot. Nothing is ranked and no totals are shown as $0.</MInfo>
          ) : (
            <>
              <MInfo tone="success">
                {summary.material} vehicles need pricing review today. {formatMoney(summary.grossOpportunity)} in estimated gross-retention opportunity.
              </MInfo>
              <MStats
                items={[
                  { label: "Vehicles to review", value: summary.material, sub: "Material disadvantages", valueClass: "text-[#B4233C]", to: keep("/decisions") },
                  { label: "Gross opportunity", value: formatMoney(summary.grossOpportunity), sub: "Estimated, not realized", valueClass: "text-[#8A6418]" },
                  { label: "Competitive", value: `${summary.competitive} / ${summary.eligible}`, sub: pct === null ? "No eligible vehicles" : `${pct}% of eligible vehicles`, valueClass: "text-[#006B60]", to: keep("/inventory/vehicles") },
                  { label: "Competitors", value: `${snapshot.sourceCoverage.checked} / ${snapshot.sourceCoverage.approved}`, sub: "Synthetic coverage" },
                ]}
              />
              <MSection title="Where you stand" />
              <MBars rows={groupRowsToChart(groups, (g) => keep(`/inventory/model/${encodeURIComponent(g.key)}`), metric)} metric={metric} />
            </>
          )}
        </MStack>
      </DealerShell>
    );
  }
  const behind = groups.filter((g) => g.status === "behind").slice(0, 2);
  const grossVin = positions.find((p) => classify(gapFor(p, mode), p.proposal) === "gross") ?? null;
  return (
    <DealerShell title="Good morning.">
      <div className="grid gap-4 lg:gap-[22px]">
        <StateBanner />
        {summary.total === 0 ? (
          <Card className="p-6">
            <CardHeader title="No eligible new inventory in this snapshot" sub="The feed returned zero active new vehicles for this rooftop. Nothing is ranked and no totals are shown as $0." />
          </Card>
        ) : (
          <>
            <div className="flex min-h-[82px] items-center justify-center gap-4 rounded-xl xl:gap-6 border border-[#BFE3DD] bg-[#E8F6F2] px-4 py-3 xl:pb-[18px] xl:pl-[30px]">
              <Icon name="target-arrow" tone="teal" size={50} />
              <p className="text-[19px] font-bold leading-7 tracking-[-0.02em] text-[#041020] lg:text-[25.75px] lg:leading-8 lg:tracking-[-0.025em]">
                <span className="text-[#0F7C68] lg:text-[31px]">{summary.material}</span> vehicles need pricing review. We&apos;ve identified <span className="text-[#0F7C68] lg:text-[31px]">{formatMoney(summary.grossOpportunity)}</span> in potential gross opportunity.
              </p>
            </div>
            <KpiRow />
            <div className="grid gap-[18px] xl:min-h-[495px] xl:grid-cols-[minmax(0,1fr)_424px]">
              <section className="flex min-w-0 flex-col rounded-xl border border-[#D0D5DD] bg-white px-[19px] pb-3 pt-[13px]">
                <h2 className="text-[24px] font-extrabold leading-8 tracking-tight text-[#041020] lg:text-[30.6px]">Where your dealership stands</h2>
                <p className="text-[15px] leading-[26px] text-[#263746] lg:text-[16.6px]">Worst eligible VIN by model and trim • {metric}</p>
                <div className="mt-[17px] xl:pr-5">
                  <MasterBars rows={groupRowsToChart(groups, (g) => keep(`/inventory/model/${encodeURIComponent(g.key)}`), metric)} metric={metric} rowClass="h-[44px] lg:h-[37.6px]" axisClass="pt-1" />
                </div>
                <div className="mt-auto pt-1">
                  <MasterLegend />
                </div>
              </section>
              <section className="rounded-xl border border-[#D0D5DD] bg-white px-5 pb-4 pt-4">
                <h2 className="pl-[2px] text-[24px] font-extrabold leading-8 tracking-tight text-[#041020] lg:text-[30.6px]">Top priorities</h2>
                <ul className="-mx-[10px] mt-6 grid gap-[13px] md:grid-cols-3 xl:grid-cols-1">
                  {behind.map((g) => (
                    <PriorityCard
                      key={g.key}
                      to={keep(`/inventory/model/${encodeURIComponent(g.key)}`)}
                      art={g.worst?.vehicle.art ?? null}
                      color={STATUS_COLOR[g.status].bar}
                      title={g.key}
                      line={`Worst group gap: ${formatMoney(g.worstGap, { signed: true })}`}
                      status={STATUS_LABEL[g.status]}
                    />
                  ))}
                  {grossVin && (
                    <PriorityCard
                      to={keep(`/decisions/${grossVin.vehicle.stock}`)}
                      art={grossVin.vehicle.art}
                      color="#1F8A5B"
                      title={`${grossVin.vehicle.stock} · ${grossVin.vehicle.model} ${grossVin.vehicle.trim} ${grossVin.vehicle.drivetrain}`}
                      line={`Gross-retention review: ${formatMoney(gapFor(grossVin, mode), { signed: true })}`}
                      status="Gross review"
                    />
                  )}
                </ul>
              </section>
            </div>
            <div className="-mt-1">
              <FooterNote>{source === "demo" ? "Demo data only. Figures based on authorized synthetic fixtures." : "Live snapshot. Stored data only; nothing is repriced automatically."}</FooterNote>
            </div>
          </>
        )}
      </div>
    </DealerShell>
  );
}

function PriorityCard({ to, art, color, title, line, status }: { to: string; art: string | null; color: string; title: string; line: string; status: string }) {
  return (
    <li>
      <Link to={to} aria-label={`${title}. ${status}. ${line}`} className="relative grid h-[107px] grid-cols-[114px_1fr] items-center gap-4 overflow-hidden rounded-xl border border-[#D0D5DD] pl-[29px] pr-1 hover:bg-[#F7F9FA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2FB8A6]">
        <span aria-hidden="true" className="absolute bottom-[14px] left-[9px] top-[14px] w-[7px] rounded-full" style={{ background: color }} />
        <span className="block w-[114px] overflow-hidden">
          <VehicleArt art={art} size="thumbnail" label={title} className="-ml-[37px] w-[188px]" />
        </span>
        <span className="min-w-0 pb-[9px]">
          <span className="block truncate text-[20px] font-extrabold leading-7 tracking-[-0.035em] text-[#041020]">{title}</span>
          <span className="block text-[15px] leading-6 text-[#263746] min-[1400px]:text-[16.3px] min-[1400px]:tracking-[-0.01em]">{line}</span>
        </span>
      </Link>
    </li>
  );
}

export function MarketPositionScreen() {
  const { source,  state, groups, positions, mode, setMode, keep, summary, snapshot } = usePreview();
  const isMobile = useIsMobile();
  if (state === "loading") return <Skeleton title="Market Position" />;
  const metric = mode === "price" ? "Comparable selling price" : "Advertised discount depth";
  if (isMobile) {
    const worst = groups.find((g) => g.worst)?.worst;
    const sameGaps = positions.length > 0 && positions.every((p) => p.priceGap === p.discountGap);
    return (
      <DealerShell title="Market Position">
        <MTitle title="Market Position" sub={`${summary.total} vehicles · ${snapshot.sourceCoverage.checked} of ${snapshot.sourceCoverage.approved} competitors`} />
        <MStack>
          <StateBanner />
          <MToggle label="Metric" value={mode} onChange={setMode} options={[{ value: "discount", label: "Discount depth" }, { value: "price", label: "Comparable price" }]} />
          <MBars tall rows={groupRowsToChart(groups, (g) => keep(`/inventory/model/${encodeURIComponent(g.key)}`), metric)} metric={metric} />
          <MInfo>
            {mode === "discount"
              ? "Red: behind · pink: slightly behind · gray: in line · green: ahead · gold: potential gross review. Tap a model to see VINs."
              : `Price advantage = lowest qualifying comparable price minus our price.${sameGaps ? " This equal-MSRP fixture has the same gaps in both modes." : ""}`}
          </MInfo>
          {mode === "discount" || !worst ? (
            <MButton to={keep("/inventory/vehicles")}>View individual vehicles</MButton>
          ) : (
            <MButton to={keep(`/inventory/${worst.vehicle.stock}/price`)}>View comparable offers</MButton>
          )}
        </MStack>
      </DealerShell>
    );
  }
  const pct = summary.competitiveShare === null ? null : Math.round(summary.competitiveShare * 100);
  const pill = "inline-flex min-h-[54px] items-center justify-center gap-3 whitespace-nowrap rounded-xl border border-[#D0D5DD] bg-white px-3 text-[15px] font-bold tracking-[-0.02em] text-[#041020] min-[1400px]:text-[16.5px]";
  const insight = (icon: string, tone: "teal" | "red" | "green" | "navy", bar: string, lead: string, text: string) => (
    <li className="relative flex min-h-[90px] items-center gap-[22px] rounded-xl border border-[#D0D5DD] pb-[10px] pl-[34px] pr-1">
      <span aria-hidden="true" className="absolute bottom-3 left-[10px] top-3 w-[7px] rounded-full" style={{ background: bar }} />
      <Icon name={icon} tone={tone} size={44} />
      <span className="text-[18px] font-bold leading-[30px] tracking-[-0.03em] text-[#041020] lg:text-[21.5px]">
        <span className="sr-only">{`${lead} ${text}`}</span>
        <span aria-hidden="true">
          <span className="text-[25px]">{lead}</span> {text}
        </span>
      </span>
    </li>
  );
  return (
    <DealerShell title="Market Position">
      <div className="grid gap-4 xl:pt-0">
        <StateBanner />
        <p className="text-[18px] leading-7 text-[#263746] lg:pl-[6px] lg:text-[21.5px]">Worst eligible VIN by model and trim</p>
        <div className="flex flex-wrap items-center gap-3 min-[1400px]:mt-[12px] min-[1400px]:gap-[15px] min-[1400px]:pl-[9px]">
          <Segmented
            large
            label="Metric"
            value={mode}
            onChange={setMode}
            options={[
              { value: "discount", label: "Advertised discount depth" },
              { value: "price", label: "Comparable selling price" },
            ]}
          />
          <span className={`${pill} ml-auto min-[1400px]:w-[221px]`}>
            <Icon name="coins" tone="teal" size={30} />
            Competitors: {snapshot.sourceCoverage.checked} of {snapshot.sourceCoverage.approved}
          </span>
          <Link to={keep("/inventory/vehicles")} className={`${pill} hover:bg-[#F7F9FA] min-[1400px]:w-[242px]`}>
            <Icon name="car" tone="teal" size={30} />
            Inventory: {summary.total} vehicles
          </Link>
          <Link to={keep("/decisions")} className={`${pill} hover:bg-[#F7F9FA] min-[1400px]:w-[169px]`}>
            <Icon name="alert" tone="red" size={30} />
            To review: {summary.material}
          </Link>
        </div>
        <div className="grid gap-[15px] xl:mt-[27px] xl:min-h-[562px] xl:grid-cols-[minmax(0,1fr)_422px]">
          <section className="flex min-w-0 flex-col rounded-xl border border-[#D0D5DD] bg-white px-[17px] pb-4 pt-[48px]" aria-label={`${metric} by model and trim`}>
            <div className="xl:pr-[27px]">
              <MasterBars rows={groupRowsToChart(groups, (g) => keep(`/inventory/model/${encodeURIComponent(g.key)}`), metric)} metric={metric} rowClass="h-[46px] lg:h-[43.7px]" axisClass="pt-2" />
            </div>
            <div className="mt-[22px]">
              <MasterLegend />
            </div>
            <p className="mt-2.5 text-[15px] text-[#263746] lg:text-[17px]">Group bars show the worst eligible VIN in each model and trim.</p>
          </section>
          <section className="rounded-xl border border-[#D0D5DD] bg-white px-4 pb-4 pt-[10px]">
            <h2 className="text-[24px] font-extrabold leading-8 tracking-tight text-[#041020] lg:text-[30px]">Key insights</h2>
            <ul className="-mx-[3px] mt-[37px] grid gap-[15px]">
              {insight("car", "teal", "#0F7C68", `${summary.total}`, "authorized vehicles")}
              {insight("alert", "red", "#C21F34", `${summary.material}`, "material pricing disadvantages")}
              {insight("bars", "green", "#17734F", `${summary.competitive} of ${summary.eligible}`, `competitive (${pct ?? "n/a"}%)`)}
              {insight("check-box", "navy", "#112535", `${snapshot.sourceCoverage.checked} of ${snapshot.sourceCoverage.approved}`, "competitor coverage")}
            </ul>
          </section>
        </div>
        <div className="mt-4">
          <FooterNote rule>{source === "demo" ? "Demo data only. Shared synthetic snapshot." : "Live snapshot for your rooftop."}</FooterNote>
        </div>
      </div>
    </DealerShell>
  );
}

const signedTone = (c: number | null) => (c === null ? "text-[#2C5A88]" : c < 0 ? "text-[#B4233C]" : "text-[#112535]");

function VinTable({ positions, showGroup = true }: { positions: VehiclePosition[]; showGroup?: boolean }) {
  const { keep, mode } = usePreview();
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[860px] text-left text-[15px]">
        <thead>
          <tr className="bg-[#F0F2F5] text-[14px] text-[#112535]">
            <th className="rounded-l-lg py-2.5 pl-2 font-bold">Stock</th>
            {showGroup && <th className="py-2.5 font-bold">Model / trim</th>}
            <th className="py-2.5 text-right font-bold">Advertised</th>
            <th className="py-2.5 text-right font-bold">Age</th>
            <th className="py-2.5 text-right font-bold">Price gap{mode === "price" ? " (selected)" : ""}</th>
            <th className="py-2.5 text-right font-bold">Discount gap{mode === "discount" ? " (selected)" : ""}</th>
            <th className="py-2.5 pl-4 font-bold">Status</th>
            <th className="py-2.5 font-bold">Evidence</th>
            <th className="rounded-r-lg py-2.5" />
          </tr>
        </thead>
        <tbody>
          {positions.map((p) => {
            const st = classify(gapFor(p, mode), p.proposal);
            return (
              <tr key={p.vehicle.id} className="border-b border-[#EEF0F3] hover:bg-[#F8F9FA]">
                <td className="py-1.5 pl-2">
                  <span className="flex items-center gap-3">
                    <VehicleArt art={p.vehicle.art} size="thumbnail" label={`${p.vehicle.model} ${p.vehicle.trim}`} className="w-[72px] shrink-0" />
                    <span>
                      <Link to={keep(`/inventory/${p.vehicle.stock}/price`)} className="whitespace-nowrap text-[17px] font-bold text-[#112535] underline-offset-2 hover:underline">
                        {p.vehicle.stock}
                      </Link>
                      <span className="block whitespace-nowrap text-[12px] text-[#5B6676]">{p.vehicle.vinRef}</span>
                    </span>
                  </span>
                </td>
                {showGroup && (
                  <td className="py-1.5 font-bold text-[#112535]">
                    {p.vehicle.model} {p.vehicle.trim}
                  </td>
                )}
                <td className="py-1.5 text-right text-[17px] font-bold tabular-nums">
                  <Money cents={p.vehicle.advertised} />
                </td>
                <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{p.vehicle.ageDays ?? "Unknown"} d</td>
                <td className={`py-1.5 text-right text-[17px] font-bold tabular-nums ${signedTone(p.priceGap)}`}>
                  <Money cents={p.priceGap} signed />
                </td>
                <td className={`py-1.5 text-right text-[17px] font-bold tabular-nums ${signedTone(p.discountGap)}`}>
                  <Money cents={p.discountGap} signed />
                </td>
                <td className="py-1.5 pl-4">
                  <StatusChip status={st} />
                </td>
                <td className="py-1.5 text-[13px] text-[#344054]">
                  {p.qualifying.length} of 5 exact{p.excluded.length ? ` · ${p.excluded.length} excluded` : ""}
                </td>
                <td className="py-1.5 pr-2 text-right">
                  <Link to={keep(`/inventory/${p.vehicle.stock}/price`)} aria-label={`Open ${p.vehicle.stock}`} className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[#D0D5DD] hover:bg-[#F4F6F7]">
                    <Icon name="chevron" tone="navy" size={20} />
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ModelDrill() {
  const { model = "" } = useParams();
  const { state, positions, groups, mode, setMode, keep, source } = usePreview();
  const isMobile = useIsMobile();
  const [trimFilter, setTrimFilter] = useState("all");
  const key = decodeURIComponent(model);
  const g = groups.find((x) => x.key === key);
  const family = key.split(" ")[0];
  const familyGroups = groups.filter((x) => x.model === family);
  const list = useMemo(
    () =>
      positions
        .filter((p) => (trimFilter === "all" ? `${p.vehicle.model} ${p.vehicle.trim}` === key : p.vehicle.model === family && (trimFilter === "family" || p.vehicle.trim === trimFilter)))
        .sort((a, b) => (gapFor(a, mode) ?? 1e12) - (gapFor(b, mode) ?? 1e12)),
    [positions, key, family, trimFilter, mode],
  );
  if (state === "loading") return <Skeleton title={key} />;
  const metric = MODE_LABEL[mode];
  const ahead = list.filter((p) => (gapFor(p, mode) ?? -1) > 10000).length;
  if (isMobile) {
    const focus = list.find((p) => p.proposal > 0) ?? list[list.length - 1];
    return (
      <DealerShell title={key}>
        <MTitle title={key} sub={g ? `${g.eligible} eligible VINs · worst gap ${mMoney(g.worstGap)}` : "Group not in this snapshot"} />
        <MStack>
          <StateBanner />
          {g && focus && (
            <>
              <MStats
                items={[
                  { label: "Worst group gap", value: mMoney(g.worstGap), sub: "Minimum VIN gap", valueClass: gapText(g.worstGap) },
                  { label: `Stock ${focus.vehicle.stock}`, value: mMoney(gapFor(focus, mode)), sub: "Individual VIN gap", valueClass: gapText(gapFor(focus, mode)), to: keep(`/inventory/${focus.vehicle.stock}/price`) },
                ]}
              />
              <MSection title="Individual vehicles" />
              <MVehicleList
                label="Individual vehicles"
                items={list.map((p) => ({
                  key: p.vehicle.id,
                  art: p.vehicle.art,
                  name: `${p.vehicle.model} ${p.vehicle.trim}`,
                  sub: `${p.vehicle.stock} · ${formatMoney(p.vehicle.advertised)}`,
                  value: gapFor(p, mode),
                  to: keep(`/inventory/${p.vehicle.stock}/price`),
                }))}
              />
              <MInfo>Group and individual positions can differ. The chart uses the worst eligible VIN.</MInfo>
            </>
          )}
        </MStack>
      </DealerShell>
    );
  }
  return (
    <DealerShell title={key}>
      <PageTitle
        title={key}
        sub={g ? `${g.eligible} eligible of ${g.total} in stock · group worst ${formatMoney(g.worstGap, { signed: true })} (${STATUS_LABEL[g.status]})` : "Group not in this snapshot"}
        crumbs={[
          { to: keep("/inventory"), label: "Inventory" },
          { to: keep("/inventory/market-position"), label: "Market Position" },
        ]}
        right={<Segmented label="Metric" value={mode} onChange={setMode} options={[{ value: "price", label: "Comparable price" }, { value: "discount", label: "Discount depth" }]} />}
      />
      <div className="grid gap-3">
        <StateBanner />
        <div className="grid gap-3 md:grid-cols-3">
          <Kpi icon="car" label="VINs in this view" value={list.length} valueClass="text-[#112535]" sub={trimFilter === "all" ? key : `${family} trims`} />
          <Kpi icon="check-circle" iconTone="green" label="Ahead of the qualifying leader" value={ahead} valueClass="text-[#17603F]" sub="More than $100 ahead" />
          <Kpi icon="unknown" iconTone="blue" label="Excluded" value={list.filter((p) => gapFor(p, mode) === null).length} valueClass="text-[#2C5A88]" sub="No qualifying evidence" />
        </div>
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_360px]">
          <Card className="p-4">
            <CardHeader title={`${family} trims`} sub={`Worst eligible VIN per trim · ${metric.short}`} />
            <div className="mt-3">
              <DivergingChart showTable={false} rows={groupRowsToChart(familyGroups, (x) => keep(`/inventory/model/${encodeURIComponent(x.key)}`), metric.short)} metricLabel={metric.short} />
            </div>
          </Card>
          <Card className="p-4">
            <VehicleArt art={list[0]?.vehicle.art ?? null} size="tablet" label={key} className="w-full" />
            <h2 className="mt-2 text-[22px] font-extrabold text-[#112535]">{key}</h2>
            <p className="text-[15px] text-[#4A5565]">{g ? `${g.eligible} eligible of ${g.total} in stock` : "Not in this snapshot"}</p>
            {g && (
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <span className={`text-[34px] font-extrabold tabular-nums ${signedTone(g.worstGap)}`}>{formatMoney(g.worstGap, { signed: true })}</span>
                <StatusChip status={g.status} />
              </div>
            )}
            {source === "demo" && <p className="mt-2 text-[12px] text-[#5B6676]">Illustrative demo artwork, not a photo of these vehicles.</p>}
          </Card>
        </div>
        <Card className="p-4">
          <CardHeader
            title="Eligible VINs"
            sub="Sorted worst first in the selected metric"
            right={
              <label className="flex items-center gap-2 text-[14px]">
                <span className="text-[#5B6676]">Show</span>
                <select value={trimFilter} onChange={(e) => setTrimFilter(e.target.value)} className="min-h-[40px] rounded-md border border-[#D0D5DD] bg-white px-2">
                  <option value="all">{key} only</option>
                  <option value="family">All {family} trims</option>
                </select>
              </label>
            }
          />
          <div className="mt-2">
            <VinTable positions={list} showGroup={trimFilter !== "all"} />
          </div>
        </Card>
      </div>
    </DealerShell>
  );
}

export function InventoryList() {
  const { state, positions, mode, setMode, keep, summary } = usePreview();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(0);
  const isMobile = useIsMobile();
  const [panel, setPanel] = useState<"search" | "filter" | null>(null);
  const [shown, setShown] = useState(6);
  const PER = 10;
  const filtered = positions.filter((p) => {
    const s = classify(gapFor(p, mode), p.proposal);
    const text = `${p.vehicle.stock} ${p.vehicle.model} ${p.vehicle.trim}`.toLowerCase();
    return (status === "all" || s === status) && text.includes(q.toLowerCase());
  });
  const pages = Math.max(1, Math.ceil(filtered.length / PER));
  const cur = Math.min(page, pages - 1);
  if (state === "loading") return <Skeleton title="Inventory" />;
  if (isMobile) {
    const views = [
      { value: "all", label: "All", n: summary.total, match: () => true },
      { value: "review", label: "Review", n: summary.material, match: (s: string) => s === "behind" },
      { value: "competitive", label: "Competitive", n: summary.competitive, match: (s: string) => s !== "behind" && s !== "slight" && s !== "missing" },
    ];
    const view = views.find((v) => v.value === status) ?? views[0];
    const list = positions
      .filter((p) => view.match(classify(gapFor(p, mode), p.proposal)) && `${p.vehicle.stock} ${p.vehicle.vinRef} ${p.vehicle.model} ${p.vehicle.trim}`.toLowerCase().includes(q.trim().toLowerCase()))
      .sort((a, b) => (gapFor(a, mode) ?? 1e12) - (gapFor(b, mode) ?? 1e12) || a.vehicle.id.localeCompare(b.vehicle.id));
    return (
      <DealerShell title="Inventory">
        <MTitle title="Inventory" sub={`${summary.total} vehicles · ${summary.material} material disadvantages`} />
        <MStack>
          <StateBanner />
          <MLinkList
            label="Search and filter"
            rows={[
              { key: "search", icon: "search", title: "Search VIN, stock or model", sub: q ? `Filtering for "${q}"` : "Filter eligible vehicles", onClick: () => setPanel(panel === "search" ? null : "search"), expanded: panel === "search" },
              {
                key: "filter",
                icon: "filter",
                title: views.map((v) => `${v.label} ${v.n}`).join("\u00a0 / \u00a0"),
                sub: view.value === "all" ? "Sort by market gap" : `Showing ${view.label.toLowerCase()} · sorted by market gap`,
                onClick: () => setPanel(panel === "filter" ? null : "filter"),
                expanded: panel === "filter",
              },
            ]}
          />
          {panel === "search" && (
            <input autoFocus aria-label="Search VIN, stock or model" value={q} onChange={(e) => (setQ(e.target.value), setShown(6))} placeholder="Search VIN, stock or model" className="min-h-[48px] w-full rounded-lg border border-[#D4D9E0] bg-white px-3 text-[16px]" />
          )}
          {panel === "filter" && (
            <div role="group" aria-label="Show" className="grid grid-cols-3 gap-2">
              {views.map((v) => (
                <button
                  key={v.value}
                  type="button"
                  aria-pressed={view.value === v.value}
                  onClick={() => (setStatus(v.value), setShown(6), setPanel(null))}
                  className={`min-h-[44px] rounded-lg border text-[13px] font-semibold ${view.value === v.value ? "border-[#006B60] bg-[#006B60] text-white" : "border-[#D4D9E0] bg-white text-[#112535]"}`}
                >
                  {v.label} {v.n}
                </button>
              ))}
            </div>
          )}
          {list.length ? (
            <MVehicleList
              label="Vehicles"
              items={list.slice(0, shown).map((p) => ({
                key: p.vehicle.id,
                art: p.vehicle.art,
                name: `${p.vehicle.model} ${p.vehicle.trim}`,
                sub: `${p.vehicle.stock} · ${formatMoney(p.vehicle.advertised)}`,
                value: gapFor(p, mode),
                to: keep(`/inventory/${p.vehicle.stock}/price`),
              }))}
            />
          ) : (
            <MInfo>No vehicles match this search and filter.</MInfo>
          )}
          {shown < list.length && (
            <MButton variant="secondary" onClick={() => setShown(shown + 6)}>
              Show more vehicles
            </MButton>
          )}
        </MStack>
      </DealerShell>
    );
  }
  return (
    <DealerShell title="Inventory">
      <PageTitle
        title="Inventory"
        sub={`${summary.total} new vehicles · ${summary.eligible} with a qualifying comparison`}
        right={
          <div className="flex flex-wrap gap-2">
            <Btn to={keep("/inventory/market-position")} icon="chart">
              Market Position
            </Btn>
            <Btn to={keep("/inventory/lookup")} icon="search">
              Lookup
            </Btn>
          </div>
        }
      />
      <div className="grid gap-3">
        <StateBanner />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi icon="car" label="In stock" value={summary.total} valueClass="text-[#112535]" sub="New vehicles" />
          <Kpi icon="check-circle" label="Qualifying comparison" value={summary.eligible} valueClass="text-[#112535]" sub={`of ${summary.total} vehicles`} />
          <Kpi icon="alert" iconTone="red" label="Behind" value={positions.filter((p) => classify(gapFor(p, mode), p.proposal) === "behind").length} valueClass="text-[#B4233C]" sub={MODE_LABEL[mode].short} />
          <Kpi icon="coins" iconTone="gold" label="Gross review" value={positions.filter((p) => classify(gapFor(p, mode), p.proposal) === "gross").length} valueClass="text-[#7A5713]" sub="Policy proposal open" />
        </div>
        <Card className="p-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-[#D0D5DD] px-3">
              <Icon name="search" tone="muted" size={20} />
              <span className="sr-only">Search stock or model</span>
              <input value={q} onChange={(e) => (setQ(e.target.value), setPage(0))} placeholder="Search stock or model" className="min-h-[44px] w-full bg-transparent text-[15px] outline-none" />
            </label>
            <label className="flex items-center gap-2 text-[14px]">
              <span className="text-[#5B6676]">Status</span>
              <select value={status} onChange={(e) => (setStatus(e.target.value), setPage(0))} className="min-h-[44px] rounded-md border border-[#D0D5DD] bg-white px-2">
                <option value="all">All</option>
                {(["behind", "slight", "inline", "competitive", "gross", "missing"] as const).map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
            </label>
            <Segmented label="Metric" value={mode} onChange={setMode} options={[{ value: "price", label: "Comparable price" }, { value: "discount", label: "Discount depth" }]} />
          </div>
          <div className="mt-3">
            <VinTable positions={filtered.slice(cur * PER, cur * PER + PER)} />
          </div>
          <div className="mt-3 flex items-center justify-between text-[14px] text-[#5B6676]">
            <span>
              Showing {filtered.length ? cur * PER + 1 : 0}-{Math.min(filtered.length, cur * PER + PER)} of {filtered.length}
            </span>
            <span className="flex gap-2">
              <Btn onClick={() => setPage(cur - 1)} disabled={cur === 0} icon="left">
                Previous
              </Btn>
              <Btn onClick={() => setPage(cur + 1)} disabled={cur >= pages - 1}>
                Next
              </Btn>
            </span>
          </div>
        </Card>
      </div>
    </DealerShell>
  );
}

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

export function Lookup() {
  const { positions, keep } = usePreview();
  const [q, setQ] = useState("N8142");
  const [submitted, setSubmitted] = useState("N8142");
  const isMobile = useIsMobile();
  const [panel, setPanel] = useState<"scan" | "entry" | null>(null);
  const term = submitted.trim().toUpperCase();
  const own = positions.find((p) => p.vehicle.stock.toUpperCase() === term);
  const looksVin = term.length === 17;
  const result = !term
    ? null
    : own
      ? { kind: "match" as const }
      : looksVin && !VIN_RE.test(term)
        ? { kind: "invalid" as const }
        : term.startsWith("W")
          ? { kind: "rooftop" as const }
          : { kind: "none" as const };
  if (isMobile)
    return (
      <DealerShell title="Find a vehicle">
        <MTitle title="Find a vehicle" sub="Search an authorized rooftop inventory." />
        <MStack>
          <MLinkList
            label="Lookup methods"
            rows={[
              { key: "scan", icon: "barcode", title: "Scan VIN", sub: "Camera lookup", onClick: () => setPanel(panel === "scan" ? null : "scan"), expanded: panel === "scan" },
              { key: "entry", icon: "search", title: "Enter VIN or stock", sub: submitted || "Stock number or 17-character VIN", onClick: () => setPanel(panel === "entry" ? null : "entry"), expanded: panel === "entry" },
            ]}
          />
          {panel === "scan" && <MInfo>Scanning a VIN barcode needs camera permission on a signed-in device; it is not available in this preview.</MInfo>}
          {panel === "entry" && (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setSubmitted(q);
                setPanel(null);
              }}
            >
              <input autoFocus aria-label="Stock number or 17-character VIN" value={q} onChange={(e) => setQ(e.target.value)} className="min-h-[48px] min-w-0 flex-1 rounded-lg border border-[#D4D9E0] bg-white px-3 text-[16px]" />
              <button type="submit" className="min-h-[48px] rounded-lg bg-[#006B60] px-4 text-[15px] font-semibold text-white">
                Look up
              </button>
            </form>
          )}
          <div aria-live="polite" className="flex flex-col gap-3">
            {result?.kind === "match" && own && (
              <>
                <MHeroCard art={own.vehicle.art} label={`${own.vehicle.model} ${own.vehicle.trim}`} name={`${own.vehicle.modelYear} ${own.vehicle.oem} ${own.vehicle.model} ${own.vehicle.trim} ${own.vehicle.drivetrain}`} sub={`Stock ${own.vehicle.stock} · ${own.vehicle.vinRef}`} />
                <MFacts
                  label="Price summary"
                  rows={[
                    { k: "MSRP", v: formatMoney(own.vehicle.msrp) },
                    { k: "Advertised price", v: formatMoney(own.vehicle.advertised), vClass: "text-[#006B60]" },
                    { k: "Market gap", v: mMoney(own.priceGap), vClass: gapText(own.priceGap) },
                  ]}
                />
                <MButton to={keep(`/inventory/${own.vehicle.stock}/price`)}>Open VIN intelligence</MButton>
              </>
            )}
            {result?.kind === "none" && <MInfo>No vehicle with stock or VIN "{term}" in this rooftop's current inventory.</MInfo>}
            {result?.kind === "invalid" && <MInfo tone="warn">"{term}" is not a valid VIN. VINs never use the letters I, O or Q.</MInfo>}
            {result?.kind === "rooftop" && <MInfo>That stock number belongs to a rooftop you are not granted. No details are shown.</MInfo>}
          </div>
        </MStack>
      </DealerShell>
    );
  return (
    <DealerShell title="VIN and stock lookup">
      <PageTitle title="VIN and stock lookup" sub="Searches only this rooftop's authorized inventory" crumbs={[{ to: keep("/inventory"), label: "Inventory" }]} />
      <div className="grid gap-3">
        <Card className="p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSubmitted(q);
            }}
          >
            <label htmlFor="lk" className="text-[16px] font-bold text-[#112535]">
              Stock number or 17-character VIN
            </label>
            <div className="mt-2 flex flex-wrap gap-2">
              <span className="flex min-w-[200px] flex-1 items-center gap-3 rounded-xl border-2 border-[#2F6FB8] bg-white px-4">
                <Icon name="search" tone="muted" size={24} />
                <input id="lk" value={q} onChange={(e) => setQ(e.target.value)} className="min-h-[52px] w-full min-w-0 bg-transparent text-[18px] outline-none focus-visible:outline-2 focus-visible:outline-[#2FB8A6]" />
              </span>
              <Btn type="submit" variant="primary" icon="search" className="min-h-[56px] px-6 text-[17px]">
                Look up
              </Btn>
            </div>
          </form>
          <p className="mt-2 text-[13px] text-[#5B6676]">Try N8142 (match), DEMO-999 (no result), W1234 (another rooftop) or a 17-character string with I, O or Q (invalid VIN).</p>
        </Card>
        <section aria-label="Lookup result">
          <div aria-live="polite">
            {result?.kind === "match" && own && (
              <div className="grid gap-3 xl:grid-cols-[320px_minmax(0,1fr)]">
                <Card className="p-4">
                  <VehicleArt art={own.vehicle.art} size="tablet" label={`${own.vehicle.model} ${own.vehicle.trim}`} className="w-full" />
                  <p className="mt-2 text-[13px] font-semibold uppercase tracking-[0.08em] text-[#006B60]">Exact authorized match</p>
                  <h2 className="text-[26px] font-extrabold leading-8 text-[#112535]">
                    {own.vehicle.modelYear} {own.vehicle.oem} {own.vehicle.model} {own.vehicle.trim} {own.vehicle.drivetrain}
                  </h2>
                  <p className="text-[15px] text-[#4A5565]">
                    Stock {own.vehicle.stock} · {own.vehicle.vinRef}
                  </p>
                  <div className="mt-3 rounded-xl border border-[#D0D5DD] bg-[#F8F9FA] px-4 py-2">
                    <div className="text-[15px] font-bold text-[#263746]">Current price</div>
                    <div className="text-[40px] font-extrabold leading-[48px] tabular-nums text-[#112535]">
                      <Money cents={own.vehicle.advertised} />
                    </div>
                  </div>
                  <div className="mt-3 grid gap-2">
                    <Btn to={keep(`/inventory/${own.vehicle.stock}/price`)} variant="primary" icon="chart">
                      Open pricing evidence
                    </Btn>
                    <Btn to={keep(`/inventory/${own.vehicle.stock}/equipment`)} icon="document">
                      Window sticker evidence
                    </Btn>
                    <Btn to={keep(`/marketproof/demo-n8142`)} icon="layers">
                      MarketProof
                    </Btn>
                  </div>
                </Card>
                <Card className="p-4">
                  <CardHeader title="Matching market evidence" sub={`${own.qualifying.length} exact qualifying offers`} right={<StatusChip status={classify(own.priceGap, own.proposal)} />} />
                  <div className="mt-3">
                    <OfferTable p={own} />
                  </div>
                  <p className="mt-3 rounded-xl bg-[#F4F6F7] px-4 py-3 text-[18px] font-bold text-[#112535]">
                    Price gap <Money cents={own.priceGap} signed className="text-[24px] font-extrabold" />
                    <span className="block text-[13px] font-normal text-[#5B6676]">Lowest qualifying competitor comparable price minus ours. Positive means we are lower.</span>
                  </p>
                </Card>
              </div>
            )}
            {result?.kind === "none" && <Notice tone="unavailable">No vehicle with stock or VIN "{term}" in this rooftop's current inventory.</Notice>}
            {result?.kind === "invalid" && <Notice tone="warn">"{term}" is not a valid VIN. VINs never use the letters I, O or Q.</Notice>}
            {result?.kind === "rooftop" && <Notice tone="unavailable">That stock number belongs to a rooftop you are not granted. No details are shown.</Notice>}
          </div>
        </section>
        <Notice>Scanning a VIN barcode needs camera permission on a signed-in device; it is not available in this preview.</Notice>
      </div>
    </DealerShell>
  );
}
