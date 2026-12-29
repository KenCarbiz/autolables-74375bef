import { Card, Panel } from "@/components/platformConsole/ui";
import { CLEAN_START_PREVIEW } from "@/lib/marketpass/cleanStartPreview";
import type { CommandCenterData } from "@/lib/marketpass/commandCenter";

// A read-only checklist, not the release authorization authority.
const cameraRequirements=[
 {id:"mp-locked-straight",label:"MarketPASS locked straight-wheel"},
 {id:"ri-signature-straight",label:"Retail Signature straight-wheel"},
 {id:"ri-sport-turned",label:"Retail Sport turned-wheel"},
 {id:"customer-room",label:"Independent Customer Room"},
];
export function ArtworkReadiness({data}:{data:CommandCenterData}){
 const {state,diagnostics,compositions}=data;
 const cameras=cameraRequirements.map(r=>{
  const p=r.id==="customer-room"?undefined:compositions?.cameraProfiles.find(x=>x.id===r.id);
  const fingerprint=p?.calibrationFingerprint;
  const reported=!!p && p.calibration==="calibrated" && !!p.geometry && typeof fingerprint==="string" && /^[a-f0-9]{64}$/.test(fingerprint);
  return {...r,revision:p?.revision??"Unknown",status:r.id==="customer-room"?"Independent design held":reported?"Calibration reported; evidence acceptance required":p?.calibration==="pending-spec"?"Measurement pending":"Unknown or incomplete calibration"};
 });
 const gates=[
  ["Camera calibration","Held","Measured geometry, independent evidence approval and current revision required."],
  ["OEM configuration evidence","Not connected","Authoritative catalog and exact VIN configuration coverage not available from this projection."],
  ["OEM background approval","Not connected","Exact OEM, scene, native geometry and current approved master required."],
  ["Native screen coverage","Planning only",CLEAN_START_PREVIEW.profileRows+" pinned native requirements; not a count of stored or approved files."],
  ["Private storage verification","Not connected","Latest physical readback and lineage required; approval alone is insufficient."],
  ["Generation authorization","Held","Owner authorization, certified provider, budget and current slot required."],
  ["Customer distribution","Held","Independent hosted acceptance, entitlement and publication authorization required."],
 ];
 return <div className="flex flex-col gap-[22px]">
  <Panel id="mp-readiness-summary" title="Artwork readiness and authorization" helper="Read-only release checklist. It does not grant permission, approve an asset, or assert live production readiness.">
   <p role="status" className="mt-3 rounded-md border border-[#D7E1ED] p-3 font-bold">Release clearance: Held</p>
   <p className="mt-2 text-sm">Reported paid generation: {state.platform.paidGeneration?"On":"Off"} · reported delivery: {state.platform.delivery?"On":"Off"} · publication gate: {state.publicationGate}.</p>
   <p className="mt-2 text-sm text-[#52677C]">Server observation: {state.asOf}. Even an enabled switch or a reported calibration is not a release approval.</p>
   {(state.policy.emergencyShutdown||diagnostics.emergencyShutdown)&&<p role="alert" className="mt-2 font-semibold text-[#B42332]">Emergency shutdown is engaged.</p>}
  </Panel>
  <Panel id="mp-readiness-gates" title="Required release evidence" helper="Missing authority remains held; no inferred approval or storage state.">
   <section aria-label="Artwork release gates" className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{gates.map(([label,status,note])=><Card as="div" key={label} className="p-4"><h3 className="font-bold">{label}</h3><p className="mt-1 text-sm font-semibold">{status}</p><p className="mt-2 text-xs text-[#52677C]">{note}</p></Card>)}</section>
  </Panel>
  <Panel id="mp-readiness-camera" title="Camera evidence requirements" helper="Reported camera records are not an independently verified measurement packet. Customer Room cannot inherit MarketPASS geometry.">
   <section aria-label="Camera readiness" className="mt-3 grid gap-3 sm:grid-cols-2">{cameras.map(c=><Card as="div" key={c.id} className="p-3"><h3 className="font-bold">{c.label}</h3><p className="mt-1 text-sm">{c.status}</p><p className="mt-1 text-xs text-[#52677C]">Reported revision: {c.revision}</p></Card>)}</section>
  </Panel>
  <Panel id="mp-readiness-coverage" title="Initial artwork coverage" helper="Pinned clean-start planning scope; actual generation, OEM catalogs and live storage remain separate.">
   <section aria-label="Coverage readiness" className="mt-3 grid gap-3 sm:grid-cols-3">{CLEAN_START_PREVIEW.groups.map(g=><Card as="div" key={g.name} className="p-3"><h3 className="font-bold">{g.name}</h3><p className="mt-1 text-xl font-bold">{g.rows}</p><p className="text-xs">Planned native requirements</p><p className="mt-2 text-sm">{g.status}</p></Card>)}</section>
  </Panel>
 </div>;
}
