import {inventoryDaysAsOf,validAge} from "./inventoryAge";
export const HISTORY_WINDOWS=[90,180,365] as const;
export type HistoryWindow=typeof HISTORY_WINDOWS[number];
export type HistoryPreferences={enabled:boolean;lookbackDays:HistoryWindow};
export const defaultHistoryPreferences=():HistoryPreferences=>({enabled:false,lookbackDays:180});
export type FactoryCohort={year:number;make:string;model:string;trim:string;equipmentKey:string|null};
export type SaleHistoryRecord={tenantId:string;rooftopId:string;eventId:string;inventoryInstanceId:string;configuration:FactoryCohort;admittedDate:string;deliveredDate:string;status:"retail-final"|"pending"|"unwound"|"wholesale"|"transfer";source:"fixture"|"verified-dms"};
type Query={tenantId:string;rooftopId:string;configuration:FactoryCohort;asOfDate:string;lookbackDays:HistoryWindow;minimumSample:number;source:SaleHistoryRecord["source"];ownDays?:number};
// Pure calculation. Calling service must authenticate all DMS sources and
// reconcile sale lifecycle, inventory instances, equipment identity, and
// rooftop access. No customer identity or transaction financial data needed.
const text=(s:unknown):s is string=>typeof s==="string"&&s.trim().length>0;
const validConfig=(c:FactoryCohort)=>Number.isSafeInteger(c.year)&&c.year>=1900&&c.year<=2999&&text(c.make)&&text(c.model)&&text(c.trim)&&(c.equipmentKey===null||text(c.equipmentKey));
const sameTrim=(a:FactoryCohort,b:FactoryCohort)=>a.year===b.year&&a.make===b.make&&a.model===b.model&&a.trim===b.trim;
function stats(days:number[],ownDays:unknown){
 const sorted=[...days].sort((a,b)=>a-b),mid=Math.floor(sorted.length/2);
 const mean=sorted.reduce((a,b)=>a+b,0)/sorted.length;
 const median=sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
 const p75=sorted[Math.ceil(.75*sorted.length)-1];
 return {count:sorted.length,mean,median,p75,delta:validAge(ownDays)?ownDays-mean:null,aboveP75:validAge(ownDays)?ownDays>p75:null};
}
export function historicalSellThrough(q:Query,records:readonly SaleHistoryRecord[]){
 if(!text(q.tenantId)||!text(q.rooftopId)||!validConfig(q.configuration)||inventoryDaysAsOf(q.asOfDate,q.asOfDate)!==0||!HISTORY_WINDOWS.includes(q.lookbackDays)||!Number.isSafeInteger(q.minimumSample)||q.minimumSample<3||q.minimumSample>100||!["fixture","verified-dms"].includes(q.source))throw Error("invalid_history_query");
 const exact:number[]=[],trim:number[]=[],events=new Set<string>(),instances=new Set<string>();
 let unresolved=0;
 for(const r of records){
  if(r.tenantId!==q.tenantId||r.rooftopId!==q.rooftopId||r.source!==q.source)continue;
  if(!validConfig(r.configuration)||!sameTrim(q.configuration,r.configuration))continue;
  // Source must provide a reconciled final status, not an unfiltered sale
  // event stream. A duplicate/conflicting lifecycle blocks cohort use.
  if(!text(r.eventId)||!text(r.inventoryInstanceId)||events.has(r.eventId)||instances.has(r.inventoryInstanceId))return {state:"unavailable" as const,reason:"duplicate_or_conflicting_sale_lifecycle"};
  events.add(r.eventId);instances.add(r.inventoryInstanceId);
  if(r.status!=="retail-final")continue;
  const since=inventoryDaysAsOf(r.deliveredDate,q.asOfDate);
  const age=inventoryDaysAsOf(r.admittedDate,r.deliveredDate);
  if(since===null||age===null){unresolved++;continue;}
  if(since>q.lookbackDays)continue;
  trim.push(age);
  if(q.configuration.equipmentKey!==null&&r.configuration.equipmentKey===q.configuration.equipmentKey)exact.push(age);
 }
 const broad=trim.length>=q.minimumSample?stats(trim,q.ownDays):null;
 if(unresolved)return {state:"unavailable" as const,reason:"unresolved_sale_dates",unresolved};
 if(exact.length<q.minimumSample)return {state:"insufficient_exact" as const,exactCount:exact.length,minimumSample:q.minimumSample,trimContext:broad};
 return {state:"available" as const,match:"exact-equipment" as const,...stats(exact,q.ownDays),trimContext:broad,lookbackDays:q.lookbackDays,asOfDate:q.asOfDate,source:q.source};
}
// Deliberately fabricated training cohort, not dealer or factory records.
// The equipment key is a synthetic grouping identifier, not a factory code.
const SAMPLE_CONFIG:FactoryCohort={year:2026,make:"Chevrolet",model:"Silverado 1500",trim:"LT",equipmentKey:"sample-equipment-a"};
export const SAMPLE_HISTORY_AS_OF="2026-12-12";
const dateOffset=(n:number)=>new Date(Date.parse(SAMPLE_HISTORY_AS_OF+"T00:00:00Z")-n*86400000).toISOString().slice(0,10);
const SAMPLE_HISTORY:SaleHistoryRecord[]=[18,23,27,32,35,38,42,49].map((days,i)=>({tenantId:"sample-tenant",rooftopId:"scranton-chevrolet-demo",eventId:"sample-delivery-"+i,inventoryInstanceId:"sample-history-"+i,configuration:SAMPLE_CONFIG,admittedDate:dateOffset(days+(i+1)*8),deliveredDate:dateOffset((i+1)*8),status:"retail-final",source:"fixture"}));
export function sampleHistoricalSellThrough(v:{stock:string;year:number;model:string;trim:string;daysInInventory?:number},prefs:HistoryPreferences){
 if(!prefs.enabled)return {state:"disabled" as const};
 const known=v.stock==="SN7412"&&v.year===2026&&v.model==="Silverado 1500"&&v.trim==="LT";
 return historicalSellThrough({tenantId:"sample-tenant",rooftopId:"scranton-chevrolet-demo",configuration:known?SAMPLE_CONFIG:{year:v.year,make:"Chevrolet",model:v.model,trim:v.trim,equipmentKey:null},asOfDate:SAMPLE_HISTORY_AS_OF,lookbackDays:prefs.lookbackDays,minimumSample:5,source:"fixture",ownDays:v.daysInInventory},known?SAMPLE_HISTORY:[]);
}
