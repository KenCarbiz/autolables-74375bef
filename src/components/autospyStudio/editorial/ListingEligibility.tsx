import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, CarFront, CircleCheck, CircleX, Clock3, CircleHelp } from "lucide-react";
import { cn } from "@/lib/utils";
import { isPrimaryTier } from "@/lib/autospy/match";
import type { ComparisonRow, StudioSnapshot } from "@/lib/autospyStudio/types";
import { money, vinTail, when } from "../format";
import { ED } from "../tokens";

export type ListingState = "verify" | "no_match" | "delayed" | "no_feed" | "no_listing";
const states = {
  verify: { label: "Verify offer", icon: CircleCheck, style: "bg-[#d9ecd7] text-[#123F2A]" },
  no_match: { label: "No qualified match", icon: CircleX, style: "bg-[#f4dfdc] text-[#812e26]" },
  delayed: { label: "Source delayed", icon: Clock3, style: "bg-[#f9eac0] text-[#704a16]" },
  no_feed: { label: "No feed", icon: CircleHelp, style: "bg-[#ebe8e0] text-[#514f49]" },
  no_listing: { label: "No listing observed", icon: CircleHelp, style: "bg-[#ebe8e0] text-[#514f49]" },
} as const;

/** Display classification only. Never grants offer, price-match or incentive approval. */
export function listingState(snapshot: StudioSnapshot, row: ComparisonRow): ListingState {
  const dealer = snapshot.competitors.find(c => c.id === row.rooftopId);
  if (!dealer || dealer.feed === "no_feed") return "no_feed";
  if (dealer.feed !== "observed") return "delayed";
  if (!row.evidence) return "no_listing";
  if (row.matched && row.rank != null && row.matchTier && isPrimaryTier(row.matchTier)) return "verify";
  return "no_match";
}

