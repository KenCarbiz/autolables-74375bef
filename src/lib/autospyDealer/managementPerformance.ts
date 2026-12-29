import {isOpenAssignment,SAMPLE_ASSIGNMENT_ROOFTOP,SAMPLE_ASSIGNEES,type SampleAssignment,type SampleAssignee} from "./sampleAssignments";

// Offline session metrics only. Cohorts are current assignment snapshots, not
// historical replays or actual employee performance. Never equate a reported
// implementation or sample feed observation with a live price change.
const timestamp=(value:string|undefined):number|null=>{
 if(!value||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))return null;
 const n=Date.parse(value);
 return Number.isFinite(n)&&new Date(n).toISOString()===value?n:null;
};
const hours=(from:string|undefined,to:string|undefined):number|null=>{
 const a=timestamp(from),b=timestamp(to);
 return a!==null&&b!==null&&b>=a?(b-a)/3600000:null;
};
const median=(values:readonly (number|null)[]):number|null=>{
 const numbers=values.filter((v):v is number=>v!==null).sort((a,b)=>a-b);
 if(!numbers.length)return null;
 const i=Math.floor(numbers.length/2);
 return numbers.length%2?numbers[i]:(numbers[i-1]+numbers[i])/2;
};
const reported=(a:SampleAssignment)=>a.audit.find(e=>e.action==="complete"&&e.to==="completed-local");
const verified=(a:SampleAssignment)=>a.status==="verified-sample"&&!!a.observation&&a.observation.source==="fixture"&&a.observation.rooftop===a.rooftop&&a.observation.assignmentId===a.id&&a.observation.stock===a.stock&&a.observation.priceBasis==="sample-advertised"&&a.observation.priceCents===Math.round(a.proposedPrice*100)&&!!reported(a)&&hours(a.completedAt,a.observation.observedAt)!==null&&(hours(a.completedAt,a.observation.observedAt)??0)>0&&a.audit.some(e=>e.action==="observe"&&e.to==="verified-sample"&&e.observation?.id===a.observation?.id);
const reviewPending=(a:SampleAssignment)=>a.status==="pending"||a.status==="in-review";
const implementationHours=(a:SampleAssignment):number|null=>{
 const done=reported(a);
 if(!done||!a.approvedAt)return null;
 const lastAssignment=[...a.audit].reverse().find(e=>e.revision<done.revision&&e.action==="assign"&&e.assignee===done.assignee);
 const start=lastAssignment&&lastAssignment.at>a.approvedAt?lastAssignment.at:a.approvedAt;
 return hours(start,done.at);
};
export type PerformancePeriod="all"|7|30;
export function sampleManagementPerformance(input:readonly SampleAssignment[],asOf:string,period:PerformancePeriod="all"){
 const now=timestamp(asOf);
 // Reject invalid reference times and out-of-scope rows. Current snapshots
 // containing future events cannot be used as historical point-in-time data.
 const rows=now===null?[]:input.filter(a=>{
  const created=timestamp(a.submittedAt);
  return a.rooftop===SAMPLE_ASSIGNMENT_ROOFTOP&&created!==null&&created<=now&&(period==="all"||created>=now-period*86400000)&&a.audit.length>0&&a.audit.every(e=>{const t=timestamp(e.at);return t!==null&&t<=now;});
 });
 const overdue=(a:SampleAssignment)=>isOpenAssignment(a)&&now!==null&&timestamp(a.dueAt)!==null&&Date.parse(a.dueAt)<now;
 const completed=rows.filter(a=>!!reported(a));
 const confirmed=completed.filter(verified);
 const pending=rows.filter(reviewPending);
 const ready=rows.filter(a=>a.status==="approved");
 const awaiting=rows.filter(a=>a.status==="completed-local");
 const exceptions=awaiting.filter(a=>!!a.observation);
 const rejected=rows.filter(a=>a.status==="rejected");
 const ownerRows=SAMPLE_ASSIGNEES.map(owner=>{
  const current=rows.filter(a=>a.assignee===owner);
  // Attribute historical implementation to the actor recorded at completion;
  // approval backlog and provider lag are not employee execution delays.
  const done=completed.filter(a=>reported(a)?.actor===owner);
  const actionable=current.filter(a=>a.status==="approved");
  return {owner:owner as SampleAssignee,approvalPending:current.filter(reviewPending).length,ready:actionable.length,implementationOverdue:actionable.filter(overdue).length,reported:done.length,awaiting:done.filter(a=>a.status==="completed-local").length,verified:done.filter(verified).length,medianImplementationHours:median(done.map(implementationHours))};
 });
 return {validAsOf:now!==null,total:rows.length,pending:pending.length,ready:ready.length,reported:completed.length,awaiting:awaiting.length,verified:confirmed.length,rejected:rejected.length,cancelled:rows.filter(a=>a.status==="cancelled").length,feedExceptions:exceptions.length,approvalOverdue:pending.filter(overdue).length,implementationOverdue:ready.filter(overdue).length,verificationOverdue:awaiting.filter(overdue).length,verificationRate:completed.length?confirmed.length/completed.length:null,medianApprovalHours:median(rows.map(a=>hours(a.submittedAt,a.approvedAt))),medianImplementationHours:median(completed.map(implementationHours)),medianVerificationHours:median(confirmed.map(a=>hours(a.completedAt,a.observation?.observedAt))),ownerRows};
}
