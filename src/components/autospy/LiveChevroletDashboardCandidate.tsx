import {useEffect,useState} from "react";
import type {AutospyScope} from "@/lib/autospy/contracts";
import type {LiveDashboardData} from "@/lib/autospy/liveChevroletDashboardCandidate";
import {decodeLiveChevroletDashboard,isLiveChevroletDashboardCurrent} from "@/lib/autospy/liveChevroletDashboardContract";
import {oemLabel,runtimeOem} from "@/lib/autospy/oemRuntime";

type Props={scope:AutospyScope;userId:string;load:(signal:AbortSignal)=>Promise<unknown>};
const RENEW_BEFORE_EXPIRY_MS=2_000;
const MIN_RENEWAL_DELAY_MS=1_000;
const REQUEST_TIMEOUT_MS=15_000;
const money=(v:number|null|undefined)=>v==null?"—":new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(v/100);
const labels={above_lowest:"Above lowest",at_lowest:"Tied at lowest",below_lowest:"Below lowest",insufficient_evidence:"Needs evidence"} as const;

// Candidate only; mount under authenticated, rooftop-authorized navigation.
// A new user/store key creates a fresh instance and discards the old response.
// No sample fallback, local persistence or client-side price/rank recomputation.
export function LiveChevroletDashboardCandidate(props:Props){
 return <ScopedDashboard key={JSON.stringify([props.userId,props.scope.tenantId,props.scope.rooftopId,props.scope.oem])} {...props}/>;
}
function ScopedDashboard({scope,userId,load}:Props){
 const [data,setData]=useState<LiveDashboardData|null>(null),[state,setState]=useState<"loading"|"ready"|"unavailable"|"expired">("loading"),[attempt,setAttempt]=useState(0);
 const [busy,setBusy]=useState(false);
 const [search,setSearch]=useState(""),[filter,setFilter]=useState("all"),[expanded,setExpanded]=useState<string|null>(null);
 useEffect(()=>{
  let alive=true,pending=false;
  let expiryTimer:ReturnType<typeof setTimeout>|undefined,renewalTimer:ReturnType<typeof setTimeout>|undefined,requestTimer:ReturnType<typeof setTimeout>|undefined;
  let controller:AbortController|undefined;
  const visibleAndOnline=()=>document.visibilityState==="visible"&&navigator.onLine!==false;
  const clearReportTimers=()=>{if(expiryTimer)clearTimeout(expiryTimer);if(renewalTimer)clearTimeout(renewalTimer);};
  const clearTimers=()=>{clearReportTimers();if(requestTimer)clearTimeout(requestTimer);};
  const pause=()=>{
   if(visibleAndOnline())return;
   alive=false;clearTimers();controller?.abort();setData(null);setState("expired");setBusy(false);
  };
  setData(null);setState("loading");setBusy(false);
  if(!userId||runtimeOem(scope.oem)===null){setState("unavailable");return;}
  const read=async()=>{
   if(!alive||pending)return;
   pause();if(!alive)return;
   pending=true;setBusy(true);
   const requestController=new AbortController();controller=requestController;
   requestTimer=setTimeout(()=>{
    if(!alive||controller!==requestController)return;
    alive=false;clearTimers();requestController.abort();setData(null);setState("unavailable");setBusy(false);
   },REQUEST_TIMEOUT_MS);
   try{
    const raw=await load(requestController.signal);
    if(!alive||requestController.signal.aborted)return;
    pause();if(!alive)return;
    const at=Date.now(),d=decodeLiveChevroletDashboard(raw,scope,at);
    if(!d){clearReportTimers();setData(null);setState("unavailable");return;}
    clearReportTimers();setData(d);setState("ready");
    const remaining=Date.parse(d.validUntil)-at;
    // A renewal keeps the current report only through its own deadline. A
    // slow or hanging read cannot extend the old authorization lease.
    expiryTimer=setTimeout(()=>{if(alive){setData(null);setState("expired");}},remaining);
    // Very short leases expire without creating a hot polling loop. A fresh
    // read is required to continue once those leases have expired.
    if(remaining>MIN_RENEWAL_DELAY_MS){
     renewalTimer=setTimeout(()=>{void read();},Math.max(MIN_RENEWAL_DELAY_MS,remaining-RENEW_BEFORE_EXPIRY_MS));
    }
   }catch{
    if(alive&&!requestController.signal.aborted){clearReportTimers();setData(null);setState("unavailable");}
   }finally{
    if(requestTimer)clearTimeout(requestTimer);
    pending=false;
    if(alive)setBusy(false);
   }
  };
  document.addEventListener("visibilitychange",pause);
  window.addEventListener("offline",pause);
  void read();
  return()=>{alive=false;clearTimers();controller?.abort();document.removeEventListener("visibilitychange",pause);window.removeEventListener("offline",pause);};
 },[userId,scope.tenantId,scope.rooftopId,scope.oem,load,attempt]);
 const current=data&&state==="ready"&&isLiveChevroletDashboardCurrent(data,scope,Date.now())?data:null;
 const refresh=()=>{if(busy)return;setData(null);setState("loading");setAttempt(n=>n+1);};
 const rows=current?.rows.filter(r=>(filter==="all"||r.position===filter)&&[r.stockNumber,r.vin,r.model,r.trim].join(" ").toLowerCase().includes(search.trim().toLowerCase()))??[];
 const brand=oemLabel(scope.oem);
 return <section aria-label={`Live ${brand} competitive pricing`} className="min-w-0 space-y-4 rounded-xl border border-adm-border bg-adm-surface p-4">
  <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest text-adm-muted">{brand} · Current inventory</p><h2 className="text-2xl font-bold">Daily Competitive Pricing</h2><p className="text-sm text-adm-muted">Your advertised prices against your selected same-OEM dealerships.</p></div><button type="button" onClick={refresh} disabled={state==="loading"||busy} className="min-h-[44px] rounded-lg border border-adm-border px-4 font-semibold">Refresh authorized report</button></header>
  {!current?<p role="status" className="rounded-lg border border-adm-border p-3 text-sm">{state==="loading"?"Loading authorized inventory evidence…":state==="expired"||state==="ready"?busy?"Report expired. Checking current access and prices…":"Report expired. Refresh to recheck access and evidence.":`Current ${brand} pricing evidence is unavailable. No sample data or previous report is substituted.`}</p>:<>
   <p className="text-xs text-adm-muted">Calculated {new Date(current.asOf).toLocaleString()} · advertised headline pricing only; cash terms may be unverified. Rank is not a recommendation to change price.</p>
   <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">{[[`${brand} inventory`,current.totals.inventory,"all"],["Above lowest",current.totals.aboveLowest,"above_lowest"],["Tied at lowest",current.totals.atLowest,"at_lowest"],["Below lowest",current.totals.belowLowest,"below_lowest"],["Needs evidence",current.totals.insufficientEvidence,"insufficient_evidence"],["Fresh dealers",current.coverage.freshDealers+" / "+current.coverage.selectedDealers,"coverage"]].map(([label,value,key])=><button type="button" key={key} disabled={key==="coverage"} aria-pressed={filter===key} onClick={()=>setFilter(String(key))} className="rounded-lg border border-adm-border p-3 text-left"><strong className="block text-xl tabular-nums">{value}</strong><span className="text-xs">{label}</span></button>)}</div>
   <p role="status" className="text-sm">{current.coverage.state==="complete"?"All selected dealers returned current collections.":current.coverage.state==="setup_incomplete"?`Select five to ten local ${brand} dealers. Any displayed rank is an observed subset.`:"Selected competitor coverage is partial. Displayed ranks cover the observed subset only."} {current.unclassifiedOwnInventory>0&&<strong>{current.unclassifiedOwnInventory} additional new inventory records have unclassified OEM identity and are not counted as confirmed {brand}.</strong>}</p>
   <div className="flex flex-wrap gap-3"><label className="flex flex-col gap-1 text-sm">Find vehicle<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Stock, VIN, model or trim" className="rounded border border-adm-border bg-adm-surface p-2"/></label><label className="flex flex-col gap-1 text-sm">Position filter<select value={filter} onChange={e=>setFilter(e.target.value)} className="rounded border border-adm-border bg-adm-surface p-2"><option value="all">All inventory</option>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label></div>
   <p aria-live="polite" className="text-xs">{rows.length} of {current.totals.inventory} {brand} vehicles shown</p>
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
