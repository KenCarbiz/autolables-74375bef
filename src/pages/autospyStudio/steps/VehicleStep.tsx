import { useMemo } from "react";
import { CarFront, ChevronRight } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";
import { ComparisonList, gapSentence, rankSentence } from "@/components/autospyStudio/ComparisonList";
import { EvidencePanel } from "@/components/autospyStudio/EvidencePanel";
import { money, vinTail } from "@/components/autospyStudio/format";
import { compareVin, coverageMatrix, MAX_VINS, MIN_VINS } from "@/lib/autospyStudio/snapshot";
import { FIXTURE_AS_OF } from "@/lib/autospyStudio/fixture";
import type { CoverageCell } from "@/lib/autospyStudio/types";
import { useStudioSource } from "../studioSource";
import { useStudioStore, type Demo } from "../studioStore";
import { Panel, Pill, StepFooter } from "./ui";

const VIEWS = [{ key: "select", label: "Choose vehicles" }, { key: "evidence", label: "VIN evidence" }, { key: "matrix", label: "Coverage matrix" }] as const;
const CELL: Record<CoverageCell, { text: string; cls: string }> = {
  matched: { text: "Matched", cls: "bg-adm-success-bg text-adm-success" },
  no_match: { text: "No match", cls: "bg-adm-warning-bg text-adm-warning" },
  not_observed: { text: "Not observed", cls: "bg-adm-workspace text-adm-muted" },
};

