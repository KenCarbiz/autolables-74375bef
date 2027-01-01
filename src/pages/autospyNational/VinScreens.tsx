import type { ReactNode } from "react";
import { Link, NavLink, useNavigate, useParams } from "react-router-dom";
import { STATUS_LABEL, classify, dollars, formatMoney, type VehiclePosition } from "@/lib/autospyNational/engine";
import { DealerShell, PageTitle } from "@/components/autospyNational/Shell";
import { StepLine } from "@/components/autospyNational/charts";
import { Btn, Card, CardHeader, Icon, KV, Money, Notice, STATUS_COLOR, StatusChip, VehicleArt, fmtTime, stateUrl } from "@/components/autospyNational/ui";
import { StateBanner } from "./DashboardScreens";
import { usePreview } from "./data";
import { M_FOCUS, MCard, useIsMobile } from "@/components/autospyNational/mobile";
import { MCarCard, MFacts, MHeroCard, MInfo, MTitle, MToggle, MStack, MButton, mMoney } from "@/components/autospyNational/mobileDealer";
import coinsIcon from "@/assets/autospyNational/icons/coins_navy.svg?url";
import infoIcon from "@/assets/autospyNational/icons/info_navy.svg?url";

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
  const { source } = usePreview();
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
      {source === "demo" && <p className="mt-1 text-[12px] text-[#5B6676]">Illustrative demo artwork, not a photo of this VIN.</p>}
    </Card>
  );
}

