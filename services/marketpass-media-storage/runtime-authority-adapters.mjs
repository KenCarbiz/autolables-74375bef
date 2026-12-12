// Candidate server-to-server authority adapters. No browser credentials,
// hosted endpoint, environment lookup, or production grants are installed.
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const slug=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const hex=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const profiles=["wide-16x9","compact-4x3","landscape-4x3","landscape-3x2","square-1x1","ultrawide-3440x1440"];
const scopeKeys=["tenant","store","stay","channel","profile","versionId"];
export const MEDIA_AUDIENCE="autolabels-private-marketpass-media";
const proofKeys=["issuer","audience","environment","grantId",...scopeKeys,"accessRevision","method","issuedMs","expiresMs"];
const scopeValid=s=>s&&["tenant","store","stay","versionId"].every(k=>uuid(s[k]))&&s.channel==="marketpass"&&profiles.includes(s.profile);
const equal=(a,b,keys)=>keys.every(k=>a[k]===b[k]);
const clock=now=>{const n=now();if(!Number.isSafeInteger(n)||n<1000000000000||n>9999999999999)throw Error("invalid authority clock");return n;};
const time=v=>typeof v==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(v)?Date.parse(v):NaN;
const live=(v,n)=>Number.isFinite(time(v))&&time(v)>n;
const exp=(...values)=>new Date(Math.min(...values)).toISOString();
const bytes=v=>new TextEncoder().encode(v);
const toHex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,"0")).join("");
const fromHex=s=>Uint8Array.from(s.match(/../g),x=>parseInt(x,16));
const secretOk=s=>s instanceof Uint8Array&&s.byteLength>=32&&s.byteLength<=128;
const pass=o=>{if(o?.signal?.aborted)throw Error("authority deadline");return Object.freeze({signal:o?.signal})};
const hmacKey=async secret=>crypto.subtle.importKey("raw",secret,{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
function validProof(p,n){
 return scopeValid(p)&&p.issuer==="autolabels-server"&&p.audience===MEDIA_AUDIENCE&&slug(p.environment)&&uuid(p.grantId)&&slug(p.accessRevision)&&
  ["GET","HEAD"].includes(p.method)&&Number.isSafeInteger(p.issuedMs)&&Number.isSafeInteger(p.expiresMs)&&
  p.issuedMs>=1000000000000&&p.expiresMs<=9999999999999&&p.issuedMs<=n+5000&&
  p.issuedMs>=n-30000&&p.expiresMs>n&&p.expiresMs>p.issuedMs&&p.expiresMs-p.issuedMs<=30000;
}
// v2 rejects legacy unbound proofs; no compatibility downgrade.
function canonical(p){return ["mp-media-request-v2",...proofKeys.map(k=>p[k])].join(".")}
function parse(raw,n){
 if(typeof raw!=="string"||raw.length>1024)return null;
 const parts=raw.split(".");
 if(parts.length!==proofKeys.length+1||parts[0]!=="mp-media-request-v2")return null;
 const p=Object.fromEntries(proofKeys.map((k,i)=>[k,parts[i+1]]));
 if(!/^\d{13}$/.test(p.issuedMs)||!/^\d{13}$/.test(p.expiresMs))return null;
 p.issuedMs=Number(p.issuedMs);p.expiresMs=Number(p.expiresMs);
 return validProof(p,n)&&canonical(p)===raw?Object.freeze(p):null;
}
// Used only by a trusted issuer after verifying customer/listing access.
// This is not an authorization grant by itself. Never put proofs in URLs.
export async function signMediaRequestProof(secret,claims,now=Date.now){
 if(!secretOk(secret)||!validProof(claims,clock(now)))throw Error("invalid media proof");
 const raw=canonical(claims);
 return {"x-mp-media-proof":raw,"x-mp-media-signature":toHex(await crypto.subtle.sign("HMAC",await hmacKey(secret),bytes(raw)))};
}
export function createSignedMediaRequestVerifier(config,ports){
 const enabled=config?.enabled===true&&config.audience===MEDIA_AUDIENCE&&slug(config.environment)&&secretOk(config.secret)&&typeof ports?.readCurrentGrant==="function"&&typeof ports?.now==="function";
 const secret=enabled?Uint8Array.from(config.secret):null;
 // Environment is a trusted, explicit deployment identifier, not a browser header.
 const environment=enabled?config.environment:null;
 const audience=enabled?config.audience:null;
 return async function verifyRequest(req,versionId,o){
  if(!enabled)return null;
  try{
   const now=clock(ports.now),raw=req.headers.get("x-mp-media-proof"),signature=req.headers.get("x-mp-media-signature");
   const p=parse(raw,now);
   if(!p||!hex(signature)||p.audience!==audience||p.environment!==environment||p.method!==req.method||p.versionId!==versionId)return null;
   if(!await crypto.subtle.verify("HMAC",await hmacKey(secret),fromHex(signature),bytes(raw)))return null;
   // A fresh, authoritative grant lookup is required on BOTH gateway reads.
   // Signed but revoked, expired, differently scoped or ambiguous grants deny.
   const g=await ports.readCurrentGrant(Object.freeze({...p}),pass(o));
   const n=clock(ports.now);
   if(!g||g.verified!==true||g.current!==true||!equal(g,p,["issuer","audience","environment","grantId",...scopeKeys,"accessRevision"])||
     !validProof(p,n)||!live(g.expiresAt,n))return null;
   return Object.freeze({...Object.fromEntries(scopeKeys.map(k=>[k,p[k]])),verified:true,current:true,
    accessRevision:p.accessRevision,expiresAt:exp(p.expiresMs,time(g.expiresAt))});
  }catch{return null;}
 };
}
// Existing dealers-api/by-id returns a profile, not this authority contract:
// it selects one subscription when duplicate rows exist. It also lacks a
// dedicated verified rooftop grant and revision. Never map that response,
// by-email, local UI hooks or editable mirror metadata directly to "verified".
export function createScopedBillingAuthority(config,ports){
 const enabled=config?.enabled===true&&["readVerifiedMapping","readAuthorityRows","now"].every(k=>typeof ports?.[k]==="function");
 return async function readBillingAuthority(scope,o){
  if(!enabled||!scopeValid(scope))return null;
  try{
   const s=Object.freeze(Object.fromEntries(scopeKeys.map(k=>[k,scope[k]])));
   const m=await ports.readVerifiedMapping(s,pass(o)),n=clock(ports.now);
   if(!m||m.verified!==true||m.current!==true||!equal(m,s,scopeKeys)||
    !slug(m.upstreamTenantId)||!uuid(m.upstreamRooftopId)||!slug(m.mappingRevision)||!live(m.expiresAt,n))return null;
   const pin=Object.freeze({tenantId:m.upstreamTenantId,rooftopId:m.upstreamRooftopId,app:"autolabels"});
   const mapRevision=m.mappingRevision,mapExpiry=time(m.expiresAt);
   const rows=await ports.readAuthorityRows(pin,pass(o)),after=clock(ports.now);
   if(!Array.isArray(rows)||rows.length!==1||!live(m.expiresAt,after))return null;
   const r=rows[0];
   if(!r||r.authority!=="autocurb-billing-v1"||r.verified!==true||r.current!==true||
    !equal(r,pin,["tenantId","rooftopId","app"])||r.tenantActive!==true||r.rooftopActive!==true||
    r.status!=="active"||!slug(r.subscriptionRevision)||!slug(r.rooftopGrantRevision)||
    !Array.isArray(r.productIds)||r.productIds.length>100||!r.productIds.every(slug)||new Set(r.productIds).size!==r.productIds.length||
    !r.productIds.includes("autolabels")||!live(r.currentPeriodEnd,after)||!live(r.grantExpiresAt,after))return null;
   const expiresAt=exp(mapExpiry,time(r.currentPeriodEnd),time(r.grantExpiresAt));
   const billingRevision=toHex(await crypto.subtle.digest("SHA-256",bytes(JSON.stringify([
    "mp-billing-binding-v1",...Object.values(s),...Object.values(pin),mapRevision,r.subscriptionRevision,r.rooftopGrantRevision,
    r.status,[...r.productIds].sort(),expiresAt
   ]))));
   if(!live(expiresAt,clock(ports.now)))return null;
   return Object.freeze({...s,verified:true,current:true,app:"autolabels",status:"active",billingRevision,expiresAt});
  }catch{return null;}
 };
}
