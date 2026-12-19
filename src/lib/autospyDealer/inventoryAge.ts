// Calendar age from trusted rooftop admission, never listing refresh.
export const AGE_PRESETS=[0,30,45,60,90,120] as const;
export const MAX_AGE_DAYS=36500;
export function validAge(n:unknown):n is number{return typeof n==="number"&&Number.isSafeInteger(n)&&n>=0&&n<=MAX_AGE_DAYS;}
const day=(s:unknown)=>{if(typeof s!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(s))return null;const ms=Date.parse(s+"T00:00:00Z");return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===s?ms/86400000:null;};
export function inventoryDaysAsOf(admission:unknown,asOf:unknown){const a=day(admission),b=day(asOf);return a!==null&&b!==null&&validAge(b-a)?b-a:null;}
export function ageMembership(age:unknown,min:number):"yes"|"no"|"unknown"{if(!validAge(min))throw Error("invalid_age_threshold");return min===0?"yes":!validAge(age)?"unknown":age>=min?"yes":"no";}
export const ageLabel=(n:number)=>n===0?"All ages":n+"+ days";
export const sampleAgeLabel=(n:unknown)=>validAge(n)?n+" sample days in stock":"Inventory age unavailable";
export type MarketAgeRow={id:string;advertisedDays:number|null};
export function marketAgeBenchmark(enabled:boolean,own:unknown,rows:readonly MarketAgeRow[]){
 if(!enabled)return {state:"disabled" as const};
 const ids=new Set<string>();const days:number[]=[];
 for(const r of rows){if(typeof r.id!=="string"||!r.id.trim()||ids.has(r.id))return {state:"unavailable" as const};ids.add(r.id);if(validAge(r.advertisedDays))days.push(r.advertisedDays);}
 if(days.length<3||days.length!==rows.length)return {state:"unavailable" as const};
 const mean=days.reduce((a,b)=>a+b,0)/days.length;
 const sorted=[...days].sort((a,b)=>a-b),mid=Math.floor(sorted.length/2);
 return {state:"available" as const,mean,median:days.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2,count:days.length,delta:validAge(own)?own-mean:null};
}
// Synthetic benchmark only. Not live market evidence or time to sale.
export const SILVERADO_SAMPLE_MARKET_AGE=[30,42,54,39,45].map((advertisedDays,i)=>({id:"sample-age-"+i,advertisedDays}));
