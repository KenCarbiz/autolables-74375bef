import { useState } from "react";
import { RADIUS_PRESETS, MAX_RADIUS_MILES, validRadius } from "@/lib/autospy/directory";
import { useSearchParams } from "react-router-dom";
import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { SideDrawer } from "@/components/product";
import { StudioMarketMap } from "@/components/autospyStudio/StudioMarketMap";
import { when } from "@/components/autospyStudio/format";
import { MAX_COMPETITORS, MIN_COMPETITORS } from "@/lib/autospyStudio/snapshot";
import type { StudioCompetitor } from "@/lib/autospyStudio/types";
import { useStudioSource } from "../studioSource";
import { useStudioStore, type Demo } from "../studioStore";
import { Panel, Pill, StepFooter } from "./ui";

const RADII = RADIUS_PRESETS;
const VIEWS = [{ key: "radius", label: "Radius" }, { key: "list", label: "List" }, { key: "map", label: "Map" }] as const;

export const feedPill = (c: StudioCompetitor) =>
  c.feed === "observed" ? <Pill tone="ok">Observed</Pill> : c.feed === "stale" ? <Pill tone="warn">Not refreshed</Pill> : <Pill tone="bad">No feed</Pill>;

export function CompetitorStep({ demo }: { demo: Demo }) {
  const src = useStudioSource();
  const { update, base } = useStudioStore();
  const [sp, setSp] = useSearchParams();
  const [customRadius,setCustomRadius]=useState(String(demo.radiusMiles));
  const customValue=validRadius(customRadius);
  const view = (sp.get("view") ?? "radius") as (typeof VIEWS)[number]["key"];
  const dealer = demo.dealer!;
  const all = [...src.competitors(dealer)].sort((a, b) => a.distanceMiles - b.distanceMiles);
  const inRadius = all.filter((c) => c.distanceMiles <= demo.radiusMiles);
  const shown = view === "radius" ? inRadius : all;
  const selected = new Set(demo.competitorIds);
  const toggle = (id: string) => {
    const next = selected.has(id) ? demo.competitorIds.filter((x) => x !== id) : demo.competitorIds.length >= MAX_COMPETITORS ? demo.competitorIds : [...demo.competitorIds, id];
    update(demo.id, { competitorIds: next });
  };
  const detail = all.find((c) => c.id === sp.get("rival"));
  const setParam = (k: string, v: string | null) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const pinNumber = new Map(all.map((competitor, index) => [competitor.id, index + 1]));
  const mapPoints = shown.map((competitor) => ({
    ...competitor,
    number: pinNumber.get(competitor.id),
    selected: selected.has(competitor.id),
    muted: competitor.feed !== "observed",
    note: competitor.feed === "observed" ? undefined : "not observed",
  }));
  const chosen = all.filter((c) => selected.has(c.id));
  const weak = chosen.filter((c) => c.feed !== "observed");
  const count = demo.competitorIds.length;
  const blocked = count < MIN_COMPETITORS ? `Choose at least ${MIN_COMPETITORS} competitors (${count} chosen).` : count > MAX_COMPETITORS ? `Choose at most ${MAX_COMPETITORS}.` : null;
  const replacements = all.filter((c) => !selected.has(c.id) && c.feed === "observed");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3"><div className="rounded-lg border border-adm-border bg-adm-surface px-4 py-2"><p className="text-xs text-adm-muted">Brand</p><p className="font-semibold">{dealer.oem}</p></div><label className="flex flex-col gap-1 rounded-lg border border-adm-border bg-adm-surface px-3 py-1.5 text-xs text-adm-muted">Radius<select value={demo.radiusMiles} onChange={e => { const n=validRadius(e.target.value); if(n!==null){update(demo.id,{radiusMiles:n});setCustomRadius(String(n));} }} className="min-h-7 bg-transparent text-sm font-semibold text-adm-ink">{Array.from(new Set([...RADII, ...(validRadius(demo.radiusMiles)!==null?[demo.radiusMiles]:[])])).sort((a,b) => a-b).map(r => <option key={r} value={r}>{r}-mile radius</option>)}</select></label><label className="flex flex-col gap-1 text-xs text-adm-muted">Custom miles<input type="number" min={1} max={MAX_RADIUS_MILES} step={1} value={customRadius} onChange={e=>setCustomRadius(e.target.value)} aria-invalid={customValue===null} className="w-28 rounded border border-adm-divider bg-adm-surface px-2 py-1 text-sm"/></label><Button type="button" variant="outline" disabled={customValue===null} onClick={()=>{if(customValue!==null)update(demo.id,{radiusMiles:customValue})}}>Apply radius</Button></div>
        <p className="text-sm font-semibold tabular-nums">{count} selected of {MAX_COMPETITORS} maximum</p>
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <Panel
          id="competitors-h"
          title={`Same-brand competitors: ${dealer.oem} only`}
          description={`Choose ${MIN_COMPETITORS} to ${MAX_COMPETITORS} dealers to watch. ${count} chosen.`}
          action={
            <div role="tablist" aria-label="Choose by" className="inline-flex rounded-xl border border-adm-border p-1">
              {VIEWS.map((v) => (
                <button key={v.key} role="tab" aria-selected={view === v.key} onClick={() => setParam("view", v.key)} className={cn("h-9 rounded-lg px-3 text-[14px] font-semibold", view === v.key ? "bg-[#1253DD] text-white" : "text-adm-ink hover:bg-adm-workspace")}>{v.label}</button>
              ))}
            </div>
          }
        >
          <p className="mb-3 text-xs text-adm-muted">{inRadius.length} {dealer.oem} dealers within {demo.radiusMiles} miles. Changing radius does not remove watched dealers.</p>
            <div className="overflow-hidden rounded-xl border border-adm-border"><div aria-hidden="true" className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] gap-3 bg-adm-workspace px-4 py-3 text-xs font-semibold uppercase tracking-wide text-adm-muted"><span>Watch</span><span>Dealer / distance</span><span>Coverage</span></div><ul className="divide-y divide-adm-divider">
              {shown.map((c) => (
                <li key={c.id} className="flex items-center gap-3 px-4 py-3">
                  <Checkbox className="h-5 w-5" checked={selected.has(c.id)} onCheckedChange={() => toggle(c.id)} aria-label={`Watch ${c.name}`} disabled={!selected.has(c.id) && count >= MAX_COMPETITORS} />
                  <span aria-hidden="true" className={cn("grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums", selected.has(c.id) ? "bg-adm-primary text-white" : "bg-adm-workspace text-adm-muted")}>{pinNumber.get(c.id)}</span>
                  <button className="min-w-0 flex-1 text-left" onClick={() => setParam("rival", c.id)}>
                    <span className="block text-[15px] font-semibold hover:underline">{c.name}</span>
                    <span className="block text-[13px] text-adm-muted tabular-nums">{c.distanceMiles.toFixed(1)} mi (sample) · {c.newVehicleCount ?? "Unknown"} new vehicles</span>
                  </button>
                  {feedPill(c)}
                </li>
              ))}
            </ul></div>
        </Panel>
        <Panel id="watch-h" title="Market map" description="Pin numbers match the competitor list.">
          <div className="mb-5 w-full"><StudioMarketMap
              label={`${demo.radiusMiles} mi · ${dealer.name}`}
              center={dealer}
              radiusMiles={demo.radiusMiles}
              points={mapPoints}
              onToggle={toggle}
            /></div>
          <h3 className="mb-3 text-sm font-semibold">Watch list</h3>
          {weak.length > 0 && <a href="#recovery-h" className="mb-4 inline-flex min-h-9 items-center gap-2 text-sm font-semibold text-adm-primary hover:underline">Review {weak.length} coverage {weak.length === 1 ? "exception" : "exceptions"}</a>}
          <ol className="flex flex-col gap-2">
            {chosen.map((c) => (
              <li key={c.id} className="flex items-center gap-3">
                <span className="w-5 text-[13px] text-adm-muted tabular-nums">{pinNumber.get(c.id)}</span>
                <button className="min-w-0 flex-1 truncate text-left text-[14px] font-semibold hover:underline" onClick={() => setParam("rival", c.id)}>{c.name}</button>
                {feedPill(c)}
              </li>
            ))}
            {chosen.length === 0 && <li className="text-[14px] text-adm-muted">No dealers chosen yet.</li>}
          </ol>
        </Panel>
      </div>

      {weak.length > 0 && (
        <Panel id="recovery-h" title="Coverage recovery" description="These watched dealers were not observed recently. A demo with them shows partial coverage and never an all-clear.">
          <ul className="flex flex-col gap-3">
            {weak.map((c) => (
              <li key={c.id} className="flex flex-col gap-2 rounded-xl border border-adm-border p-4 sm:flex-row sm:items-center">
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">{c.name}</span>
                  <span className="block text-[13px] text-adm-muted">{c.feed === "stale" ? `Last observed ${when(c.lastObservedAt)} (sample)` : "No inventory feed found"}</span>
                </span>
                <div className="flex flex-wrap gap-2">
                  {replacements[0] && <Button variant="outline" className="h-9" onClick={() => update(demo.id, { competitorIds: demo.competitorIds.map((x) => (x === c.id ? replacements[0].id : x)) })}>Replace with {replacements[0].name}</Button>}
                  <Button variant="outline" className="h-9" onClick={() => toggle(c.id)}>Remove</Button>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <StepFooter back={`${base}/demos/${demo.id}/dealer`} next={`${base}/demos/${demo.id}/vehicles`} blocked={blocked} note={weak.length ? `${weak.length} watched dealer${weak.length > 1 ? "s" : ""} without fresh coverage` : `${count} dealers chosen`} />

      {detail && (
        <SideDrawer label={detail.name} onClose={() => setParam("rival", null)}>
          <div className="flex flex-col gap-4 p-5">
            <button className="self-end text-[14px] font-semibold text-adm-primary hover:underline" onClick={() => setParam("rival", null)}>Close</button>
            <div>
              <h2 className="text-[20px] font-semibold">{detail.name}</h2>
              <p className="text-[14px] text-adm-muted">{detail.oem} · {detail.distanceMiles.toFixed(1)} mi from {dealer.name} (sample)</p>
            </div>
            <dl className="grid grid-cols-2 gap-3 text-[14px]">
              <div><dt className="text-adm-muted">Inventory</dt><dd className="font-semibold">{feedPill(detail)}</dd></div>
              <div><dt className="text-adm-muted">Last observed</dt><dd className="font-semibold tabular-nums">{when(detail.lastObservedAt)}</dd></div>
              <div><dt className="text-adm-muted">New vehicles listed</dt><dd className="font-semibold tabular-nums">{detail.newVehicleCount ?? "Unknown"}</dd></div>
              <div><dt className="text-adm-muted">Franchise</dt><dd className="font-semibold">{detail.oem}</dd></div>
            </dl>
            <p className="text-[12px] text-adm-muted">Sample data. Counts and times are fixtures, not observations.</p>
            <Button className="h-10" onClick={() => toggle(detail.id)} disabled={!selected.has(detail.id) && count >= MAX_COMPETITORS}>{selected.has(detail.id) ? "Stop watching" : "Watch this dealer"}</Button>
          </div>
        </SideDrawer>
      )}
    </div>
  );
}
