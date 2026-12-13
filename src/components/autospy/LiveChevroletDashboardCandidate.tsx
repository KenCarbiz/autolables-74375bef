import {useEffect,useState} from "react";
import type {AutospyScope} from "@/lib/autospy/contracts";
import type {LiveDashboardData} from "@/lib/autospy/liveChevroletDashboardCandidate";

type Props={scope:AutospyScope;userId:string;load:()=>Promise<unknown>};
const money=(v:number|null|undefined)=>v==null?"—":new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(v/100);
const labels={above_lowest:"Above lowest",at_lowest:"Tied at lowest",below_lowest:"Below lowest",insufficient_evidence:"Needs evidence"} as const;
const isCurrent=(data:LiveDashboardData,scope:AutospyScope,at:number)=>data.schema==="autospy-live-dashboard-candidate/1"&&data.scope?.tenantId===scope.tenantId&&data.scope?.rooftopId===scope.rooftopId&&data.scope?.oem===scope.oem&&scope.oem==="CHEVROLET"&&Date.parse(data.asOf)<=at&&Date.parse(data.validUntil)>at&&Date.parse(data.validUntil)-Date.parse(data.asOf)<=15000&&Array.isArray(data.rows)&&!!data.totals&&!!data.coverage&&!!data.dealerNames&&data.strategicRecommendations==="not_authorized";

