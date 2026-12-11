import { cn } from "@/lib/utils";
import type { ComparisonRow } from "@/lib/autospyStudio/types";
import { money, vinTail, when } from "./format";
import { ED } from "./tokens";

/** Drill-down for one rival listing: what was observed, when, why it matched and on what terms. */
export function EvidencePanel({ row, variant = "editorial", sample }: { row: ComparisonRow; variant?: "editorial" | "admin"; sample: boolean }) {
  const ed = variant === "editorial";
  const ev = row.evidence;
  const label = cn("text-[12px] font-semibold uppercase tracking-[0.06em]", ed ? ED.muted : "text-adm-muted");
  const value = cn("text-[15px]", ed ? ED.ink : "text-adm-ink");
  if (!ev) return <p className={value}>No listing from {row.name} was observed for this vehicle.</p>;
  const items: [string, string][] = [
    ["Listing", `${ev.build.year} ${ev.build.make} ${ev.build.model} ${ev.build.trim} ${ev.build.drivetrain}, VIN ${vinTail(ev.vin)}`],
    ["Advertised price", money(ev.advertisedCents)],
    ["Observed", `${when(ev.observedAt)}${sample ? " (sample)" : ""}`],
    ["Last price change", ev.lastChange ? `${money(ev.lastChange.fromCents)} to ${money(ev.lastChange.toCents)}, ${when(ev.lastChange.at)}` : "No change observed"],
    ["Source", ev.source],
    ["Offer terms", ev.terms],
  ];
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {items.map(([k, v]) => (
          <div key={k} className={k === "Offer terms" || k === "Listing" ? "sm:col-span-2" : ""}>
            <dt className={label}>{k}</dt>
            <dd className={cn(value, "mt-0.5", ED.num)}>{v}</dd>
          </div>
        ))}
      </dl>
      <div>
        <p className={label}>{row.matched ? "Why it matched" : "Why it is not ranked"}</p>
        <ul className={cn("mt-1 list-disc pl-5", value)}>
          {row.matched ? row.matchReasons.map((r) => <li key={r}>{r}</li>) : <li>{row.noMatchReason}</li>}
        </ul>
      </div>
    </div>
  );
}
