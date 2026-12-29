import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ComparisonRow, VinComparison } from "@/lib/autospyStudio/types";
import { day, miles, money, signedMoney } from "./format";
import { ED } from "./tokens";

const changeText = (row: ComparisonRow) => {
  const c = row.evidence?.lastChange;
  if (!row.evidence) return "No listing";
  if (!c) return "No change observed";
  const dir = c.toCents < c.fromCents ? "Dropped" : "Raised";
  return `${dir} ${money(Math.abs(c.fromCents - c.toCents))} on ${day(c.at)}`;
};

/**
 * The sorted offer list for one VIN: ranked rows by price with Your Store
 * inside the order, then watched dealers with no comparable build, unranked.
 * One component for the admin evidence review and every dealer page.
 */
export function ComparisonList({ cmp, onOpen, variant = "editorial", openId }: { cmp: VinComparison; onOpen?: (row: ComparisonRow) => void; variant?: "editorial" | "admin"; openId?: string | null }) {
  const ed = variant === "editorial";
  if (ed) return <EditorialLadder cmp={cmp} onOpen={onOpen} />;
  const ranked = cmp.rows.filter((r) => r.rank != null);
  const unranked = cmp.rows.filter((r) => r.rank == null);
  const Row = ({ row }: { row: ComparisonRow }) => {
    const clickable = !!onOpen && !row.isSubject && !!row.evidence;
    const body = (
      <>
        <span className={cn("w-9 shrink-0 text-[15px] font-semibold", ED.num, row.rank == null && "text-[13px] font-normal")}>{row.rank != null ? `#${row.rank}` : "–"}</span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2">
            <span className={cn("break-words text-[15px] font-semibold", row.isSubject && (ed ? ED.forest : "text-adm-primary"))}>{row.name}</span>
            {row.isSubject && (
              <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.06em]", ed ? "bg-[#2F5D46] text-white" : "bg-adm-primary text-white")}>Your store</span>
            )}
          </span>
          <span className={cn("mt-0.5 block text-[13px]", ed ? ED.muted : "text-adm-muted")}>
            {row.isSubject ? "Your advertised price" : <>{miles(row.distanceMiles)}<span aria-hidden="true"> {"\u00b7"} </span>{row.matched ? changeText(row) : row.noMatchReason}</>}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end">
          <span className={cn("text-[17px] font-semibold", ED.num, !row.matched && (ed ? ED.muted : "text-adm-muted"))}>{row.matched ? money(row.cents) : "Unranked"}</span>
          {!row.isSubject && row.matched && row.gapCents != null && (
            <span className={cn("text-[13px]", ED.num, row.gapCents < 0 ? (ed ? "text-[#8A3B2E]" : "text-adm-danger") : ed ? ED.muted : "text-adm-muted")}>
              {row.gapCents < 0 ? `${money(-row.gapCents)} below you` : row.gapCents === 0 ? "Same as you" : `${money(row.gapCents)} above you`}
            </span>
          )}
        </span>
        {clickable ? <ChevronRight className={cn("h-5 w-5 shrink-0", ed ? ED.muted : "text-adm-muted")} aria-hidden="true" /> : onOpen ? <span className="w-5 shrink-0" aria-hidden="true" /> : null}
      </>
    );
    const cls = cn(
      "flex w-full items-center gap-3 px-4 py-3 text-left",
      row.isSubject && (ed ? "bg-[#EEF3EF]" : "bg-adm-selected"),
      openId === row.rooftopId && !row.isSubject && (ed ? "bg-[#F4EFE6]" : "bg-adm-workspace"),
    );
    return clickable ? (
      <button type="button" className={cn(cls, ed ? "hover:bg-[#F4EFE6]" : "hover:bg-adm-workspace", "focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#2F5D46]")} onClick={() => onOpen?.(row)} aria-label={`${row.name}: ${row.matched ? money(row.cents) : "unranked"}. Open evidence`}>
        {body}
      </button>
    ) : (
      <div className={cls} aria-current={row.isSubject ? "true" : undefined}>{body}</div>
    );
  };
  return (
    <div className={cn("overflow-hidden rounded-2xl border", ed ? `${ED.rule} bg-white ${ED.ink}` : "border-adm-border bg-adm-surface text-adm-ink")}>
      <ol className={cn("divide-y", ed ? "divide-[#EFEAE1]" : "divide-adm-divider")} aria-label={`Qualified offers for ${cmp.label}, sorted by price`}>
        {ranked.map((r) => <li key={r.rooftopId}><Row row={r} /></li>)}
      </ol>
      {unranked.length > 0 && (
        <>
          <p className={cn("border-t px-4 pb-1 pt-3 text-[12px] font-semibold uppercase tracking-[0.06em]", ed ? `${ED.rule} ${ED.muted}` : "border-adm-divider text-adm-muted")}>Watched, no comparable vehicle</p>
          <ul className={cn("divide-y", ed ? "divide-[#EFEAE1]" : "divide-adm-divider")}>
            {unranked.map((r) => <li key={r.rooftopId}><Row row={r} /></li>)}
          </ul>
        </>
      )}
    </div>
  );
}

