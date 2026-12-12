import { Pause, Search, Star } from "lucide-react";
import type { StudioSnapshot } from "@/lib/autospyStudio/types";
import { cn } from "@/lib/utils";
import { money } from "../format";
import { ED } from "../tokens";

export function MorningDecisions({ snapshot, print = false }: { snapshot: StudioSnapshot; print?: boolean }) {
  const drop = snapshot.morning.drops[0];
  const droppedLabels = new Set(snapshot.morning.drops.map((offer) => offer.label));
  const steady = snapshot.comparisons.find((vehicle) => vehicle.rank != null && !droppedLabels.has(vehicle.label));
  const featured = snapshot.comparisons.find((vehicle) => vehicle.rank === 1 && vehicle.matchedRivals > 0);
  const complete = snapshot.competitors.length > 0 && snapshot.competitors.every((dealer) => dealer.feed === "observed");
  const decisions = [
    {
      label: "Review",
      icon: Search,
      subject: drop?.label ?? "Latest offer evidence",
      reason: drop ? `${drop.rivalName} lowered its advertised price by ${money(drop.change.fromCents - drop.change.toCents)}.` : "Check each matched listing and its offer terms.",
    },
    {
      label: "Hold",
      icon: Pause,
      subject: complete ? steady?.label ?? "Current pricing" : "Pending coverage",
      reason: complete && steady ? "No matched rival price cut was observed for this vehicle in the report window." : "Confirm the latest comparable offers before acting.",
    },
    {
      label: "Feature",
      icon: Star,
      subject: complete && featured ? featured.label : "Watch for a price leader",
      reason: complete && featured ? `Ranked #1 of ${featured.denominator} qualified offers in this snapshot.` : "Feature a price leader when the published offers and terms support it.",
    },
  ];

  return (
    <section aria-label="Today's decisions">
      <div className="mb-3 flex items-center gap-3">
        <h2 className={cn("shrink-0 bg-[#16392b] px-4 py-2 font-semibold uppercase tracking-[0.14em] text-white", print ? "text-[16px]" : "text-xs")}>Today’s decisions</h2>
        <span aria-hidden="true" className="h-px flex-1 bg-[#2F5D46]" />
      </div>
      <div className={cn("grid gap-3", print ? "grid-cols-3" : "sm:grid-cols-3")}>
        {decisions.map(({ icon: Icon, label, subject, reason }) => (
          <div key={label} className={cn("rounded-xl border bg-[#fffdf8] p-4", ED.rule)}>
            <div className="flex items-center gap-2">
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#16392b] text-white"><Icon aria-hidden="true" className="size-4" strokeWidth={2} /></span>
              <h3 className={cn(ED.serif, print ? "text-[29px]" : "text-2xl", "font-semibold leading-none")}>{label}</h3>
            </div>
            <p className={cn("mt-3 font-semibold leading-snug", print ? "text-[18px]" : "text-sm")}>{subject}</p>
            <p className={cn("mt-1 leading-snug", ED.muted, print ? "text-[16px]" : "text-sm")}>{reason}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
