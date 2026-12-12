import type { ReactNode } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { StudioSnapshot, VinComparison } from "@/lib/autospyStudio/types";
import { ComparisonList, gapSentence, rankSentence } from "../ComparisonList";
import { EvidencePanel } from "../EvidencePanel";
import { StudioMarketMap } from "../StudioMarketMap";
import { SampleBadge } from "../SampleBadge";
import { day, miles, money, vinTail, when } from "../format";
import { ED } from "../tokens";
import { SILVERADO_VIN } from "@/lib/autospyStudio/fixture";
import { MorningDecisions } from "./MorningDecisions";
import silveradoDemo from "./assets/silverado-demo.webp";
import silveradoMorning from "./assets/silverado-morning.webp";

export type DealerPage = "overview" | "inventory" | "vin" | "offer" | "map" | "morning" | "states";

export const Wordmark = ({ className }: { className?: string }) => (
  <span className={cn(ED.serif, "text-[22px] font-semibold tracking-[-0.01em]", className)}>auto<span className={ED.forest}>(SPY)</span></span>
);

export const VehicleImage = ({ label, url, className }: { label: string; url: string | null; className?: string }) =>
  url ? <img src={url} alt={label} className={cn("aspect-[4/3] w-full rounded-xl bg-[#EFE6D8] object-contain", className)} /> : (
    <div role="img" aria-label={`${label}, image placeholder`} className={cn("flex aspect-[4/3] w-full items-end rounded-xl bg-gradient-to-br from-[#ECE6DB] to-[#DCD4C6] p-4", className)}>
      <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#7D766A]">Image placeholder</span>
    </div>
  );

export function photoFor(snapshot: StudioSnapshot, vin: string, treatment: "inventory" | "morning" = "inventory") {
  const url = snapshot.vehicles.find((vehicle) => vehicle.vin === vin)?.imageUrl;
  if (url) return { url, illustrative: false };
  return snapshot.sample && vin === SILVERADO_VIN ? { url: treatment === "morning" ? silveradoMorning : silveradoDemo, illustrative: true } : null;
}

export function DealerVehiclePhoto({ photo, label, className }: { photo: NonNullable<ReturnType<typeof photoFor>>; label: string; className?: string }) {
  return (
    <figure className={cn("flex min-w-0 flex-col justify-center bg-[#EFE6D8]", className)}>
      <img src={photo.url} alt={photo.illustrative ? `Illustrative ${label}` : label} className="block max-h-80 w-full object-contain" />
      {photo.illustrative && <figcaption className="px-3 py-1.5 text-right text-xs text-[#4E493F]">Illustrative vehicle image</figcaption>}
    </figure>
  );
}

const NAV: { key: DealerPage; label: string; to: string }[] = [
  { key: "overview", label: "Overview", to: "" },
  { key: "inventory", label: "Inventory", to: "inventory" },
  { key: "map", label: "Market map", to: "map" },
  { key: "morning", label: "Morning AutoSpy", to: "morning" },
  { key: "states", label: "How to read this", to: "states" },
];