export function EquipmentList({ p }: { p: VehiclePosition }) {
  const { features: FEATURES } = usePreview();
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

export function Tinted({ url, color, size }: { url: string; color: string; size: number }) {
  return <span aria-hidden="true" className="inline-block shrink-0" style={{ width: size, height: size, backgroundColor: color, mask: `url("${url}") center / contain no-repeat`, WebkitMask: `url("${url}") center / contain no-repeat` }} />;
}

export function DemoFooter({ children, className = "" }: { children?: ReactNode; className?: string }) {
  return (
    <div className={`flex min-h-[44px] flex-wrap items-center justify-between gap-x-4 ${className}`}>
      <p className="inline-flex items-center gap-2.5 pl-0.5 text-[15px] leading-6 tracking-[-0.01em] text-[#263746]">
        <Icon name="info" tone="navy" size={22} />
        Demo data only. Shared synthetic snapshot.
        <span className="hidden text-[13px] text-[#5B6676] 2xl:inline">Vehicle art is illustrative.</span>
      </p>
      {children}
    </div>
  );
}

export const shortName = (name: string) => name.replace(/^Example /, "");

const VIN_LINKS = [
  { to: "price", label: "Comparable price" },
  { to: "discount", label: "Discount" },
  { to: "equipment", label: "Equipment" },
  { to: "history", label: "History" },
  { to: "consistency", label: "Channels" },
];

function VinMasterFooter({ p, current, className }: { p: VehiclePosition; current: string; className?: string }) {
  const { keep } = usePreview();
  const stock = p.vehicle.stock;
  const links = [
    ...VIN_LINKS.filter((t) => t.to !== current).map((t) => ({ to: `/inventory/${stock}/${t.to}`, label: t.label })),
    { to: `/marketproof/demo-${stock.toLowerCase()}`, label: "MarketProof" },
    ...(p.proposal > 0 ? [{ to: `/decisions/${stock}`, label: "Pricing recommendation" }] : []),
  ];
  return (
    <DemoFooter className={className}>
      <nav aria-label="Vehicle views" className="flex flex-wrap items-center justify-end">
        {links.map((l) => (
          <NavLink key={l.to} to={keep(l.to)} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-2.5 text-[14px] font-semibold text-[#006B60] underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2FB8A6]">
            {l.label}
          </NavLink>
        ))}
      </nav>
    </DemoFooter>
  );
}

function VinMaster({ title, children }: { title: string; children: ReactNode }) {
  return (
    <DealerShell title={title}>
      <PageTitle title={title} />
      <div className="text-[#041020]">
        <StateBanner />
        {children}
      </div>
    </DealerShell>
  );
}

const vehicleName = (p: VehiclePosition) => `${p.vehicle.model} ${p.vehicle.trim} ${p.vehicle.drivetrain}`;

function VinPhone({ p, title, sub, hero = false, children }: { p: VehiclePosition; title: string; sub: string; hero?: boolean; children: ReactNode }) {
  const v = p.vehicle;
  return (
    <DealerShell title={`${v.stock} ${title}`}>
      <MTitle title={title} sub={sub} />
      <MStack>
        <StateBanner />
        {hero ? (
          <MHeroCard art={v.art} label={vehicleName(p)} name={`${v.modelYear} ${v.oem} ${vehicleName(p)}`} sub={`Stock ${v.stock} · ${v.vinRef}`} />
        ) : (
          <MCarCard art={v.art} year={`${v.modelYear} ${v.oem}`} name={vehicleName(p)} sub={`Stock ${v.stock}`} label={vehicleName(p)} />
        )}
        {children}
      </MStack>
    </DealerShell>
  );
}

function OfferCompare({ p, kind }: { p: VehiclePosition; kind: "price" | "discount" }) {
  const { keep, snapshot } = usePreview();
  const navigate = useNavigate();
  const v = p.vehicle;
  const price = kind === "price";
  const gap = price ? p.priceGap : p.discountGap;
  const offers = [...p.qualifying].sort((a, b) => (price ? (a.comparable ?? 0) - (b.comparable ?? 0) : (b.discount ?? 0) - (a.discount ?? 0)));
  const max = Math.max(p.ownDiscount ?? 0, ...offers.map((o) => o.discount ?? 0), 1);
  const rows = [
    { key: "own", name: `${snapshot.rooftopName.replace(/ Hartford.*$/, "")} (ours)`, value: price ? p.ownComparable : p.ownDiscount, note: "Our vehicle", to: null as string | null },
    ...offers.map((o) => ({
      key: o.obs.id,
      name: shortName(o.dealer.name),
      value: price ? o.comparable : o.discount,
      note: `${mMoney(o.priceDifference)} vs. ours`,
      to: keep(`/inventory/${v.stock}/evidence/${o.obs.id}`),
    })),
  ];
  const leader = p.qualifying.find((q) => q.obs.id === p.priceLeaderId);
  const amount = gap === null ? "" : formatMoney(Math.abs(gap));
  const links = [
    { to: `/inventory/${v.stock}/equipment`, label: "Equipment" },
    { to: `/inventory/${v.stock}/history`, label: "History" },
    { to: `/inventory/${v.stock}/consistency`, label: "Channels" },
    { to: `/marketproof/demo-${v.stock.toLowerCase()}`, label: "MarketProof" },
    ...(p.proposal > 0 ? [{ to: `/decisions/${v.stock}`, label: "Recommendation" }] : []),
  ];
  return (
    <VinPhone p={p} title={price ? "Comparable price" : "VIN discount"} sub={price ? "Normalized selling price · eligible offers only" : "Advertised discount · MSRP less advertised price"}>
      <MToggle
        label="Comparison"
        value={kind}
        onChange={(k) => navigate(keep(`/inventory/${v.stock}/${k}`), { replace: true })}
        options={[
          { value: "discount", label: "Discount depth" },
          { value: "price", label: "Comparable price" },
        ]}
      />
      <MCard label={price ? "Comparable price by dealer" : "Discount from MSRP by dealer"} className="px-2 pb-px pt-2">
        <div className="flex h-[21px] justify-between px-[5px] text-[11.5px] leading-4 text-[#5B6676]">
          <span>Dealership</span>
          <span>{price ? "Comparable price" : "Discount"}</span>
        </div>
        <ul>
          {rows.map((r, i) => {
            const own = i === 0;
            const body = (
              <>
                <span className="flex items-start justify-between gap-2">
                  <span className={`truncate text-[13.5px] leading-5 ${own ? "font-semibold text-[#006B60]" : "text-[#112535]"}`}>{r.name}</span>
                  <span className={`text-[16.2px] font-bold leading-5 ${own ? "text-[#006B60]" : "text-[#112535]"}`}>{formatMoney(r.value)}</span>
                </span>
                {price ? (
                  <span className="mt-1.5 block text-right text-[11.5px] leading-4 text-[#5B6676]">{r.note}</span>
                ) : (
                  <span className="relative mt-[7px] block h-2 rounded-full bg-[#E8EBEF]" aria-hidden="true">
                    {r.value !== null && <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${(Math.max(r.value, 0) / max) * 100}%`, background: own ? "#006B60" : "#98A2B3" }} />}
                  </span>
                )}
              </>
            );
            const cls = `block px-[7px] pt-1 ${own ? "mb-1 h-[47px] rounded-md bg-[#E8F3F0]" : "h-[51px]"}`;
            return (
              <li key={r.key}>
                {r.to ? (
                  <Link to={r.to} aria-label={`${r.name} ${formatMoney(r.value)}. Source evidence`} className={`${cls} ${M_FOCUS}`}>
                    {body}
                  </Link>
                ) : (
                  <div className={cls}>{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      </MCard>
      <MInfo tone="success">
        {gap === null
          ? "No qualifying comparison."
          : price
            ? `${amount} ${gap > 0 ? "below the next-lowest qualifying offer." : gap < 0 ? "above the lowest qualifying offer." : "difference from the lowest qualifying offer."}`
            : `${amount} ${gap >= 0 ? "deeper" : "shallower"} than the strongest qualifying competitor. Discount is not the same as selling price.`}
      </MInfo>
      {p.excluded.length > 0 && <MInfo>{p.excluded.length} observations excluded: {[...new Set(p.excluded.flatMap((e) => e.match.reasons))].join(", ")}.</MInfo>}
      {price ? (
        leader && (
          <MButton variant="secondary" to={keep(`/inventory/${v.stock}/evidence/${leader.obs.id}`)}>
            Review source evidence
          </MButton>
        )
      ) : (
        <MButton variant="secondary" to={keep(`/inventory/${v.stock}/price`)}>
          View comparable price
        </MButton>
      )}
      {price && (
        <nav aria-label="Vehicle views" className="flex flex-wrap justify-between">
          {links.map((l) => (
            <Link key={l.to} to={keep(l.to)} className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[12px] font-semibold text-[#006B60] ${M_FOCUS}`}>
              {l.label}
            </Link>
          ))}
        </nav>
      )}
    </VinPhone>
  );
}

const PANEL = "min-w-0 rounded-xl border border-[#D0D5DD] bg-white";

export function VinPrice() {
  const p = useVin();
  const { keep, snapshot } = usePreview();
  const isMobile = useIsMobile();
  if (!p) return <VinLayout p={null} title="comparable price">{null}</VinLayout>;
  if (isMobile) return <OfferCompare p={p} kind="price" />;
  const v = p.vehicle;
  const gap = p.priceGap;
  const leader = p.qualifying.find((q) => q.obs.id === p.priceLeaderId) ?? null;
  const rows = [
    { key: "own", label: "Ours", value: p.ownComparable, to: null as string | null },
    ...p.qualifying.map((q) => ({ key: q.obs.id, label: shortName(q.dealer.name), value: q.comparable, to: `/inventory/${v.stock}/evidence/${q.obs.id}` })),
  ].sort((a, b) => (a.value ?? 0) - (b.value ?? 0) || Number(b.key === "own") - Number(a.key === "own"));
  const compared = `${p.qualifying.length} of ${snapshot.sourceCoverage.approved}`;
  const good = gap !== null && gap > 0;
  const bad = gap !== null && gap < 0;
  const kpiLabel = "text-[15px] font-bold leading-[19px] tracking-[-0.02em] 2xl:text-[16px]";
  const kpiValue = "mt-auto whitespace-nowrap text-center text-[34px] font-extrabold leading-[48px] tracking-[-0.01em] tabular-nums xl:text-[42px]";
  const kpi = `${PANEL} flex flex-col px-2 pb-[24px] pt-[11px]`;
  return (
    <VinMaster title="VIN Comparable Price">
      <div className="flex min-h-[66px] items-center gap-[17px] rounded-xl border border-[#BFE0D8] bg-[#E6F4F1] px-5 py-2 xl:h-[66px] xl:pb-[13px]">
        <Icon name="target-arrow" tone="teal" size={51} />
        <h2 className="text-[22px] font-extrabold tracking-[-0.015em] lg:text-[29px] lg:tracking-[-0.035em]">Normalized comparable selling price</h2>
      </div>
      <div className="mt-[17px] grid grid-cols-2 gap-[11px] md:grid-cols-4 xl:h-[135px] xl:grid-cols-[338fr_228fr_218fr_179fr_185fr]">
        <div className={`${PANEL} col-span-2 flex items-center md:col-span-4 xl:col-span-1`}>
          <VehicleArt art={v.art} size="desktop" label={`${v.model} ${v.trim}`} className="ml-4 w-[12vw] min-w-[110px] max-w-[182px] shrink [&>img]:scale-[1.65]" />
          <span aria-hidden="true" className="ml-2.5 h-[82%] w-px shrink-0 bg-[#D0D5DD]" />
          <div className="min-w-0 flex-1 pb-[14px] pt-2 pl-[8px]">
            <div className="text-[22px] font-extrabold leading-7">{v.stock}</div>
            <div className="whitespace-nowrap text-[clamp(13px,1.05vw,15px)] font-medium leading-[21px] tracking-[-0.02em]">
              {v.modelYear} {v.oem}
              <br />
              {v.model} {v.trim} {v.drivetrain}
            </div>
            <div className="mt-1.5 whitespace-nowrap text-[clamp(13px,1.05vw,15px)] font-medium leading-5 text-[#2F4A6B]">MSRP {formatMoney(v.msrp)}</div>
          </div>
        </div>
        <div className={kpi}>
          <div className="flex items-center justify-center gap-2.5">
            <Tinted url={coinsIcon} color="#9A6A00" size={34} />
            <span className={kpiLabel}>Our comparable price</span>
          </div>
          <div className={`${kpiValue} text-[#9A6A00]`}>{formatMoney(p.ownComparable)}</div>
        </div>
        <div className={kpi}>
          <div className="flex items-center gap-3 pl-1.5">
            <Icon name="bars" tone="green" size={36} />
            <span className={kpiLabel}>Lowest qualifying competitor</span>
          </div>
          <div className={`${kpiValue} text-[#0B6B45]`}>{formatMoney(leader?.comparable ?? null)}</div>
        </div>
        <div className={kpi}>
          <div className="flex items-center justify-center gap-3">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-[3px] border-[#006B60]">
              <Icon name="plus" tone="teal" size={20} />
            </span>
            <span className={kpiLabel}>{bad ? "Disadvantage" : "Advantage"}</span>
          </div>
          <div className={`${kpiValue} ${bad ? "text-[#8A1A2E]" : "text-[#0B6B45]"}`}>{formatMoney(gap, { signed: true })}</div>
        </div>
        <div className={kpi}>
          <div className="flex items-center gap-4 pl-2">
            <span className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-md border-[3px] border-[#112535]">
              <Icon name="check" tone="navy" size={20} />
            </span>
            <span className={kpiLabel}>Approved competitors</span>
          </div>
          <div className={kpiValue}>{compared}</div>
        </div>
      </div>
      <div className="mt-5 grid gap-4 xl:min-h-[485px] xl:grid-cols-[725fr_451fr]">
        <section className={`${PANEL} px-[17px] pb-3 pt-[11px]`}>
          <h2 className="-ml-1 text-[26px] font-extrabold leading-9 tracking-[-0.015em] lg:-mt-[5px] lg:text-[32px] lg:leading-10">Eligible comparable offers</h2>
          <ol className="mt-[22px] grid gap-[11px]">
            {rows.map((r, i) => {
              const own = r.key === "own";
              const cls = `flex items-center rounded-[10px] pl-[15px] pr-4 ${own ? "h-[48px] bg-[#016753] text-white" : "h-[47px] border border-[#CFD6DE] bg-[#DDE3E8]"}`;
              const inner = (
                <>
                  <span className={`inline-flex h-[34px] w-10 shrink-0 items-center justify-center rounded-md bg-white text-[22px] font-extrabold text-[#041020]`}>{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate pl-[29px] text-[20px] font-extrabold tracking-[-0.01em] lg:text-[27px]">{r.label}</span>
                  <span className="text-[22px] font-extrabold tabular-nums lg:text-[29px]">{formatMoney(r.value)}</span>
                </>
              );
              return (
                <li key={r.key}>
                  {r.to ? (
                    <NavLink to={keep(r.to)} title="Source evidence" className={`${cls} hover:border-[#006B60] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2FB8A6]`}>
                      {inner}
                    </NavLink>
                  ) : (
                    <div className={cls}>{inner}</div>
                  )}
                </li>
              );
            })}
          </ol>
          <p className="mt-[27px] flex items-center gap-3 xl:-ml-[7px] text-[16px] leading-6 tracking-[0.01em] text-[#263746] lg:text-[18px]">
            <Icon name="info" tone="navy" size={30} />
            Comparable selling price is distinct from advertised discount depth.
          </p>
          {p.excluded.length > 0 && <Notice tone="unavailable">{p.excluded.length} observations excluded: {[...new Set(p.excluded.flatMap((e) => e.match.reasons))].join(", ")}.</Notice>}
        </section>
        <section className={`${PANEL} flex flex-col px-[14px] pt-[17px]`}>
          <div className={`rounded-lg border border-l-[6px] px-5 pb-[14px] pt-[7px] xl:h-[163px] ${good ? "border-[#BFE0CE] border-l-[#0B6B45] bg-[#E5F8F0]" : bad ? "border-[#E9B7C0] border-l-[#8A1A2E] bg-[#F8E1E6]" : "border-[#D0D5DD] border-l-[#667085] bg-[#EEF0F3]"}`}>
            <div className={`text-[56px] font-extrabold leading-[74px] tracking-[-0.035em] xl:-ml-[6px] tabular-nums lg:text-[72px] ${good ? "text-[#0B6B3A]" : bad ? "text-[#8A1A2E]" : "text-[#344054]"}`}>{gap === null ? "Unavailable" : formatMoney(Math.abs(gap))}</div>
            <div className="text-[22px] font-extrabold leading-[31px] tracking-[-0.015em] lg:text-[28px]">
              {gap === null ? "No qualifying comparison" : good ? "lower than the next-lowest qualifying offer" : bad ? "higher than the lowest qualifying offer" : "matches the lowest qualifying offer"}
            </div>
          </div>
          <ul className="mb-3 mt-[17px] grid gap-[13px] text-[18px] font-medium leading-6 lg:text-[19px]">
            {(
              [
                ["h-16", "box", `${compared} competitors compared`],
                ["h-[74px]", "chart", "Same snapshot across dashboard, reports and MarketProof"],
                ["h-[76px]", "layers", "Price includes normalized comparable conditions"],
              ] as const
            ).map(([h, icon, text]) => (
              <li key={icon} className={`flex items-center rounded-[10px] border border-[#D0D5DD] pl-[21px] pr-2 ${h}`}>
                {icon === "box" ? (
                  <span className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-md border-[3px] border-[#112535]">
                    <Icon name="check" tone="navy" size={20} />
                  </span>
                ) : (
                  <Icon name={icon} tone="navy" size={icon === "layers" ? 38 : 34} />
                )}
                <span className="min-w-0 pl-[26px] tracking-[-0.01em]">{text}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <VinMasterFooter p={p} current="price" className="mt-[17px] border-t border-[#D0D5DD]" />
    </VinMaster>
  );
}

export function VinDiscount() {
  const p = useVin();
  const { keep, snapshot } = usePreview();
  const isMobile = useIsMobile();
  if (!p) return <VinLayout p={null} title="discount comparison">{null}</VinLayout>;
  if (isMobile) return <OfferCompare p={p} kind="discount" />;
  const v = p.vehicle;
  const gap = p.discountGap;
  const leader = p.qualifying.find((q) => q.obs.id === p.discountLeaderId) ?? null;
  const rows = [
    { key: "own", label: "Ours", value: p.ownDiscount, own: true, to: null as string | null },
    ...[...p.qualifying].sort((a, b) => (b.discount ?? 0) - (a.discount ?? 0)).map((q) => ({ key: q.obs.id, label: shortName(q.dealer.name), value: q.discount, own: false, to: `/inventory/${v.stock}/evidence/${q.obs.id}` })),
  ];
  const max = Math.max(...rows.map((r) => r.value ?? 0), 1);
  const compared = `${p.qualifying.length} of ${snapshot.sourceCoverage.approved}`;
  const stats: [string, string, string, string][] = [
    ["MSRP", formatMoney(v.msrp), "", "xl:pl-[1.95vw] 2xl:pl-7"],
    ["Our Price", formatMoney(v.advertised), "text-[#0B6B45]", "xl:pl-[1.6vw] 2xl:pl-[23px]"],
    ["Discount", formatMoney(p.ownDiscount), "text-[#0B6B45]", "xl:pl-[1.8vw] 2xl:pl-[26px]"],
    ["Competitors", compared, "", "xl:pl-[1.5vw] 2xl:pl-[26px]"],
  ];
  const rule = "mt-[13px] border-t border-[#D0D5DD]";
  return (
    <VinMaster title="VIN Discount">
      <div className="flex min-h-[83px] items-center gap-[24px] rounded-xl border border-[#BFE0D8] bg-[#E6F4F1] px-[38px] py-2 xl:h-[83px] xl:pb-[15px] xl:pl-[34px]">
        <Icon name="tag" tone="teal" size={59} />
        <h2 className="text-[22px] font-extrabold tracking-[-0.02em] lg:text-[29.5px]">Advertised discount depth by approved competitor</h2>
      </div>
      <div className={`${PANEL} mt-5 grid grid-cols-2 items-center gap-y-2 py-2 md:grid-cols-4 xl:h-[168px] xl:grid-cols-[541fr_167fr_172fr_162fr_149fr] xl:gap-y-0 xl:py-0`}>
        <div className="col-span-2 flex h-full items-center md:col-span-4 xl:col-span-1">
          <VehicleArt art={v.art} size="desktop" label={`${v.model} ${v.trim}`} className="ml-6 w-[18vw] min-w-[130px] max-w-[260px] shrink [&>img]:scale-[1.8]" />
          <div className="min-w-0 flex-1 pl-[26px] xl:-mt-3">
            <div className="text-[22px] font-extrabold leading-[29px] tracking-[-0.015em] lg:text-[27px]">
              {v.modelYear} {v.oem}
              <br />
              {v.model} {v.trim} {v.drivetrain}
            </div>
            <div className="text-[19px] font-medium leading-7 text-[#1F3350] xl:relative xl:top-[3px]">Stock {v.stock}</div>
            <span className="mt-2 inline-flex h-[35px] min-w-[145px] items-center justify-center rounded-lg px-3 text-[18px] font-bold" style={{ background: "#D4F2DF", color: STATUS_COLOR[classify(gap, 0)].chipText }}>
              {STATUS_LABEL[classify(gap, 0)]}
            </span>
          </div>
          <span aria-hidden="true" className="hidden h-[130px] w-px shrink-0 bg-[#D0D5DD] xl:block" />
        </div>
        {stats.map(([label, value, color, pad], i) => (
          <div key={label} className={`min-w-0 px-4 xl:-mt-3 xl:flex xl:h-[108px] xl:flex-col xl:justify-center xl:pb-4 xl:pr-0 ${pad} ${i ? "xl:border-l xl:border-[#D0D5DD]" : ""}`}>
            <div className="text-[clamp(16px,1.32vw,19px)] font-medium leading-6 tracking-[-0.01em]">{label}</div>
            <div className={`mt-[9px] whitespace-nowrap text-[28px] font-extrabold leading-10 tracking-[-0.01em] tabular-nums lg:text-[clamp(24px,2.12vw,30.5px)] ${color}`}>{value}</div>
          </div>
        ))}
      </div>
      <div className="mt-[22px] grid gap-4 xl:grid-cols-[730fr_438fr] xl:gap-[23px]">
        <section className={`${PANEL} px-5 pb-3 pt-[12px] xl:h-[422px]`}>
          <h2 className="pl-0.5 text-[28px] font-extrabold leading-[44px] tracking-[-0.015em] lg:text-[34.5px]">Discount by listing</h2>
          <ul aria-label="Discount from MSRP by dealer" className="mt-[21px] [&>li:first-child]:pb-[3px]">
            {rows.map((r) => {
              const inner = (
                <>
                  <span className={`truncate text-[18px] font-extrabold tracking-[-0.015em] lg:text-[23px] ${r.own ? "text-[#056246]" : ""}`}>{r.label}</span>
                  <span className="min-w-0">
                    {r.value !== null ? (
                      <span className="flex h-[34px] min-w-[84px] items-center justify-end rounded-md pr-[13px] text-[20px] font-extrabold tabular-nums text-white lg:text-[23px]" style={{ width: `${(Math.max(r.value, 0) / max) * 100}%`, background: r.own ? "#016849" : "#697380" }}>
                        {formatMoney(r.value)}
                      </span>
                    ) : (
                      <span className="text-[16px] font-semibold">Unavailable</span>
                    )}
                  </span>
                </>
              );
              const cls = "grid h-[52.7px] grid-cols-[112px_minmax(0,1fr)] items-center md:grid-cols-[124px_minmax(0,1fr)]";
              return (
                <li key={r.key} className="border-b border-dotted border-[#C3CAD3] last:border-0">
                  {r.to ? (
                    <NavLink to={keep(r.to)} title="Source evidence" className={`${cls} rounded-md hover:bg-[#F4F6F7] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2FB8A6]`}>
                      {inner}
                    </NavLink>
                  ) : (
                    <div className={cls}>{inner}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
        <div className="grid content-start gap-[21px]">
          <section className={`${PANEL} px-6 pt-[14px] xl:min-h-[305px]`}>
            <h3 className="text-[21px] font-bold leading-6 tracking-[-0.01em]">Deepest competitor discount:</h3>
            <div className="-mt-0.5 text-[42px] font-extrabold leading-[52px] tabular-nums text-[#0B6B45]">{formatMoney(leader?.discount ?? null)}</div>
            <div className="mt-1 border-t border-[#D0D5DD]" />
            <h3 className="mt-[15px] text-[21px] font-bold leading-6 tracking-[-0.01em]">{gap !== null && gap < 0 ? "Our discount shortfall:" : "Our discount advantage:"}</h3>
            <div className={`mt-0.5 text-[42px] font-extrabold leading-[52px] tabular-nums ${gap !== null && gap < 0 ? "text-[#8A1A2E]" : "text-[#0B6B45]"}`}>{formatMoney(gap, { signed: true })}</div>
            <div className={`${rule} !mt-0.5`} />
            <p className="mt-[9px] text-[22px] font-extrabold leading-8 tracking-[-0.015em] lg:text-[26px]">{compared} approved competitors</p>
            <div className={`${rule} !mt-[9px]`} />
            <p className="mt-[14px] pb-3 text-[18px] leading-7 tracking-[-0.01em] lg:text-[20.5px]">
              <span className="font-extrabold">Method:</span> MSRP minus advertised price
            </p>
          </section>
          <div role="note" className="flex min-h-[94px] items-center gap-[15px] rounded-xl border border-[#BCD3F0] bg-[#E8F1FC] px-[22px] py-3 xl:pb-[25px]">
            <Tinted url={infoIcon} color="#1D4F91" size={38} />
            <p className="text-[18px] font-bold leading-[27px] tracking-[-0.01em] lg:text-[20.5px]">Discount depth is not the same as comparable selling price.</p>
          </div>
        </div>
      </div>
      <VinMasterFooter p={p} current="discount" className="mt-[32px]" />
    </VinMaster>
  );
}

const STATE_TEXT = { included: "Included", absent: "Confirmed absent", unknown: "Unknown" } as const;

export function VinEquipment() {
  const p = useVin();
  const { keep, features: FEATURES } = usePreview();
  const isMobile = useIsMobile();
  if (!p) return <VinLayout p={null} title="equipment">{null}</VinLayout>;
  const leader = p.qualifying.find((q) => q.obs.id === p.priceLeaderId) ?? null;
  if (isMobile) {
    const n = p.qualifying.length;
    return (
      <VinPhone p={p} hero title="Equipment & packages" sub="MarketPASS · VIN-specific evidence">
        <MInfo>Exact equipment match is simulated for the {n === 5 ? "five" : n} qualifying offers. Actual factory option details are not present in this fixture.</MInfo>
        <MFacts
          label="Evidence status"
          rows={[
            { k: "Match classification", v: leader ? `${leader.match.tier.charAt(0).toUpperCase()}${leader.match.tier.slice(1)} · demo` : "Unavailable" },
            { k: "Actual factory sticker", v: "Unavailable" },
            { k: "Individual option list", v: "Unavailable" },
            { k: "Vehicle identity", v: "Synthetic" },
          ]}
        />
        {leader && (
          <MButton variant="secondary" to={keep(`/inventory/${p.vehicle.stock}/evidence/${leader.obs.id}`)}>
            View evidence status
          </MButton>
        )}
      </VinPhone>
    );
  }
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
  const isMobile = useIsMobile();
  if (!p) return <VinLayout p={null} title="evidence">{null}</VinLayout>;
  const q = [...p.qualifying, ...p.excluded].find((x) => x.obs.id === obs);
  if (isMobile) {
    const seen = q ? new Date(q.obs.observedAt) : null;
    const observed = seen
      ? `${seen.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" })} · ${fmtTime(seen.toISOString())}`
      : "Unavailable";
    return (
      <VinPhone p={p} title="Source evidence" sub={q ? `${shortName(q.dealer.name)} · Synthetic observation` : "Observation not found"}>
        {q ? (
          <>
            <MFacts
              label="Observed values"
              rows={[
                { k: "Advertised price", v: formatMoney(q.obs.advertised) },
                { k: "MSRP", v: formatMoney(q.obs.msrp) },
                { k: "Mandatory charges", v: formatMoney(q.obs.mandatoryFeesNotIncluded) },
                { k: "Conditional rebate", v: formatMoney(q.obs.includedIneligibleRebate) },
                { k: "Observed", v: observed },
                { k: "Source", v: "Synthetic only" },
              ]}
            />
            {q.match.tier !== "exact" && <MInfo tone="warn">Not used in the comparison: {q.match.reasons.join(", ")}.</MInfo>}
            <MInfo tone="warn">Original listing and captured artifact are unavailable in this demo. Never represent generated artwork as evidence.</MInfo>
          </>
        ) : (
          <MInfo>Observation {obs} is not part of this snapshot.</MInfo>
        )}
        <MButton variant="secondary" to={keep(`/inventory/${p.vehicle.stock}/price`)}>
          Back to comparison
        </MButton>
      </VinPhone>
    );
  }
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
  const { keep, snapshot } = usePreview();
  const isMobile = useIsMobile();
  if (!p) return <VinLayout p={null} title="history">{null}</VinLayout>;
  const leader = p.qualifying.find((q) => q.obs.id === p.priceLeaderId);
  if (isMobile)
    return (
      <VinPhone p={p} title="Price history" sub={`Stock ${p.vehicle.stock} · observation history`}>
        <MCard label="Recorded observation" className="h-[220px] px-[13px] pt-3.5">
          <h2 className="text-[15px] font-bold leading-5 text-[#112535]">Recorded observation</h2>
          <p className="mt-2.5 text-[33px] font-bold leading-10 tabular-nums text-[#006B60]">{formatMoney(p.vehicle.advertised)}</p>
          <div aria-hidden="true" className="relative mx-3 mt-[52px] h-px bg-[#D4D9E0]">
            <span className="absolute left-1/2 top-1/2 h-[11px] w-[11px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#006B60]" />
          </div>
          <p className="mt-3.5 text-center text-[12.5px] leading-4 text-[#5B6676]">{new Date(snapshot.asOf).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" })}</p>
          <p className="mt-[9px] text-center text-[12.5px] leading-4 text-[#5B6676]">One snapshot only</p>
        </MCard>
        <MInfo>Historical observations are not in the fixture. No trend or sales inference is available.</MInfo>
        {leader && (
          <MButton variant="secondary" to={keep(`/inventory/${p.vehicle.stock}/evidence/${leader.obs.id}`)}>
            View current evidence
          </MButton>
        )}
      </VinPhone>
    );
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
  const { keep } = usePreview();
  const isMobile = useIsMobile();
  if (!p) return <VinLayout p={null} title="channels">{null}</VinLayout>;
  const own = p.vehicle.advertised;
  if (isMobile) {
    const leader = p.qualifying.find((q) => q.obs.id === p.priceLeaderId);
    return (
      <VinPhone p={p} title="Price consistency" sub={`Stock ${p.vehicle.stock} · channel observations`}>
        <MFacts
          label="Channel observations"
          rows={[
            { k: "Own snapshot", v: formatMoney(own), vClass: "text-[#006B60]" },
            ...["Dealer website", "MarketPASS price", "Marketplace A", "Marketplace B"].map((k) => ({ k, v: "Not observed" })),
          ]}
        />
        <MInfo>Missing channel evidence is not a price discrepancy. Verify fresh authorized observations before flagging a mismatch.</MInfo>
        {leader && (
          <MButton variant="secondary" to={keep(`/inventory/${p.vehicle.stock}/evidence/${leader.obs.id}`)}>
            View source evidence
          </MButton>
        )}
      </VinPhone>
    );
  }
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