export function ListingEligibility({ snapshot: s, linkBase }: { snapshot: StudioSnapshot; linkBase: string }) {
  const [vin, setVin] = useState("all");
  const [filter, setFilter] = useState<"all" | ListingState>("all");
  const rows = s.comparisons.filter(c => vin === "all" || c.vin === vin).flatMap(c =>
    c.rows.filter(r => !r.isSubject && s.competitors.some(d => d.id === r.rooftopId)).map(row => ({ c, row, state: listingState(s, row) }))
  ).filter(x => filter === "all" || x.state === filter);
  return <section data-editorial="listing-eligibility" className="flex flex-col gap-6">
    <header className="relative isolate overflow-hidden border-b border-[#b9bcb0] pb-6">
      <div aria-hidden="true" className="pointer-events-none absolute right-0 top-0 -z-10 hidden h-44 w-1/3 bg-[#123F2A] sm:block" style={{ clipPath: "polygon(0 0,100% 0,100% 100%)" }} />
      <p className={cn(ED.serif, "flex items-center gap-2 text-2xl font-semibold text-[#123F2A]")}><CarFront aria-hidden="true" className="size-7" />Auto(SPY)</p>
      <h1 className={cn(ED.serif, "mt-3 text-[clamp(2.6rem,5.5vw,5.2rem)] font-semibold leading-none tracking-tight")}>Listing Eligibility</h1>
      <p className={cn(ED.serif, "mt-4 max-w-[75%] text-lg leading-snug text-[#53534d] sm:text-2xl")}>Advertised listings and their current snapshot eligibility for offer review.</p>
      <div aria-hidden="true" className="mt-5 h-1 w-24 rounded-full bg-[#123F2A]" />
    </header>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex flex-wrap gap-3">
        <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold uppercase tracking-wide">Your vehicle
          <select value={vin} onChange={e => setVin(e.target.value)} className="max-w-[calc(100vw-3rem)] rounded-md border border-[#b9bcb0] bg-[#fffdf8] px-3 py-3 text-sm normal-case tracking-normal">
            <option value="all">All selected vehicles</option>{s.comparisons.map(c => <option key={c.vin} value={c.vin}>{c.label} · {vinTail(c.vin)}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold uppercase tracking-wide">Eligibility state
          <select value={filter} onChange={e => setFilter(e.target.value as typeof filter)} className="rounded-md border border-[#b9bcb0] bg-[#fffdf8] px-3 py-3 text-sm normal-case tracking-normal">
            <option value="all">All states</option>{Object.entries(states).map(([key, state]) => <option key={key} value={key}>{state.label}</option>)}
          </select>
        </label>
      </div>
      <p role="status" className={cn("text-sm font-semibold", ED.muted)}>{rows.length} listing comparisons</p>
    </div>
    <div className="overflow-hidden rounded-xl border border-[#b9bcb0]">
      <div aria-hidden="true" className="hidden grid-cols-[minmax(0,1.2fr)_minmax(0,1.15fr)_minmax(0,.7fr)_minmax(0,.85fr)] gap-4 bg-[#123F2A] px-5 py-4 text-xs font-semibold uppercase tracking-[0.12em] text-white lg:grid">
        <span>Advertised listing</span><span>Vehicle</span><span>Advertised price</span><span>Eligibility state</span>
      </div>
      <ul aria-label="Listing eligibility comparisons" className="divide-y divide-[#c9c7be]">
        {rows.map(({ c, row, state }) => {
          const ev = row.evidence;
          const info = states[state];
          const Icon = info.icon;
          return <li key={c.vin + ":" + row.rooftopId} className="grid grid-cols-1 items-center gap-3 px-5 py-5 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.15fr)_minmax(0,.7fr)_minmax(0,.85fr)] lg:gap-4">
            <div className="flex min-w-0 items-center gap-3">
              <div aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-md border border-[#d8d8cd] bg-[#f0eee7] text-[#123F2A]"><CarFront className="size-8" strokeWidth={1.3} /></div>
              <div className="min-w-0">
                {ev ? <Link to={`${linkBase}/vin/${c.vin}/offer/${row.rooftopId}`} className={cn(ED.serif, "break-words text-xl font-semibold hover:underline")}>{row.name} <ArrowUpRight className="inline size-4 text-[#123F2A]" aria-hidden="true" /><span className="sr-only"> — review listing evidence for {c.label}</span></Link> : <p className={cn(ED.serif, "break-words text-xl font-semibold")}>{row.name}</p>}
                <p className={cn("break-words text-xs", ED.muted)}>{ev ? ev.source : "No listing evidence"}</p>
              </div>
            </div>
            <div className="min-w-0">
              <p className={cn(ED.serif, "break-words text-lg font-semibold leading-tight")}>{ev ? [ev.build.year, ev.build.make, ev.build.model, ev.build.trim].filter(Boolean).join(" ") || "Build not reported" : "Not observed"}</p>
              <p className={cn("text-sm", ED.muted)}>{ev ? [ev.build.drivetrain, ev.build.body].filter(Boolean).join(" · ") || "Equipment not reported" : "—"}</p>
              <p className={cn("mt-1 text-xs", ED.muted)}>Compared with {c.label} · {vinTail(c.vin)}</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide lg:sr-only">Advertised price</p>
              <p className={cn(ED.serif, ED.num, "text-2xl font-semibold")}>{ev ? money(ev.advertisedCents) : "—"}</p>
              {ev && <p className={cn("text-xs", ED.muted)}>{state === "delayed" || state === "no_feed" ? "Last observed " : "Observed "}{when(ev.observedAt)}</p>}
            </div>
            <div>
              <span className={cn("inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold", info.style)}><Icon className="size-5 shrink-0" aria-hidden="true" />{info.label}</span>
              <p className={cn("mt-1 text-xs leading-snug", ED.muted)}>{state === "verify" ? "Required build specs matched. Terms still need verification." : row.noMatchReason ?? "No current qualified evidence."}</p>
            </div>
          </li>;
        })}
        {!rows.length && <li className="p-6 text-sm">No comparisons match these filters.</li>}
      </ul>
    </div>
    <p className={cn("text-sm leading-relaxed", ED.muted)}>Review states are not price-match approval. Advertised prices may exclude fees and conditional incentives. Competitor photos are not available in this snapshot; the vehicle icon is not a listing photo.</p>
  </section>;
}
