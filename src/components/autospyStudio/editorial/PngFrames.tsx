import { forwardRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { StudioSnapshot, VinComparison } from "@/lib/autospyStudio/types";
import { day, miles, money, signedMoney, vinTail, when } from "../format";
import { ED } from "../tokens";
import { DealerVehiclePhoto, photoFor, Wordmark } from "./DealerSite";
import { MorningDecisions } from "./MorningDecisions";

export type PngKind = "executive" | "vin" | "morning";
export const PNG_SIZE: Record<PngKind, { w: number; h: number }> = { executive: { w: 1200, h: 1500 }, vin: { w: 1080, h: 1350 }, morning: { w: 1080, h: 1350 } };

const Frame = forwardRef<HTMLDivElement, { kind: PngKind; s: StudioSnapshot; children: ReactNode }>(({ kind, s, children }, ref) => (
  <div ref={ref} data-png={kind} style={{ width: PNG_SIZE[kind].w, height: PNG_SIZE[kind].h }} className={cn("relative flex flex-col overflow-hidden p-[72px]", ED.paper, ED.ink)}>
    <div className="flex items-center justify-between">
      <Wordmark className="text-[34px]" />
      <span className={cn("text-[20px]", ED.muted)}>{s.dealer.name}</span>
    </div>
    <div className="mt-12 flex flex-1 flex-col">{children}</div>
    <div className={cn("mt-8 flex items-end justify-between border-t pt-5 text-[16px]", ED.rule, ED.muted)}>
      <span>Snapshot {day(s.createdAt)} · advertised prices, fees not verified</span>
      {s.sample && <span className="rounded-full bg-[#F3EBDD] px-4 py-1.5 text-[15px] font-semibold uppercase tracking-[0.06em] text-[#7A5A2B]">Sample data</span>}
    </div>
  </div>
));
Frame.displayName = "Frame";

const ladderColumns = "grid grid-cols-[minmax(0,1.65fr)_minmax(0,.8fr)_minmax(0,1.05fr)] items-center gap-4";

function Rows({ cmp }: { cmp: VinComparison }) {
  return (
    <div className={cn("overflow-hidden rounded-2xl border bg-[#fffdf9]", ED.rule)}>
      <div className={cn(ladderColumns, "bg-[#123F2A] px-5 py-3 text-[15px] font-semibold uppercase tracking-[0.08em] text-white")}>
        <span>Dealer / distance</span><span>Price / gap</span><span>Last price change</span>
      </div>
      <ol className="divide-y divide-[#e4dfd4]">
        {cmp.rows.map((row) => {
          const change = row.evidence?.lastChange;
          return (
            <li key={row.rooftopId} className={cn(ladderColumns, "px-5 py-2.5", row.isSubject && "bg-[#16392b] text-white")}>
              <div className="min-w-0">
                <div className="text-[19px] font-semibold leading-tight">{row.rank != null && <span className="mr-2 tabular-nums">#{row.rank}</span>}{row.name}</div>
                <div className={cn("text-[15px] leading-tight", row.isSubject ? "text-[#dce8de]" : ED.muted)}>{row.isSubject ? "Your store" : miles(row.distanceMiles)}</div>
              </div>
              <div className="min-w-0">
                <div className={cn("text-[19px] font-semibold leading-tight", ED.num)}>{row.matched ? money(row.cents) : "Unranked"}</div>
                {row.matched && !row.isSubject && row.gapCents != null && <div className={cn("text-[15px] leading-tight", ED.num, ED.muted)}>{row.gapCents === 0 ? "Same price" : `${money(Math.abs(row.gapCents))} ${row.gapCents < 0 ? "below" : "above"} yours`}</div>}
              </div>
              <div className={cn("text-[15px] leading-tight", row.isSubject ? "text-[#dce8de]" : ED.muted)}>
                {change ? <><span className="block text-[18px] font-semibold tabular-nums">{signedMoney(change.toCents - change.fromCents)}</span>{day(change.at)}</> : row.isSubject ? "—" : row.matched ? "No change observed" : row.noMatchReason}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export const ExecutivePng = forwardRef<HTMLDivElement, { s: StudioSnapshot }>(({ s }, ref) => {
  const ranked = s.comparisons.filter((c) => c.rank != null);
  const above = ranked.filter((c) => (c.gapToLowestCents ?? 0) > 0).length;
  return (
    <Frame ref={ref} kind="executive" s={s}>
      <p className={cn("text-[20px] font-semibold uppercase tracking-[0.1em]", ED.forest)}>Executive summary</p>
      <h1 className={cn(ED.serif, "mt-4 text-[64px] font-semibold leading-[1.08] tracking-[-0.015em]")}>{above} of {s.comparisons.length} new {s.dealer.oem} vehicles are priced above a matched rival.</h1>
      <div className="mt-12 grid grid-cols-3 gap-6">
        {[["Vehicles", s.vehicles.length], ["Dealers watched", s.competitors.length], ["Drops, 24 hours", s.morning.drops.length]].map(([k, v]) => (
          <div key={k as string} className={cn("rounded-3xl border bg-white p-7", ED.rule)}><p className={cn("text-[20px]", ED.muted)}>{k}</p><p className={cn(ED.serif, ED.num, "mt-2 text-[64px] font-semibold leading-none")}>{v}</p></div>
        ))}
      </div>
      <ol className={cn("mt-10 divide-y rounded-3xl border bg-white", ED.rule, "divide-[#EFEAE1]")}>
        {s.comparisons.map((c) => (
          <li key={c.vin} className="flex items-center gap-5 px-8 py-3.5">
            <span className="min-w-0 flex-1 truncate text-[28px] font-semibold">{c.label}</span>
            <span className={cn(ED.num, "w-44 text-right text-[28px] font-semibold", ED.forest)}>{c.rank != null ? `#${c.rank} of ${c.denominator}` : "Unranked"}</span>
            <span className={cn(ED.num, "w-44 text-right text-[26px]", (c.gapToLowestCents ?? 0) > 0 ? "text-[#8A3B2E]" : ED.muted)}>{c.gapToLowestCents == null ? "" : c.gapToLowestCents > 0 ? `+${money(c.gapToLowestCents)}` : money(c.gapToLowestCents)}</span>
          </li>
        ))}
      </ol>
    </Frame>
  );
});
ExecutivePng.displayName = "ExecutivePng";

export const VinPng = forwardRef<HTMLDivElement, { s: StudioSnapshot; cmp: VinComparison }>(({ s, cmp }, ref) => {
  const photo = cmp.rows.length <= 7 ? photoFor(s, cmp.vin) : null;
  return (
    <Frame ref={ref} kind="vin" s={s}>
      <div className={cn("gap-6", photo && "grid grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] items-center")}>
        <div>
          <p className={cn("text-[17px] font-semibold uppercase tracking-[0.12em]", ED.forest)}>Price ladder · VIN {vinTail(cmp.vin)}</p>
          <h1 className={cn(ED.serif, "mt-2 text-[42px] font-semibold leading-[1.04]")}>{cmp.label}</h1>
          <p className={cn(ED.serif, ED.num, "mt-3 text-[32px] font-semibold", ED.forest)}>{cmp.rank != null ? `#${cmp.rank} of ${cmp.denominator}` : "Unranked"} <span className={cn("text-[23px] font-normal", ED.muted)}>at {money(cmp.subjectCents)}</span></p>
          {cmp.headlineChange && <p className={cn("mt-2 text-[19px]", ED.num)}>{cmp.headlineChange.rivalName} · {cmp.headlineChange.belowSubjectCents === 0 ? "At your advertised price" : `${money(Math.abs(cmp.headlineChange.belowSubjectCents))} ${cmp.headlineChange.belowSubjectCents > 0 ? "below" : "above"} your price`}</p>}
        </div>
        {photo && <DealerVehiclePhoto label={cmp.label} photo={photo} className="overflow-hidden rounded-xl" />}
      </div>
      <div className="mt-6"><Rows cmp={cmp} /></div>
    </Frame>
  );
});
VinPng.displayName = "VinPng";

export const MorningPng = forwardRef<HTMLDivElement, { s: StudioSnapshot }>(({ s }, ref) => {
  const lead = s.morning.drops[0];
  const vin = lead && s.comparisons.find((comparison) => comparison.label === lead.label)?.vin;
  const photo = vin && photoFor(s, vin, "morning");
  return (
    <Frame ref={ref} kind="morning" s={s}>
      <div className="flex items-end justify-between gap-3 border-b border-[#d6cec1] pb-4">
        <p className={cn(ED.serif, "text-[55px] font-semibold leading-none tracking-tight")}>Morning <span className={ED.forest}>AutoSpy</span></p>
        <p className={cn("text-[16px] font-semibold uppercase tracking-[0.1em]", ED.forest)}>Market intelligence · {day(s.createdAt)}</p>
      </div>
      <section className={cn("mt-5 overflow-hidden rounded-2xl border-l-[6px] border-[#2f5d46] bg-[#e9eee7]", photo && "grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]")}>
        <div className="p-7">
          <h1 className={cn(ED.serif, "text-[42px] font-semibold leading-[1.06]")}>{lead ? `${lead.rivalName} cut ${money(lead.change.fromCents - lead.change.toCents)}` : s.morning.coverageNote.startsWith("Partial") ? "No drops seen; coverage is partial" : "No price drops observed"}</h1>
          {lead && <p className={cn("mt-3 text-[20px]", ED.num)}>{lead.label} · {money(lead.change.fromCents)} → {money(lead.change.toCents)}</p>}
        </div>
        {photo && <DealerVehiclePhoto label={lead.label} photo={photo} />}
      </section>
      <div className="mt-6"><MorningDecisions snapshot={s} print /></div>
      <p className={cn("mt-5 rounded-lg px-5 py-3 text-[18px] font-semibold", s.morning.coverageNote.startsWith("Partial") ? "bg-[#f3e8dc] text-[#743326]" : "bg-[#16392b] text-white")}>Coverage · {s.morning.coverageNote}</p>
      {lead && <ul className={cn("mt-6 divide-y rounded-2xl border bg-white", ED.rule, "divide-[#EFEAE1]")}>
        {s.morning.drops.slice(0, 3).map((drop, index) => (
          <li key={index} className="px-6 py-4">
            <p className="text-[21px] font-semibold">{drop.rivalName} · {drop.label}</p>
            <p className={cn("text-[18px]", ED.num, ED.muted)}>{money(drop.change.fromCents)} → {money(drop.change.toCents)} · {when(drop.change.at)}</p>
          </li>
        ))}
      </ul>}
      {s.morning.drops.length > 3 && <p className={cn("mt-4 text-[18px]", ED.muted)}>{s.morning.drops.length - 3} more price changes in the full Morning AutoSpy report.</p>}
    </Frame>
  );
});
MorningPng.displayName = "MorningPng";

/** Renders one frame to a PNG and downloads it. The frame reads only the snapshot. */
export async function exportPng(el: HTMLElement, filename: string): Promise<void> {
  const { default: html2canvas } = await import("html2canvas-pro");
  await document.fonts.ready;
  const canvas = await html2canvas(el, {
    scale: 1,
    backgroundColor: "#FAF7F2",
    useCORS: true,
    logging: false,
    onclone: (_document, frame) => {
      const scaler = frame.closest<HTMLElement>("[data-png-preview-scale]");
      const viewport = frame.closest<HTMLElement>("[data-png-preview]");
      if (scaler) scaler.style.transform = "none";
      if (viewport) {
        viewport.style.width = `${el.offsetWidth}px`;
        viewport.style.height = `${el.offsetHeight}px`;
        viewport.style.overflow = "visible";
      }
    },
  });
  const url = canvas.toDataURL("image/png");
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
}
