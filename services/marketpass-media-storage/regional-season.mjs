// Non-production candidate.
import matrix from "./regional-artwork-matrix.json" with {type:"json"};
// Snow is opt-in per region in the matrix. A region without snowPermitted:true
// never gets snow, whatever the caller's climate record says; unknown regions
// are not trusted at all and fall back to approved neutral scenery.
const REGIONS=new Map(matrix.regions.map(r=>[r.id,r.snowPermitted===true]));
export function selectRegionalBackground(s){
 const hold=reason=>({action:"hold",reason,paidDispatch:false});
 const token=x=>typeof x==="string"&&/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(x);
 const uuid=x=>typeof x==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
 const digest=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
 const seasons=["spring","summer","fall","winter","master"];
 const allowedProfiles=["wide-16x9","compact-4x3","landscape-4x3","landscape-3x2","square-1x1","ultrawide-3440x1440"];
 if(!s||!uuid(s.tenant)||!uuid(s.store)||!["infiniti","hyundai","nissan","volkswagen"].includes(s.oem)||!["inventory","marketpass","customer-room"].includes(s.destination)||s.enabled!==true||s.entitled!==true||!["signature-v1","retail-inventory-v1","retail-marketing-v1"].includes(s.family)||!allowedProfiles.includes(s.profile)||!["daylight","dusk"].includes(s.lighting)||!token(s.geometry)||!Array.isArray(s.assets)||s.assets.length>10000)return hold("invalid-or-disabled");
 if(s.family!=="signature-v1"&&s.lighting!=="daylight")return hold("retail-daylight-required");
 const c=s.climate;
 const known=!!(c&&c.tenant===s.tenant&&c.store===s.store&&c.current===true&&c.verified===true&&token(c.region)&&REGIONS.has(c.region)&&token(c.revision)&&token(c.evidenceRef)&&token(c.locationRevision)&&c.locationRevision===s.locationRevision&&Array.isArray(c.months)&&c.months.length===12&&c.months.every(m=>m&&seasons.includes(m.season)&&typeof m.snowAllowed==="boolean"&&["snow-free","snow"].includes(m.preferred)&&(m.preferred!=="snow"||m.snowAllowed)));
 const snowOk=known&&REGIONS.get(c.region)===true;
 const months=known?c.months.map(m=>snowOk?m:{...m,snowAllowed:false,preferred:"snow-free"}):null;
 let month=null,day=null,year=null;
 if(known){try{if(typeof s.asOf!=="string"||new Date(s.asOf).toISOString()!==s.asOf||typeof c.timeZone!=="string"||c.timeZone.length>128)return hold("invalid-clock");const p=new Intl.DateTimeFormat("en-US",{timeZone:c.timeZone,year:"numeric",month:"numeric",day:"numeric"}).formatToParts(new Date(s.asOf));const get=k=>Number(p.find(x=>x.type===k)?.value);month=get("month");day=get("day");year=get("year");if(!Number.isInteger(month)||month<1||month>12)return hold("invalid-calendar")}catch{return hold("invalid-clock-or-timezone")}}
 // Rights must still be held at the moment the selection applies; no future rights are assumed.
 const rightsCover=a=>typeof a.rightsUntil==="string"&&typeof s.asOf==="string"&&Number.isFinite(Date.parse(a.rightsUntil))&&Date.parse(a.rightsUntil)>Date.parse(s.asOf);
 const eligible=a=>a&&(a.scene!=="snow"||(known&&a.region===c.region&&snowOk))&&a.tenant===s.tenant&&a.oem===s.oem&&a.destination===s.destination&&(s.destination!=="inventory"||a.season==="master")&&a.current===true&&a.approved===true&&a.rightsCurrent===true&&rightsCover(a)&&a.family===s.family&&a.profile===s.profile&&a.lighting===s.lighting&&a.geometry===s.geometry&&uuid(a.id)&&digest(a.sha);
 const assets=s.assets.filter(eligible);
 function choose(rule,override){
   const tiers=[];
   if(known){
     if(override){if(override.tenant!==s.tenant||override.store!==s.store||override.authorized!==true||override.climateRevision!==c.revision||override.region!==c.region||!seasons.includes(override.season)||!["snow","snow-free"].includes(override.scene)||(override.scene==="snow"&&!rule.snowAllowed))return {error:"invalid-override"};tiers.push([c.region,override.season,override.scene]);}
     else{tiers.push([c.region,rule.season,rule.preferred]);if(rule.preferred==="snow")tiers.push([c.region,rule.season,"snow-free"])}
     tiers.push([c.region,"master","snow-free"]);
   }
   tiers.push(["universal","master","neutral"]);
   for(const [region,season,scene] of tiers){const m=assets.filter(a=>a.region===region&&a.season===season&&a.scene===scene);if(m.length>1)return {error:"conflicting-backgrounds"};if(m.length===1)return m[0]}
   return null;
 }
 if(s.override&&!known)return hold("override-requires-climate");
 const selected=choose(known?months[month-1]:null,s.override);
 if(selected?.error)return hold(selected.error);
 const describe=a=>a?{id:a.id,sha:a.sha,region:a.region,season:a.season,scene:a.scene}:null;
 let prewarm=null;
 if(known&&!s.override&&s.prewarmEnabled===true){const next=months[month%12],now=months[month-1],days=new Date(Date.UTC(year,month,0)).getUTCDate()-day+1;if(days<=30&&JSON.stringify(next)!==JSON.stringify(now)){const a=choose(next,null);if(a&&!a.error&&a.id!==selected?.id)prewarm={daysUntilTransition:days,background:describe(a)}}}
 return {action:selected?"select":"artwork-gap",background:describe(selected),prewarm,localMonth:month,climateRevision:known?c.revision:null,paidDispatch:false};
}
