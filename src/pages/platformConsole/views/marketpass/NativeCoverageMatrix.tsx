import { useMemo, useState } from "react";
import { Panel } from "@/components/platformConsole/ui";
import { CLEAN_START_PREVIEW } from "@/lib/marketpass/cleanStartPreview";

const OEM_LABELS = {infiniti:"INFINITI",nissan:"Nissan",hyundai:"Hyundai",volkswagen:"Volkswagen"} as const;

export function NativeCoverageMatrix() {
 const [oem,setOem]=useState("infiniti");
 const [destination,setDestination]=useState("all");
 const rows=useMemo(()=>CLEAN_START_PREVIEW.coverageRows.filter(r=>(oem==="all"||r.oem===oem)&&(destination==="all"||r.destination===destination)),[oem,destination]);
 const selectClass="mt-1 block min-h-11 w-full rounded-md border border-[#D7E1ED] bg-white px-3";
 return <Panel id="mp-native-coverage-matrix" title="OEM native artwork coverage" helper="Read-only requirements from the pinned design manifest. No live inventory, stored asset, approval or generation status is inferred.">
  <div className="mt-3 grid gap-3 sm:grid-cols-2">
   <label className="text-sm font-semibold">Manufacturer<select className={selectClass} value={oem} onChange={e=>setOem(e.target.value)}><option value="all">All manufacturers</option>{CLEAN_START_PREVIEW.oems.map(id=><option key={id} value={id}>{OEM_LABELS[id]}</option>)}</select></label>
   <label className="text-sm font-semibold">Artwork destination<select className={selectClass} value={destination} onChange={e=>setDestination(e.target.value)}><option value="all">All destinations</option>{CLEAN_START_PREVIEW.groups.map(g=><option key={g.name} value={g.name}>{g.name}</option>)}</select></label>
  </div>
  <p role="status" className="mt-3 text-sm">{rows.length} of {CLEAN_START_PREVIEW.profileRows} planned native requirements displayed</p>
  <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable native coverage requirements">
   <table aria-label="OEM native coverage requirements" className="w-full min-w-[720px] border-collapse text-left text-sm">
    <thead><tr className="border-b border-[#D7E1ED] text-[#52677C]">{["OEM","Destination","Background version","Native profile","Dimensions","Readiness"].map(h=><th key={h} scope="col" className="p-2">{h}</th>)}</tr></thead>
    <tbody>{rows.map(r=><tr key={r.id} className="border-b border-[#D7E1ED]"><td className="p-2 font-semibold">{OEM_LABELS[r.oem]}</td><td className="p-2">{r.destination}</td><td className="p-2">{r.version}</td><td className="p-2 break-all">{r.deviceProfile}</td><td className="p-2 whitespace-nowrap tabular-nums">{r.width} × {r.height}</td><td className="p-2"><span className="font-semibold">Held</span><p className="text-xs text-[#52677C]">{r.hold}</p></td></tr>)}</tbody>
   </table>
  </div>
  <p className="mt-3 text-xs text-[#52677C]">All entries are requirements, not finished images. Vehicle catalog coverage, live approved assets and storage occupancy remain unknown. No generation, approval, or publication action is available here.</p>
 </Panel>;
}
