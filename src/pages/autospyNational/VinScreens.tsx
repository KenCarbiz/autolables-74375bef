import type { ReactNode } from "react";
import { NavLink, useParams } from "react-router-dom";
import { classify, dollars, formatMoney, type VehiclePosition } from "@/lib/autospyNational/engine";
import { FEATURES } from "@/lib/autospyNational/fixture";
import { DealerShell, PageTitle } from "@/components/autospyNational/Shell";
import { DiscountBars, PriceLadder, StepLine } from "@/components/autospyNational/charts";
import { Btn, Card, CardHeader, Icon, KV, Money, Notice, StatusChip, VehicleArt, fmtTime, stateUrl } from "@/components/autospyNational/ui";
import { StateBanner } from "./DashboardScreens";
import { usePreview } from "./data";

const TABS = [
  { to: "price", label: "Comparable price" },
  { to: "discount", label: "Discount" },
  { to: "equipment", label: "Equipment" },
  { to: "history", label: "History" },
  { to: "consistency", label: "Channels" },
];

function useVin() {
  const { id = "" } = useParams();
  const { positions } = usePreview();
  return positions.find((p) => p.vehicle.stock === id) ?? null;
}

function VinLayout({ p, title, children }: { p: VehiclePosition | null; title: string; children: ReactNode }) {
  const { keep } = usePreview();
  if (!p)
    return (
      <DealerShell title="Vehicle not found">
        <PageTitle title="Vehicle not found" crumbs={[{ to: keep("/inventory"), label: "Inventory" }]} />
        <Notice tone="unavailable">This stock number is not in the current snapshot for your rooftop.</Notice>
      </DealerShell>
    );
  const v = p.vehicle;
  return (
    <DealerShell title={`${v.stock} ${title}`}>
      <PageTitle
        title={`${v.modelYear} ${v.model} ${v.trim} ${v.drivetrain}`}
        sub={
          <>
            Stock {v.stock} · {v.vinRef} · advertised <Money cents={v.advertised} className="font-semibold text-[#112535]" /> · {v.ageDays} days in stock
          </>
        }
        crumbs={[
          { to: keep("/inventory"), label: "Inventory" },
          { to: keep(`/inventory/model/${encodeURIComponent(`${v.model} ${v.trim}`)}`), label: `${v.model} ${v.trim}` },
        ]}
        right={
          <div className="flex flex-wrap gap-2">
            {p.proposal > 0 && (
              <Btn to={keep(`/decisions/${v.stock}`)} variant="primary" icon="target">
                Pricing recommendation
              </Btn>
            )}
            <Btn to={keep(`/marketproof/demo-${v.stock.toLowerCase()}`)} icon="layers">
              MarketProof
            </Btn>
          </div>
        }
      />
      <nav aria-label="Vehicle views" className="mb-3 flex gap-1 overflow-x-auto rounded-lg border border-[#D0D5DD] bg-white p-1">
        {TABS.map((t) => (
          <NavLink
            key={t.to}
            to={keep(`/inventory/${v.stock}/${t.to}`)}
            className={({ isActive }) =>
              `inline-flex min-h-[40px] items-center whitespace-nowrap rounded-md px-3 text-[14px] font-semibold ${isActive ? "bg-[#112535] text-white" : "text-[#263746] hover:bg-[#F4F6F7]"}`
            }
          >
            {t.label}
          </NavLink>
        ))}
      </nav>
      <div className="grid gap-3">
        <StateBanner />
        {children}
      </div>
    </DealerShell>
  );
}

function SideSummary({ p }: { p: VehiclePosition }) {
  return (
    <Card className="p-4">
      <VehicleArt art={p.vehicle.art} size="tablet" label={`${p.vehicle.model} ${p.vehicle.trim}`} className="rounded-lg bg-[#F4F6F7]" />
      <p className="mt-1 text-[12px] text-[#5B6676]">Illustrative demo artwork, not a photo of this VIN.</p>
      <dl className="mt-2">
        <KV k="Verified MSRP" v={<Money cents={p.vehicle.msrp} />} />
        <KV k="Advertised price" v={<Money cents={p.vehicle.advertised} />} />
        <KV k="Our discount" v={<Money cents={p.ownDiscount} />} />
        <KV k="Comparable price" v={<Money cents={p.ownComparable} />} />
        <KV k="Price rank" v={p.priceRank ? `${p.priceRank} of ${p.qualifying.length + 1}` : "Unranked"} />
        <KV k="Discount rank" v={p.discountRank ? `${p.discountRank} of ${p.qualifying.length + 1}` : "Unranked"} />
      </dl>
    </Card>
  );
}

