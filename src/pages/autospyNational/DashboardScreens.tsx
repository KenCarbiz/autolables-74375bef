import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { classify, formatMoney, gapFor, STATUS_LABEL, type GroupRow, type VehiclePosition } from "@/lib/autospyNational/engine";
import { dealerName } from "@/lib/autospyNational/fixture";
import { DealerShell, PageTitle } from "@/components/autospyNational/Shell";
import { DivergingChart, LedgerChart, StatusLegend, type DivergingRow } from "@/components/autospyNational/charts";
import { Btn, Card, CardHeader, Icon, Kpi, Money, Notice, Segmented, StatusChip, VehicleArt, fmtDate, fmtTime } from "@/components/autospyNational/ui";
import { MODE_LABEL, usePreview } from "./data";
import { OfferTable } from "./VinScreens";

export function StateBanner() {
  const { state, snapshot, failed } = usePreview();
  if (state === "partial")
    return (
      <Notice tone="warn" icon="alert">
        <strong>Partial scan:</strong> {snapshot.sourceCoverage.checked} of {snapshot.sourceCoverage.approved} approved competitors checked. Not checked: {failed.map(dealerName).join(", ")} (source timeout). Positions below use only checked dealers and are not a market-wide claim.
      </Notice>
    );
  if (state === "stale")
    return (
      <Notice tone="unavailable" icon="clock">
        <strong>Today's scan has not published.</strong> Showing the previous snapshot from {fmtDate(snapshot.asOf)} at {fmtTime(snapshot.asOf)}. Nothing here is labeled fresh.
      </Notice>
    );
  return null;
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

function KpiRow() {
  const { summary, snapshot } = usePreview();
  const pct = summary.competitiveShare === null ? null : Math.round(summary.competitiveShare * 100);
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Kpi icon="alert" iconTone="red" danger label="Vehicles to review" value={summary.material} valueClass="text-[#B4233C]" sub={`At or below -$300 · ${summary.mild} slightly behind`.replace(" · ", " · ")} />
      <Kpi icon="coins" iconTone="gold" label="Gross-retention opportunity" value={formatMoney(summary.grossOpportunity)} valueClass="text-[#7A5713]" sub={`Estimate from ${summary.grossCount} proposals`} />
      <Card as="div" className="relative flex items-center justify-between gap-2 overflow-hidden px-5 py-3.5">
                        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Icon name="chart" tone="green" size={28} />
            <span className="text-[15px] font-bold leading-5 text-[#112535] 2xl:text-[17px]">Competitively positioned</span>
          </div>
          <div className="text-[34px] font-extrabold leading-[42px] tracking-tight tabular-nums text-[#17603F] lg:text-[40px] lg:leading-[46px] 2xl:text-[44px] 2xl:leading-[50px]">{pct === null ? "n/a" : `${pct}%`}</div>
          <div className="text-[14px] text-[#344054] lg:text-[15px]">
            {summary.competitive} of {summary.eligible} eligible in line or better
          </div>
        </div>
      </Card>
      <Card as="div" className="relative flex items-center justify-between gap-2 overflow-hidden px-5 py-3.5">
                        <div>
          <div className="flex items-center gap-2">
            <Icon name="shield" tone="teal" size={28} />
            <span className="text-[15px] font-bold leading-5 text-[#112535] 2xl:text-[17px]">Competitor coverage</span>
          </div>
          <div className="text-[34px] font-extrabold leading-[42px] tracking-tight tabular-nums text-[#112535] lg:text-[40px] lg:leading-[46px] 2xl:text-[44px] 2xl:leading-[50px]">
            {snapshot.sourceCoverage.checked} / {snapshot.sourceCoverage.approved}
          </div>
          <div className="text-[14px] text-[#344054] lg:text-[15px]">Approved dealers checked</div>
        </div>
        <span className="hidden 2xl:block">
          <Icon name="check-circle" tone="green" size={44} />
        </span>
      </Card>
    </div>
  );
}

