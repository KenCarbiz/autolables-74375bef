import {useState} from "react";
import {sampleManagementPerformance,type PerformancePeriod} from "@/lib/autospyDealer/managementPerformance";
import type {SampleAssignment} from "@/lib/autospyDealer/sampleAssignments";
const duration=(n:number|null)=>n===null?"Not available":n.toFixed(1)+" h";
export function ManagementPerformancePanel({assignments,asOf,onReview}:{assignments:readonly SampleAssignment[];asOf:string;onReview:(filter:"approval"|"approved"|"completed-local"|"exceptions"|"overdue")=>void}){
 const [period,setPeriod]=useState<PerformancePeriod>("all");
 const p=sampleManagementPerformance(assignments,asOf,period);
 const kpis=[
  {label:"Pending approval",value:p.pending,filter:"approval"},
  {label:"Ready for implementation",value:p.ready,filter:"approved"},
  {label:"Reported implementation",value:p.reported},
  {label:"Awaiting verification",value:p.awaiting,filter:"completed-local"},
  {label:"Verified — simulation only",value:p.verified},
  {label:"Feed exceptions",value:p.feedExceptions,filter:"exceptions"},
 ] as const;
 return <section aria-label="Management Performance Intelligence" className="space-y-3 rounded-xl border border-[#DCE1E6] bg-white p-3 md:p-4">
 <header className="flex flex-wrap items-start justify-between gap-3"><div className="border-l-4 border-[#C6A252] pl-3"><p className="text-xs font-semibold uppercase tracking-widest text-slate-600">GM Performance Center</p><h2 className="font-serif text-xl font-bold">Management Performance Intelligence</h2><p className="text-xs text-slate-600">Offline session data only · no actual employee or live feed performance.</p></div><label className="text-xs font-semibold">Submitted during<select className="mt-1 block rounded border border-slate-300 bg-white px-2 py-2 text-sm" value={period} onChange={e=>setPeriod(e.target.value==="all"?"all":e.target.value==="7"?7:30)}><option value="all">Entire sample session</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select></label></header>
 <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">{kpis.map(k=><div key={k.label} className="rounded-lg border border-slate-200 p-3"><p className="text-xs text-slate-600">{k.label}</p><strong className="mt-1 block text-2xl tabular-nums">{k.value}</strong>{"filter" in k&&k.filter!==undefined&&<button type="button" className="mt-1 text-xs font-semibold underline" onClick={()=>{if("filter" in k&&k.filter!==undefined)onReview(k.filter);}}>Review queue</button>}</div>)}</div>
 <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">{[
 ["Median approval",duration(p.medianApprovalHours)],
 ["Median employee implementation",duration(p.medianImplementationHours)],
 ["Median feed verification",duration(p.medianVerificationHours)],
 ["Sample verification rate",p.verificationRate===null?"Not available":Math.round(p.verificationRate*100)+"%"]
 ].map(([label,value])=><div key={label} className="rounded-lg bg-[#F7F6F2] p-3"><p className="text-xs text-slate-600">{label}</p><strong className="block text-lg tabular-nums">{value}</strong></div>)}</div>
 <div className="rounded-lg border border-slate-200 p-3"><h3 className="font-semibold">Management intervention</h3><p className="text-xs text-slate-600">Sample 24-hour submission deadline; separate queues, not employee-specific SLA scores.</p><div className="mt-2 flex flex-wrap gap-3 text-sm"><span>Approval overdue: <strong>{p.approvalOverdue}</strong></span><span>Implementation overdue: <strong>{p.implementationOverdue}</strong></span><span>Verification overdue: <strong>{p.verificationOverdue}</strong></span><span>Rejected: <strong>{p.rejected}</strong></span><span>Cancelled: <strong>{p.cancelled}</strong></span><button type="button" className="font-semibold underline" onClick={()=>onReview("overdue")}>Review overdue assignments</button></div></div>
 <div><h3 className="font-semibold">Execution by sample role</h3><p className="text-xs text-slate-600">Implementation timing starts at approval or latest assignment to the completing role, whichever is later. Feed latency is separate.</p><div className="mt-2 overflow-x-auto"><table className="w-full text-left text-xs"><thead className="bg-[#F7F6F2]"><tr>{["Sample role","Pending approval","Ready","Overdue implementation","Reported","Awaiting feed","Sample verified","Median implementation"].map(h=><th key={h} scope="col" className="whitespace-nowrap p-2">{h}</th>)}</tr></thead><tbody>{p.ownerRows.map(r=><tr key={r.owner} className="border-b border-slate-200"><th scope="row" className="whitespace-nowrap p-2 font-medium">{r.owner}</th>{[r.approvalPending,r.ready,r.implementationOverdue,r.reported,r.awaiting,r.verified,duration(r.medianImplementationHours)].map((v,i)=><td key={i} className="whitespace-nowrap p-2 tabular-nums">{v}</td>)}</tr>)}</tbody></table></div></div>
 {!p.total&&<p className="rounded border border-slate-200 p-3 text-sm text-slate-600">No sample assignments in this cohort. No performance conclusion is available.</p>}
 <p className="text-xs text-slate-600">Counts reflect current session snapshots for the submission cohort; queue links open all matching current assignments. Reported implementation is not verification. No actual price writes, gross, or sales impact are measured.</p>
 </section>;
}