export function DealerSite({ snapshot, page, linkBase, vin, rooftopId, banner }: { snapshot: StudioSnapshot; page: DealerPage; linkBase: string; vin?: string; rooftopId?: string; banner?: ReactNode }) {
  const cmp = snapshot.comparisons.find((c) => c.vin === vin);
  const vehicle = snapshot.vehicles.find((v) => v.vin === vin);
  const row = cmp?.rows.find((r) => r.rooftopId === rooftopId);
  return (
    <div className={cn("min-h-screen", ED.paper, ED.ink)} data-surface="autospy-editorial">
      {banner}
      <header className={cn("border-b bg-[#FAF7F2]/95", ED.rule)}>
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-center gap-x-6 gap-y-2 px-5 py-4 sm:px-8">
          <Wordmark />
          <span className={cn("text-[14px]", ED.muted)}>Prepared for <span className="font-semibold text-[#23262B]">{snapshot.dealer.name}</span></span>
          {snapshot.sample && <SampleBadge tone="editorial" className="ml-auto" />}
        </div>
        <nav aria-label="Demo pages" className="mx-auto max-w-[1180px] overflow-x-auto px-3 sm:px-6">
          <ul className="flex gap-1">
            {NAV.map((n) => (
              <li key={n.key}>
                <NavLink end to={n.to ? `${linkBase}/${n.to}` : linkBase} className={({ isActive }) => cn("block whitespace-nowrap border-b-2 px-3 py-3 text-[14px] font-semibold", isActive || (n.key === "inventory" && (page === "vin" || page === "offer")) ? "border-[#2F5D46] text-[#23262B]" : "border-transparent text-[#6B6A66] hover:text-[#23262B]")}>{n.label}</NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main className="mx-auto max-w-[1180px] px-5 py-8 sm:px-8 sm:py-10">
        {page === "overview" && <Overview s={snapshot} linkBase={linkBase} />}
        {page === "inventory" && <Inventory s={snapshot} linkBase={linkBase} />}
        {page === "vin" && (cmp && vehicle ? <VinPage s={snapshot} cmp={cmp} linkBase={linkBase} exterior={vehicle.exterior} /> : <Missing linkBase={linkBase} what="This vehicle is not in the demo." />)}
        {page === "offer" && (cmp && row ? <OfferPage s={snapshot} cmp={cmp} linkBase={linkBase} rooftopId={row.rooftopId} /> : <Missing linkBase={linkBase} what="This offer is not in the demo." />)}
        {page === "map" && <MapPage s={snapshot} />}
        {page === "morning" && <Morning s={snapshot} linkBase={linkBase} />}
        {page === "states" && <States />}
        <Footer s={snapshot} />
      </main>
    </div>
  );
}

const H1 = ({ children }: { children: ReactNode }) => <h1 className={cn(ED.serif, "text-[32px] font-semibold leading-[1.15] tracking-[-0.015em] sm:text-[44px]")}>{children}</h1>;
const Eyebrow = ({ children }: { children: ReactNode }) => <p className={cn("text-[12px] font-semibold uppercase tracking-[0.1em]", ED.forest)}>{children}</p>;

export function DealerOverviewHero({ snapshot: s, linkBase, compact = false }: { snapshot: StudioSnapshot; linkBase: string; compact?: boolean }) {
  const top = s.comparisons.flatMap((comparison) => comparison.headlineChange ? [{ comparison, headline: comparison.headlineChange }] : [])
    .sort((a, b) => Date.parse(b.headline.change.at) - Date.parse(a.headline.change.at))[0];
  const Title = compact ? "h3" : "h1";
  const photo = top && photoFor(s, top.comparison.vin);
  return (
    <section className={cn("overflow-hidden rounded-2xl bg-[#17392D] text-[#FFFCF7]", photo && !compact && "grid lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]")}>
      <div className={cn("flex flex-col items-start gap-4", compact ? "p-5 sm:p-6" : "px-6 py-8 sm:px-10 sm:py-12")}>
        <p className="text-xs font-semibold uppercase tracking-widest text-[#C7E4D2]">Prepared for {s.dealer.name}{s.sample ? " · Sample data" : ""}</p>
        <Title className={cn(ED.serif, "font-semibold leading-tight tracking-tight", compact ? "text-2xl" : "text-3xl sm:text-5xl")}>
          {top && top.comparison.rank != null ? `${top.comparison.label} is #${top.comparison.rank} of ${top.comparison.denominator}` : `Your new ${s.dealer.oem} price position`}
        </Title>
        {top ? <>
          <p className={cn(ED.num, "max-w-xl text-sm leading-relaxed text-[#E3EEE6] sm:text-base")}>{top.headline.rivalName} dropped from {money(top.headline.change.fromCents)} to {money(top.headline.change.toCents)}. That offer is {money(top.headline.belowSubjectCents)} below your {money(top.comparison.subjectCents)}.</p>
          <Link to={`${linkBase}/vin/${top.comparison.vin}`} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#FFFCF7] px-4 text-sm font-semibold text-[#17392D] hover:bg-[#DCEBDF]">View VIN comparison <ArrowRight className="size-4" aria-hidden="true" /></Link>
        </> : <Link to={`${linkBase}/inventory`} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#FFFCF7] px-4 text-sm font-semibold text-[#17392D] hover:bg-[#DCEBDF]">View inventory <ArrowRight className="size-4" aria-hidden="true" /></Link>}
      </div>
      {top && photo && !compact && <DealerVehiclePhoto label={top.comparison.label} photo={photo} />}
    </section>
  );
}

function Overview({ s, linkBase }: { s: StudioSnapshot; linkBase: string }) {
  const stats: [string, string][] = [
    ["New vehicles compared", String(s.vehicles.length)],
    [`${s.dealer.oem} dealers watched`, String(s.competitors.length)],
    ["Price drops in the last 24 hours", String(s.morning.drops.length)],
  ];
  return (
    <div className="flex flex-col gap-8">
      <DealerOverviewHero snapshot={s} linkBase={linkBase} />
      <dl className={cn("grid grid-cols-1 divide-y rounded-2xl border bg-white sm:grid-cols-3 sm:divide-x sm:divide-y-0", ED.rule, "divide-[#EFEAE1]")}>
        {stats.map(([k, v]) => (
          <div key={k} className="px-6 py-5"><dt className={cn("text-[13px]", ED.muted)}>{k}</dt><dd className={cn(ED.serif, ED.num, "mt-1 text-[36px] font-semibold leading-none")}>{v}</dd></div>
        ))}
      </dl>
      <p className={cn("text-sm", ED.muted)}>Snapshot of {day(s.createdAt)} · Same-brand new vehicles. Advertised prices may exclude fees or incentives.</p>
      <section aria-labelledby="ov-veh" className="flex flex-col gap-4">
        <h2 id="ov-veh" className={cn(ED.serif, "text-[24px] font-semibold")}>Your vehicles</h2>
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {s.comparisons.map((c) => (
            <li key={c.vin}>
              <Link to={`${linkBase}/vin/${c.vin}`} className={cn("flex h-full flex-col gap-3 rounded-2xl border bg-white p-5 hover:border-[#2F5D46]", ED.rule)}>
                <span className="text-[15px] font-semibold">{c.label}</span>
                <span className={cn("text-[13px]", ED.muted, ED.num)}>VIN {vinTail(c.vin)} · {money(c.subjectCents)}</span>
                <span className={cn(ED.serif, ED.num, "text-[30px] font-semibold leading-none")}>{c.rank != null ? `#${c.rank}` : "Unranked"}<span className={cn("ml-2 text-[15px] font-normal", ED.muted)}>{c.rank != null ? `of ${c.denominator}` : ""}</span></span>
                <span className={cn("text-[13px]", ED.muted)}>{c.matchedRivals} of {c.watchedRivals} watched rivals matched</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Inventory({ s, linkBase }: { s: StudioSnapshot; linkBase: string }) {
  return (
    <div className="flex flex-col gap-6">
      <H1>Inventory</H1>
      <div className={cn("overflow-x-auto rounded-2xl border bg-white", ED.rule)}>
        <table className={cn("w-full min-w-[760px] text-[15px]", ED.num)}>
          <thead><tr className={cn("border-b text-left text-[12px] uppercase tracking-[0.06em]", ED.rule, ED.muted)}>
            <th className="px-5 py-3 font-semibold">Vehicle</th><th className="px-3 py-3 text-right font-semibold">Your price</th><th className="px-3 py-3 text-right font-semibold">Rank</th><th className="px-3 py-3 text-right font-semibold">Lowest rival</th><th className="px-3 py-3 text-right font-semibold">Gap</th><th className="px-5 py-3 text-right font-semibold">Matched</th>
          </tr></thead>
          <tbody className="divide-y divide-[#EFEAE1]">
            {s.comparisons.map((c) => (
              <tr key={c.vin}>
                <td className="px-5 py-4"><Link to={`${linkBase}/vin/${c.vin}`} className="font-semibold underline-offset-4 hover:underline">{c.label}</Link><span className={cn("block text-[13px]", ED.muted)}>VIN {vinTail(c.vin)}</span></td>
                <td className="px-3 py-4 text-right">{money(c.subjectCents)}</td>
                <td className="px-3 py-4 text-right font-semibold">{c.rank != null ? `#${c.rank} of ${c.denominator}` : "Unranked"}</td>
                <td className="px-3 py-4 text-right">{c.lowestRivalCents != null ? money(c.lowestRivalCents) : "None matched"}</td>
                <td className={cn("px-3 py-4 text-right", (c.gapToLowestCents ?? 0) > 0 && "text-[#8A3B2E]")}>{c.gapToLowestCents == null ? "" : c.gapToLowestCents > 0 ? `+${money(c.gapToLowestCents)}` : money(c.gapToLowestCents)}</td>
                <td className="px-5 py-4 text-right">{c.matchedRivals} of {c.watchedRivals}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={cn("text-[13px]", ED.muted)}>Gap is your price minus the lowest matched rival. Positive means you are above it.</p>
    </div>
  );
}

function VinPage({ s, cmp, linkBase, exterior }: { s: StudioSnapshot; cmp: VinComparison; linkBase: string; exterior: string }) {
  const navigate = useNavigate();
  const photo = photoFor(s, cmp.vin);
  return (
    <div className="flex flex-col gap-8">
      <Link to={`${linkBase}/inventory`} className={cn("inline-flex w-fit items-center gap-1 text-[14px] font-semibold", ED.forest)}><ArrowLeft className="h-5 w-5" aria-hidden="true" />Inventory</Link>
      <section className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="flex flex-col gap-4">
          <div>
            <h1 className={cn(ED.serif, "text-[30px] font-semibold leading-tight")}>{cmp.label}</h1>
            <p className={cn("mt-1 text-[14px]", ED.muted, ED.num)}>VIN {vinTail(cmp.vin)} · {exterior}</p>
          </div>
          <div className={cn("rounded-2xl border bg-white p-5", ED.rule)}>
            <p className={cn("text-[13px]", ED.muted)}>Your advertised price</p>
            <p className={cn(ED.serif, ED.num, "text-[36px] font-semibold leading-tight")}>{money(cmp.subjectCents)}</p>
            <p className={cn(ED.serif, ED.num, "mt-3 text-[22px] font-semibold", ED.forest)}>{cmp.rank != null ? `#${cmp.rank} of ${cmp.denominator}` : "Unranked"}</p>
            <p className={cn("text-[14px]", ED.muted)}>{rankSentence(cmp)}. {cmp.matchedRivals} of {cmp.watchedRivals} watched rivals matched.</p>
            {cmp.gapToLowestCents != null && <p className={cn("mt-2 text-[14px]", ED.num)}>{gapSentence(cmp)}.</p>}
          </div>
          {photo && <DealerVehiclePhoto label={cmp.label} photo={photo} className="overflow-hidden rounded-xl" />}
          {cmp.headlineChange && (
            <div className="rounded-2xl bg-[#EEF3EF] p-5">
              <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#2F5D46]">Price change</p>
              <p className={cn("mt-1 text-[16px] font-semibold", ED.num)}>{cmp.headlineChange.rivalName} dropped from {money(cmp.headlineChange.change.fromCents)} to {money(cmp.headlineChange.change.toCents)}, now {money(cmp.headlineChange.belowSubjectCents)} below yours.</p>
              <p className={cn("mt-1 text-[13px]", ED.muted)}>Observed {when(cmp.headlineChange.change.at)}{s.sample ? " (sample)" : ""}.</p>
            </div>
          )}
        </div>
        <div className="flex flex-col gap-3">
          <h2 className={cn(ED.serif, "text-[22px] font-semibold")}>Qualified offers, lowest first</h2>
          <ComparisonList cmp={cmp} onOpen={(r) => navigate(`${linkBase}/vin/${cmp.vin}/offer/${r.rooftopId}`)} />
          <p className={cn("text-[13px]", ED.muted)}>Select a dealer to see the listing, when it was observed, why it matched and its offer terms. Distances are sample values.</p>
        </div>
      </section>
    </div>
  );
}

function OfferPage({ s, cmp, linkBase, rooftopId }: { s: StudioSnapshot; cmp: VinComparison; linkBase: string; rooftopId: string }) {
  const row = cmp.rows.find((r) => r.rooftopId === rooftopId)!;
  return (
    <div className="flex max-w-[760px] flex-col gap-6">
      <Link to={`${linkBase}/vin/${cmp.vin}`} className={cn("inline-flex w-fit items-center gap-1 text-[14px] font-semibold", ED.forest)}><ArrowLeft className="h-5 w-5" aria-hidden="true" />{cmp.label}</Link>
      <div>
        <Eyebrow>Offer evidence</Eyebrow>
        <h1 className={cn(ED.serif, "mt-1 text-[32px] font-semibold leading-tight")}>{row.name}</h1>
        <p className={cn("mt-1 text-[15px]", ED.muted, ED.num)}>{miles(row.distanceMiles)} · {row.matched ? `Ranked #${row.rank} of ${cmp.denominator}` : "Watched, not ranked"}</p>
      </div>
      <div className={cn("rounded-2xl border bg-white p-6", ED.rule)}><EvidencePanel row={row} sample={s.sample} /></div>
    </div>
  );
}

function MapPage({ s }: { s: StudioSnapshot }) {
  const competitors = [...s.competitors].sort((a, b) => a.distanceMiles - b.distanceMiles);
  const radius = Math.ceil(Math.max(5, ...competitors.map((c) => c.distanceMiles)) / 5) * 5;
  return (
    <div className="flex flex-col gap-6">
      <H1>Market map</H1>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <StudioMarketMap variant="editorial" label={`Watched ${s.dealer.oem} dealers around ${s.dealer.name}`} center={s.dealer} radiusMiles={radius} points={competitors.map((c, index) => ({ ...c, number: index + 1, selected: true, muted: c.feed !== "observed" }))} />
        <ol className={cn("divide-y rounded-2xl border bg-white", ED.rule, "divide-[#EFEAE1]")}>
          {competitors.map((c, index) => (
            <li key={c.id} className="flex items-center justify-between gap-3 px-5 py-3">
              <span className="flex items-center gap-2 text-[15px] font-semibold">
                <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-[#16392b] text-xs text-white">{index + 1}</span>
                {c.name}
              </span>
              <span className={cn("text-[14px]", ED.num, ED.muted)}>{miles(c.distanceMiles)}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function Morning({ s, linkBase }: { s: StudioSnapshot; linkBase: string }) {
  const partial = s.morning.coverageNote.startsWith("Partial");
  const lead = s.morning.drops[0];
  const leadVin = lead && s.comparisons.find((comparison) => comparison.label === lead.label)?.vin;
  const photo = leadVin && photoFor(s, leadVin, "morning");
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[#d6cec1] pb-4">
        <h1 className={cn(ED.serif, "text-[40px] font-semibold leading-none tracking-tight sm:text-[56px]")}>Morning <span className={ED.forest}>AutoSpy</span></h1>
        <Eyebrow>Market intelligence · {day(s.createdAt)}</Eyebrow>
      </header>
      {lead ? (
        <section className={cn("overflow-hidden rounded-2xl border-l-4 border-[#2F5D46] bg-[#EEEFE8]", photo && "grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]")}>
          <div className="px-6 py-7 sm:px-8">
            <h2 className={cn(ED.serif, "text-3xl font-semibold leading-[1.1] sm:text-4xl")}>{lead.rivalName} cut {money(lead.change.fromCents - lead.change.toCents)}</h2>
            <p className={cn("mt-3 text-base", ED.num, ED.muted)}>{lead.label} · {money(lead.change.fromCents)} → {money(lead.change.toCents)}</p>
          </div>
          {photo && <DealerVehiclePhoto label={lead.label} photo={photo} />}
        </section>
      ) : <h2 className={cn(ED.serif, "text-2xl font-semibold")}>{partial ? "No drops seen, but coverage is partial." : "No price drops since yesterday."}</h2>}
      <MorningDecisions snapshot={s} />
      <p className={cn("rounded-lg px-4 py-3 text-sm font-semibold", partial ? "bg-[#f3e8dc] text-[#743326]" : "bg-[#16392b] text-white")}>Coverage · {s.morning.coverageNote}</p>
      {lead && <h2 className={cn(ED.serif, "text-2xl font-semibold")}>Price changes since yesterday</h2>}
      <ul className={cn("divide-y rounded-2xl border bg-white", ED.rule, "divide-[#EFEAE1]")}>
        {s.morning.drops.map((d, i) => {
          const c = s.comparisons.find((x) => x.label === d.label);
          return (
            <li key={i} className="px-5 py-4">
              <Link to={c ? `${linkBase}/vin/${c.vin}` : linkBase} className="block hover:underline">
                <span className="block text-[16px] font-semibold">{d.rivalName}: {d.label}</span>
                <span className={cn("block text-[14px]", ED.num, ED.muted)}>{money(d.change.fromCents)} to {money(d.change.toCents)} · {when(d.change.at)}</span>
              </Link>
            </li>
          );
        })}
        {s.morning.drops.length === 0 && <li className={cn("px-5 py-4 text-[15px]", ED.muted)}>No matched rival lowered a price in the last 24 hours.</li>}
      </ul>
    </div>
  );
}

export const STATE_LEGEND: [string, string][] = [
  ["Ranked", "A watched dealer has the same year, model, trim, drivetrain, engine and body. Its advertised price is in the order."],
  ["Your store", "Your own advertised price, placed in the same order."],
  ["No comparable build", "The dealer lists this model, but the build differs (for example drivetrain or trim). Shown, never ranked."],
  ["No listing observed", "No listing for this model was seen at that dealer."],
  ["Not refreshed", "The dealer's inventory was not observed recently. A report with it is partial and never an all-clear."],
  ["No feed", "No inventory source was found for that dealer."],
  ["Advertised price", "Prices are as advertised. Documentation fees and conditional rebates were not verified on every side."],
  ["Sample data", "This demo uses sample data. Prices, times and distances illustrate the product and are not market evidence."],
];

function States() {
  return (
    <div className="flex max-w-[820px] flex-col gap-6">
      <H1>How to read this</H1>
      <dl className={cn("divide-y rounded-2xl border bg-white", ED.rule, "divide-[#EFEAE1]")}>
        {STATE_LEGEND.map(([k, v]) => (
          <div key={k} className="grid grid-cols-1 gap-1 px-5 py-4 sm:grid-cols-[200px_1fr]"><dt className="text-[15px] font-semibold">{k}</dt><dd className={cn("text-[15px]", ED.muted)}>{v}</dd></div>
        ))}
      </dl>
    </div>
  );
}

function Missing({ linkBase, what }: { linkBase: string; what: string }) {
  return <div className="py-16"><H1>Not found</H1><p className={cn("mt-2", ED.muted)}>{what}</p><Link className={cn("mt-4 inline-block font-semibold", ED.forest)} to={linkBase}>Back to the overview</Link></div>;
}

function Footer({ s }: { s: StudioSnapshot }) {
  return (
    <footer className={cn("mt-14 border-t pt-6 text-[12px] leading-5", ED.rule, ED.muted)}>
      Snapshot {s.id} · generated {when(s.createdAt)}. {s.sample ? "Sample data for demonstration; not observed market evidence. " : ""}Same-brand new vehicles only. AutoSpy does not change prices.
    </footer>
  );
}

export function ExpiredLink() {
  return (
    <div className={cn("flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center", ED.paper, ED.ink)}>
      <Wordmark className="text-[28px]" />
      <h1 className={cn(ED.serif, "text-[30px] font-semibold")}>This private link is no longer available.</h1>
      <p className={cn("max-w-[440px] text-[16px]", ED.muted)}>It may have expired or been withdrawn. Ask the person who shared it for a new link.</p>
    </div>
  );
}