export function Dashboard() {
  const { state, summary, groups, mode, setMode, keep, snapshot } = usePreview();
  if (state === "loading") return <Skeleton title="Dashboard" />;
  const metric = MODE_LABEL[mode];
  const pct = summary.competitiveShare === null ? null : Math.round(summary.competitiveShare * 100);
  const priorities = [...groups.filter((g) => g.status === "behind").slice(0, 2), ...groups.filter((g) => g.status === "gross").slice(-1)];
  return (
    <DealerShell title="Dashboard">
      <PageTitle title="Good morning" sub="Your daily competitive pricing position" right={<span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#5B6676]">Snapshot {snapshot.id} · rev {snapshot.revision}</span>} />
      <div className="grid gap-3">
        <StateBanner />
        {summary.total === 0 ? (
          <Card className="p-6">
            <CardHeader title="No eligible new inventory in this snapshot" sub="The feed returned zero active new vehicles for this rooftop. Nothing is ranked and no totals are shown as $0." />
          </Card>
        ) : (
          <>
            <div className="flex items-center justify-center gap-4 rounded-xl border border-[#BFE3DD] bg-[#EAF6F4] px-4 py-3 lg:py-3">
              <Icon name="target" tone="teal" size={40} />
              <p className="text-[18px] font-bold leading-7 text-[#112535] lg:text-[26px] lg:leading-8">
                <span className="text-[#006B60] lg:text-[32px]">{summary.material}</span> vehicles need pricing review today, with <span className="text-[#006B60] lg:text-[32px]">{formatMoney(summary.grossOpportunity)}</span> in potential gross retention.
              </p>
            </div>
            <KpiRow />
            <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_380px] 2xl:grid-cols-[minmax(0,1fr)_420px]">
              <Card className="p-4">
                <CardHeader
                  title="Where you stand today"
                  sub="Worst eligible VIN by model / trim"
                  right={<Segmented label="Metric" value={mode} onChange={setMode} options={[{ value: "price", label: "Comparable price" }, { value: "discount", label: "Discount depth" }]} />}
                />
                <p className="mt-1 text-[13px] leading-5 text-[#5B6676]" title={metric.help}>
                  {metric.long}. Positive means we are {mode === "price" ? "lower priced" : "discounting deeper"}.
                </p>
                <div className="mt-2">
                  <DivergingChart compact rows={groupRowsToChart(groups, (g) => keep(`/inventory/model/${encodeURIComponent(g.key)}`), metric.short)} metricLabel={metric.short} />
                </div>
                <StatusLegend className="mt-3" />
              </Card>
              <Card className="flex flex-col p-4">
                <CardHeader title="Today's priorities" sub="From this snapshot's policy results" />
                <ul className="mt-3 grid gap-2 md:grid-cols-3 xl:grid-cols-1">
                  {priorities.map((g) => (
                    <li key={g.key}>
                      <Link
                        to={keep(`/inventory/model/${encodeURIComponent(g.key)}`)}
                        className="grid min-h-[44px] grid-cols-[96px_1fr_auto] items-center gap-3 rounded-lg border border-[#D0D5DD] p-2.5 2xl:grid-cols-[120px_1fr_auto] hover:bg-[#F4F6F7] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2FB8A6]"
                      >
                        <VehicleArt art={g.worst?.vehicle.art ?? null} size="thumbnail" label={g.key} className="w-[96px] 2xl:w-[120px]" />
                        <span className="min-w-0">
                          <span className="block text-[17px] font-extrabold leading-6 text-[#112535] 2xl:text-[18px]">{g.key}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[14px] text-[#344054]">
                            <span className="rounded-md px-2 py-0.5 text-[15px] font-bold tabular-nums text-white" style={{ background: g.status === "gross" ? "#B7862B" : "#B4233C" }}>
                              {formatMoney(g.worstGap, { signed: true })}
                            </span>
                            {g.total} in stock
                          </span>
                          <span className="block text-[14px] text-[#263746]">
                            {g.status === "gross" ? "Room to protect gross" : "Trails the qualifying leader"}
                          </span>
                        </span>
                        <Icon name="chevron" tone="muted" size={20} />
                      </Link>
                    </li>
                  ))}
                </ul>
                <div className="mt-auto pt-3">
                  <Btn to={keep("/decisions")} variant="primary" icon="check-circle" className="w-full">
                    Review all {summary.material} vehicles
                  </Btn>
                  <p className="mt-2 text-[12px] leading-4 text-[#5B6676]">Synthetic demo data. Estimates are conditional on a sale and unchanged costs.</p>
                </div>
              </Card>
            </div>
          </>
        )}
      </div>
    </DealerShell>
  );
}

export function MarketPositionScreen() {
  const { state, groups, mode, setMode, keep, snapshot, summary } = usePreview();
  const [sort, setSort] = useState<"worst" | "best" | "name">("worst");
  if (state === "loading") return <Skeleton title="Market Position" />;
  const metric = MODE_LABEL[mode];
  const sorted = [...groups].sort((a, b) =>
    sort === "name" ? a.key.localeCompare(b.key) : sort === "best" ? (b.worstGap ?? -1e12) - (a.worstGap ?? -1e12) : 0,
  );
  return (
    <DealerShell title="Market Position">
      <h1 className="sr-only">Market Position</h1>
      <div className="grid gap-3">
        <StateBanner />
        <KpiRow />
        <Card className="p-5">
          <CardHeader
            title="Where your dealership stands"
            sub={`${metric.long} · Synthetic data`}
            right={
              <div className="flex flex-wrap items-center gap-2">
                <Segmented label="Metric" value={mode} onChange={setMode} options={[{ value: "price", label: "Comparable price" }, { value: "discount", label: "Discount depth" }]} />
                <label className="flex items-center gap-2 text-[15px]">
                  <span className="text-[#344054]">Sort:</span>
                  <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="min-h-[44px] rounded-lg border border-[#D0D5DD] bg-white px-3 font-semibold text-[#112535]">
                    <option value="worst">Worst first</option>
                    <option value="best">Best first</option>
                    <option value="name">Model name</option>
                  </select>
                </label>
              </div>
            }
          />
          <StatusLegend className="mt-2" />
          <div className="mt-3">
            <LedgerChart rows={groupRowsToChart(sorted, (g) => keep(`/inventory/model/${encodeURIComponent(g.key)}`), metric.short).map((r) => ({ ...r, checked: fmtTime(snapshot.asOf).replace(" ET", "") }))} metricLabel={metric.short} />
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#D0D5DD] px-4 py-3">
            <p className="flex items-start gap-2 text-[15px] text-[#263746]">
              <Icon name="info" tone="navy" size={22} />
              <span>
                <strong>Click any model</strong> to view trims and VINs. Each bar is the worst eligible VIN in the group ({summary.eligible} of {summary.total} VINs eligible).
              </span>
            </p>
            <Btn to={keep("/inventory/vehicles")} icon="car">
              All {summary.total} vehicles
            </Btn>
          </div>
        </Card>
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
  const { state, positions, groups, mode, setMode, keep } = usePreview();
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
            <p className="mt-2 text-[12px] text-[#5B6676]">Illustrative demo artwork, not a photo of these vehicles.</p>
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
  const PER = 10;
  const filtered = positions.filter((p) => {
    const s = classify(gapFor(p, mode), p.proposal);
    const text = `${p.vehicle.stock} ${p.vehicle.model} ${p.vehicle.trim}`.toLowerCase();
    return (status === "all" || s === status) && text.includes(q.toLowerCase());
  });
  const pages = Math.max(1, Math.ceil(filtered.length / PER));
  const cur = Math.min(page, pages - 1);
  if (state === "loading") return <Skeleton title="Inventory" />;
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
