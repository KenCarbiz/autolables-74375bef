import { forwardRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { StudioSnapshot, VinComparison } from "@/lib/autospyStudio/types";
import { day, miles, money, vinTail, when } from "../format";
import { ED } from "../tokens";
import { Wordmark } from "./DealerSite";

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

const Rows = ({ cmp, size }: { cmp: VinComparison; size: number }) => (
  <ol className={cn("divide-y rounded-3xl border bg-white", ED.rule, "divide-[#EFEAE1]")}>
    {cmp.rows.map((r) => (
      <li key={r.rooftopId} className={cn("flex items-center gap-5 px-7", r.isSubject && "bg-[#EEF3EF]")} style={{ paddingTop: size * 0.55, paddingBottom: size * 0.55 }}>
        <span className={cn(ED.num, "w-14 font-semibold")} style={{ fontSize: size }}>{r.rank != null ? `#${r.rank}` : "–"}</span>
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate font-semibold", r.isSubject && ED.forest)} style={{ fontSize: size }}>{r.isSubject ? `${r.name} (you)` : r.name}</span>
          <span className={cn("block", ED.muted)} style={{ fontSize: size * 0.7 }}>{r.isSubject ? "Your advertised price" : r.matched ? miles(r.distanceMiles) : `${miles(r.distanceMiles)} · ${r.noMatchReason}`}</span>
        </span>
        <span className={cn(ED.num, "font-semibold", !r.matched && ED.muted)} style={{ fontSize: size }}>{r.matched ? money(r.cents) : "Unranked"}</span>
      </li>
    ))}
  </ol>
);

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
          <li key={c.vin} className="flex items-center gap-5 px-8 py-7">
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

export const VinPng = forwardRef<HTMLDivElement, { s: StudioSnapshot; cmp: VinComparison }>(({ s, cmp }, ref) => (
  <Frame ref={ref} kind="vin" s={s}>
    <p className={cn("text-[20px]", ED.muted, ED.num)}>VIN {vinTail(cmp.vin)}</p>
    <h1 className={cn(ED.serif, "mt-2 text-[52px] font-semibold leading-[1.08]")}>{cmp.label}</h1>
    <p className={cn(ED.serif, ED.num, "mt-6 text-[40px] font-semibold", ED.forest)}>{cmp.rank != null ? `#${cmp.rank} of ${cmp.denominator}` : "Unranked"} <span className={cn("text-[24px] font-normal", ED.muted)}>at {money(cmp.subjectCents)}</span></p>
    {cmp.headlineChange && <p className={cn("mt-3 text-[22px]", ED.num)}>{cmp.headlineChange.rivalName} dropped {money(cmp.headlineChange.change.fromCents)} to {money(cmp.headlineChange.change.toCents)}, now {money(cmp.headlineChange.belowSubjectCents)} below you.</p>}
    <div className="mt-8"><Rows cmp={cmp} size={24} /></div>
  </Frame>
));
VinPng.displayName = "VinPng";

export const MorningPng = forwardRef<HTMLDivElement, { s: StudioSnapshot }>(({ s }, ref) => (
  <Frame ref={ref} kind="morning" s={s}>
    <p className={cn("text-[20px] font-semibold uppercase tracking-[0.1em]", ED.forest)}>Morning AutoSpy · {day(s.createdAt)}</p>
    <h1 className={cn(ED.serif, "mt-4 text-[56px] font-semibold leading-[1.08]")}>{s.morning.drops.length ? `${s.morning.drops.length} price ${s.morning.drops.length === 1 ? "drop" : "drops"} since yesterday.` : "No price drops since yesterday."}</h1>
    <p className={cn("mt-4 text-[22px]", s.morning.coverageNote.startsWith("Partial") ? "font-semibold text-[#8A3B2E]" : ED.muted)}>{s.morning.coverageNote}</p>
    <ul className={cn("mt-10 divide-y rounded-3xl border bg-white", ED.rule, "divide-[#EFEAE1]")}>
      {s.morning.drops.map((d, i) => (
        <li key={i} className="px-7 py-6">
          <p className="text-[26px] font-semibold">{d.rivalName}</p>
          <p className={cn("text-[22px]", ED.num, ED.muted)}>{d.label}: {money(d.change.fromCents)} to {money(d.change.toCents)} · {when(d.change.at)}</p>
        </li>
      ))}
    </ul>
  </Frame>
));
MorningPng.displayName = "MorningPng";

/** Renders one frame to a PNG and downloads it. The frame reads only the snapshot. */
export async function exportPng(el: HTMLElement, filename: string): Promise<void> {
  const { default: html2canvas } = await import("html2canvas-pro");
  const canvas = await html2canvas(el, { scale: 1, backgroundColor: "#FAF7F2", useCORS: true, logging: false });
  const url = canvas.toDataURL("image/png");
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
}
