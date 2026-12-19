import { useState } from "react";
import { Search, Lock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { useStudioSource } from "../studioSource";
import { useStudioStore, type Demo } from "../studioStore";
import { Panel, Pill, StepFooter } from "./ui";

export function DealerStep({ demo }: { demo: Demo }) {
  const src = useStudioSource();
  const { update, base } = useStudioStore();
  const [q, setQ] = useState(demo.dealer ? "" : "Scranton");
  const results = src.dealers(q);
  const d = demo.dealer;
  const blocked = !d ? "Choose the prospect rooftop." : !d.rooftopConfirmed ? "Confirm the rooftop." : !d.oemConfirmed ? "Confirm the franchise." : null;
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
      <Panel id="dealer-search" title="Find the prospect dealer" description="Search the rooftop directory by name, city or franchise.">
        <label className="relative block">
          <span className="sr-only">Search dealers</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-adm-muted" aria-hidden="true" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} className="h-11 pl-10" placeholder="Dealer name, city or franchise" />
        </label>
        <ul className="mt-4 divide-y divide-adm-divider rounded-xl border border-adm-border" aria-label="Matching rooftops">
          {results.length === 0 && <li className="px-4 py-6 text-center text-[14px] text-adm-muted">No rooftop matches "{q}".</li>}
          {results.map((r) => {
            const chosen = d?.id === r.id;
            return (
              <li key={r.id}>
                <button type="button" onClick={() => update(demo.id, { dealer: { ...r, rooftopConfirmed: false, oemConfirmed: false } })} aria-pressed={chosen}
                  className={cn("flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-adm-workspace focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-adm-primary", chosen && "bg-adm-selected")}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold">{r.name}</span>
                    <span className="block text-[13px] text-adm-muted">{r.city}, {r.state} · {r.oem}</span>
                  </span>
                  {chosen ? <Pill tone="info">Selected</Pill> : <span className="text-[13px] font-semibold text-adm-primary">Choose</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </Panel>
      <Panel id="dealer-confirm" title="Confirm the rooftop" description="Nothing is generated until the rooftop and franchise are confirmed.">
        {!d ? <p className="text-[14px] text-adm-muted">Choose a dealer to confirm it.</p> : (
          <div className="flex flex-col gap-4">
            <div>
              <p className="text-[18px] font-semibold">{d.name}</p>
              <p className="text-[14px] text-adm-muted">{d.city}, {d.state}</p>
            </div>
            <label className="flex items-start gap-3">
              <Checkbox className="mt-0.5 h-5 w-5" checked={d.rooftopConfirmed} onCheckedChange={(v) => update(demo.id, { dealer: { ...d, rooftopConfirmed: v === true } })} />
              <span className="text-[14px]"><span className="font-semibold">This is the rooftop</span><span className="block text-adm-muted">{d.name}, {d.city}, {d.state}</span></span>
            </label>
            <label className="flex items-start gap-3">
              <Checkbox className="mt-0.5 h-5 w-5" checked={d.oemConfirmed} onCheckedChange={(v) => update(demo.id, { dealer: { ...d, oemConfirmed: v === true } })} />
              <span className="text-[14px]"><span className="font-semibold">Franchise: {d.oem}</span><span className="block text-adm-muted">Competitors and vehicles are limited to {d.oem}.</span></span>
            </label>
            <div className="rounded-xl border border-dashed border-adm-border p-4">
              <p className="flex items-center gap-2 text-[13px] font-semibold"><Lock className="h-5 w-5 text-adm-muted" aria-hidden="true" />Internal prospect contact</p>
              {d.contact ? (
                <p className="mt-1 text-[14px]">{d.contact.name}, {d.contact.title}<span className="block text-adm-muted">{d.contact.email} · {d.contact.phone}</span></p>
              ) : <p className="mt-1 text-[14px] text-adm-muted">No contact on file.</p>}
              <p className="mt-2 text-[12px] text-adm-muted">Kept in the Studio only. Never part of a snapshot, page or image.</p>
            </div>
          </div>
        )}
      </Panel>
      <div className="xl:col-span-2"><StepFooter back={base} next={`${base}/demos/${demo.id}/competitors`} blocked={blocked} /></div>
    </div>
  );
}