export function VehicleStep({ demo }: { demo: Demo }) {
  const src = useStudioSource();
  const { update, base } = useStudioStore();
  const [sp, setSp] = useSearchParams();
  const setParam = (k: string, v: string | null) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const view = (sp.get("view") ?? "select") as (typeof VIEWS)[number]["key"];
  const dealer = demo.dealer!;
  const vehicles = src.vehicles(dealer);
  const rivals = src.competitors(dealer).filter((c) => demo.competitorIds.includes(c.id));
  const comparisons = useMemo(() => vehicles.map((v) => compareVin(v, dealer, rivals, src.offers(), FIXTURE_AS_OF)), [vehicles, dealer, rivals, src]);
  const byVin = new Map(comparisons.map((c) => [c.vin, c]));
  const chosen = new Set(demo.vins);
  const toggle = (vin: string) => update(demo.id, { vins: chosen.has(vin) ? demo.vins.filter((v) => v !== vin) : demo.vins.length >= MAX_VINS ? demo.vins : [...demo.vins, vin] });
  const count = demo.vins.length;
  const blocked = count < MIN_VINS ? `Choose at least ${MIN_VINS} new vehicles (${count} chosen).` : null;
  const focusVin = sp.get("vin") ?? demo.vins[0] ?? vehicles[0]?.vin;
  const focus = focusVin ? byVin.get(focusVin) : undefined;
  const openRow = focus?.rows.find((r) => r.rooftopId === sp.get("rival"));
  const matrix = coverageMatrix(comparisons.filter((c) => chosen.has(c.vin)), rivals);

  return (
    <div className="flex flex-col gap-6">
      <div role="tablist" aria-label="Vehicle views" className="inline-flex w-fit rounded-xl border border-adm-border bg-adm-surface p-1">
        {VIEWS.map((v) => (
          <button key={v.key} role="tab" aria-selected={view === v.key} onClick={() => setParam("view", v.key)} className={cn("h-9 rounded-lg px-3 text-[14px] font-semibold", view === v.key ? "bg-[#1253DD] text-white" : "text-adm-ink hover:bg-adm-workspace")}>{v.label}</button>
        ))}
      </div>

      {view === "select" && (
        <Panel id="vehicles-h" title={`New ${dealer.oem} vehicles`} description={`Choose ${MIN_VINS} to ${MAX_VINS}. New vehicles only. ${count} chosen.`}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-adm-workspace px-4 py-3">
            <p className="text-sm font-semibold tabular-nums">{count} new vehicles · {rivals.length} watched dealers</p>
            <button type="button" className="text-sm font-semibold text-adm-primary underline-offset-4 hover:underline" onClick={() => setParam("view", "matrix")}>Review coverage matrix</button>
          </div>
          <ul className="divide-y divide-adm-divider rounded-xl border border-adm-border">
            {vehicles.map((v) => {
              const c = byVin.get(v.vin)!;
              return (
                <li key={v.vin} className={cn("flex items-center gap-3 px-4 py-3", chosen.has(v.vin) && "bg-adm-selected/40")}>
                  <Checkbox className="h-5 w-5" checked={chosen.has(v.vin)} onCheckedChange={() => toggle(v.vin)} aria-label={`Include ${v.label}`} disabled={!chosen.has(v.vin) && count >= MAX_VINS} />
                  {v.imageUrl && <img src={v.imageUrl} alt="" className="hidden h-10 w-16 rounded-md object-contain sm:block" loading="lazy" />}
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold">{v.label}</span>
                    <span className="block text-[13px] text-adm-muted tabular-nums">VIN {vinTail(v.vin)} · Stock {v.stock} · {v.exterior}</span>
                  </span>
                  <span className="hidden w-40 text-right text-[13px] tabular-nums sm:block">{c.matchedRivals} of {c.watchedRivals} rivals matched</span>
                  <span className="w-24 text-right text-[15px] font-semibold tabular-nums">{money(v.priceCents)}</span>
                  <button className="text-[13px] font-semibold text-adm-primary hover:underline" onClick={() => { const n = new URLSearchParams(sp); n.set("view", "evidence"); n.set("vin", v.vin); setSp(n, { replace: true }); }}>Evidence</button>
                </li>
              );
            })}
          </ul>
        </Panel>
      )}

      {view === "evidence" && focus && (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(180px,.75fr)_minmax(0,1.5fr)_minmax(0,1.15fr)]">
          <Panel id="active-vins-h" title={`Active vehicles (${demo.vins.length})`}>
            <ul className="divide-y divide-adm-divider">{demo.vins.map(vin => { const c = byVin.get(vin); if (!c) return null; return <li key={vin}><button type="button" aria-pressed={focus.vin === vin} onClick={() => { const n = new URLSearchParams(sp); n.set("vin", vin); n.delete("rival"); setSp(n, { replace: true }); }} className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-3 text-left", focus.vin === vin ? "bg-adm-selected text-adm-primary" : "hover:bg-adm-workspace")}><CarFront className="size-6 shrink-0" aria-hidden="true" /><span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold">{c.label}</span><span className="block text-xs text-adm-muted">{c.matchedRivals > 0 ? "Comparable listing observed" : "No qualified match"} · {vinTail(vin)}</span></span><ChevronRight className="size-4 shrink-0" aria-hidden="true" /></button></li>; })}</ul>
          </Panel>
          <Panel id="evidence-h" title={`Inspect match quality for ${focus.label}`} description={`${rankSentence(focus)}. ${focus.matchedRivals} of ${focus.watchedRivals} watched rivals matched. ${gapSentence(focus)}.`}
            action={
              <label className="flex items-center gap-2 text-[13px]">
                <span className="text-adm-muted">VIN</span>
                <select className="h-9 rounded-lg border border-adm-border bg-adm-surface px-2 text-[14px]" value={focus.vin} onChange={(e) => { const n = new URLSearchParams(sp); n.set("vin", e.target.value); n.delete("rival"); setSp(n, { replace: true }); }}>
                  {demo.vins.map((vin) => <option key={vin} value={vin}>{byVin.get(vin)?.label} {vinTail(vin)}</option>)}
                </select>
              </label>
            }>
            <div className={cn("mb-3 rounded-lg p-3 text-sm", focus.matchedRivals > 0 ? "bg-adm-success-bg text-adm-success" : "bg-adm-workspace text-adm-muted")}><p className="font-semibold">{focus.matchedRivals > 0 ? "Comparable build observed" : "No qualified match"}</p><p>Advertised offer terms still require verification.</p></div>
            <ComparisonList cmp={focus} variant="admin" onOpen={(r) => setParam("rival", r.rooftopId)} openId={openRow?.rooftopId} />
            <p className="mt-3 text-[12px] text-adm-muted">Advertised prices, fees not verified on every side. Sample data.</p>
          </Panel>
          <Panel id="drill-h" title={openRow ? openRow.name : "Offer evidence"} description={openRow ? (openRow.matched ? `Ranked #${openRow.rank}` : "Watched, not ranked") : "Choose a rival in the list to see its evidence."}>
            {openRow ? <EvidencePanel row={openRow} variant="admin" sample /> : <p className="text-[14px] text-adm-muted">No listing chosen.</p>}
          </Panel>
        </div>
      )}

      {view === "matrix" && (
        <Panel id="matrix-h" title="Coverage by VIN and rival" description="Whether each watched dealer has a comparable listing for each chosen vehicle.">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-separate border-spacing-0 text-[13px]">
              <thead>
                <tr>
                  <th scope="col" className="sticky left-0 bg-adm-surface px-3 py-2 text-left font-semibold">Vehicle</th>
                  {matrix.rivals.map((r) => <th key={r.id} scope="col" className="px-2 py-2 text-left font-semibold">{r.name}</th>)}
                  <th scope="col" className="px-2 py-2 text-right font-semibold">Matched</th>
                </tr>
              </thead>
              <tbody>
                {matrix.rows.map((row) => (
                  <tr key={row.vin} className="border-t border-adm-divider">
                    <th scope="row" className="sticky left-0 bg-adm-surface px-3 py-2 text-left font-semibold">{row.label} <span className="font-normal text-adm-muted">{vinTail(row.vin)}</span></th>
                    {row.cells.map((c, i) => <td key={i} className="px-2 py-2"><span className={cn("inline-block rounded-md px-2 py-1 font-semibold", CELL[c].cls)}>{CELL[c].text}</span></td>)}
                    <td className="px-2 py-2 text-right font-semibold tabular-nums">{row.cells.filter((c) => c === "matched").length} of {row.cells.length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex flex-wrap gap-2"><Pill tone="ok">Matched: comparable build observed</Pill><Pill tone="warn">No match: observed, build differs</Pill><Pill tone="info">Not observed: no listing or no fresh feed</Pill></div>
        </Panel>
      )}

      <StepFooter back={`${base}/demos/${demo.id}/competitors`} next={`${base}/demos/${demo.id}/generate`} blocked={blocked} note={`${count} vehicles chosen`} />
    </div>
  );
}
