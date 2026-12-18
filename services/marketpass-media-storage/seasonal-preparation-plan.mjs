// Deterministic, read-only planning. No timer, queue, provider, DB write,
// publication, subscription inference or assumption of future asset rights.
import {planRegionalLibrary} from "./regional-library-plan.mjs";
const DAY=86400000;
const rev=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
const keys=["platformRevision","rooftopRevision","preferenceRevision"];
const equalSlot=(a,b)=>a&&b&&["tenant","oem","destination","geometry","family","profile","lighting","region","season","scene"].every(k=>a[k]===b[k]);
const scope=r=>({tenant:r.tenant,store:r.store,oem:r.oem,destination:r.destination,geometry:r.geometry,family:r.family,profile:r.profile,lighting:r.lighting});
const monthReader=zone=>{
 const fmt=new Intl.DateTimeFormat("en-US",{timeZone:zone,calendar:"gregory",numberingSystem:"latn",year:"numeric",month:"numeric"});
 return ms=>{const parts=fmt.formatToParts(new Date(ms));return Number(parts.find(x=>x.type==="year").value)*12+Number(parts.find(x=>x.type==="month").value)-1;};
};
function nextBoundary(read,from,limit){
 const month=read(from);
 if(read(limit)===month)return null;
 // Find the first millisecond in the next local month. Do not assume UTC
 // midnight or a fixed offset, including across DST and year rollover.
 let lo=from,hi=limit;
 while(hi-lo>1){const mid=lo+Math.floor((hi-lo)/2);if(read(mid)===month)lo=mid;else hi=mid;}
 return hi;
}

export function planSeasonalPreparation({requests,assets,asOf,horizonDays=30}={}){
 const hold=reason=>({state:"hold",reason,transitions:[],skipped:[],paidDispatch:false,publicationAuthorized:false});
 if(!Array.isArray(requests)||requests.length>200||!Array.isArray(assets)||assets.length>10000||!Number.isInteger(horizonDays)||horizonDays<1||horizonDays>30)return hold("invalid-input");
 let start;
 try{start=Date.parse(asOf);if(typeof asOf!=="string"||new Date(start).toISOString()!==asOf||start<0||start+30*DAY>253402300799999)return hold("invalid-clock");}catch{return hold("invalid-clock");}
 const present=planRegionalLibrary({requests,assets,asOf});
 if(present.state!=="planned")return hold(present.reason);
 const groups=new Map(),skipped=[],transitions=[];
 for(const [i,r] of requests.entries()){
  const current=present.requests[i],s=scope(r);
  const skip=reason=>skipped.push({...s,reason});
  if(current.state==="not-eligible"||current.state==="climate-review-required"){skip(current.state);continue;}
  if(r.destination==="inventory"){skip("destination-has-no-seasonal-variants");continue;}
  if(r.seasonMode!=="automatic"||r.seasonalAllowed!==true||r.geographicAllowed!==true){skip("automatic-seasonal-disabled");continue;}
  if(!current.climateRevision||!r.climate||!current.activeSlot){skip("climate-unverified");continue;}
  if(!keys.every(k=>rev(r[k]))){skip("control-revisions-unverified");continue;}
  try{
   const read=monthReader(r.climate.timeZone);
   let boundary=nextBoundary(read,start,start+horizonDays*DAY),found=false;
   while(boundary!==null){
    const next=r.climate.months[read(boundary)%12];
    const target={...current.activeSlot,season:next.season,scene:next.preferred};
    if(!equalSlot(target,current.activeSlot)){
     const group=groups.get(boundary)??[];
     group.push({r,current,target});groups.set(boundary,group);found=true;break;
    }
    boundary=nextBoundary(read,boundary,start+horizonDays*DAY);
   }
   if(!found)skip("no-transition-in-window");
  }catch{skip("climate-calendar-invalid");}
 }
 for(const [boundary,group] of [...groups].sort(([a],[b])=>a-b)){
  const effectiveAt=new Date(boundary).toISOString();
  const future=planRegionalLibrary({requests:group.map(x=>x.r),assets,asOf:effectiveAt});
  if(future.state!=="planned")return hold("future-planning-failed");
  for(const [i,{r,current,target}] of group.entries()){
   const f=future.requests[i],s=scope(r);
   if(!equalSlot(target,f.activeSlot)||f.climateRevision!==current.climateRevision){skipped.push({...s,reason:"transition-evidence-changed"});continue;}
   let action="review-artwork-gap",asset=null;
   if(f.state==="ambiguous-artwork")action="review-artwork-conflict";
   else if(f.state==="current-slot-covered"){
    const matching=assets.filter(a=>a&&a.tenant===r.tenant&&a.id===f.selectedAssetId);
    if(matching.length!==1){action="review-artwork-conflict";}
    else{action="review-preparation";asset={id:matching[0].id,sha:matching[0].sha};}
   }
   const revisions={platformRevision:r.platformRevision,rooftopRevision:r.rooftopRevision,preferenceRevision:r.preferenceRevision,climateRevision:current.climateRevision,locationRevision:r.locationRevision};
   const planKey=JSON.stringify(["mp-seasonal-plan-v1",s,effectiveAt,target,revisions,action,asset]);
   transitions.push({...s,effectiveAt,from:current.activeSlot,to:target,action,asset,revisions,planKey,requiresFreshAuthorization:true,paidDispatch:false,publicationAuthorized:false});
  }
 }
 return {state:"planned",asOf,horizonDays,transitions,skipped,paidDispatch:false,publicationAuthorized:false};
}
