import {useEffect,useState} from "react";
import {Panel,Card} from "@/components/platformConsole/ui";
import {supabase} from "@/integrations/supabase/client";
import {parseGenerationEvidence,type GenerationEvidence} from "@/lib/marketpass/generationEvidence";
import {parseInfinitiGenerationReview,type InfinitiGenerationReview} from "@/lib/marketpass/infinitiGenerationReview";
export function GenerationEvidencePanel({fixture}:{fixture:boolean}){
 const enabled=!fixture&&import.meta.env.VITE_MARKETPASS_IMAGE_STUDIO_ROUTE==="on"&&import.meta.env.VITE_MARKETPASS_GENERATION_EVIDENCE_ROUTE==="on";
 const [evidence,setEvidence]=useState<GenerationEvidence|null>(null);
 const [infiniti,setInfiniti]=useState<InfinitiGenerationReview|null>(null);
 const [status,setStatus]=useState("Not connected");
 useEffect(()=>{
  let active=true;
  setEvidence(null);setInfiniti(null);setStatus(enabled?"Reading server evidence":"Not connected");
  if(enabled)void(async()=>{
   try{
    // Proposed authenticated, Super Admin-checked RPC; no browser-supplied actor, scope or role.
    const {data,error}=await supabase.rpc("mp_admin_generation_projection" as never,{p_version:"v1"} as never);
    if(!active)return;
    const parsed=error?null:parseGenerationEvidence(data);
    setEvidence(parsed);setInfiniti(parsed?parseInfinitiGenerationReview(data):null);setStatus(parsed?"Server evidence received":"Unavailable or rejected");
   }catch{if(active)setStatus("Unavailable or rejected");}
  })();
  return()=>{active=false};
 },[enabled]);
 const e=enabled?evidence:null;
 return <Panel id="mp-generation-evidence" title="Generation authority evidence" helper="Versioned read-only server projection. These observations never grant release authorization.">
  <p role="status" className="mt-3 font-semibold">{enabled?status:"Not connected"}</p>
  {!e?<p className="mt-2 text-sm">Live generation evidence is unknown until the separately gated Super Admin RPC is available and validated.</p>:<>
   <p className="mt-2 text-sm">As of {e.asOf} · mode {e.mode} · provider {e.providerLocked?"locked":"lock not reported"} · historical exclusions {e.exclusionsImported?"reported imported":"not confirmed"}</p>
   {e.emergencyStop&&<p role="alert" className="mt-2 font-semibold">Emergency stop engaged</p>}
   <section aria-label="Generation evidence counts" className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
    {[["Approved background records",e.backgrounds],["Library records",e.libraryRecords],["Reported usable library records",e.usableLibraryRecords],...e.jobs.map(j=>["Jobs: "+j.state,j.count] as const)].map(([label,value])=><Card as="div" key={label} className="p-3"><p className="text-sm">{label}</p><p className="font-bold text-xl">{value}</p></Card>)}
   </section>
   <h3 className="mt-4 font-bold">Release blockers</h3>
   {e.blockers.length?<ul className="mt-2 list-disc pl-5 text-sm">{e.blockers.map((b,i)=><li key={b.id+"/"+i}>{b.id}: {b.detail}</li>)}</ul>:<p className="text-sm">No blockers returned; this does not establish release clearance.</p>}
   <h3 className="mt-4 font-bold">Camera evidence</h3><ul className="text-sm">{e.cameras.map(c=><li key={c.profile}>{c.profile}: {c.ready?"Reported ready":"Held"}</li>)}</ul>
   <h3 className="mt-4 font-bold">OEM catalog coverage</h3><ul className="text-sm">{e.oems.map(o=><li key={o.oem}>{o.oem}: {o.pinnedCatalogs} pinned catalogs · {o.configurations} configurations</li>)}</ul>
   <section aria-label="INFINITI MarketPASS library observations" className="mt-4">
    <h3 className="font-bold">INFINITI MarketPASS library observations</h3>
    {infiniti?<><p className="mt-1 text-sm">Server-reported library records only. Approved and reported usable does not establish delivery or release authorization.</p>
      <ul className="mt-2 text-sm">{infiniti.byKind.map(k=><li key={k.kind}>{k.kind}: {k.reported} reported · {k.approvedUsable} approved and reported usable</li>)}</ul>
      <p className="mt-2 text-sm">INFINITI, all destinations: {infiniti.allDestinationPinnedCatalogCount} pinned catalogs · {infiniti.allDestinationConfigurationCount} configurations</p></>:<p className="text-sm">Scoped library observations unavailable or rejected.</p>}
    <p className="mt-1 text-sm font-semibold">Verified rooftop delivery coverage: unknown</p>
   </section>
   <h3 className="mt-4 font-bold">Budget ledger (USD cents)</h3>{e.budgets.length?<ul className="text-sm">{e.budgets.map(b=><li key={b.period}>{b.period}: cap {b.cap} · reserved {b.reserved} · settled {b.settled}{b.frozen?" · Frozen":""}</li>)}</ul>:<p className="text-sm">No budget records returned.</p>}
   <h3 className="mt-4 font-bold">Missing artwork</h3>{e.missing.length?<ul className="text-sm">{e.missing.map((m,i)=><li key={i}>{m.oem} {m.year} {m.model}: {m.slots} missing slots</li>)}</ul>:<p className="text-sm">No missing-artwork records returned; catalog completeness is not implied.</p>}
  </>}
 </Panel>
}
