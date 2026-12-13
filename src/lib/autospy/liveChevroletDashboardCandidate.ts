import {projectLiveChevroletEvidence} from "./liveInventoryEvidenceBridge.ts";
import type {AutospyScope,StaffCapabilities} from "./contracts.ts";
import {oemRuntimeConfig,runtimeOem} from "./oemRuntime.ts";

// Proposed authenticated server adapter. NOT a deployed edge operation.
// Never accept raw observation packets or a user identity from browser input.
export type LiveCaller=AutospyScope&{userId:string;caps:StaffCapabilities};
export type LiveDeps={
 getEnv:(key:string)=>string|undefined;
 // Scope selected by the request; omitted means the original Chevrolet read.
 oem?:string;
 resolve:()=>Promise<LiveCaller|null>;
 // Recheck the explicit grant, paid period, current watchlist version and
 // exact membership snapshot. Pausing a member need not advance the version.
 reauthorize:(caller:LiveCaller,watchlistVersion:number,watchlistFingerprint:string)=>Promise<{validUntil:string}|null>;
 read:(args:{p_user:string;p_tenant:string;p_store:string;p_oem:string;p_contract:string;p_decoder:string})=>Promise<{data:unknown;error:unknown}>;
 now:()=>Date;
};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const on=(v:string|undefined)=>v?.trim().toLowerCase()==="true";
const allowed=(c:LiveCaller|null):c is LiveCaller=>!!c&&uuid.test(c.userId)&&uuid.test(c.tenantId)&&uuid.test(c.rooftopId)&&runtimeOem(c.oem)!==null&&c.caps.available===true&&c.caps.canViewReports===true&&c.caps.canViewComparisons===true&&c.caps.oems.includes(c.oem);
const same=(a:LiveCaller,b:LiveCaller)=>a.userId===b.userId&&a.tenantId===b.tenantId&&a.rooftopId===b.rooftopId&&a.oem===b.oem;
const obj=(x:unknown):Record<string,unknown>=>x!==null&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:{};
const noCache={"Cache-Control":"private, no-store, max-age=0","Pragma":"no-cache","Vary":"Authorization"};
const response=<T>(status:number,body:T)=>({status,headers:noCache,body});
const absent=()=>response(404,{error:"not_found"});
const unavailable=()=>response(503,{error:"live_evidence_unavailable"});
// Each OEM reads only its own release keys, contract and decoder revision.
// SQL independently requires that OEM's current certification.
const config=(get:LiveDeps["getEnv"],oem:string)=>oemRuntimeConfig(oem,"live",get);
export async function readLiveChevroletDashboard(deps:LiveDeps){
 try{
  const requestedOem=deps.oem??"CHEVROLET";
  const cfg=config(deps.getEnv,requestedOem);
  if(!cfg)return absent();
  const caller=await deps.resolve();
  if(!allowed(caller)||caller.oem!==requestedOem)return absent();
  const result=await deps.read({p_user:caller.userId,p_tenant:caller.tenantId,p_store:caller.rooftopId,p_oem:caller.oem,p_contract:cfg.contract,p_decoder:cfg.decoder});
  if(result.error)return unavailable();
  if(result.data===null)return absent();
  const packet=obj(result.data);
  if(packet.state!=="ready")return unavailable();
  // Recheck authenticated context and runtime gates after the database read.
  // SQL must independently enforce explicit rooftop read_management grant.
  const current=await deps.resolve(),again=config(deps.getEnv,caller.oem);
  if(!allowed(current)||!same(current,caller)||!again||again.contract!==cfg.contract||again.decoder!==cfg.decoder)return absent();
  if(typeof packet.watchlistVersion!=="number"||!Number.isSafeInteger(packet.watchlistVersion)||packet.watchlistVersion<1)return unavailable();
  if(typeof packet.watchlistFingerprint!=="string"||! /^[0-9a-f]{32}$/.test(packet.watchlistFingerprint))return unavailable();
  const lease=await deps.reauthorize(current,packet.watchlistVersion,packet.watchlistFingerprint);
  if(!lease)return absent();
  const finalConfig=config(deps.getEnv,caller.oem);
  if(!finalConfig||finalConfig.contract!==cfg.contract||finalConfig.decoder!==cfg.decoder)return absent();
  const now=deps.now(),at=now.getTime();
  const authorityEnd=Date.parse(lease.validUntil);
  if(!Number.isFinite(authorityEnd)||authorityEnd<=at)return absent();
  const projected=projectLiveChevroletEvidence(packet,caller,now);
  // Never display an offer after its admitted expiry. Bound the entire
  // response conservatively, including evidence used in calculated ranks.
  const ends=[at+15000,authorityEnd,Date.parse(String(packet.licenseExpiresAt))];
  for(const x of Array.isArray(packet.own)?packet.own:[]){
   const r=obj(x);
   for(const k of ["priceExpiresAt","factoryExpiresAt"])if(r[k]!=null){const t=Date.parse(String(r[k]));if(t>at)ends.push(t);}
   const t=Date.parse(String(r.priceObservedAt));if(t+86400000>=at)ends.push(t+86400000);
  }
  for(const x of Array.isArray(packet.competitors)?packet.competitors:[]){
   const r=obj(x);
   for(const k of ["expiresAt","factoryExpiresAt"])if(r[k]!=null){const t=Date.parse(String(r[k]));if(t>at)ends.push(t);}
   const t=Date.parse(String(obj(r.evidence).observedAt));if(t+86400000>=at)ends.push(t+86400000);
  }
  const expiry=Math.min(...ends);
  if(!Number.isFinite(expiry)||expiry<=at)return unavailable();
  // Minimize the client response: only derived headline ranks and selected
  // dealer offers. Do not send raw build payloads, contract IDs, credentials,
  // source receipts or unneeded provider fields.
  const r=projected.report;
  const rows=r.rows.map(v=>({listingInstanceId:v.listingInstanceId,stockNumber:v.stockNumber,vin:v.vin,year:v.year,model:v.model,trim:v.trim,
   ownAdvertisedCents:v.ownAdvertisedCents,priceObservedAt:v.priceObservedAt,subjectPriceCurrent:v.subjectPriceCurrent,position:v.position,
   headline:v.headline,reasons:v.reasons}));
  const body={schema:"autospy-live-dashboard-candidate/1" as const,scope:r.scope,asOf:r.asOf,validUntil:new Date(expiry).toISOString(),
   totals:r.totals,coverage:r.coverage,unclassifiedOwnInventory:projected.unclassifiedOwnInventory,dealerNames:projected.dealerNames,
   strategicRecommendations:"not_authorized" as const,rows};
  if(new TextEncoder().encode(JSON.stringify(body)).byteLength>2_000_000)return unavailable();
  // Projection and serialization may consume the remaining lease. Never send
  // prices after authority or evidence expiry, even if the client would hide it.
  const finishedAt=deps.now().getTime();
  if(!Number.isFinite(finishedAt)||finishedAt<at||finishedAt>=expiry)return unavailable();
  return response(200,body);
 }catch{return unavailable();}
}
export type LiveDashboardData=Extract<Awaited<ReturnType<typeof readLiveChevroletDashboard>>["body"],{schema:"autospy-live-dashboard-candidate/1"}>;