export function VinPrice() {
  const p = useVin();
  const { keep } = usePreview();
  if (!p) return <VinLayout p={null} title="price">{null}</VinLayout>;
  const offers = [...p.qualifying].sort((a, b) => (a.comparable ?? 0) - (b.comparable ?? 0));
  return (
    <VinLayout p={p} title="comparable price">
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="p-4">
          <CardHeader
            title="Comparable selling price"
            sub="Qualifying exact matches ranked by normalized comparable price (lowest first)"
            right={
              <span className="flex items-center gap-2">
                <StatusChip status={classify(p.priceGap, p.proposal)} />
                <span className="text-[15px] font-bold tabular-nums">
                  <Money cents={p.priceGap} signed /> vs. lowest
                </span>
              </span>
            }
          />
          <div className="mt-3">
            <PriceLadder
              hideList
              caption="Comparable price ladder"
              points={[
                { key: "own", label: "Our price (this VIN)", value: p.ownComparable ?? p.vehicle.advertised, kind: "own" },
                ...offers.map((o) => ({ key: o.obs.id, label: `${o.dealer.name} · ${o.dealer.distanceMiles} mi`, value: o.comparable as number, kind: "competitor" as const })),
              ]}
            />
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[14px]">
              <thead>
                <tr className="border-b border-[#D0D5DD] text-[13px] text-[#5B6676]">
                  <th className="py-2 font-semibold">Dealer</th>
                  <th className="py-2 text-right font-semibold">Advertised</th>
                  <th className="py-2 text-right font-semibold">Fees not incl.</th>
                  <th className="py-2 text-right font-semibold">Ineligible rebate</th>
                  <th className="py-2 text-right font-semibold">Comparable</th>
                  <th className="py-2 text-right font-semibold">vs. ours</th>
                  <th className="py-2 pl-3 font-semibold">Source</th>
                </tr>
              </thead>
              <tbody>
                {offers.map((o) => (
                  <tr key={o.obs.id} className="border-b border-[#EEF0F3]">
                    <td className="py-2 font-semibold text-[#112535]">{o.dealer.name}</td>
                    <td className="py-2 text-right tabular-nums">{formatMoney(o.obs.advertised)}</td>
                    <td className="py-2 text-right tabular-nums">{formatMoney(o.obs.mandatoryFeesNotIncluded)}</td>
                    <td className="py-2 text-right tabular-nums">{formatMoney(o.obs.includedIneligibleRebate)}</td>
                    <td className="py-2 text-right font-semibold tabular-nums">{formatMoney(o.comparable)}</td>
                    <td className="py-2 text-right tabular-nums">{formatMoney(o.priceDifference, { signed: true })}</td>
                    <td className="py-2 pl-3">
                      <NavLink to={keep(`/inventory/${p.vehicle.stock}/evidence/${o.obs.id}`)} className="inline-flex min-h-[32px] items-center gap-1 font-semibold text-[#006B60] underline-offset-2 hover:underline">
                        <Icon name="document" tone="teal" size={18} /> Evidence
                      </NavLink>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {p.excluded.length > 0 && <Notice tone="unavailable">{p.excluded.length} observations excluded: {[...new Set(p.excluded.flatMap((e) => e.match.reasons))].join(", ")}.</Notice>}
          <p className="mt-3 text-[13px] text-[#5B6676]">
            Comparable price = advertised + mandatory dealer charges not already included + ineligible conditional rebates already deducted. Tax, title, registration and optional products are excluded. A positive difference means the competitor is higher than us.
          </p>
        </Card>
        <SideSummary p={p} />
      </div>
    </VinLayout>
  );
}

export function VinDiscount() {
  const p = useVin();
  if (!p) return <VinLayout p={null} title="discount">{null}</VinLayout>;
  const rows = [
    { key: "own", label: "Our discount", value: p.ownDiscount, own: true, sub: `MSRP ${formatMoney(p.vehicle.msrp)}` },
    ...[...p.qualifying].sort((a, b) => (b.discount ?? 0) - (a.discount ?? 0)).map((q) => ({ key: q.obs.id, label: q.dealer.name, value: q.discount, sub: `MSRP ${formatMoney(q.obs.msrp)} · 1 matching unit` })),
  ];
  return (
    <VinLayout p={p} title="discount">
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="p-4">
          <CardHeader
            title="Competitor discount comparison"
            sub="Advertised discount from verified MSRP for each approved competitor"
            right={
              <span className="flex items-center gap-2">
                <StatusChip status={classify(p.discountGap, p.proposal)} />
                <span className="text-[15px] font-bold tabular-nums">
                  <Money cents={p.discountGap} signed /> vs. deepest
                </span>
              </span>
            }
          />
          <div className="mt-4">
            <DiscountBars rows={rows} caption="Discount from MSRP by dealer" />
          </div>
          <Notice>Discount rank and price rank are separate. A deeper discount off a higher MSRP can still be a higher price; see the Comparable price tab for the price ranking.</Notice>
        </Card>
        <SideSummary p={p} />
      </div>
    </VinLayout>
  );
}

const STATE_TEXT = { included: "Included", absent: "Confirmed absent", unknown: "Unknown" } as const;

export function VinEquipment() {
  const p = useVin();
  if (!p) return <VinLayout p={null} title="equipment">{null}</VinLayout>;
  const leader = p.qualifying.find((q) => q.obs.id === p.priceLeaderId) ?? null;
  return (
    <VinLayout p={p} title="equipment">
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="p-4">
          <CardHeader title="Factory equipment and packages" sub={`This VIN vs. price leader ${leader?.dealer.name ?? "(none)"}; match tier ${leader?.match.tier ?? "unknown"}`} />
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-[14px]">
              <thead>
                <tr className="border-b border-[#D0D5DD] text-[13px] text-[#5B6676]">
                  <th className="py-2 font-semibold">Feature</th>
                  <th className="py-2 font-semibold">This VIN</th>
                  <th className="py-2 font-semibold">{leader?.dealer.name ?? "Competitor"}</th>
                  <th className="py-2 font-semibold">Evidence</th>
                </tr>
              </thead>
              <tbody>
                {FEATURES.map((f) => {
                  const a = p.vehicle.equipment[f.key] ?? "unknown";
                  const b = leader?.obs.equipment[f.key] ?? "unknown";
                  return (
                    <tr key={f.key} className="border-b border-[#EEF0F3]">
                      <td className="py-2">
                        <span className="inline-flex items-center gap-2 font-medium text-[#112535]">
                          <Icon name={f.icon} tone="navy" size={22} />
                          {f.label}
                        </span>
                      </td>
                      {[a, b].map((s, i) => (
                        <td key={i} className="py-2">
                          <span className="inline-flex items-center gap-1.5">
                            <Icon name={s === "included" ? "check-circle" : s === "absent" ? "minus" : "unknown"} tone={s === "included" ? "green" : s === "absent" ? "muted" : "blue"} size={20} />
                            {STATE_TEXT[s]}
                          </span>
                        </td>
                      ))}
                      <td className="py-2 text-[13px] text-[#5B6676]">Synthetic fixture field</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Notice tone="unavailable" icon="document">
            MarketPASS OEM window sticker evidence is not attached in this preview. In production this table reads MarketPASS verified identity and the approved OEM sticker; generated vehicle art is never evidence. Unknown is never treated as absent.
          </Notice>
        </Card>
        <SideSummary p={p} />
      </div>
    </VinLayout>
  );
}

export function Evidence() {
  const p = useVin();
  const { obs = "" } = useParams();
  const { keep } = usePreview();
  if (!p) return <VinLayout p={null} title="evidence">{null}</VinLayout>;
  const q = [...p.qualifying, ...p.excluded].find((x) => x.obs.id === obs);
  return (
    <VinLayout p={p} title="evidence">
      {!q ? (
        <Notice tone="unavailable">Observation {obs} is not part of this snapshot.</Notice>
      ) : (
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_380px]">
          <Card className="p-4">
            <CardHeader title={`Source evidence · ${q.dealer.name}`} sub={`Observation ${q.obs.id}`} right={<Btn to={keep(`/inventory/${p.vehicle.stock}/price`)} icon="left">Back to prices</Btn>} />
            <dl className="mt-3">
              <KV k="Source" v="Synthetic fixture (no provider)" />
              <KV k="Provider listing ID" v={q.obs.providerListingId} />
              <KV k="Captured" v={`${fmtTime(q.obs.observedAt)} · ${q.obs.observedAt}`} />
              <KV k="Rights" v={q.obs.rights === "none" ? "No artifact rights (synthetic)" : q.obs.rights} />
              <KV k="Content hash" v={<span className="break-all font-mono text-[12px]">{q.obs.contentHash}</span>} />
              <KV k="Parser version" v="preview-fixture-1" />
              <KV k="Match" v={`${q.match.tier} · ${q.match.reasons.join(", ")}`} />
            </dl>
            <h3 className="mt-4 text-[16px] font-semibold text-[#112535]">Field reconciliation</h3>
            <table className="mt-2 w-full text-left text-[14px]">
              <thead>
                <tr className="border-b border-[#D0D5DD] text-[13px] text-[#5B6676]">
                  <th className="py-2 font-semibold">Field</th>
                  <th className="py-2 text-right font-semibold">Extracted value</th>
                  <th className="py-2 pl-3 font-semibold">State</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ["MSRP", q.obs.msrp],
                  ["Advertised price", q.obs.advertised],
                  ["Mandatory fees not included", q.obs.mandatoryFeesNotIncluded],
                  ["Ineligible rebate already deducted", q.obs.includedIneligibleRebate],
                ].map(([k, v]) => (
                  <tr key={k as string} className="border-b border-[#EEF0F3]">
                    <td className="py-2">{k}</td>
                    <td className="py-2 text-right tabular-nums">{formatMoney(v as number | null)}</td>
                    <td className="py-2 pl-3">{v === null ? "Unknown" : "Known (synthetic)"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card className="p-4">
            <CardHeader title="Original artifact" level={3} />
            <img src={stateUrl("evidence_unavailable")} alt="Evidence artifact unavailable" className="mt-3 w-full rounded-lg border border-[#D0D5DD] object-contain" />
            <p className="mt-2 text-[13px] text-[#5B6676]">No source screenshot or listing link exists for a synthetic observation. AutoSpy never generates evidence images; a licensed listing shows its original link here.</p>
            <Btn disabled disabledReason="No licensed source link for synthetic data" icon="external" className="mt-2">
              Open original listing
            </Btn>
          </Card>
        </div>
      )}
    </VinLayout>
  );
}

const HISTORY_DAYS = ["Jan 6", "Jan 7", "Jan 8", "Jan 9", "Jan 10", "Jan 11", "Jan 12"];

export function History() {
  const p = useVin();
  if (!p) return <VinLayout p={null} title="history">{null}</VinLayout>;
  const leader = p.qualifying.find((q) => q.obs.id === p.priceLeaderId);
  const lead = leader?.comparable ?? 0;
  const own = p.ownComparable ?? 0;
  const ownSeries = [own + dollars(500), own + dollars(500), own + dollars(500), own, own, own, own];
  const leadSeries: (number | null)[] = [lead + dollars(300), lead + dollars(300), null, lead + dollars(300), lead, lead, lead];
  return (
    <VinLayout p={p} title="history">
      <div className="grid gap-3 lg:grid-cols-2">
        <Card className="p-4">
          <CardHeader title="Our advertised price" sub="Daily observations, synthetic" level={3} />
          <StepLine caption="Our advertised price history" points={HISTORY_DAYS.map((d, i) => ({ at: d, label: d, value: ownSeries[i] }))} />
        </Card>
        <Card className="p-4">
          <CardHeader title={`${leader?.dealer.name ?? "Price leader"} comparable price`} sub="No line is drawn across a missing day" level={3} />
          <StepLine caption="Price leader history" points={HISTORY_DAYS.map((d, i) => ({ at: d, label: d, value: leadSeries[i] }))} />
        </Card>
        <Card className="p-4 lg:col-span-2">
          <CardHeader title="Distinct price changes" level={3} />
          <ul className="mt-2 grid gap-1 text-[14px]">
            <li className="flex justify-between border-b border-[#EEF0F3] py-2">
              <span>Jan 9 · Our price {formatMoney(own + dollars(500))} to {formatMoney(own)}</span>
              <span className="text-[#5B6676]">Dealer feed observation</span>
            </li>
            <li className="flex justify-between border-b border-[#EEF0F3] py-2">
              <span>Jan 10 · {leader?.dealer.name} {formatMoney(lead + dollars(300))} to {formatMoney(lead)}</span>
              <span className="text-[#5B6676]">Synthetic observation</span>
            </li>
            <li className="flex justify-between py-2">
              <span>Jan 8 · {leader?.dealer.name} not observed</span>
              <span className="text-[#2C5A88]">Missing, not interpolated</span>
            </li>
          </ul>
          <p className="mt-2 text-[13px] text-[#5B6676]">A listing that disappears is recorded as no longer observed. It is never counted as a sale.</p>
        </Card>
      </div>
    </VinLayout>
  );
}

export function Consistency() {
  const p = useVin();
  if (!p) return <VinLayout p={null} title="channels">{null}</VinLayout>;
  const own = p.vehicle.advertised;
  const rows: { channel: string; value: number | null; at: string | null; note: string }[] = [
    { channel: "Dealer website (feed)", value: own, at: "2027-01-12T06:40:00-05:00", note: "Advertised price incl. doc fee disclosure" },
    { channel: "Syndicated listing", value: own, at: "2027-01-12T06:50:00-05:00", note: "Same comparable definition" },
    { channel: "Third-party marketplace", value: own + dollars(500), at: "2027-01-11T22:10:00-05:00", note: "Older price still showing" },
    { channel: "Search vehicle ads", value: null, at: null, note: "No observation in this snapshot" },
  ];
  return (
    <VinLayout p={p} title="channels">
      <Card className="p-4">
        <CardHeader title="Price consistency across channels" sub="Synthetic scenario. AutoSpy reports differences; it never writes to a feed or marketplace." />
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-[14px]">
            <thead>
              <tr className="border-b border-[#D0D5DD] text-[13px] text-[#5B6676]">
                <th className="py-2 font-semibold">Channel</th>
                <th className="py-2 text-right font-semibold">Observed price</th>
                <th className="py-2 pl-4 font-semibold">Observed at</th>
                <th className="py-2 font-semibold">Result</th>
                <th className="py-2 font-semibold">Note</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const res = r.value === null ? "Missing" : r.value === own ? "Matches" : "Mismatch";
                return (
                  <tr key={r.channel} className="border-b border-[#EEF0F3]">
                    <td className="py-2 font-semibold text-[#112535]">{r.channel}</td>
                    <td className="py-2 text-right tabular-nums">{formatMoney(r.value)}</td>
                    <td className="py-2 pl-4">{r.at ? fmtTime(r.at) : "Not observed"}</td>
                    <td className="py-2">
                      <span className="inline-flex items-center gap-1.5">
                        <Icon name={res === "Matches" ? "check-circle" : res === "Mismatch" ? "alert" : "unknown"} tone={res === "Matches" ? "green" : res === "Mismatch" ? "red" : "blue"} size={20} />
                        {res}
                      </span>
                    </td>
                    <td className="py-2 text-[13px] text-[#5B6676]">{r.note}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Notice>Missing is not a mismatch. Fix a mismatch at the source system; this preview has no write path.</Notice>
      </Card>
    </VinLayout>
  );
}
