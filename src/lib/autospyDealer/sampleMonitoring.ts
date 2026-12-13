import {validRadius} from "../autospy/directory";
// Offline dealership prototype only. These identifiers are explicitly synthetic;
// never pass them to a provider, a scheduler, or a production persistence API.
export const SAMPLE_COMPETITORS=Array.from({length:10},(_,i)=>({id:"sample-competitor-"+(i+1),name:"Sample competitor "+String(i+1).padStart(2,"0")}));
export const REPORT_ROLES=["Sample general manager","Sample sales manager","Sample inventory manager"] as const;
export type ReportRole=typeof REPORT_ROLES[number];
export type SampleRadius=number;
export type SampleMonitoring={radius:SampleRadius;competitors:string[];watchedStocks:string[]};
export type SampleReportPlan={hour:string;roles:ReportRole[];weekdaysOnly:boolean};
export const defaultMonitoring=():SampleMonitoring=>({radius:30,competitors:[],watchedStocks:[]});
export const defaultReportPlan=():SampleReportPlan=>({hour:"07:00",roles:[],weekdaysOnly:false});
export function setSampleRadius(s:SampleMonitoring,radius:number):SampleMonitoring{
 const validated=validRadius(radius);
 return validated===null?s:{...s,radius:validated};
}
export function toggleSampleCompetitor(s:SampleMonitoring,id:string):SampleMonitoring{
 if(!SAMPLE_COMPETITORS.some(c=>c.id===id))return s;
 if(s.competitors.includes(id))return {...s,competitors:s.competitors.filter(x=>x!==id)};
 if(s.competitors.length>=10)return s;
 return {...s,competitors:[...s.competitors,id]};
}
export function toggleWatchedStock(s:SampleMonitoring,stock:string,allowed:readonly string[]):SampleMonitoring{
 if(!allowed.includes(stock))return s;
 return {...s,watchedStocks:s.watchedStocks.includes(stock)?s.watchedStocks.filter(x=>x!==stock):[...s.watchedStocks,stock]};
}
export function setSampleReportHour(s:SampleReportPlan,hour:string):SampleReportPlan{
 return /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(hour)?{...s,hour}:s;
}
export function toggleSampleReportRole(s:SampleReportPlan,role:ReportRole):SampleReportPlan{
 if(!REPORT_ROLES.includes(role))return s;
 return {...s,roles:s.roles.includes(role)?s.roles.filter(x=>x!==role):[...s.roles,role]};
}
export type SampleReportVehicle={stock:string;price:number;low:number};
export type SampleReport={id:string;inventory:number;above:number;below:number;tied:number;watched:number;competitors:number;radius:SampleRadius;openAssignments:number;plan:SampleReportPlan};
export function captureSampleReport(history:readonly SampleReport[],vehicles:readonly SampleReportVehicle[],monitoring:SampleMonitoring,plan:SampleReportPlan,openAssignments:number):SampleReport[]{
 // Bound the session archive without discarding existing previews silently.
 if(history.length>=20)return [...history];
 const stocks=new Set(vehicles.map(v=>v.stock));
 return [...history,{id:"sample-report-"+(history.length+1),inventory:vehicles.length,above:vehicles.filter(v=>v.price>v.low).length,below:vehicles.filter(v=>v.price<v.low).length,tied:vehicles.filter(v=>v.price===v.low).length,watched:monitoring.watchedStocks.filter(stock=>stocks.has(stock)).length,competitors:monitoring.competitors.length,radius:monitoring.radius,openAssignments,plan:{...plan,roles:[...plan.roles]}}];
}
