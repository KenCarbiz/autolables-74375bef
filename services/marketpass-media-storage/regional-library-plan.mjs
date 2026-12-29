// Demand-based regional artwork planning only. Never authorizes generation,
// publication, storage writes, licensing, or cross-tenant asset reuse.
import {selectRegionalBackground} from "./regional-season.mjs";
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const token=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const regions=["northeast","great-lakes","central-plains","southern-plains","southeast","gulf-coast","south-florida","desert-lowland","high-desert","mountain-west","pacific-northwest","coastal-california","interior-california","alaska","hawaii"];
const snowExcluded=new Set(["south-florida","gulf-coast","desert-lowland","coastal-california","interior-california","hawaii"]);
const profiles=["wide-16x9","compact-4x3","landscape-4x3","landscape-3x2","square-1x1","ultrawide-3440x1440"];
const families=["signature-v1","retail-inventory-v1","retail-marketing-v1"];
// A background is never substituted across OEM architecture or destination:
// both are part of the slot. Inventory has no seasonal variants (as in the
// photographic design authority), so its only slots are master slots.
const oems=["infiniti","hyundai","nissan","volkswagen"];
const destinations=["inventory","marketpass","customer-room"];
const slot=(r,region,season,scene)=>Object.freeze({tenant:r.tenant,oem:r.oem,destination:r.destination,geometry:r.geometry,family:r.family,profile:r.profile,lighting:r.lighting,region,season,scene});
const slotKey=s=>JSON.stringify([s.tenant,s.oem,s.destination,s.geometry,s.family,s.profile,s.lighting,s.region,s.season,s.scene]);

export function planRegionalLibrary({requests,assets,asOf}={}){
 const hold=reason=>({state:"hold",reason,slots:[],requests:[],paidDispatch:false,publicationAuthorized:false});
 if(!Array.isArray(requests)||requests.length>2000||!Array.isArray(assets)||assets.length>10000)return hold("invalid-input");
 try{if(typeof asOf!=="string"||new Date(asOf).toISOString()!==asOf)return hold("invalid-clock");}catch{return hold("invalid-clock");}
 const seen=new Set(),groups=new Map(),out=[];
 // Group only within a tenant and exact composition geometry/profile. No
 // cross-tenant licensing inference, no Cartesian product of national demand.
 const matches=new Map();
 for(const a of assets){
  if(!a||!uuid(a.tenant)||!uuid(a.id)||!sha(a.sha)||!oems.includes(a.oem)||!destinations.includes(a.destination)||a.destination==="inventory"&&a.season!=="master"||!token(a.geometry)||!families.includes(a.family)||!profiles.includes(a.profile)||!["daylight","dusk"].includes(a.lighting)||!["universal",...regions].includes(a.region)||!["master","spring","summer","fall","winter"].includes(a.season)||!["neutral","snow-free","snow"].includes(a.scene))continue;
  // Rights must cover the planning instant: the seasonal planner calls this at each future boundary.
  if(a.current!==true||a.approved!==true||a.rightsCurrent!==true||typeof a.rightsUntil!=="string"||!(Date.parse(a.rightsUntil)>Date.parse(asOf)))continue;
  const k=slotKey(a),list=matches.get(k)??[];list.push(a);matches.set(k,list);
 }
 function add(s,store){
  const key=slotKey(s),group=groups.get(key)??{slot:s,stores:new Set()};
  group.stores.add(store);groups.set(key,group);
 }
 for(const r of requests){
  if(!r||!uuid(r.tenant)||!uuid(r.store)||!oems.includes(r.oem)||!destinations.includes(r.destination)||!token(r.geometry)||!families.includes(r.family)||!profiles.includes(r.profile)||!["daylight","dusk"].includes(r.lighting)||r.family!=="signature-v1"&&r.lighting!=="daylight"||!["year-round","automatic"].includes(r.seasonMode))return hold("invalid-demand");
  const key=JSON.stringify([r.tenant,r.store,r.oem,r.destination,r.geometry,r.family,r.profile,r.lighting]);
  if(seen.has(key))return hold("duplicate-demand");seen.add(key);
  if(r.current!==true||r.entitled!==true||r.enabled!==true||r.preparationAllowed!==true){out.push({tenant:r.tenant,store:r.store,state:"not-eligible"});continue;}
  const c=r.geographicAllowed===true?r.climate:null;
  // Climate source must be reviewed, current and tied to rooftop. Existing
  // selector verifies the complete 12-month record and local calendar.
  if(c&&(!regions.includes(c.region)||snowExcluded.has(c.region)&&Array.isArray(c.months)&&c.months.some(m=>m?.snowAllowed===true||m?.preferred==="snow"))){out.push({tenant:r.tenant,store:r.store,state:"climate-review-required"});continue;}
  const verified=selectRegionalBackground({...r,climate:c,assets:[],asOf,override:null,prewarmEnabled:false});
  if(verified.action==="hold"){out.push({tenant:r.tenant,store:r.store,state:"climate-review-required"});continue;}
  const known=verified.climateRevision!==null&&verified.localMonth!==null;
  const desired=known?slot(r,c.region,"master","snow-free"):slot(r,"universal","master","neutral");
  add(slot(r,"universal","master","neutral"),r.store);
  if(known)add(desired,r.store);
  let active=desired;
  const seasonal=known&&r.seasonMode==="automatic"&&r.seasonalAllowed===true&&r.destination!=="inventory";
  if(seasonal){
   const m=c.months[verified.localMonth-1];
   active=slot(r,c.region,m.season,m.preferred);
   add(active,r.store);
   if(m.preferred==="snow")add(slot(r,c.region,m.season,"snow-free"),r.store);
  }
  const options=seasonal?[
   active,...(active.scene==="snow"?[slot(r,c.region,active.season,"snow-free")]:[]),desired,slot(r,"universal","master","neutral")
  ]:[desired,slot(r,"universal","master","neutral")];
  let selection=null,state="artwork-gap";
  for(const candidate of options){
   const found=matches.get(slotKey(candidate))??[];
   if(found.length>1){state="ambiguous-artwork";break;}
   if(found.length===1){selection=found[0].id;state=slotKey(candidate)===slotKey(active)?"current-slot-covered":"fallback-covered";break;}
  }
  out.push({tenant:r.tenant,store:r.store,oem:r.oem,destination:r.destination,state,activeSlot:active,selectedAssetId:selection,climateRevision:known?verified.climateRevision:null});
 }
 const slots=[...groups.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,g])=>{
  const count=(matches.get(key)??[]).length;
  return {...g.slot,rooftops:[...g.stores].sort(),status:count===1?"covered":count>1?"review-conflict":"artwork-gap"};
 });
 return {state:"planned",slots,requests:out,counts:{required:slots.length,covered:slots.filter(s=>s.status==="covered").length,gaps:slots.filter(s=>s.status==="artwork-gap").length,conflicts:slots.filter(s=>s.status==="review-conflict").length},paidDispatch:false,publicationAuthorized:false};
}
