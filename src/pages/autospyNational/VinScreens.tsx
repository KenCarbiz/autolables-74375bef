import type { ReactNode } from "react";
import { NavLink, useParams } from "react-router-dom";
import { classify, dollars, formatMoney, type VehiclePosition } from "@/lib/autospyNational/engine";
import { FEATURES } from "@/lib/autospyNational/fixture";
import { DealerShell, PageTitle } from "@/components/autospyNational/Shell";
import { PriceLadder, StepLine } from "@/components/autospyNational/charts";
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
        title={title.charAt(0).toUpperCase() + title.slice(1)}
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
      <div className="mb-3">
        <VehicleHero
          p={p}
          tiles={
            <>
              <HeroTile label="Verified MSRP" value={<Money cents={v.msrp} />} />
              <HeroTile label="Our discount" value={<Money cents={p.ownDiscount} />} tone="teal" />
              <HeroTile label="Advertised price" value={<Money cents={v.advertised} />} tone="solid" />
            </>
          }
          facts={[
            ["car", `${v.drivetrain} · ${v.trim}`],
            ["clock", v.ageDays === null ? "Days in stock unavailable" : `${v.ageDays} days in stock`],
            ["tag", <>Comparable <Money cents={p.ownComparable} /></>],
            ["chart", p.priceRank ? `Price rank ${p.priceRank} of ${p.qualifying.length + 1}` : "Price unranked"],
            ["target", p.discountRank ? `Discount rank ${p.discountRank} of ${p.qualifying.length + 1}` : "Discount unranked"],
          ]}
        />
      </div>
      <nav aria-label="Vehicle views" className="mb-3 flex gap-1 overflow-x-auto rounded-lg border border-[#D0D5DD] bg-white p-1">
        {TABS.map((t) => (
          <NavLink
            key={t.to}
            to={keep(`/inventory/${v.stock}/${t.to}`)}
            className={({ isActive }) =>
              `inline-flex min-h-[44px] items-center whitespace-nowrap rounded-md px-4 text-[16px] font-bold ${isActive ? "bg-[#006B60] text-white" : "text-[#263746] hover:bg-[#F4F6F7]"}`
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

export function HeroTile({ label, value, tone = "plain" }: { label: string; value: ReactNode; tone?: "plain" | "teal" | "solid" | "gold" }) {
  const box = tone === "solid" ? "border-[#006B60] bg-[#006B60] text-white" : tone === "gold" ? "border-[#E8C98F] bg-[#FDF6E7] text-[#7A5713]" : "border-[#D0D5DD] bg-[#F8F9FA] text-[#112535]";
  return (
    <div className={`min-w-0 flex-1 rounded-xl border px-4 py-2.5 ${box}`}>
      <div className={`text-[14px] font-bold ${tone === "solid" ? "text-white" : "text-[#263746]"}`}>{label}</div>
      <div className={`text-[26px] font-extrabold leading-9 tracking-tight tabular-nums lg:text-[32px] lg:leading-10 ${tone === "teal" ? "text-[#006B60]" : ""}`}>{value}</div>
    </div>
  );
}

export function VehicleHero({ p, tiles, facts }: { p: VehiclePosition; tiles?: ReactNode; facts?: [string, ReactNode][] }) {
  const v = p.vehicle;
  return (
    <Card className="p-3 lg:px-4" as="div">
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <VehicleArt art={v.art} size="tablet" label={`${v.model} ${v.trim}`} className="w-full max-w-[260px] shrink-0 self-center" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <div className="min-w-0">
              <h2 className="text-[22px] font-extrabold leading-7 tracking-tight text-[#112535] lg:text-[28px] lg:leading-9">
                {v.modelYear} {v.oem} {v.model} {v.trim} {v.drivetrain}
              </h2>
              <p className="text-[15px] text-[#4A5565] lg:text-[17px]">
                Stock {v.stock} · {v.vinRef}
              </p>
              <p className="mt-1 inline-flex items-center gap-1.5 rounded-md bg-[#EEF0F3] px-2.5 py-1 text-[14px] font-semibold text-[#263746]">
                <Icon name="store" tone="muted" size={20} />
                {p.qualifying.length} exact qualifying offers
              </p>
            </div>
            {tiles && <div className="flex flex-col gap-2 sm:flex-row xl:w-[520px] xl:shrink-0">{tiles}</div>}
          </div>
          {facts && (
            <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1 border-t border-[#E4E7EC] pt-2">
              {facts.map(([icon, text], i) => (
                <li key={i} className="inline-flex items-center gap-2 text-[15px] font-semibold text-[#263746]">
                  <Icon name={icon} tone="navy" size={22} />
                  <span>{text}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <p className="mt-1 text-[12px] text-[#5B6676]">Illustrative demo artwork, not a photo of this VIN.</p>
    </Card>
  );
}

export function EquipmentList({ p }: { p: VehiclePosition }) {
  return (
    <ul className="mt-2">
      {FEATURES.map((f) => {
        const s = p.vehicle.equipment[f.key] ?? "unknown";
        return (
          <li key={f.key} className="flex min-h-[40px] items-center gap-2.5 border-b border-[#EEF0F3] py-1 last:border-0">
            <Icon name={s === "included" ? "check-circle" : s === "absent" ? "minus" : "unknown"} tone={s === "included" ? "green" : s === "absent" ? "muted" : "blue"} size={22} />
            <span className="min-w-0 flex-1 text-[15px] font-semibold text-[#112535]">{f.label}</span>
            <span className="text-[13px] text-[#5B6676]">{STATE_TEXT[s]}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Callout({ gap, kind, leader }: { gap: number | null; kind: "price" | "discount"; leader: string | null }) {
  const good = gap !== null && gap > 0;
  const bad = gap !== null && gap < 0;
  const title =
    kind === "price"
      ? bad
        ? "Above the lowest comparable offer"
        : "Below the lowest comparable offer"
      : bad
        ? "Less advertised discount than the deepest competitor"
        : "Additional advertised discount versus the deepest competitor";
  return (
    <div className={`rounded-xl px-4 py-3 text-center ${good ? "bg-[#E3F2EA]" : bad ? "bg-[#F8E1E6]" : "bg-[#EEF0F3]"}`}>
      <div className="text-[16px] font-bold text-[#112535] lg:text-[18px]">{gap === null ? "No qualifying comparison" : title}</div>
      <div className={`text-[40px] font-extrabold leading-[48px] tracking-tight tabular-nums lg:text-[52px] lg:leading-[60px] ${good ? "text-[#17603F]" : bad ? "text-[#8A1A2E]" : "text-[#344054]"}`}>
        {gap === null ? "Unavailable" : formatMoney(Math.abs(gap))}
      </div>
      {leader && <div className="text-[14px] text-[#344054]">Compared with {leader}</div>}
      {kind === "discount" && <div className="text-[14px] text-[#344054]">This is a discount-depth comparison, not necessarily a selling-price advantage.</div>}
    </div>
  );
}

const TH = "py-2.5 text-[14px] font-bold text-[#112535]";

export function OfferTable({ p }: { p: VehiclePosition }) {
  const { keep } = usePreview();
  const offers = [...p.qualifying].sort((a, b) => (a.comparable ?? 0) - (b.comparable ?? 0));
  const max = Math.max(p.ownDiscount ?? 0, ...offers.map((o) => o.discount ?? 0), 1);
  const bar = (value: number | null, own: boolean) => (
    <span className="flex items-center gap-2">
      <span className="w-[68px] text-[16px] font-bold tabular-nums">{formatMoney(value)}</span>
      <span className="relative h-4 min-w-[60px] flex-1 rounded-full bg-[#E4E7EC]" aria-hidden="true">
        {value !== null && <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${(Math.max(value, 0) / max) * 100}%`, background: own ? "#006B60" : "#98A2B3" }} />}
      </span>
    </span>
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-left text-[15px]">
        <thead>
          <tr className="bg-[#F0F2F5]">
            <th className={`${TH} rounded-l-lg pl-3`}>Dealer</th>
            <th className={`${TH} w-[30%]`}>Discount (from MSRP)</th>
            <th className={`${TH} text-right`}>Comparable</th>
            <th className={`${TH} text-right`}>vs. ours</th>
            <th className={`${TH} rounded-r-lg pl-4`}>Source</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-[#D0D5DD] bg-[#E6F4F2]">
            <td className="py-3 pl-3 text-[16px] font-extrabold text-[#112535]">Our dealership (you)</td>
            <td className="py-3">{bar(p.ownDiscount, true)}</td>
            <td className="py-3 text-right text-[18px] font-extrabold tabular-nums">{formatMoney(p.ownComparable)}</td>
            <td className="py-3 text-right text-[#5B6676]">Baseline</td>
            <td className="py-3 pl-4 text-[13px] text-[#5B6676]">Dealer feed</td>
          </tr>
          {offers.map((o) => (
            <tr key={o.obs.id} className="border-b border-[#EEF0F3]">
              <td className="py-2 pl-3">
                <span className="block text-[16px] font-bold text-[#112535]">{o.dealer.name}</span>
                <span className="block text-[13px] text-[#5B6676]">
                  {o.dealer.distanceMiles} mi · advertised {formatMoney(o.obs.advertised)} · fees not incl. {formatMoney(o.obs.mandatoryFeesNotIncluded)} · ineligible rebate {formatMoney(o.obs.includedIneligibleRebate)}
                </span>
              </td>
              <td className="py-2">{bar(o.discount, false)}</td>
              <td className="py-2 text-right text-[18px] font-bold tabular-nums">{formatMoney(o.comparable)}</td>
              <td className={`py-2 text-right text-[16px] font-bold tabular-nums ${(o.priceDifference ?? 0) < 0 ? "text-[#8A1A2E]" : "text-[#112535]"}`}>{formatMoney(o.priceDifference, { signed: true })}</td>
              <td className="py-2 pl-4">
                <NavLink to={keep(`/inventory/${p.vehicle.stock}/evidence/${o.obs.id}`)} className="inline-flex min-h-[44px] items-center gap-1.5 font-bold text-[#006B60] underline-offset-2 hover:underline">
                  <Icon name="document" tone="teal" size={20} /> Evidence
                </NavLink>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function VinPrice() {
  const p = useVin();
  const { keep } = usePreview();
  if (!p) return <VinLayout p={null} title="comparable price">{null}</VinLayout>;
  const offers = [...p.qualifying].sort((a, b) => (a.comparable ?? 0) - (b.comparable ?? 0));
  const leader = p.qualifying.find((q) => q.obs.id === p.priceLeaderId) ?? null;
  return (
    <VinLayout p={p} title="comparable price">
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="p-4">
          <CardHeader title="Competitor comparison" sub="Qualifying exact matches, lowest comparable price first" right={<StatusChip status={classify(p.priceGap, p.proposal)} />} />
          <div className="mt-3">
            <Callout gap={p.priceGap} kind="price" leader={leader?.dealer.name ?? null} />
          </div>
          <div className="mt-3">
            <OfferTable p={p} />
          </div>
          <div className="mt-4">
            <PriceLadder
              hideList
              caption="Comparable price ladder"
              points={[
                { key: "own", label: "Our price (this VIN)", value: p.ownComparable ?? p.vehicle.advertised, kind: "own" },
                ...offers.map((o) => ({ key: o.obs.id, label: `${o.dealer.name} · ${o.dealer.distanceMiles} mi`, value: o.comparable as number, kind: "competitor" as const })),
              ]}
            />
          </div>
          {p.excluded.length > 0 && <Notice tone="unavailable">{p.excluded.length} observations excluded: {[...new Set(p.excluded.flatMap((e) => e.match.reasons))].join(", ")}.</Notice>}
          <p className="mt-3 text-[13px] text-[#5B6676]">
            Comparable price = advertised + mandatory dealer charges not already included + ineligible conditional rebates already deducted. Tax, title, registration and optional products are excluded. A positive difference means the competitor is higher than us.
          </p>
        </Card>
        <Card className="self-start p-4">
          <CardHeader title="Equipment on this VIN" sub="Synthetic fixture fields" level={3} />
          <EquipmentList p={p} />
          <Btn className="mt-3 w-full" to={keep(`/inventory/${p.vehicle.stock}/equipment`)} icon="document">
            Compare equipment
          </Btn>
        </Card>
      </div>
      {offers.length > 0 && (
        <Card className="p-4">
          <CardHeader title="Source evidence" level={3} />
          <ul className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
            {offers.map((o) => (
              <li key={o.obs.id}>
                <NavLink to={keep(`/inventory/${p.vehicle.stock}/evidence/${o.obs.id}`)} className="flex min-h-[44px] items-start gap-3 rounded-xl border border-[#D0D5DD] p-3 hover:border-[#006B60] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2FB8A6]">
                  <Icon name="document" tone="teal" size={28} />
                  <span className="min-w-0">
                    <span className="block text-[15px] font-bold text-[#112535]">{o.dealer.name}</span>
                    <span className="block text-[20px] font-extrabold tabular-nums text-[#112535]">{formatMoney(o.comparable)}</span>
                    <span className="block text-[13px] text-[#5B6676]">
                      {fmtTime(o.obs.observedAt)} · {o.match.tier} match
                    </span>
                  </span>
                </NavLink>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </VinLayout>
  );
}

export function VinDiscount() {
  const p = useVin();
  const { keep } = usePreview();
  if (!p) return <VinLayout p={null} title="discount comparison">{null}</VinLayout>;
  const rows = [
    { key: "own", label: "Our dealership (you)", value: p.ownDiscount, own: true, msrp: p.vehicle.msrp, stock: "This VIN" },
    ...[...p.qualifying].sort((a, b) => (b.discount ?? 0) - (a.discount ?? 0)).map((q) => ({ key: q.obs.id, label: q.dealer.name, value: q.discount, own: false, msrp: q.obs.msrp, stock: "1 matching unit" })),
  ];
  const max = Math.max(...rows.map((r) => r.value ?? 0), 1);
  const leader = p.qualifying.find((q) => q.obs.id === p.discountLeaderId) ?? null;
  const cols = "grid-cols-[1fr_auto] md:grid-cols-[minmax(180px,260px)_100px_1fr_130px]";
  return (
    <VinLayout p={p} title="discount comparison">
      <Card className="p-4">
        <CardHeader title="Advertised discount by dealer" sub="Discount from verified MSRP for each approved competitor" right={<StatusChip status={classify(p.discountGap, p.proposal)} />} />
        <div className={`mt-3 hidden gap-3 rounded-lg bg-[#F0F2F5] px-4 py-2 text-[15px] font-bold text-[#112535] md:grid ${cols}`} aria-hidden="true">
          <span>Dealership</span>
          <span className="col-span-2">Advertised discount</span>
          <span className="text-right">Units</span>
        </div>
        <ul aria-label="Discount from MSRP by dealer" className="mt-1 grid gap-1.5">
          {rows.map((r) => (
            <li key={r.key} className={`grid items-center gap-x-3 gap-y-1 rounded-lg px-4 py-2.5 ${cols} ${r.own ? "bg-[#112535] text-white" : "bg-[#F8F9FA] text-[#112535]"}`}>
              <span className="min-w-0">
                <span className="block text-[18px] font-bold">{r.label}</span>
                <span className={`block text-[13px] ${r.own ? "text-[#D6DEE6]" : "text-[#5B6676]"}`}>MSRP {formatMoney(r.msrp)}</span>
              </span>
              <span className="text-right text-[22px] font-extrabold tabular-nums">{formatMoney(r.value)}</span>
              <span className={`relative col-span-2 h-5 rounded-full md:col-span-1 ${r.own ? "bg-white/15" : "bg-[#E4E7EC]"}`} aria-hidden="true">
                {r.value !== null && <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${(Math.max(r.value, 0) / max) * 100}%`, background: r.own ? "#2FB8A6" : "#98A2B3" }} />}
              </span>
              <span className="text-[15px] md:text-right">{r.stock}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[12px] text-[#5B6676]">Bars start at $0. Discount = verified MSRP minus advertised price.</p>
        <div className="mt-3">
          <Callout gap={p.discountGap} kind="discount" leader={leader?.dealer.name ?? null} />
        </div>
        <div className="mt-3">
          <Notice>Discount rank and price rank are separate. A deeper discount off a higher MSRP can still be a higher price; see the Comparable price tab for the price ranking.</Notice>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[#E4E7EC] pt-3">
          <span className="inline-flex items-center gap-2 text-[15px] font-semibold text-[#263746]">
            <Icon name="calendar" tone="navy" size={22} />
            {leader ? `Source captured ${fmtTime(leader.obs.observedAt)}` : "Source date unavailable"}
          </span>
          <div className="flex flex-wrap gap-2">
            {leader && (
              <Btn to={keep(`/inventory/${p.vehicle.stock}/evidence/${leader.obs.id}`)} icon="document">
                Evidence
              </Btn>
            )}
            <Btn to={keep(`/inventory/${p.vehicle.stock}/price`)} icon="chart">
              Price ranking
            </Btn>
          </div>
        </div>
      </Card>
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
      <div className="grid gap-3">
        <Card className="p-4">
          <CardHeader title="Factory equipment and packages" sub={`This VIN vs. price leader ${leader?.dealer.name ?? "(none)"}; match tier ${leader?.match.tier ?? "unknown"}`} />
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-[16px]">
              <thead>
                <tr className="border-b border-[#D0D5DD] bg-[#F0F2F5] text-[15px] text-[#112535]">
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
                <tr className="border-b border-[#D0D5DD] bg-[#F0F2F5] text-[15px] text-[#112535]">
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
          <table className="w-full min-w-[640px] text-left text-[16px]">
            <thead>
              <tr className="border-b border-[#D0D5DD] bg-[#F0F2F5] text-[15px] text-[#112535]">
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
                    <td className="py-3 text-[17px] font-bold text-[#112535]">{r.channel}</td>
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
