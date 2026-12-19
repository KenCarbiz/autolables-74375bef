import {inventoryDaysAsOf} from "./inventoryAge";
// Display-only manual prototype. No pricing-policy input, incentive
// calculation, DMS event, factory certification, or production persistence.
export const SALES_OBJECTIVE_AS_OF="2026-12-12";
export type SalesObjectiveScope={kind:"all"}|{kind:"model";model:string}|{kind:"trim";model:string;trim:string};
export type SalesObjective={id:string;name:string;kind:"dealer"|"factory";scope:SalesObjectiveScope;startDate:string;endDate:string;target:number;reportedUnits:number|null;reportedAsOf:string|null};
const text=(s:unknown,max:number):s is string=>typeof s==="string"&&s.trim().length>0&&s.length<=max;
const date=(s:unknown):s is string=>typeof s==="string"&&inventoryDaysAsOf(s,s)===0;
const units=(n:unknown,min=0)=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=min&&n<=100000;
export function validateSalesObjective(o:SalesObjective,asOf=SALES_OBJECTIVE_AS_OF){
 if(!date(asOf)||!text(o.id,100)||!text(o.name,100)||!["dealer","factory"].includes(o.kind)||!units(o.target,1)||!date(o.startDate)||!date(o.endDate)||o.startDate>o.endDate)return false;
 const s=o.scope;
 if(!s||!["all","model","trim"].includes(s.kind)||(s.kind!=="all"&&!text(s.model,100))||(s.kind==="trim"&&!text(s.trim,100)))return false;
 if(o.reportedUnits===null)return o.reportedAsOf===null;
 return units(o.reportedUnits)&&date(o.reportedAsOf)&&o.reportedAsOf>=o.startDate&&o.reportedAsOf<=o.endDate&&o.reportedAsOf<=asOf;
}
export function summarizeSalesObjective(o:SalesObjective,asOf=SALES_OBJECTIVE_AS_OF){
 if(!validateSalesObjective(o,asOf))throw Error("invalid_sales_objective");
 const period=asOf<o.startDate?"upcoming":asOf>o.endDate?"ended":"active";
 const remaining=o.reportedUnits===null?null:Math.max(0,o.target-o.reportedUnits);
 const percent=o.reportedUnits===null?null:Math.min(100,o.reportedUnits/o.target*100);
 return {period,remaining,percent,daysRemaining:period==="active"?(inventoryDaysAsOf(asOf,o.endDate)??0)+1:null,reportedComplete:remaining===0,reportIsOlder:o.reportedAsOf!==null&&o.reportedAsOf<asOf} as const;
}
export const objectiveScopeLabel=(s:SalesObjectiveScope)=>s.kind==="all"?"All new inventory":s.kind==="model"?s.model:s.model+" "+s.trim;
export function saveSalesObjective(rows:readonly SalesObjective[],o:SalesObjective,asOf=SALES_OBJECTIVE_AS_OF):SalesObjective[]{
 if(!validateSalesObjective(o,asOf)||(!rows.some(x=>x.id===o.id)&&rows.length>=20))return [...rows];
 const next={...o,name:o.name.trim(),scope:{...o.scope}};
 return rows.some(x=>x.id===o.id)?rows.map(x=>x.id===o.id?next:x):[...rows,next];
}
