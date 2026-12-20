import type { ReactNode } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowRight, LockKeyhole } from "lucide-react";
import { DealerMasthead } from "./EditorialBrand";
import { ListingEligibility } from "./ListingEligibility";
import expiredLandscape from "./assets/expired-landscape.svg";
import { cn } from "@/lib/utils";
import type { StudioSnapshot, VinComparison } from "@/lib/autospyStudio/types";
import { ComparisonList, gapSentence, rankSentence } from "../ComparisonList";
import { EvidencePanel } from "../EvidencePanel";
import { StudioMarketMap } from "../StudioMarketMap";
import { day, miles, money, vinTail, when } from "../format";
import { ED } from "../tokens";
import { SILVERADO_VIN } from "@/lib/autospyStudio/fixture";
import { MorningDecisions } from "./MorningDecisions";
import silveradoDemo from "./assets/silverado-demo.webp";
import silveradoMorning from "./assets/silverado-morning.webp";

export type DealerPage = "overview" | "inventory" | "vin" | "offer" | "map" | "morning" | "states" | "eligibility";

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
    <figure className={cn("flex min-w-0 flex-col justify-center bg-transparent", className)}>
      <img src={photo.url} alt={photo.illustrative ? `Illustrative ${label}` : label} className="block max-h-80 w-full object-contain" />
      {photo.illustrative && <figcaption className="px-3 py-1.5 text-right text-xs text-[#4E493F]">Illustrative vehicle image</figcaption>}
    </figure>
  );
}

const NAV: { key: DealerPage; label: string; to: string }[] = [
  { key: "overview", label: "Overview", to: "" },
  { key: "inventory", label: "Inventory", to: "inventory" },
  { key: "eligibility", label: "Listing eligibility", to: "eligibility" },
  { key: "map", label: "Market map", to: "map" },
  { key: "morning", label: "Morning AutoSpy", to: "morning" },
  { key: "states", label: "How to read this", to: "states" },
];

