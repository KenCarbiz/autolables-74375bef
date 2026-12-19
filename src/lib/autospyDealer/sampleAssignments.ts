import {parseSamplePrice} from "./samplePricing";
import type {DailyProposal} from "./dailyDecisions";
// Offline demonstration: role selectors are NOT authentication. Only a
// production server with authenticated rooftop authorization, independently
// admitted evidence and transactional compare-and-set may approve live work.
export type AssignmentStatus="pending"|"in-review"|"approved"|"completed-local"|"verified-sample"|"rejected"|"cancelled";
export const SAMPLE_ASSIGNEES=["Unassigned","Sample inventory manager","Sample sales manager"] as const;
export type SampleAssignee=typeof SAMPLE_ASSIGNEES[number];
export const SAMPLE_REVIEW_ACTORS=["Sample general manager","Sample inventory manager","Sample sales manager","Sample feed verifier"] as const;
export type SampleReviewActor=typeof SAMPLE_REVIEW_ACTORS[number];
export type AuditActor=SampleReviewActor|"Sample pricing requester";
export const SAMPLE_ASSIGNMENT_ROOFTOP="scranton-chevrolet-demo";
export type SampleFeedObservation={id:string;source:"fixture";rooftop:string;assignmentId:string;stock:string;priceBasis:"sample-advertised";priceCents:number;observedAt:string};
export type AssignmentAudit={revision:number;at:string;actor:AuditActor;action:"submit"|"assign"|"start"|"approve"|"reject"|"cancel"|"complete"|"observe";from:AssignmentStatus|null;to:AssignmentStatus;reason:string;assignee:SampleAssignee;observation?:SampleFeedObservation};
export type AssignmentDraft={stock:string;vehicleName:string;currentPrice:number;proposedPrice:number;notes:string;recommendation?:DailyProposal};
export type SampleAssignment=AssignmentDraft&{id:string;rooftop:string;assignee:SampleAssignee;status:AssignmentStatus;revision:number;submittedAt:string;dueAt:string;approvedAt?:string;completedAt?:string;implementationReference?:string;observation?:SampleFeedObservation;audit:readonly AssignmentAudit[]};
type Context={id:string;expectedRevision:number;actor:SampleReviewActor;at:string};
export type AssignmentCommand=Context&({action:"assign";assignee:SampleAssignee}|{action:"start"|"approve"|"reject"|"cancel";reason?:string}|{action:"complete";reference:string;reason?:string}|{action:"observe";observation:SampleFeedObservation});
const clean=(s:unknown,max=1000)=>typeof s==="string"?s.trim().slice(0,max):"";
const stamp=(s:unknown):s is string=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(Date.parse(s)).toISOString()===s;
const validPrice=(n:number)=>Number.isFinite(n)&&parseSamplePrice(String(n))!==null;
const cents=(n:number)=>Math.round(n*100);
const validCents=(n:number)=>Number.isSafeInteger(n)&&n>0&&n<=1_000_000_000;
export const isOpenAssignment=(a:SampleAssignment)=>["pending","in-review","approved","completed-local"].includes(a.status);
export function createSampleAssignment(rows:readonly SampleAssignment[],draft:AssignmentDraft,at=new Date().toISOString()):SampleAssignment[]{
 if(!stamp(at)||!clean(draft.stock,100)||draft.stock!==draft.stock.trim()||!clean(draft.vehicleName,200)||!validPrice(draft.currentPrice)||!validPrice(draft.proposedPrice)||cents(draft.currentPrice)===cents(draft.proposedPrice)||rows.some(a=>a.stock===draft.stock&&isOpenAssignment(a)))return [...rows];
 const r=draft.recommendation;
 if(r&&(!validCents(r.proposedCents)||r.stock!==draft.stock||r.currentCents!==cents(draft.currentPrice)||!clean(r.reason)||!Array.isArray(r.goalLabels)||r.goalLabels.some(x=>typeof x!=="string")))return [...rows];
 const next:SampleAssignment={stock:draft.stock,vehicleName:clean(draft.vehicleName,200),currentPrice:draft.currentPrice,proposedPrice:draft.proposedPrice,notes:clean(draft.notes),...(r?{recommendation:{...r,goalLabels:[...r.goalLabels]}}:{}),id:"local-"+(rows.length+1),rooftop:SAMPLE_ASSIGNMENT_ROOFTOP,assignee:"Unassigned",status:"pending",revision:1,submittedAt:at,dueAt:new Date(Date.parse(at)+86400000).toISOString(),audit:[{revision:1,at,actor:"Sample pricing requester",action:"submit",from:null,to:"pending",reason:r?"Submitted from Daily Decisions; exact proposed price requires approval.":"Submitted manual worksheet for approval.",assignee:"Unassigned"}]};
 return [...rows,next];
}
export function applySampleAssignmentCommand(rows:readonly SampleAssignment[],cmd:AssignmentCommand):SampleAssignment[]{
 if(!SAMPLE_REVIEW_ACTORS.includes(cmd.actor)||!stamp(cmd.at))return [...rows];
 return rows.map(a=>{
  if(a.id!==cmd.id||a.revision!==cmd.expectedRevision||!isOpenAssignment(a)||a.rooftop!==SAMPLE_ASSIGNMENT_ROOFTOP||!a.audit.length||cmd.at<a.audit[a.audit.length-1].at)return a;
  const manager=cmd.actor==="Sample general manager";
  let next:SampleAssignment={...a};
  let reason="";
  switch(cmd.action){
   case "assign":
    if(!manager||!["pending","in-review","approved"].includes(a.status)||!SAMPLE_ASSIGNEES.includes(cmd.assignee)||cmd.assignee===a.assignee||(cmd.assignee==="Unassigned"&&a.status!=="pending"))return a;
    next.assignee=cmd.assignee;reason="Implementation owner: "+a.assignee+" → "+cmd.assignee;break;
   case "start":
    if(!manager||a.status!=="pending"||a.assignee==="Unassigned")return a;
    next.status="in-review";reason="Manager began exact-price review.";break;
   case "approve":
    if(!manager||a.status!=="in-review"||a.assignee==="Unassigned")return a;
    next.status="approved";next.approvedAt=cmd.at;reason=clean(cmd.reason)||"Approved the exact proposed sample price.";break;
   case "reject":
    if(!manager||!["pending","in-review"].includes(a.status)||!clean(cmd.reason))return a;
    next.status="rejected";reason=clean(cmd.reason);break;
   case "cancel":
    if(!manager||!["pending","in-review","approved"].includes(a.status)||!clean(cmd.reason))return a;
    next.status="cancelled";reason=clean(cmd.reason);break;
   case "complete":
    if(a.status!=="approved"||a.assignee==="Unassigned"||cmd.actor!==a.assignee||!a.approvedAt||cmd.at<a.approvedAt||!clean(cmd.reference,120))return a;
    next.status="completed-local";next.completedAt=cmd.at;next.implementationReference=clean(cmd.reference,120);reason=clean(cmd.reason)||"Assigned employee reported implementation; feed confirmation pending.";break;
   case "observe":{
    const o=cmd.observation;
    if(cmd.actor!=="Sample feed verifier"||a.status!=="completed-local"||!a.completedAt||o.source!=="fixture"||o.rooftop!==a.rooftop||o.assignmentId!==a.id||o.stock!==a.stock||o.priceBasis!=="sample-advertised"||!clean(o.id,150)||!validCents(o.priceCents)||!stamp(o.observedAt)||o.observedAt<=a.completedAt||o.observedAt>cmd.at||(a.observation&&o.observedAt<=a.observation.observedAt)||rows.some(x=>x.audit.some(e=>e.observation?.id===o.id)))return a;
    next.observation={...o};
    const matches=o.priceCents===cents(a.proposedPrice);
    next.status=matches?"verified-sample":"completed-local";reason=matches?"Simulated feed matched the exact approved price.":"Simulated feed price mismatch; assignment remains open.";break;
   }
   default:return a;
  }
  next.revision=a.revision+1;
  next.audit=[...a.audit,{revision:next.revision,at:cmd.at,actor:cmd.actor,action:cmd.action,from:a.status,to:next.status,reason,assignee:next.assignee,...(cmd.action==="observe"?{observation:{...cmd.observation}}:{})}];
  return next;
 });
}
export function sampleAssignmentSummary(rows:readonly SampleAssignment[],asOf:string){
 return {pending:rows.filter(a=>a.status==="pending"||a.status==="in-review").length,approved:rows.filter(a=>a.status==="approved").length,awaiting:rows.filter(a=>a.status==="completed-local").length,verified:rows.filter(a=>a.status==="verified-sample").length,exceptions:rows.filter(a=>a.status==="completed-local"&&a.observation!==undefined).length,overdue:stamp(asOf)?rows.filter(a=>isOpenAssignment(a)&&a.dueAt<asOf).length:0};
}