// Candidate only; mount under authenticated, rooftop-authorized navigation.
// A new user/store key creates a fresh instance and discards the old response.
// No sample fallback, local persistence or client-side price/rank recomputation.
export function LiveChevroletDashboardCandidate(props:Props){
 return <ScopedDashboard key={JSON.stringify([props.userId,props.scope.tenantId,props.scope.rooftopId,props.scope.oem])} {...props}/>;
}
function ScopedDashboard({scope,userId,load}:Props){
 const [data,setData]=useState<LiveDashboardData|null>(null),[state,setState]=useState<"loading"|"ready"|"unavailable"|"expired">("loading"),[attempt,setAttempt]=useState(0);
 const [search,setSearch]=useState(""),[filter,setFilter]=useState("all"),[expanded,setExpanded]=useState<string|null>(null);
 useEffect(()=>{
  let alive=true;let timer:ReturnType<typeof setTimeout>|undefined;
  setData(null);setExpanded(null);setState("loading");
  if(!userId||scope.oem!=="CHEVROLET"){setState("unavailable");return;}
  const hide=()=>{if(document.visibilityState!=="visible"){if(timer)clearTimeout(timer);setData(null);setExpanded(null);setState("expired");alive=false;}};
  document.addEventListener("visibilitychange",hide);
  Promise.resolve().then(load).then(raw=>{
   if(!alive)return;
   const d=raw as LiveDashboardData;
   const at=Date.now();
   if(!d||!isCurrent(d,scope,at)){setState("unavailable");return;}
   setData(d);setState("ready");
   timer=setTimeout(()=>{if(alive){setData(null);setExpanded(null);setState("expired");}},Math.max(0,Date.parse(d.validUntil)-at));
  }).catch(()=>{if(alive){setData(null);setState("unavailable");}});
  return()=>{alive=false;if(timer)clearTimeout(timer);document.removeEventListener("visibilitychange",hide);};
 },[userId,scope.tenantId,scope.rooftopId,scope.oem,load,attempt]);
 const current=data&&state==="ready"&&isCurrent(data,scope,Date.now())?data:null;
 const refresh=()=>{setData(null);setExpanded(null);setState("loading");setAttempt(n=>n+1);};
 const rows=current?.rows.filter(r=>(filter==="all"||r.position===filter)&&[r.stockNumber,r.vin,r.model,r.trim].join(" ").toLowerCase().includes(search.trim().toLowerCase()))??[];
 return <section aria-label="Live Chevrolet competitive pricing" className="min-w-0 space-y-4 rounded-xl border border-adm-border bg-adm-surface p-4">
  <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest text-adm-muted">Chevrolet · Current inventory</p><h2 className="text-2xl font-bold">Daily Competitive Pricing</h2><p className="text-sm text-adm-muted">Your advertised prices against your selected same-OEM dealerships.</p></div><button type="button" onClick={refresh} disabled={state==="loading"} className="min-h-[44px] rounded-lg border border-adm-border px-4 font-semibold">Refresh authorized report</button></header>
  {!current?<p role="status" className="rounded-lg border border-adm-border p-3 text-sm">{state==="loading"?"Loading authorized inventory evidence…":state==="expired"||state==="ready"?"Report expired. Refresh to recheck access and evidence.":"Current Chevrolet pricing evidence is unavailable. No sample data or previous report is substituted."}</p>:<>
   <p className="text-xs text-adm-muted">Calculated {new Date(current.asOf).toLocaleString()} · advertised headline pricing only; cash terms may be unverified. Rank is not a recommendation to change price.</p>
   <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">{[["Chevrolet inventory",current.totals.inventory,"all"],["Above lowest",current.totals.aboveLowest,"above_lowest"],["Tied at lowest",current.totals.atLowest,"at_lowest"],["Below lowest",current.totals.belowLowest,"below_lowest"],["Needs evidence",current.totals.insufficientEvidence,"insufficient_evidence"],["Fresh dealers",current.coverage.freshDealers+" / "+current.coverage.selectedDealers,"coverage"]].map(([label,value,key])=><button type="button" key={key} disabled={key==="coverage"} aria-pressed={filter===key} onClick={()=>setFilter(String(key))} className="rounded-lg border border-adm-border p-3 text-left"><strong className="block text-xl tabular-nums">{value}</strong><span className="text-xs">{label}</span></button>)}</div>
   <p role="status" className="text-sm">{current.coverage.state==="complete"?"All selected dealers returned current collections.":current.coverage.state==="setup_incomplete"?"Select five to ten local Chevrolet dealers. Any displayed rank is an observed subset.":"Selected competitor coverage is partial. Displayed ranks cover the observed subset only."} {current.unclassifiedOwnInventory>0&&<strong>{current.unclassifiedOwnInventory} additional new inventory records have unclassified OEM identity and are not counted as confirmed Chevrolet.</strong>}</p>
   <div className="flex flex-wrap gap-3"><label className="flex flex-col gap-1 text-sm">Find vehicle<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Stock, VIN, model or trim" className="rounded border border-adm-border bg-adm-surface p-2"/></label><label className="flex flex-col gap-1 text-sm">Position filter<select value={filter} onChange={e=>setFilter(e.target.value)} className="rounded border border-adm-border bg-adm-surface p-2"><option value="all">All inventory</option>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label></div>
   <p aria-live="polite" className="text-xs">{rows.length} of {current.totals.inventory} Chevrolet vehicles shown</p>
   {rows.map(r=><article key={r.listingInstanceId} className="space-y-2 rounded-lg border border-adm-border p-3">
    <header className="flex flex-wrap justify-between gap-2"><div><p className="text-xs text-adm-muted">{r.stockNumber??r.vin}</p><h3 className="font-semibold">{[r.year,r.model,r.trim].filter(Boolean).join(" ")||"Vehicle identity unavailable"}</h3></div><span className="text-sm font-semibold">{labels[r.position]}</span></header>
    <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4"><div><p className="text-xs text-adm-muted">Our advertised price{!r.subjectPriceCurrent?" (unconfirmed)":""}</p><strong>{money(r.ownAdvertisedCents)}</strong></div><div><p className="text-xs text-adm-muted">Lowest competitor</p><strong>{money(r.headline.lowestCompetitor?.advertisedCents)}</strong></div><div><p className="text-xs text-adm-muted">Dealer rank</p><strong>{r.headline.dealerRank?"#"+r.headline.dealerRank.position+" of "+r.headline.dealerRank.denominatorIncludesSubjectDealer:"Unranked"}</strong></div><div><p className="text-xs text-adm-muted">Gap to lowest</p><strong>{r.headline.gapToLowestCents==null?"—":(r.headline.gapToLowestCents>0?"+":"")+money(r.headline.gapToLowestCents)}</strong></div></div>
    <p className="text-xs text-adm-muted">{r.headline.comparableVinCount} comparable VINs · {r.headline.contributingDealerCount} contributing dealers{r.headline.rankScope==="observed_subset"?" · observed subset only":""}</p>
    <button type="button" aria-expanded={expanded===r.listingInstanceId} onClick={()=>setExpanded(v=>v===r.listingInstanceId?null:r.listingInstanceId)} className="min-h-[44px] rounded border border-adm-border px-3 text-sm">Compare dealers — {r.stockNumber??r.vin}</button>
    {expanded===r.listingInstanceId&&<div className="space-y-1 border-t border-adm-border pt-2">{r.headline.offers.length?r.headline.offers.map(o=><div key={o.evidenceId} className="flex flex-wrap justify-between gap-2 text-sm"><span>{current.dealerNames[o.rooftopId]??"Selected dealer"} · {o.vin}</span><span>{money(o.advertisedCents)} · {o.offerTermsVerified?"verified terms":"terms unverified"}</span></div>):<p className="text-sm">No qualified comparable evidence.</p>}</div>}
   </article>)}
   {!rows.length&&<p className="text-sm">No vehicles match this filter.</p>}
   <p className="text-sm text-adm-muted">Strategic price changes are not authorized by this report. Verified cost, offer terms and dealership policy are required.</p>
  </>}
 </section>;
}