/** Editorial price ladder: the subject remains inside the ranked order, and
 * unqualified rows retain their actual reason without displaying a false rank. */
function EditorialLadder({ cmp, onOpen }: { cmp: VinComparison; onOpen?: (row: ComparisonRow) => void }) {
  const rows = [...cmp.rows.filter(r => r.rank != null), ...cmp.rows.filter(r => r.rank == null)];
  return <div data-editorial="price-ladder" className="overflow-hidden border-y border-[#b9bcb0]">
    <div className="hidden grid-cols-[2.5rem_minmax(0,1.3fr)_minmax(5.5rem,.8fr)_minmax(0,1fr)] gap-3 bg-[#123F2A] px-3 py-3 text-xs font-semibold uppercase tracking-[0.12em] text-white sm:grid">
      <span>Rank</span><span>Dealer</span><span>Price</span><span>Last observed change</span>
    </div>
    <ol aria-label={`Qualified offers for ${cmp.label}, sorted by price`} className="divide-y divide-[#b9bcb0]">
      {rows.map(row => {
        const change = row.evidence?.lastChange;
        const clickable = !!onOpen && !row.isSubject && !!row.evidence;
        const cls = cn("grid w-full grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-4 text-left sm:grid-cols-[2.5rem_minmax(0,1.3fr)_minmax(5.5rem,.8fr)_minmax(0,1fr)]", row.isSubject ? "bg-[#123F2A] text-white" : "text-[#242424]", clickable && "hover:bg-[#e8ede2] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#123F2A]");
        const content = <>
          <span className={cn(ED.serif, ED.num, "text-xl font-semibold")}>{row.rank == null ? "—" : row.rank}</span>
          <span className="min-w-0"><span className={cn(ED.serif, "block break-words text-lg font-semibold leading-tight sm:text-xl")}>{row.name}</span>{row.isSubject && <span className="text-xs font-semibold uppercase tracking-wide text-[#e0e9db]">Your store</span>}</span>
          <span className={cn(ED.serif, ED.num, "text-lg font-semibold sm:text-xl")}>{row.matched ? money(row.cents) : "—"}</span>
          <span className={cn("col-start-2 col-span-2 text-xs leading-snug sm:col-auto sm:text-sm", row.isSubject ? "text-[#e0e9db]" : "text-[#53564f]")}>{row.rank == null ? row.noMatchReason ?? "Unranked" : change ? <><span className={cn("font-semibold tabular-nums", !row.isSubject && (change.toCents < change.fromCents ? "text-[#123F2A]" : change.toCents > change.fromCents ? "text-[#8A3B2E]" : ""))}>{signedMoney(change.toCents - change.fromCents)}</span><span className="block">{day(change.at)}</span></> : row.isSubject ? "Your advertised price" : "No change observed"}{clickable && <span className="block font-semibold text-[#123F2A]">Review evidence <ChevronRight className="inline size-3" aria-hidden="true" /></span>}</span>
        </>;
        return <li key={row.rooftopId}>{clickable ? <button type="button" className={cls} aria-label={`${row.name}: ${row.matched ? money(row.cents) : "unranked"}. Open evidence`} onClick={() => onOpen?.(row)}>{content}</button> : <div className={cls} aria-current={row.isSubject ? "true" : undefined}>{content}</div>}</li>;
      })}
    </ol>
  </div>;
}

export const rankSentence = (cmp: VinComparison) =>
  cmp.rank == null ? "Not ranked: no comparable offers observed" : `#${cmp.rank} of ${cmp.denominator} qualified offers, including yours`;

export const gapSentence = (cmp: VinComparison) =>
  cmp.gapToLowestCents == null ? "" : cmp.gapToLowestCents > 0 ? `${money(cmp.gapToLowestCents)} above the lowest qualified offer` : cmp.gapToLowestCents === 0 ? "Tied with the lowest qualified offer" : `${money(-cmp.gapToLowestCents)} below every matched rival`;

export { signedMoney };
