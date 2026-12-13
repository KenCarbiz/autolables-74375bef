import {parseSamplePrice} from "./samplePricing";
export type AssignmentStatus="pending"|"in-review"|"completed-local"|"cancelled";
export const SAMPLE_ASSIGNEES=["Unassigned","Sample inventory manager","Sample sales manager"] as const;
export type SampleAssignee=typeof SAMPLE_ASSIGNEES[number];
export type SampleAssignment={id:string;stock:string;vehicleName:string;currentPrice:number;proposedPrice:number;notes:string;assignee:SampleAssignee;status:AssignmentStatus};
export type AssignmentDraft=Pick<SampleAssignment,"stock"|"vehicleName"|"currentPrice"|"proposedPrice"|"notes">;
export const isOpenAssignment=(a:SampleAssignment)=>a.status==="pending"||a.status==="in-review";
export function createSampleAssignment(rows:readonly SampleAssignment[],draft:AssignmentDraft):SampleAssignment[]{
 if(!draft.stock.trim()||!draft.vehicleName.trim()||parseSamplePrice(String(draft.currentPrice))===null||parseSamplePrice(String(draft.proposedPrice))===null||draft.currentPrice===draft.proposedPrice||rows.some(a=>a.stock===draft.stock&&isOpenAssignment(a)))return [...rows];
 return [...rows,{...draft,notes:draft.notes.trim().slice(0,1000),id:"local-"+(rows.length+1),assignee:"Unassigned",status:"pending"}];
}
export function changeSampleAssignee(rows:readonly SampleAssignment[],id:string,assignee:SampleAssignee):SampleAssignment[]{
 if(!SAMPLE_ASSIGNEES.includes(assignee))return [...rows];
 return rows.map(a=>a.id===id&&isOpenAssignment(a)&&(a.status==="pending"||assignee!=="Unassigned")?{...a,assignee}:a);
}
export function transitionSampleAssignment(rows:readonly SampleAssignment[],id:string,status:AssignmentStatus):SampleAssignment[]{
 return rows.map(a=>{
 if(a.id!==id)return a;
 const allowed=(a.status==="pending"&&((status==="in-review"&&a.assignee!=="Unassigned")||status==="cancelled"))||(a.status==="in-review"&&(status==="completed-local"||status==="cancelled"));
 return allowed?{...a,status}:a;
 });
}
