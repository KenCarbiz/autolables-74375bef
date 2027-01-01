import { useState } from "react";
import { Link } from "react-router-dom";
import { AGE_BUCKETS, ageBuckets, formatMoney } from "@/lib/autospyNational/engine";
import { DEALERS, OBSERVATIONS, SNAPSHOT } from "@/lib/autospyNational/fixture";
import { DealerShell, PageTitle } from "@/components/autospyNational/Shell";
import { Gauge } from "@/components/autospyNational/charts";
import { Btn, Card, CardHeader, Icon, Kpi, KV, Money, Notice, StatusChip, VehicleArt } from "@/components/autospyNational/ui";
import { classify } from "@/lib/autospyNational/engine";
import { StateBanner } from "./DashboardScreens";
import { useDecisions } from "./decisionStore";
import { usePreview } from "./data";
import { MCard, useIsMobile, MButton as DeskButton, MNavList, MNote, MStack as DeskStack } from "@/components/autospyNational/mobile";
import { MFacts, MInfo, MLinkList, MStats, MTitle, MVehicleList, MStack, MButton } from "@/components/autospyNational/mobileDealer";

const HEAD = "bg-[#F0F2F5] text-[15px] text-[#112535]";

export function Aging() {
  const { positions, keep } = usePreview();
  const b = ageBuckets(positions.map((p) => p.vehicle));
  const total = b.counts.reduce((a, c) => a + c, 0);
  const aged = positions.filter((p) => (p.vehicle.ageDays ?? 0) > 90).sort((a, c) => (c.vehicle.ageDays ?? 0) - (a.vehicle.ageDays ?? 0));
  const over60 = positions.filter((p) => (p.vehicle.ageDays ?? 0) > 60);
  const matrix = [
    { title: "60 days or less, in line or better", older: false, behind: false, icon: "shield", tone: "green" as const, box: "bg-[#E3F2EA]" },
    { title: "Over 60 days, in line or better", older: true, behind: false, icon: "clock", tone: "blue" as const, box: "bg-[#E4EDF7]" },
    { title: "60 days or less, behind", older: false, behind: true, icon: "search", tone: "gold" as const, box: "bg-[#F7EDD8]" },
    { title: "Over 60 days, behind", older: true, behind: true, icon: "alert", tone: "red" as const, box: "bg-[#F8E1E6]" },
  ].map((m) => ({
    ...m,
    n: positions.filter((p) => p.vehicle.ageDays !== null && p.priceGap !== null && p.vehicle.ageDays > 60 === m.older && p.priceGap < -10000 === m.behind).length,
  }));
  const unplaced = positions.filter((p) => p.vehicle.ageDays === null || p.priceGap === null).length;
  const isMobile = useIsMobile();
  const [showAged, setShowAged] = useState(false);
  if (isMobile) {
    const colors = ["#006B60", "#98A2B3", "#98A2B3", "#B7862B", "#B4233C"];
    const most = Math.max(...b.counts, 1);
    return (
      <DealerShell title="Inventory aging">
        <MTitle title="Inventory aging" sub={`${total} eligible vehicles`} />
        <MStack>
          <StateBanner />
          <MStats
            items={[
              { label: "Total inventory", value: total, sub: "Vehicles" },
              { label: "Over 90 days", value: b.over90, sub: total ? `${Math.round((b.over90 / total) * 100)}% of inventory` : "No inventory", valueClass: "text-[#8A6418]" },
            ]}
          />
          <MCard label="Age distribution" className="h-[310px] px-[13px] pt-3">
            <h2 className="text-[16px] font-bold leading-5 text-[#112535]">Age distribution</h2>
            <ul aria-label="Vehicles by age bucket in days" className="mt-3.5">
              {AGE_BUCKETS.map((l, i) => (
                <li key={l} className="h-12">
                  <span className="flex justify-between gap-2">
                    <span className="text-[13px] leading-5 text-[#112535]">{l.replace("-", "–")} days</span>
                    <span className="text-[15px] font-bold leading-5 tabular-nums text-[#112535]">{b.counts[i]}</span>
                  </span>
                  <span aria-hidden="true" className="relative mt-[3px] block h-[9px] rounded-full bg-[#E8EBEF]">
                    <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${(b.counts[i] / most) * 100}%`, background: colors[i] }} />
                  </span>
                </li>
              ))}
            </ul>
            {b.unknown > 0 && <p className="text-[11.5px] text-[#5B6676]">{b.unknown} with unknown arrival date</p>}
          </MCard>
          <MInfo tone="warn">{b.over90} vehicles over 90 days. Consider aging together with verified market position and gross policy.</MInfo>
          <MButton onClick={() => setShowAged((s) => !s)}>{showAged ? "Hide aging inventory" : "Review aging inventory"}</MButton>
          {showAged && (
            <MVehicleList
              label="Aged units over 90 days"
              items={aged.map((p) => ({
                key: p.vehicle.id,
                art: p.vehicle.art,
                name: `${p.vehicle.model} ${p.vehicle.trim}`,
                sub: `${p.vehicle.stock} · ${p.vehicle.ageDays} days`,
                value: p.priceGap,
                to: keep(`/inventory/${p.vehicle.stock}/price`),
              }))}
            />
          )}
        </MStack>
      </DealerShell>
    );
  }
  return (
    <DealerShell title="Inventory aging">
      <PageTitle title="Inventory aging" sub="Days since arrival, from the dealer feed" crumbs={[{ to: keep("/inventory"), label: "Inventory" }]} />
      <div className="grid gap-3">
        <StateBanner />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi icon="clock" iconTone="gold" label="Units over 60 days" value={over60.length} valueClass="text-[#112535]" sub={`of ${total} active`} />
          <Kpi icon="calendar" iconTone="red" label="Units over 90 days" value={b.over90} valueClass="text-[#112535]" sub="Priority for review" />
          <Kpi icon="alert" iconTone="red" label="Over 60 and behind" value={matrix[3].n} valueClass="text-[#B4233C]" sub="Comparable price" />
          <Kpi icon="unknown" iconTone="blue" label="Unknown arrival date" value={b.unknown} valueClass="text-[#2C5A88]" sub="Not placed in a bucket" />
        </div>
        <div className="grid gap-3 xl:grid-cols-2">
          <Card className="p-4">
            <CardHeader title={`${total} active new vehicles by age`} sub={`${b.over90} over 90 days${b.unknown ? ` · ${b.unknown} with unknown arrival date` : ""}`} />
            <ul className="mt-3 grid gap-3" aria-label="Vehicles by age bucket in days">
              {AGE_BUCKETS.map((l, i) => (
                <li key={l} className="grid grid-cols-[minmax(110px,130px)_48px_1fr_48px] items-center gap-3">
                  <span className="text-[16px] font-bold text-[#112535]">{l} days</span>
                  <span className="rounded-md bg-[#EEF0F3] py-1 text-center text-[16px] font-bold tabular-nums">{b.counts[i]}</span>
                  <span className="relative h-7 rounded-md bg-[#E4E7EC]" aria-hidden="true">
                    <span className="absolute inset-y-0 left-0 rounded-md" style={{ width: `${total ? (b.counts[i] / total) * 100 : 0}%`, background: i >= 3 ? "#B7862B" : "#112535" }} />
                  </span>
                  <span className="text-right text-[14px] font-semibold tabular-nums text-[#344054]">{total ? Math.round((b.counts[i] / total) * 100) : 0}%</span>
                </li>
              ))}
            </ul>
          </Card>
          <Card className="p-4">
            <CardHeader title="Age vs. market position" sub={`Comparable price${unplaced ? ` · ${unplaced} not placed (unknown age or no comparison)` : ""}`} />
            <ul className="mt-3 grid grid-cols-2 gap-2">
              {matrix.map((m) => (
                <li key={m.title} className={`flex min-h-[104px] flex-col justify-between gap-2 rounded-xl p-3 ${m.box}`}>
                  <span className="flex items-start gap-2 text-[15px] font-bold text-[#112535]">
                    <Icon name={m.icon} tone={m.tone} size={26} />
                    {m.title}
                  </span>
                  <span className="text-right text-[34px] font-extrabold leading-9 tabular-nums text-[#112535]">{m.n}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <Notice tone="unavailable">Carrying cost and demand are unavailable: no authorized floorplan cost or sold-vehicle feed is connected. They are not estimated.</Notice>
        <Card className="p-4">
          <CardHeader title="Aged units (over 90 days)" sub="Priority for pricing review" />
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-[15px]">
              <thead>
                <tr className={HEAD}>
                  <th className="rounded-l-lg py-2.5 pl-2 font-bold">Vehicle</th>
                  <th className="py-2.5 text-right font-bold">Age (days)</th>
                  <th className="py-2.5 text-right font-bold">Advertised</th>
                  <th className="py-2.5 text-right font-bold">Price gap</th>
                  <th className="rounded-r-lg py-2.5 pl-4 font-bold">Status</th>
                </tr>
              </thead>
              <tbody>
                {aged.map((p) => (
                  <tr key={p.vehicle.id} className="border-b border-[#EEF0F3]">
                    <td className="py-1.5 pl-2">
                      <Link to={keep(`/inventory/${p.vehicle.stock}/price`)} className="flex min-h-[48px] items-center gap-3 hover:underline">
                        <VehicleArt art={p.vehicle.art} size="thumbnail" label={`${p.vehicle.model} ${p.vehicle.trim}`} className="w-[72px] shrink-0" />
                        <span>
                          <span className="block text-[17px] font-bold text-[#112535]">
                            {p.vehicle.model} {p.vehicle.trim}
                          </span>
                          <span className="block text-[13px] text-[#5B6676]">{p.vehicle.stock}</span>
                        </span>
                      </Link>
                    </td>
                    <td className="py-1.5 text-right text-[18px] font-bold tabular-nums">{p.vehicle.ageDays}</td>
                    <td className="py-1.5 text-right text-[17px] tabular-nums">
                      <Money cents={p.vehicle.advertised} />
                    </td>
                    <td className="py-1.5 text-right text-[17px] font-bold tabular-nums">
                      <Money cents={p.priceGap} signed />
                    </td>
                    <td className="py-1.5 pl-4">
                      <StatusChip status={classify(p.priceGap, p.proposal)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </DealerShell>
  );
}

export function Supply() {
  const { positions, groups, keep, offers, snapshot, source } = usePreview();
  const listings = new Map<string, Set<string>>();
  for (const o of offers) {
    const key = `${o.model} ${o.trim}`;
    if (!listings.has(key)) listings.set(key, new Set());
    listings.get(key)!.add(`${o.dealerId}|${o.providerListingId}`);
  }
  const isMobile = useIsMobile();
  if (isMobile)
    return (
      <DealerShell title="Market supply">
        <MTitle title="Market supply & demand" sub="Approved competitor observations" />
        <MStack>
          <StateBanner />
          <MStats
            items={[
              { label: "Own inventory", value: positions.length, sub: "Eligible vehicles" },
              { label: "Offers compared", value: offers.length, sub: source === "demo" ? "Demonstration offer rows" : "Offer rows in today's snapshot", valueClass: "text-[#006B60]" },
            ]}
          />
          <MInfo>{offers.length} offer rows are comparisons, not unique competitor inventory units. True market supply and sell-through require authorized inventory and sales history.</MInfo>
          <MFacts label="Market supply" rows={["Unique market supply", "60-day retail sales", "Days supply"].map((k) => ({ k, v: "Unavailable" }))} />
          <MButton variant="secondary" to={keep("/admin/collection")}>
            View source coverage
          </MButton>
        </MStack>
      </DealerShell>
    );
  return (
    <DealerShell title="Market supply">
      <PageTitle title="Market supply and demand" sub="Observed competitor supply from approved dealers. Demand needs an authorized sold-vehicle feed." crumbs={[{ to: keep("/inventory"), label: "Inventory" }]} />
      <div className="grid gap-3">
        <StateBanner />
        <Card className="p-4">
          <CardHeader title="Supply by model / trim" sub={`Distinct approved-competitor listings observed in snapshot ${snapshot.id}`} />
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[16px]">
              <thead>
                <tr className={HEAD}>
                  <th className="py-2 font-semibold">Model / trim</th>
                  <th className="py-2 text-right font-semibold">Our stock</th>
                  <th className="py-2 text-right font-semibold">Competitor listings</th>
                  <th className="py-2 text-right font-semibold">Dealers</th>
                  <th className="py-2 pl-4 font-semibold">Demand (sold)</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => {
                  const ids = listings.get(g.key) ?? new Set<string>();
                  const dealers = new Set([...ids].map((x) => x.split("|")[0]));
                  return (
                    <tr key={g.key} className="border-b border-[#EEF0F3]">
                      <td className="py-3 text-[17px] font-bold text-[#112535]">{g.key}</td>
                      <td className="py-2 text-right tabular-nums">{positions.filter((p) => `${p.vehicle.model} ${p.vehicle.trim}` === g.key).length}</td>
                      <td className="py-2 text-right tabular-nums">{ids.size}</td>
                      <td className="py-2 text-right tabular-nums">{dealers.size}</td>
                      <td className="py-2 pl-4 text-[#2C5A88]">Unavailable</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Notice tone="unavailable">Sold counts require authorized sold records. A listing that disappears from a competitor site is not treated as a sale.</Notice>
        </Card>
      </div>
    </DealerShell>
  );
}

export function Executive() {
  const { summary, snapshot, keep } = usePreview();
  const { entries } = useDecisions();
  const decided = entries.filter((e) => !["recommended", "submitted"].includes(e.decision.state)).length;
  const verified = entries.filter((e) => e.decision.state === "verified").length;
  const approvedish = entries.filter((e) => ["assigned", "completed", "verified", "exception"].includes(e.decision.state)).length;
  const isMobile = useIsMobile();
  if (isMobile) {
    const pct = summary.competitiveShare === null ? "n/a" : `${Math.round(summary.competitiveShare * 100)}%`;
    return (
      <DealerShell title="Executive Intelligence">
        <MTitle title="Executive Intelligence" sub="Authorized group view · one synthetic rooftop" />
        <MStack>
          <MStats
            items={[
              { label: "Eligible vehicles", value: summary.eligible, sub: "One rooftop" },
              { label: "Gross opportunity", value: formatMoney(summary.grossOpportunity), sub: "Estimated", valueClass: "text-[#8A6418]" },
              { label: "Competitive", value: pct, sub: `${summary.competitive} of ${summary.eligible}`, valueClass: "text-[#006B60]" },
              { label: "Needs review", value: summary.material, sub: "Material gaps", valueClass: "text-[#B4233C]" },
            ]}
          />
          <MLinkList
            label="Rooftops"
            rows={[
              { key: "own", icon: "store", title: snapshot.rooftopName.replace(/ \(synthetic\)$/, ""), sub: `${summary.total} vehicles · synthetic snapshot`, to: keep("/dashboard") },
              { key: "other", icon: "lock", title: "Additional rooftops", sub: "No group records in this fixture" },
            ]}
          />
          <MInfo>Only authorized rooftop data is displayed. No invented group totals.</MInfo>
          <MButton to={keep("/dashboard")}>Open rooftop dashboard</MButton>
        </MStack>
      </DealerShell>
    );
  }
  return (
    <DealerShell title="Executive Intelligence">
      <PageTitle
        title="Executive Intelligence"
        sub="Group rollup across the rooftops you are granted. Permission gated."
        right={
          <Btn to={keep("/executive/impact")} icon="coins">
            Monthly impact
          </Btn>
        }
      />
      <div className="grid gap-3">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi icon="store" label="Granted rooftops" value={1} valueClass="text-[#112535]" sub={snapshot.rooftopName} />
          <Kpi icon="alert" iconTone="red" label="Vehicles to review" value={summary.material} valueClass="text-[#B4233C]" sub="Granted rooftops only" />
          <Kpi icon="coins" iconTone="gold" label="Gross opp. (est.)" value={formatMoney(summary.grossOpportunity)} valueClass="text-[#7A5713]" sub="Estimated, not realized" />
          <Kpi icon="shield" iconTone="green" label="Verified changes" value={verified} valueClass="text-[#17603F]" sub="Independently verified" />
        </div>
        <Card className="p-4">
          <CardHeader title="Rooftops" sub="Totals include only granted rooftops; others show no data" />
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-[16px]">
              <thead>
                <tr className={HEAD}>
                  <th className="py-2 font-semibold">Rooftop</th>
                  <th className="py-2 text-right font-semibold">To review</th>
                  <th className="py-2 text-right font-semibold">Competitive</th>
                  <th className="py-2 text-right font-semibold">Gross opp. (est.)</th>
                  <th className="py-2 text-right font-semibold">Coverage</th>
                  <th className="py-2 text-right font-semibold">Decision rate</th>
                  <th className="py-2 text-right font-semibold">Verified rate</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-[#EEF0F3]">
                  <td className="py-3 text-[17px] font-bold text-[#112535]">{snapshot.rooftopName}</td>
                  <td className="py-2 text-right tabular-nums">{summary.material}</td>
                  <td className="py-2 text-right tabular-nums">
                    {summary.competitive}/{summary.eligible}
                  </td>
                  <td className="py-2 text-right tabular-nums">{formatMoney(summary.grossOpportunity)}</td>
                  <td className="py-2 text-right tabular-nums">
                    {snapshot.sourceCoverage.checked}/{snapshot.sourceCoverage.approved}
                  </td>
                  <td className="py-2 text-right tabular-nums">
                    {decided}/{entries.length}
                  </td>
                  <td className="py-2 text-right tabular-nums">
                    {verified}/{approvedish}
                  </td>
                </tr>
                <tr className="border-b border-[#EEF0F3] text-[#5B6676]">
                  <td className="py-2">
                    <span className="inline-flex items-center gap-2">
                      <Icon name="lock" tone="muted" size={18} />
                      Second rooftop (synthetic)
                    </span>
                  </td>
                  <td className="py-2 text-right" colSpan={6}>
                    Not granted to you. No data is loaded or counted.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
        <div className="grid gap-3 md:grid-cols-3">
          <Card className="flex items-center gap-4 p-4">
            <Gauge n={snapshot.sourceCoverage.checked} d={snapshot.sourceCoverage.approved} label="Source coverage" />
            <div>
              <div className="text-[15px] font-semibold text-[#112535]">Source coverage</div>
              <div className="text-[13px] text-[#5B6676]">Approved competitors checked</div>
            </div>
          </Card>
          <Card className="flex items-center gap-4 p-4">
            <Gauge n={decided} d={entries.length} label="Decision rate" />
            <div>
              <div className="text-[15px] font-semibold text-[#112535]">Decided</div>
              <div className="text-[13px] text-[#5B6676]">Recommendations acted on</div>
            </div>
          </Card>
          <Card className="flex items-center gap-4 p-4">
            <Gauge n={verified} d={approvedish} label="Verified" tone="#23835B" />
            <div>
              <div className="text-[15px] font-semibold text-[#112535]">Independently verified</div>
              <div className="text-[13px] text-[#5B6676]">Of assigned changes</div>
            </div>
          </Card>
        </div>
      </div>
    </DealerShell>
  );
}

export function MonthlyImpact() {
  const { summary, keep } = usePreview();
  const { entries } = useDecisions();
  const verified = entries.filter((e) => e.decision.state === "verified");
  const verifiedSum = verified.reduce((a, e) => a + ((e.decision.approvedPrice ?? 0) - e.decision.currentPrice), 0);
  const isMobile = useIsMobile();
  if (isMobile)
    return (
      <DealerShell title="Monthly impact">
        <MTitle title="Monthly impact" sub="Evidence-based outcome reporting" />
        <MStack>
          <MStats
            items={[
              { label: "Current opportunity", value: formatMoney(summary.grossOpportunity), sub: "Estimated snapshot", valueClass: "text-[#8A6418]" },
              { label: "Vehicles reviewed", value: summary.material, sub: "Material gaps", valueClass: "text-[#B4233C]" },
            ]}
          />
          <MFacts
            label="Outcomes"
            rows={[
              { k: "Verified corrections", v: verified.length ? `${verified.length} · ${formatMoney(verifiedSum, { signed: true })}` : "Unavailable" },
              { k: "Realized gross", v: "Unavailable" },
              { k: "Customer presentations", v: "Unavailable" },
              { k: "Research hours saved", v: "Unavailable" },
            ]}
          />
          <MInfo>Monthly outcomes require authorized assignments, transaction and engagement history. Estimates are not realized gross.</MInfo>
          <MButton variant="secondary" to={keep("/reports")}>
            View current report
          </MButton>
        </MStack>
      </DealerShell>
    );
  return (
    <DealerShell title="Monthly impact">
      <PageTitle title="Monthly impact" sub="Three separate figures. Estimates are never shown as earned." crumbs={[{ to: keep("/executive"), label: "Executive Intelligence" }]} />
      <div className="grid gap-3 lg:grid-cols-3">
        <Card className="p-4">
          <div className="flex items-center gap-2 text-[18px] font-bold text-[#112535]">
            <Icon name="coins" tone="gold" size={24} /> Estimated opportunity
          </div>
          <div className="mt-1 text-[44px] font-extrabold leading-[52px] tabular-nums text-[#7A5713]">{formatMoney(summary.grossOpportunity)}</div>
          <p className="text-[13px] text-[#5B6676]">Sum of {summary.grossCount} policy proposals in today's snapshot. Conditional on sale and unchanged costs.</p>
        </Card>
        <Card className="p-4">
          <div className="flex items-center gap-2 text-[18px] font-bold text-[#112535]">
            <Icon name="check-circle" tone="green" size={24} /> Verified price changes
          </div>
          <div className="mt-1 text-[44px] font-extrabold leading-[52px] tabular-nums text-[#17603F]">
            <Money cents={verifiedSum} signed />
          </div>
          <p className="text-[13px] text-[#5B6676]">{verified.length} change(s) confirmed by a later independent observation. Advertised-price change, not gross.</p>
        </Card>
        <Card className="p-4">
          <div className="flex items-center gap-2 text-[18px] font-bold text-[#112535]">
            <Icon name="chart" tone="muted" size={24} /> Realized outcome
          </div>
          <div className="mt-1 text-[44px] font-extrabold leading-[52px] text-[#2C5A88]">Unavailable</div>
          <p className="text-[13px] text-[#5B6676]">Needs authorized sold, cost and baseline records. No causal result is inferred.</p>
        </Card>
      </div>
    </DealerShell>
  );
}

export function CompetitorConfig() {
  const { keep } = usePreview();
  const [q, setQ] = useState("");
  const isMobile = useIsMobile();
  const [openDealer, setOpenDealer] = useState<string | null>(null);
  if (isMobile) {
    const approved = DEALERS.filter((d) => d.approved);
    return (
      <DealerShell title="Competitor configuration">
        <MTitle title="Competitor settings" sub={`${approved.length} of 5 synthetic approved competitors`} />
        <MStack>
          <MLinkList
            label="Approved competitors"
            rows={approved.map((d) => ({
              key: d.id,
              icon: "check-circle",
              title: d.name.replace(/^Example /, ""),
              sub: openDealer === d.id ? `${d.distanceMiles} mi · same OEM · synthetic directory record` : "Synthetic competitor · approved demo scope",
              onClick: () => setOpenDealer(openDealer === d.id ? null : d.id),
              expanded: openDealer === d.id,
            }))}
          />
          <MInfo>Standard scope: five dealers. Expansion to ten requires authorization. No actual dealer mapping or live collection.</MInfo>
          <MButton variant="secondary" to={keep("/admin/collection")}>
            Review collection settings
          </MButton>
        </MStack>
      </DealerShell>
    );
  }
  return (
    <DealerShell title="Competitor configuration">
      <PageTitle
        title="Competitor configuration"
        sub="Approved dealers this rooftop is compared against"
        right={
          <Btn to={keep("/admin/collection")} icon="clock">
            Collection settings
          </Btn>
        }
      />
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="p-4">
          <CardHeader title={`${DEALERS.filter((d) => d.approved).length} of 5 standard slots used`} sub="Expansion to 10 requires an authorized expansion entitlement (not granted)" />
          <ul className="mt-3 grid gap-2">
            {DEALERS.map((d) => (
              <li key={d.id} className="flex min-h-[64px] items-center justify-between gap-3 rounded-xl border border-[#D0D5DD] px-4">
                <span className="flex items-center gap-3">
                  <Icon name="store" tone="navy" size={30} />
                  <span>
                    <span className="block text-[18px] font-bold text-[#112535]">{d.name}</span>
                    <span className="block text-[13px] text-[#5B6676]">
                      {d.distanceMiles} mi · same OEM · synthetic directory record
                    </span>
                  </span>
                </span>
                <span className="inline-flex items-center gap-1 rounded-md bg-[#E3F2EA] px-2 py-0.5 text-[13px] font-semibold text-[#17603F]">
                  <Icon name="check" tone="green" size={16} /> Approved
                </span>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-4">
          <CardHeader title="Add a competitor" level={3} />
          <label className="mt-3 flex items-center gap-2 rounded-lg border border-[#D0D5DD] px-3">
            <Icon name="search" tone="muted" size={20} />
            <span className="sr-only">Search authorized directory</span>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search authorized directory" className="min-h-[44px] w-full bg-transparent text-[15px] outline-none" />
          </label>
          <p className="mt-2 text-[13px] text-[#5B6676]">The directory search is offline in this preview, so no provider call is made.</p>
          <Btn className="mt-3" icon="plus" disabled disabledReason="All 5 standard slots are used; expansion to 10 is not authorized for this rooftop">
            Add competitor
          </Btn>
          <Notice>Sister stores, related-group stores and other OEMs are excluded automatically.</Notice>
        </Card>
      </div>
    </DealerShell>
  );
}

const SCHEDULE = [
  ["04:30", "Preflight: entitlement, grants, budget, release flag, stop switch, lease"],
  ["04:35", "Collect approved competitor pages (one read per dealer page)"],
  ["05:15", "Normalize and match"],
  ["06:00", "Calculate positions and policy"],
  ["06:30", "Quality gate"],
  ["07:00", "Publish snapshot and report"],
];

export function CollectionSettings() {
  const { keep } = usePreview();
  const [stopped, setStopped] = useState(false);
  const isMobile = useIsMobile();
  const [health, setHealth] = useState(false);
  if (isMobile) {
    const time = (t: string) => {
      const [h, m] = t.split(":");
      return `${Number(h)}:${m} AM`;
    };
    const steps = ["Collection trigger", "Normalize", "Analyze", "Quality check", "Publish snapshot"];
    const at = [SCHEDULE[0], SCHEDULE[2], SCHEDULE[3], SCHEDULE[4], SCHEDULE[5]];
    return (
      <DealerShell title="Collection settings">
        <MTitle title="Collection & source health" sub="MarketCheck · proposed daily cadence" />
        <MStack>
          <MFacts label="Daily schedule" rows={steps.map((k, i) => ({ k, v: `${time(at[i][0])}${i ? "" : " ET"}` }))} />
          <MFacts
            label="Collection status"
            rows={[
              { k: "Coverage", v: `${SNAPSHOT.sourceCoverage.checked} / ${SNAPSHOT.sourceCoverage.approved} demo` },
              { k: "Live provider budget", v: "Not authorized" },
              { k: "Live schedule", v: "Disabled" },
            ]}
          />
          <MInfo tone="warn">License, endpoint, budget and entitlement gates must be cleared before paid or live collection.</MInfo>
          <MButton variant="secondary" onClick={() => setHealth((h) => !h)}>
            {health ? "Hide source health" : "View source health"}
          </MButton>
          {health && (
            <>
              <MFacts label="Source health" rows={DEALERS.map((d) => ({ k: d.name.replace(/^Example /, ""), v: `Synthetic OK · ${OBSERVATIONS.filter((o) => o.dealerId === d.id).length} rows` }))} />
              <MButton variant="secondary" onClick={() => setStopped((s) => !s)}>
                {stopped ? "Emergency stop engaged (demo)" : "Engage emergency stop (demo)"}
              </MButton>
            </>
          )}
        </MStack>
      </DealerShell>
    );
  }
  return (
    <DealerShell title="Collection settings">
      <PageTitle title="Collection settings and health" sub="Target configuration only. Nothing runs from this preview." crumbs={[{ to: keep("/admin/competitors"), label: "Administration" }]} />
      <div className="grid gap-3">
        <Notice tone="warn" icon="lock">
          <strong>Preview: collection is off.</strong> No license or budget record is present, so a run would fail closed before any adapter starts. Live MarketCheck use needs written rights for this product and a separate owner approval.
        </Notice>
        <div className="grid gap-3 xl:grid-cols-3">
          <Card className="p-4 xl:col-span-2">
            <CardHeader title="Daily schedule" sub="America/New_York, DST-aware. One authorization per rooftop per business date." />
            <ol className="mt-3 grid gap-1">
              {SCHEDULE.map(([t, s]) => (
                <li key={t} className="flex items-start gap-3 border-b border-[#EEF0F3] py-2.5 text-[16px] last:border-0">
                  <span className="w-16 shrink-0 text-[18px] font-extrabold tabular-nums text-[#112535]">{t}</span>
                  <span>{s}</span>
                </li>
              ))}
            </ol>
          </Card>
          <Card className="p-4">
            <CardHeader title="Controls" level={3} />
            <dl className="mt-2">
              <KV k="Preview flag" v="Off (default)" />
              <KV k="Provider" v="Mock transport" />
              <KV k="License record" v="Missing" />
              <KV k="Budget reservation" v="Missing: fails closed" />
              <KV k="Approved competitors" v="5 standard / 10 not authorized" />
              <KV k="Outbound requests in preview" v="0" />
            </dl>
            <Btn className="mt-3" variant={stopped ? "secondary" : "primary"} icon="stop" onClick={() => setStopped((s) => !s)}>
              {stopped ? "Emergency stop engaged (demo)" : "Engage emergency stop (demo)"}
            </Btn>
          </Card>
        </div>
        <Card className="p-4">
          <CardHeader title="Source health" sub={`Last synthetic run ${SNAPSHOT.runId}`} />
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[16px]">
              <thead>
                <tr className={HEAD}>
                  <th className="py-2 font-semibold">Dealer</th>
                  <th className="py-2 font-semibold">Result</th>
                  <th className="py-2 text-right font-semibold">Rows</th>
                  <th className="py-2 font-semibold">Receipt</th>
                  <th className="py-2 text-right font-semibold">Calls</th>
                </tr>
              </thead>
              <tbody>
                {DEALERS.map((d) => (
                  <tr key={d.id} className="border-b border-[#EEF0F3]">
                    <td className="py-3 text-[17px] font-bold text-[#112535]">{d.name}</td>
                    <td className="py-2">
                      <span className="inline-flex items-center gap-1.5">
                        <Icon name="check-circle" tone="green" size={18} /> Synthetic OK
                      </span>
                    </td>
                    <td className="py-2 text-right tabular-nums">{OBSERVATIONS.filter((o) => o.dealerId === d.id).length}</td>
                    <td className="py-2 font-mono text-[12px]">SYN-RCPT-{d.id}-0001</td>
                    <td className="py-2 text-right tabular-nums">0</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </DealerShell>
  );
}

export function MoreScreen() {
  const { keep } = usePreview();
  const isMobile = useIsMobile();
  if (isMobile)
    return (
      <DealerShell title="More">
        <MTitle title="More" sub="Authorized staff destinations" />
        <MStack>
          <MLinkList
            label="Staff destinations"
            rows={[
              { key: "Market Position", icon: "chart", title: "Market Position", sub: "Discount and comparable-price views", to: keep("/inventory/market-position") },
              { key: "MarketProof", icon: "layers", title: "MarketProof", sub: "Customer-facing vehicle presentation", to: keep("/marketproof") },
              { key: "Executive Intelligence", icon: "chart", title: "Executive Intelligence", sub: "Authorized rooftops", to: keep("/executive") },
              { key: "Administration", icon: "settings", title: "Administration", sub: "Competitors and collection health", to: keep("/admin/competitors") },
              { key: "Monthly impact", icon: "document", title: "Monthly impact", sub: "Verified outcomes and estimates", to: keep("/executive/impact") },
            ]}
          />
          <MInfo>Customer views open in a separate presentation shell.</MInfo>
          <MButton variant="secondary" to={keep("/dashboard")}>
            Return to dashboard
          </MButton>
        </MStack>
      </DealerShell>
    );
  return (
    <DealerShell title="More">
      <PageTitle title="More" sub="Authorized staff destinations" />
      <DeskStack>
        <MNavList
          label="Staff destinations"
          rows={[
            { icon: "chart", title: "Market Position", sub: "Discount and comparable-price views", to: keep("/inventory/market-position") },
            { icon: "layers", title: "MarketProof", sub: "Customer-facing vehicle presentation", to: keep("/marketproof") },
            { icon: "chart", title: "Executive Intelligence", sub: "Authorized rooftops", to: keep("/executive") },
            { icon: "settings", title: "Administration", sub: "Competitors and collection health", to: keep("/admin/competitors") },
            { icon: "document", title: "Monthly impact", sub: "Verified outcomes and estimates", to: keep("/executive/impact") },
          ]}
        />
        <MNote>Customer views open in a separate presentation shell.</MNote>
        <DeskButton variant="secondary" to={keep("/dashboard")}>
          Return to dashboard
        </DeskButton>
      </DeskStack>
    </DealerShell>
  );
}