export function DealerSite({ snapshot, page, linkBase, vin, rooftopId, banner, onboardingHref }: { snapshot: StudioSnapshot; page: DealerPage; linkBase: string; vin?: string; rooftopId?: string; banner?: ReactNode; onboardingHref?: string }) {
  const cmp = snapshot.comparisons.find((c) => c.vin === vin);
  const vehicle = snapshot.vehicles.find((v) => v.vin === vin);
  const row = cmp?.rows.find((r) => r.rooftopId === rooftopId);
  return (
    <div className={cn("min-h-screen", ED.paper, ED.ink)} data-surface="autospy-editorial">
      {banner}
      <header className={cn("border-b bg-[#FAF7F2]/95", ED.rule)}>
        <div className="mx-auto max-w-[1440px] px-5 py-5 sm:px-8">
          <DealerMasthead dealer={snapshot.dealer} sample={snapshot.sample} />
        </div>
        <nav aria-label="Demo pages" className="mx-auto max-w-[1440px] overflow-x-auto px-3 sm:px-6">
          <ul className="flex gap-1">
            {NAV.map((n) => (
              <li key={n.key}>
                <NavLink end to={n.to ? `${linkBase}/${n.to}` : linkBase} className={({ isActive }) => cn("block whitespace-nowrap border-b-2 px-3 py-3 text-[14px] font-semibold", isActive || (n.key === "inventory" && (page === "vin" || page === "offer")) ? "border-[#2F5D46] text-[#23262B]" : "border-transparent text-[#6B6A66] hover:text-[#23262B]")}>{n.label}</NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main className="mx-auto max-w-[1440px] px-5 py-8 sm:px-8 sm:py-10">
        {page === "overview" && <Overview s={snapshot} linkBase={linkBase} />}
        {page === "inventory" && <Inventory s={snapshot} linkBase={linkBase} />}
        {page === "vin" && (cmp && vehicle ? <VinPage s={snapshot} cmp={cmp} linkBase={linkBase} exterior={vehicle.exterior} /> : <Missing linkBase={linkBase} what="This vehicle is not in the demo." />)}
        {page === "offer" && (cmp && row ? <OfferPage s={snapshot} cmp={cmp} linkBase={linkBase} rooftopId={row.rooftopId} /> : <Missing linkBase={linkBase} what="This offer is not in the demo." />)}
        {page === "eligibility" && <ListingEligibility snapshot={snapshot} linkBase={linkBase} />}
        {page === "map" && <MapPage s={snapshot} />}
        {page === "morning" && <Morning s={snapshot} linkBase={linkBase} />}
        {page === "states" && <States />}
        {onboardingHref && <section aria-label="Start dealership setup" className="mt-8 flex flex-col gap-4 rounded-xl border border-[#c8c9b9] bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
          <div><h2 className="text-xl font-semibold">Bring AutoSpy to your dealership</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-[#4E493F]">Start setup with your work contact details. Your dealership and account will be verified before inventory and monitoring are activated.</p></div>
          <Link to={onboardingHref} className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-md bg-[#123F2A] px-5 py-3 text-center text-sm font-semibold text-white hover:bg-[#23533b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#123F2A]">Set up AutoSpy for this dealership</Link>
        </section>}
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
  const c = top?.comparison;
  return (
    <section data-editorial="price-hero" className={cn("relative isolate overflow-hidden border-y border-[#c8c9b9] bg-[#F6F3EB]", photo && !compact && "grid lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]")}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 -z-10 hidden w-2/5 bg-[#123F2A] lg:block" style={{ clipPath: "polygon(100% 0,100% 100%,0 100%)" }} />
      <div className={cn("flex min-w-0 flex-col items-start gap-5", compact ? "p-5 sm:p-6" : "px-5 py-8 sm:px-8 sm:py-12")}>
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-[#123F2A]"><LockKeyhole className="size-4" aria-hidden="true" />Private VIN {s.sample ? "demo" : "comparison"}</p>
        <Title className={cn(ED.serif, "font-semibold leading-[1.02] tracking-[-0.035em]", compact ? "text-2xl" : "text-[clamp(2.5rem,5.1vw,5.4rem)]")}>
          {c ? <>Your {s.vehicles.find(v => v.vin === c.vin)?.build.model ?? c.label} {c.rank != null ? <>is <span className="text-[#123F2A]">#{c.rank}</span></> : "is unranked"}</> : <>Your new {s.dealer.oem} price position</>}
        </Title>
        {top && c ? <>
          <p className={cn(ED.serif, "bg-[#123F2A] px-4 py-2 text-xl italic text-white sm:text-3xl")}>{top.headline.rivalName} cut <strong className="not-italic">{money(top.headline.change.fromCents - top.headline.change.toCents)}</strong>.</p>
          <div aria-label="Competitor advertised price change" className={cn(ED.serif, ED.num, "flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[clamp(1.8rem,3.4vw,3.8rem)] leading-tight")}>
            <span className="text-[#53534d] line-through">{money(top.headline.change.fromCents)}</span><span aria-hidden="true" className="text-[#123F2A]">→</span><strong className="text-[#123F2A]">{money(top.headline.change.toCents)}</strong>
          </div>
          <p className={cn(ED.num, "text-base font-semibold text-[#123F2A]")}>Your advertised price: {money(c.subjectCents)}{c.gapToLowestCents != null && <> · {gapSentence(c)}.</>}</p>
          <Link to={`${linkBase}/vin/${c.vin}`} className="inline-flex min-h-12 items-center gap-3 rounded-md bg-[#123F2A] px-6 text-base font-semibold text-white hover:bg-[#23533b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#123F2A]">Review {s.vehicles.find(v => v.vin === c.vin)?.build.model ?? "vehicle"} <ArrowRight className="size-5" aria-hidden="true" /></Link>
          <p className="text-sm text-[#55564f]">Observed {when(top.headline.change.at)}. Advertised prices; fees and incentives not verified.</p>
        </> : <Link to={`${linkBase}/inventory`} className="inline-flex min-h-12 items-center gap-2 rounded-md bg-[#123F2A] px-5 font-semibold text-white hover:bg-[#23533b]">View inventory <ArrowRight className="size-5" aria-hidden="true" /></Link>}
      </div>
      {top && photo && !compact && <DealerVehiclePhoto label={top.comparison.label} photo={photo} className="self-center p-3 sm:p-6 [&_img]:max-h-[480px]" />}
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
      <div><Eyebrow>Dealer inventory</Eyebrow><H1>Your new inventory</H1><div aria-hidden="true" className="mt-4 h-1 w-28 bg-[#123F2A]" /></div>
      <div className={cn("overflow-x-auto border-y border-[#b9bcb0] bg-transparent", ED.rule)}>
        <table className={cn("w-full min-w-[760px] text-[15px]", ED.num)}>
          <thead><tr className="bg-[#123F2A] text-left text-[12px] uppercase tracking-[0.12em] text-white">
            <th className="px-5 py-3 font-semibold">Vehicle</th><th className="px-3 py-3 text-right font-semibold">Your price</th><th className="px-3 py-3 text-right font-semibold">Rank</th><th className="px-3 py-3 text-right font-semibold">Lowest rival</th><th className="px-3 py-3 text-right font-semibold">Gap</th><th className="px-5 py-3 text-right font-semibold">Matched</th><th scope="col" className="px-4 py-3 text-right font-semibold">Review</th>
          </tr></thead>
          <tbody className="divide-y divide-[#EFEAE1]">
            {s.comparisons.map((c) => (
              <tr key={c.vin}>
                <td className="px-5 py-4"><Link to={`${linkBase}/vin/${c.vin}`} className={cn(ED.serif, "text-xl font-semibold underline-offset-4 hover:underline")}>{c.label}</Link><span className={cn("block text-[13px]", ED.muted)}>VIN {vinTail(c.vin)}</span></td>
                <td className={cn(ED.serif, "px-3 py-4 text-right text-xl font-semibold")}>{money(c.subjectCents)}</td>
                <td className="px-3 py-4 text-right font-semibold">{c.rank != null ? `#${c.rank} of ${c.denominator}` : "Unranked"}</td>
                <td className="px-3 py-4 text-right">{c.lowestRivalCents != null ? money(c.lowestRivalCents) : "None matched"}</td>
                <td className={cn("px-3 py-4 text-right", (c.gapToLowestCents ?? 0) > 0 && "text-[#8A3B2E]")}>{c.gapToLowestCents == null ? "" : c.gapToLowestCents > 0 ? `+${money(c.gapToLowestCents)}` : money(c.gapToLowestCents)}</td>
                <td className="px-5 py-4 text-right">{c.matchedRivals} of {c.watchedRivals}</td><td className="px-4 py-3 text-right"><Link aria-label={`Review ${c.label}`} to={`${linkBase}/vin/${c.vin}`} className="inline-flex min-h-11 items-center rounded-md bg-[#123F2A] px-4 font-semibold text-white hover:bg-[#23533b]">Review</Link></td>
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
            <h1 className={cn(ED.serif, "text-4xl font-semibold leading-tight sm:text-5xl")}>{cmp.label}</h1>
            <p className={cn("mt-1 text-[14px]", ED.muted, ED.num)}>VIN {vinTail(cmp.vin)} · {exterior}</p>
          </div>
          <div className="border-y border-[#b9bcb0] py-5">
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
              <p className={cn("mt-1 text-[16px] font-semibold", ED.num)}>{cmp.headlineChange.rivalName} dropped from {money(cmp.headlineChange.change.fromCents)} to {money(cmp.headlineChange.change.toCents)}, now {cmp.headlineChange.belowSubjectCents === 0 ? "at your advertised price" : `${money(Math.abs(cmp.headlineChange.belowSubjectCents))} ${cmp.headlineChange.belowSubjectCents > 0 ? "below" : "above"} yours`}.</p>
              <p className={cn("mt-1 text-[13px]", ED.muted)}>Observed {when(cmp.headlineChange.change.at)}{s.sample ? " (sample)" : ""}.</p>
            </div>
          )}
        </div>
        <div className="flex flex-col gap-3">
          <div><Eyebrow>Market comparison</Eyebrow><h2 className={cn(ED.serif, "text-4xl font-semibold leading-tight sm:text-5xl")}>Price ladder</h2><p className={cn("text-sm", ED.muted)}>Qualified offers, lowest first</p></div>
          <ComparisonList cmp={cmp} onOpen={(r) => navigate(`${linkBase}/vin/${cmp.vin}/offer/${r.rooftopId}`)} />
          <p className={cn("text-[13px]", ED.muted)}>Select a dealer to see the listing, when it was observed, why it matched and its offer terms.{s.sample ? " Distances are sample values." : ""}</p>
        </div>
      </section>
    </div>
  );
}

function OfferPage({ s, cmp, linkBase, rooftopId }: { s: StudioSnapshot; cmp: VinComparison; linkBase: string; rooftopId: string }) {
  const row = cmp.rows.find((r) => r.rooftopId === rooftopId)!;
  return (
    <div className="flex flex-col gap-6">
      <Link to={`${linkBase}/vin/${cmp.vin}`} className={cn("inline-flex w-fit items-center gap-1 text-[14px] font-semibold", ED.forest)}><ArrowLeft className="h-5 w-5" aria-hidden="true" />{cmp.label}</Link>
      <div>
        <Eyebrow>Offer evidence</Eyebrow>
        <h1 className={cn(ED.serif, "mt-1 text-[clamp(2.5rem,5vw,4.5rem)] font-semibold leading-tight")}>{row.name}</h1>
        <p className={cn("mt-1 text-[15px]", ED.muted, ED.num)}>{miles(row.distanceMiles)} · {row.matched ? `Ranked #${row.rank} of ${cmp.denominator}` : "Watched, not ranked"}</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="border-y border-[#b9bcb0] py-5"><EvidencePanel row={row} sample={s.sample} /></div>
        <aside className="self-start border-t-4 border-[#123F2A] bg-[#eeefe8] p-5"><h2 className={cn(ED.serif, "text-2xl font-semibold")}>Before taking action</h2><p className="mt-3 text-sm leading-relaxed">Compare the original advertised terms, required equipment and any unknown fees or incentives. A qualified build does not establish a verified out-the-door offer.</p><Link to={`${linkBase}/eligibility`} className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-md bg-[#123F2A] px-4 text-sm font-semibold text-white">Listing eligibility <ArrowRight className="size-4" aria-hidden="true" /></Link></aside>
      </div>
    </div>
  );
}

function MapPage({ s }: { s: StudioSnapshot }) {
  const competitors = [...s.competitors].sort((a, b) => a.distanceMiles - b.distanceMiles);
  const radius = Math.ceil(Math.max(5, ...competitors.map((c) => c.distanceMiles)) / 5) * 5;
  return (
    <div className="flex flex-col gap-6">
      <div><Eyebrow>Watched rooftops</Eyebrow><H1>Market map</H1><p className={cn("mt-2 text-sm", ED.muted)}>{s.competitors.length} same-brand competitors · {radius}-mile display radius{ s.sample ? " · Sample locations and distances" : ""}</p></div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <StudioMarketMap variant="editorial" sample={s.sample} label={`Watched ${s.dealer.oem} dealers around ${s.dealer.name}`} center={s.dealer} radiusMiles={radius} points={competitors.map((c, index) => ({ ...c, number: index + 1, selected: true, muted: c.feed !== "observed" }))} />
        <ol className={cn("divide-y rounded-2xl border bg-white", ED.rule, "divide-[#EFEAE1]")}>
          {competitors.map((c, index) => (
            <li key={c.id} className="flex items-center justify-between gap-3 px-5 py-3">
              <span className="flex items-center gap-2 text-[15px] font-semibold">
                <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-[#16392b] text-xs text-white">{index + 1}</span>
                <span>{c.name}<span className={cn("block text-xs font-normal", ED.muted)}>{c.feed === "observed" ? "Observed" : c.feed === "stale" ? "Source delayed" : "No feed"}</span></span>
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
        <h1 className={cn(ED.serif, "text-[clamp(2.5rem,5.2vw,5rem)] font-semibold leading-none tracking-tight")}>Morning <span className={ED.forest}>AutoSpy</span></h1>
        <Eyebrow>Market intelligence · {day(s.createdAt)}</Eyebrow>
      </header>
      {lead ? (
        <section className={cn("overflow-hidden border-l-[6px] border-[#123F2A] bg-[#F6F3EB]", photo && "grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]")}>
          <div className="px-6 py-7 sm:px-8">
            <h2 className={cn(ED.serif, "text-4xl font-semibold leading-[1.06] sm:text-5xl lg:text-6xl")}>{lead.rivalName} cut {money(lead.change.fromCents - lead.change.toCents)}</h2>
            <p className={cn(ED.serif, ED.num, "mt-4 text-2xl leading-tight")}>{lead.label} · {money(lead.change.fromCents)} → <strong className="text-[#123F2A]">{money(lead.change.toCents)}</strong></p>
          </div>
          {photo && <DealerVehiclePhoto label={lead.label} photo={photo} />}
        </section>
      ) : <h2 className={cn(ED.serif, "text-2xl font-semibold")}>{partial ? "No drops seen, but coverage is partial." : "No price drops since yesterday."}</h2>}
      <MorningDecisions snapshot={s} />
      <p className={cn(ED.serif, "px-5 py-4 text-xl font-semibold sm:text-3xl", partial ? "bg-[#f3e8dc] text-[#743326]" : "bg-[#123F2A] text-white")}>Coverage: {s.morning.coverageNote}</p>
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
    <main data-editorial="expired-link" className={cn("relative isolate flex min-h-screen flex-col items-center justify-center gap-7 overflow-hidden px-6 pb-36 pt-20 text-center sm:pb-44", ED.paper, ED.ink)}>
      <img src={expiredLandscape} alt="" aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-[clamp(100px,23vw,270px)] w-full object-cover object-bottom" />
      <div className="absolute right-6 top-6 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-[#123F2A]"><LockKeyhole className="size-5" aria-hidden="true" />Private link</div>
      <Wordmark className="text-4xl sm:text-5xl" />
      <h1 className={cn(ED.serif, "max-w-[1150px] text-[clamp(2.4rem,5.8vw,5.6rem)] font-semibold leading-[1.06] tracking-tight")}>This private link is no longer available.</h1>
      <div aria-hidden="true" className="flex w-full max-w-lg items-center gap-4 text-[#123F2A]"><span className="h-px flex-1 bg-current" /><LockKeyhole className="size-7" /><span className="h-px flex-1 bg-current" /></div>
      <p className={cn(ED.serif, "max-w-3xl text-xl leading-snug sm:text-3xl")}>It may have expired or been withdrawn. Contact your AutoSpy representative for a fresh link.</p>
      <span className="rounded-md bg-[#123F2A] px-8 py-3 text-2xl font-bold tracking-tight text-white">AutoSpy</span>
    </main>
  );
}
