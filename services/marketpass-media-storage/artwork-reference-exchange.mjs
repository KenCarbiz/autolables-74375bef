// Shared server-only candidate. No HTTP route, storage, credentials, provider,
// customer tokens or publication authority. Separate keys from snapshot signing.
import {validateCrossPlatformArtwork,isNativeCustomerRoomProfile} from "./cross-platform-artwork.mjs";
export const ARTWORK_TRANSPORT="mp-artwork-exchange-v1";
const LIMIT=16384, WINDOW=15000;
const exact=(o,ks)=>!!o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(o,k));
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const token=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(v);
const hex=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const profiles=["wide-16x9","compact-4x3","landscape-4x3","landscape-3x2","square-1x1","ultrawide-3440x1440"];
const scopeKeys=["tenantId","storeId","instanceId","vin"];
const claimKeys=["protocol","issuer","audience","method","scope","channel","profile","grantId","grantRevision","mappingRevision","nonce","issuedMs","expiresMs"];
const enc=new TextEncoder();
const bytes=s=>enc.encode(s);
const toHex=v=>Array.from(new Uint8Array(v),b=>b.toString(16).padStart(2,"0")).join("");
const fromHex=s=>Uint8Array.from(s.match(/../g),b=>parseInt(b,16));
const hash=async s=>toHex(await crypto.subtle.digest("SHA-256",bytes(s)));
const keyOk=k=>k instanceof Uint8Array&&k.byteLength>=32&&k.byteLength<=128;
const key=async k=>crypto.subtle.importKey("raw",k,{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
const macInput=(direction,id,body)=>JSON.stringify([ARTWORK_TRANSPORT,direction,id,body]);
const sign=async(k,direction,id,body)=>toHex(await crypto.subtle.sign("HMAC",await key(k),bytes(macInput(direction,id,body))));
const verify=async(k,direction,id,body,sig)=>hex(sig)&&await crypto.subtle.verify("HMAC",await key(k),fromHex(sig),bytes(macInput(direction,id,body)));
const clock=now=>{const n=now();if(!Number.isSafeInteger(n)||n<1000000000000||n>9999999999999)throw Error("clock");return n;};
const validScope=s=>exact(s,scopeKeys)&&scopeKeys.slice(0,3).every(k=>uuid(s[k]))&&typeof s.vin==="string"&&/^[A-HJ-NPR-Z0-9]{17}$/.test(s.vin);
const sameScope=(a,b)=>validScope(a)&&validScope(b)&&scopeKeys.every(k=>a[k]===b[k]);
const validTarget=t=>t&&validScope(t.scope)&&["marketpass","customer-room"].includes(t.channel)&&(profiles.includes(t.profile)||(t.channel==="customer-room"&&isNativeCustomerRoomProfile(t.profile)))&&uuid(t.grantId)&&token(t.grantRevision)&&token(t.mappingRevision);
const sameTarget=(a,b)=>validTarget(a)&&validTarget(b)&&sameScope(a.scope,b.scope)&&["channel","profile","grantId","grantRevision","mappingRevision"].every(k=>a[k]===b[k]);
const claimsValid=(c,n)=>exact(c,claimKeys)&&c.protocol===ARTWORK_TRANSPORT&&c.issuer==="autofilm-server"&&c.audience==="autolabels-server"&&c.method==="POST"&&validTarget(c)&&uuid(c.nonce)&&Number.isSafeInteger(c.issuedMs)&&Number.isSafeInteger(c.expiresMs)&&c.issuedMs>=n-WINDOW&&c.issuedMs<=n&&c.expiresMs>n&&c.expiresMs-c.issuedMs<=WINDOW;
const canonical=c=>JSON.stringify(Object.fromEntries(claimKeys.map(k=>[k,k==="scope"?Object.fromEntries(scopeKeys.map(x=>[x,c.scope[x]])):c[k]])));
const envelope=e=>exact(e,["keyId","body","signature"])&&token(e.keyId)&&typeof e.body==="string"&&e.body.length<=LIMIT&&bytes(e.body).length<=LIMIT&&hex(e.signature);
const copyKeys=config=>{
 const out=new Map();
 if(!config||config.enabled!==true||!Array.isArray(config.keys)||config.keys.length<1||config.keys.length>4)return out;
 for(const k of config.keys){
  if(!exact(k,["id","requestKey","responseKey"])||!token(k.id)||out.has(k.id)||!keyOk(k.requestKey)||!keyOk(k.responseKey)||toHex(k.requestKey)===toHex(k.responseKey))return new Map();
  out.set(k.id,{request:Uint8Array.from(k.requestKey),response:Uint8Array.from(k.responseKey)});
 }
 return out;
};
const validAuthority=(a,c,n)=>a&&a.verified===true&&a.current===true&&a.entitled===true&&a.placementAuthorized===true&&a.custodyVerified===true&&a.inStock===true&&sameTarget(a,c)&&Number.isSafeInteger(a.expiresMs)&&a.expiresMs>n;
const validExpected=(e,c)=>e&&sameScope(e.scope,c.scope)&&e.placement?.app==="autofilm"&&e.placement?.channel===c.channel&&e.rendition?.profile===c.profile;
const authorityPins=(a,e)=>JSON.stringify([a.grantRevision,a.mappingRevision,a.expiresMs,e.scope,e.condition,e.placement,e.revisions,e.identity,e.rendition,e.expiresAt]);
const validResponse=(r,c,n)=>r&&typeof r.expiresAt==="string"&&Date.parse(r.expiresAt)<=c.expiresMs&&Date.parse(r.expiresAt)>n;

// Producer ports: readAuthority must independently verify the current AutoFilm
// app entitlement, exact AutoLabels mapping, placement grant and inventory stay;
// claimNonce must be atomic and shared across replicas until expiry. No local
// in-memory nonce set is acceptable outside tests. readReference must use the
// current primary approved-artwork record and independently derived expected pins.
export function createArtworkReferenceProducer(config,ports){
 const keys=copyKeys(config);
 const enabled=keys.size>0&&["now","readAuthority","claimNonce","readReference"].every(k=>typeof ports?.[k]==="function");
 return async function produce(request){
  try{
   if(!enabled||!envelope(request)||!keys.has(request.keyId))return null;
   const {keyId,body,signature}=request,k=keys.get(keyId);
   if(!await verify(k.request,"request",keyId,body,signature))return null;
   const c=JSON.parse(body),n=clock(ports.now);
   if(!claimsValid(c,n)||canonical(c)!==body)return null;
   Object.freeze(c.scope);Object.freeze(c);
   const a=await ports.readAuthority(c);
   if(!validAuthority(a,c,clock(ports.now)))return null;
   // Consume before lookup; any failure after consumption requires a new nonce.
   if(await ports.claimNonce({issuer:c.issuer,nonce:c.nonce,expiresMs:c.expiresMs})!==true)return null;
   const first=await ports.readReference(c);
   const t=clock(ports.now);
   if(!claimsValid(c,t)||!first||!validExpected(first.expected,c)||!validResponse(first.raw,c,t))return null;
   const checked=validateCrossPlatformArtwork(first.raw,first.expected,t);
   if(!checked.ok||Date.parse(first.raw.expiresAt)>a.expiresMs)return null;
   const payload=JSON.stringify(first.raw);
   if(bytes(payload).length>LIMIT/2)return null;
   const pin=authorityPins(a,first.expected);
   const again=await ports.readAuthority(c);
   const last=await ports.readReference(c);
   const after=clock(ports.now);
   if(!claimsValid(c,after)||!validAuthority(again,c,after)||!last||!validExpected(last.expected,c)||authorityPins(again,last.expected)!==pin||!validResponse(last.raw,c,after)||Date.parse(last.raw.expiresAt)>again.expiresMs||!validateCrossPlatformArtwork(last.raw,last.expected,after).ok)return null;
   // Compare stable data, not freshly minted reference timestamps.
   const stable=r=>JSON.stringify([r.contract,r.scope,r.condition,r.placement,r.revisions,r.identity,r.rendition,r.disclosure]);
   if(stable(JSON.parse(payload))!==stable(last.raw)||!validateCrossPlatformArtwork(JSON.parse(payload),last.expected,after).ok)return null;
   const reply=JSON.stringify([await hash(body),c.nonce,payload]);
   if(bytes(reply).length>LIMIT)return null;
   const proof=await sign(k.response,"response",keyId,reply);
   if(!claimsValid(c,clock(ports.now))||!validResponse(JSON.parse(payload),c,clock(ports.now)))return null;
   return Object.freeze({keyId,body:reply,signature:proof});
  }catch{return null;}
 };
}

// Consumer ports must be server-owned. readContext(target) independently reads
// local room/listing authorization and authoritative current pins; never builds
// expected from the received response. exchange is a fixed-origin TLS transport
// with a bounded body and timeout, no redirects, no browser access, no retries
// using the same nonce. Actual implementations are deliberately not supplied.
export function createArtworkReferenceConsumer(config,ports){
 const keys=copyKeys(config),keyId=config?.activeKeyId,k=keys.get(keyId);
 const enabled=!!k&&["now","readContext","exchange"].every(name=>typeof ports?.[name]==="function");
 return async function consume(target){
  try{
   if(!enabled||!validTarget(target))return null;
   const fixed=Object.freeze({...Object.fromEntries(["channel","profile","grantId","grantRevision","mappingRevision"].map(k=>[k,target[k]])),scope:Object.freeze(Object.fromEntries(scopeKeys.map(k=>[k,target.scope[k]])))});
   const context=await ports.readContext(fixed),n=clock(ports.now);
   if(!validAuthority(context?.authority,fixed,n)||!validExpected(context?.expected,fixed))return null;
   const c={protocol:ARTWORK_TRANSPORT,issuer:"autofilm-server",audience:"autolabels-server",method:"POST",...fixed,nonce:crypto.randomUUID(),issuedMs:n,expiresMs:Math.min(n+WINDOW,context.authority.expiresMs)};
   if(!claimsValid(c,n))return null;
   const pin=authorityPins(context.authority,context.expected),body=canonical(c);
   const request=Object.freeze({keyId,body,signature:await sign(k.request,"request",keyId,body)});
   const reply=await ports.exchange(request);
   if(!envelope(reply)||reply.keyId!==keyId||!await verify(k.response,"response",keyId,reply.body,reply.signature))return null;
   const parts=JSON.parse(reply.body);
   if(!Array.isArray(parts)||parts.length!==3||parts[0]!==await hash(body)||parts[1]!==c.nonce||typeof parts[2]!=="string"||bytes(parts[2]).length>LIMIT/2)return null;
   const raw=JSON.parse(parts[2]),fresh=await ports.readContext(fixed),after=clock(ports.now);
   if(!claimsValid(c,after)||!validAuthority(fresh?.authority,fixed,after)||!validExpected(fresh?.expected,fixed)||authorityPins(fresh.authority,fresh.expected)!==pin||!validResponse(raw,c,after)||Date.parse(raw.expiresAt)>fresh.authority.expiresMs)return null;
   const checked=validateCrossPlatformArtwork(raw,fresh.expected,after);
   return checked.ok?checked:null;
  }catch{return null;}
 };
}
