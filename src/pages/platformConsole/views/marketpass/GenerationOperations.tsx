import { useState } from "react";
import { Card, Panel } from "@/components/platformConsole/ui";
import { formatCents, type CommandCenterData } from "@/lib/marketpass/commandCenter";
const count=(v:number|null)=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0?String(v):"Unknown";
export function GenerationOperations({data}:{data:CommandCenterData}){
 const [filter,setFilter]=useState("all");
 const [query,setQuery]=useState("");
 const {diagnostics:d,state,artwork}=data;
 const metrics=(r:Pick<typeof d.totals,"missingImages"|"failedAssignments"|"rejectedAssets"|"storageIntegrityProblems"|"quarantinedResults">)=>[r.missingImages,r.failedAssignments,r.rejectedAssets,r.storageIntegrityProblems,r.quarantinedResults];
 const labels=["Missing images","Failed assignments","Rejected assets","Storage integrity problems","Quarantined results"];
 const rows=d.rooftops.filter(r=>r.name.toLowerCase().includes(query.trim().toLowerCase())&&(filter==="all"||(filter==="issues"&&metrics(r).some(v=>v!==null&&v>0))||(filter==="unknown"&&[...metrics(r),r.generationCostCents].some(v=>v==null))));
 return <div className="flex flex-col gap-[22px]">
 <Panel id="mp-generation-status" title="Generation Operations Command Center" helper="Read-only operational view. No dispatch, retry or publication commands.">
 <p className="mt-3 text-sm">Paid generation: {state.platform.paidGeneration?"On":"Off"} · {state.platform.locks.paidGeneration?"Locked by server":"Lock not reported as engaged"}</p>
 <p className="mt-2 text-sm">Customer delivery: {state.platform.delivery?"On":"Off"} · {state.platform.locks.delivery?"Locked by server":"Lock not reported as engaged"}</p>
 <p className="mt-2 text-sm">Publication gate: {d.publicationGate}. Diagnostics as of {d.asOf}.</p>
 {(d.emergencyShutdown||state.policy.emergencyShutdown)&&<p role="alert" className="mt-2 font-semibold text-[#B42332]">Emergency shutdown is engaged.</p>}
 </Panel>
 <Panel id="mp-generation-observed" title="Reported operations" helper="Existing server diagnostics only. Failed assignments are not failed generation jobs. Unknown is not zero.">
 <section aria-label="Reported operations metrics" className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[...labels.map((l,i)=>[l,count(metrics(d.totals)[i])]),["Reported generation cost",formatCents(d.totals.generationCostCents)??"Unknown"]].map(([label,value])=><Card as="div" key={label} className="p-3"><p className="text-sm text-[#52677C]">{label}</p><p className="text-2xl font-bold">{value}</p></Card>)}</section>
 </Panel>
 <Panel id="mp-generation-queue" title="Generation queue and reconciliation" helper="The authoritative job and storage ledger projection is not connected. No live queue or reserved expense is inferred.">
 <section aria-label="Unconnected queue metrics" className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{["Queued generation jobs","Running generation jobs","Failed generation jobs","Reserved generation expense","Replacement jobs","Verified private storage bytes"].map(label=><Card as="div" key={label} className="p-3"><p className="text-sm">{label}</p><p className="font-bold">Unknown</p><p className="text-xs">Not connected</p></Card>)}</section>
 </Panel>
 <Panel id="mp-generation-review" title="Artwork review workload" helper="Counts returned artwork records only, not an exhaustive inventory or generation queue.">
 <section aria-label="Returned artwork review records" className="mt-3 grid gap-3 grid-cols-2 sm:grid-cols-3">{["unreviewed","approved","rejected","revoked","expired","conflict"].map(s=><Card as="div" key={s} className="p-3"><p className="capitalize text-sm">{s}</p><p className="text-xl font-bold">{artwork.filter(a=>a.approval.state===s).length}</p></Card>)}</section>
 </Panel>
 <Panel id="mp-generation-triage" title="Rooftop operations triage" helper="Filter the diagnostic response without changing rooftop or job state.">
 <div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-sm font-semibold">Search rooftop<input value={query} onChange={e=>setQuery(e.target.value)} className="mt-1 block h-11 w-full rounded-md border px-3"/></label><label className="text-sm font-semibold">Triage filter<select value={filter} onChange={e=>setFilter(e.target.value)} className="mt-1 block h-11 w-full rounded-md border px-3"><option value="all">All returned rooftops</option><option value="issues">Reported issues</option><option value="unknown">Incomplete measurements</option></select></label></div>
 <p role="status" className="mt-3 text-sm">{rows.length} of {d.rooftops.length} diagnostic records displayed</p>
 <div role="region" tabIndex={0} aria-label="Scrollable rooftop operations" className="mt-2 overflow-x-auto"><table aria-label="Rooftop operations" className="w-full min-w-[760px] border-collapse text-left text-sm"><thead><tr>{["Rooftop",...labels,"Reported cost"].map(x=><th scope="col" key={x} className="border-b p-2">{x}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.tenantId+"/"+r.storeId}><th scope="row" className="border-b p-2">{r.name}</th>{metrics(r).map((n,i)=><td key={i} className="border-b p-2">{count(n)}</td>)}<td className="border-b p-2">{formatCents(r.generationCostCents)??"Unknown"}</td></tr>)}</tbody></table></div>
 {!rows.length&&<p className="mt-2 text-sm">No diagnostic records match this filter.</p>}
 </Panel></div>;
}
