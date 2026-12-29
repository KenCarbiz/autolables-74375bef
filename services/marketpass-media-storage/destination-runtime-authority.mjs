// Server-only runtime authority for each delivery destination. Every fact the
// destination resolver needs is read here from trusted server ports, per
// request, scoped by the verified request alone. Nothing from the browser body
// is consulted. The result is an eligibility decision: bytes still need the
// private media gateway.
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const slug=v=>typeof v==="string"&&/^[A-Za-z0-9._:-]{1,128}$/.test(v);
const time=v=>typeof v==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v)?Date.parse(v):NaN;
const SCOPE=["tenant","store","stay","destination"];
const same=(a,b,ks)=>!!a&&ks.every(k=>a[k]===b[k]);
const SERVABLE=["inventory","marketpass"];
const HELD=Object.freeze({"customer-room":"customer-room-compositions-not-pinned"});

export function createDestinationRuntimeAuthority(config,ports,resolver){
 const enabled=config?.enabled===true;
 const list=Array.isArray(config?.destinations)?config.destinations:[];
 // A held destination cannot be enabled by configuration.
 if(list.some(d=>own(HELD,d)))throw Error("held destination cannot be enabled");
 if(!list.every(d=>SERVABLE.includes(d))||new Set(list).size!==list.length)throw Error("unknown destination");
 const required=["verifyDestinationRequest","readBillingAuthority","readStayAuthority","readDestinationHead","readFallbacks","now"];
 const ready=enabled&&required.every(k=>typeof ports?.[k]==="function")&&typeof resolver?.resolve==="function";
 const portMs=Number.isInteger(config?.portTimeoutMs)&&config.portTimeoutMs>=1?Math.min(config.portTimeoutMs,10000):2000;
 const destinations=new Set(ready?list:[]);
 const result=(kind,reason,extra={})=>Object.freeze({kind,reason,...extra,bytesAuthorized:false,requiresRuntimeAuthority:true,publicationAuthorized:false,generationAuthorized:false,paidDispatch:false});
 const clock=()=>{const n=ports.now();if(!Number.isSafeInteger(n)||n<1000000000000)throw Error("clock");return n};
 const future=(v,n)=>Number.isFinite(time(v))&&time(v)>n;

 // Each port gets its own deadline and abort signal. A port that does not
 // settle in time is treated as an unavailable authority, never as a "no".
 async function call(name,arg,outer){
  const ac=new AbortController();
  const stop=()=>ac.abort();
  if(outer?.aborted)throw Error("aborted");
  outer?.addEventListener?.("abort",stop,{once:true});
  let timer;
  try{
   return await Promise.race([
    Promise.resolve().then(()=>ports[name](arg,Object.freeze({signal:ac.signal,timeoutMs:portMs}))),
    new Promise((_,rej)=>{timer=setTimeout(()=>{ac.abort();rej(Error("deadline"))},portMs)})
   ]);
  }finally{clearTimeout(timer);outer?.removeEventListener?.("abort",stop)}
 }

 async function authorize(request,slot,options){
  if(slot&&own(HELD,slot.destination))return result("held",HELD[slot.destination]);
  if(!ready)return result("denied","runtime-disabled");
  if(!slot||!destinations.has(slot.destination))return result("denied","destination-not-enabled");
  try{
   const signal=options?.signal;
   const v=await call("verifyDestinationRequest",request,signal);
   let n=clock();
   if(!v||v.verified!==true||v.current!==true||!["tenant","store","stay"].every(k=>uuid(v[k]))||v.destination!==slot.destination||
    v.deviceProfile!==slot.deviceProfile||!slug(v.accessRevision)||!future(v.expiresAt,n))return result("denied","request-not-verified");
   const scope=Object.freeze({tenant:v.tenant,store:v.store,stay:v.stay,destination:v.destination});

   const b=await call("readBillingAuthority",scope,signal);
   n=clock();
   if(!same(b,scope,SCOPE)||b.verified!==true||b.current!==true||b.app!=="autolabels"||b.status!=="active"||
    !Array.isArray(b.destinations)||!b.destinations.includes(scope.destination)||!slug(b.billingRevision)||!future(b.expiresAt,n))
    return result("denied","billing-not-current");

   const s=await call("readStayAuthority",scope,signal);
   n=clock();
   if(!same(s,scope,SCOPE)||s.verified!==true||s.current!==true||!future(s.expiresAt,n))return result("denied","stay-not-current");

   const slotScope=Object.freeze({...scope,backgroundVersion:slot.backgroundVersion,compositionCode:slot.compositionCode,deviceProfile:slot.deviceProfile});
   const h=await call("readDestinationHead",slotScope,signal);
   if(h!==null&&(!same(h,slotScope,[...SCOPE,"backgroundVersion","compositionCode","deviceProfile"])||h.verified!==true||h.current!==true))
    return result("denied","head-not-current");
   const f=await call("readFallbacks",scope,signal);
   if(!same(f,scope,SCOPE)||f.verified!==true||f.current!==true)return result("denied","fallbacks-not-current");

   n=clock();
   const expiresAt=new Date(Math.min(time(v.expiresAt),time(b.expiresAt),time(s.expiresAt))).toISOString();
   if(!future(expiresAt,n))return result("denied","authority-expired");

   const authority={verified:true,current:true,tenant:scope.tenant,store:scope.store,stay:scope.stay,vin:s.vin,condition:s.condition,
    inStock:s.inStock===true,custodyVerified:s.custodyVerified===true,subscribed:true,
    destinations:{[scope.destination]:s.destinationEnabled===true},configurationSha:sha(s.configurationSha)?s.configurationSha:null,
    revisions:s.revisions,policy:s.policy,head:h===null?null:h.head,
    fallbacks:{actualPhoto:f.actualPhoto??null,neutral:f.neutral??null}};
   const d=resolver.resolve(slot,authority);
   return result(d.kind,d.reason,{decision:d,authorityExpiresAt:expiresAt,accessRevision:v.accessRevision,billingRevision:b.billingRevision});
  }catch{
   return result("denied","authority-unavailable");
  }
 }
 return Object.freeze({authorize,destinations:Object.freeze([...destinations])});
}
function own(o,k){return Object.prototype.hasOwnProperty.call(o,k)}
