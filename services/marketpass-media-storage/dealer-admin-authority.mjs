// Isolated server candidate. Authoritative dealer-administrator and rooftop
// permission adapter for the private admin artwork preview and the Dealer
// Image Studio projection. Not mounted on any hosted route.
//
// The ONLY browser input used is the bearer session, and it is verified by the
// trusted auth port (Supabase auth getUser in a future router). Roles, tenant,
// store, VIN, capabilities and "admin" flags sent by the browser are never read.
// Every scope value comes from owner-only SQL:
//   mp_admin_artwork_preview_grant_candidate(user, version)
//   mp_image_studio_projection_candidate(user, store)
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const hex=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const slug=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const profiles=["wide-16x9","compact-4x3","landscape-4x3","landscape-3x2","square-1x1","ultrawide-3440x1440"];
const settingsRoles=["owner","admin","general_manager","gsm","manager"];
const GRANT_TTL_MS=30000;
const clock=now=>{const n=now();if(!Number.isSafeInteger(n)||n<1000000000000||n>9999999999999)throw Error("invalid clock");return n;};
const iso=v=>typeof v==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v)?Date.parse(v):NaN;

// Bearer only. A query token, cookie name, or custom claim header is ignored.
export function bearerToken(req){
 const h=req?.headers?.get?.("authorization");
 if(typeof h!=="string")return null;
 const m=/^Bearer ([A-Za-z0-9._-]{20,4096})$/.exec(h);
 return m?m[1]:null;
}

async function verifiedSession(ports,req,now){
 const token=bearerToken(req);
 if(!token)return null;
 const s=await ports.verifySession(token);
 if(!s||s.verified!==true||!uuid(s.userId)||!slug(s.sessionRevision)||!(iso(s.expiresAt)>now))return null;
 return s;
}

// readAdminGrant(req, versionId) for createAdminArtworkPreview. It is called on
// BOTH gateway reads, so a revocation between reads denies the bytes.
export function createDealerAdminGrantReader(config,ports){
 const enabled=config?.enabled===true&&["verifySession","queryPreviewGrant","now"].every(k=>typeof ports?.[k]==="function");
 return async function readAdminGrant(req,versionId){
  if(!enabled||!uuid(versionId))return null;
  try{
   const n=clock(ports.now);
   const s=await verifiedSession(ports,req,n);
   if(!s)return null;
   const rows=await ports.queryPreviewGrant(s.userId,versionId);
   if(!Array.isArray(rows)||rows.length!==1)return null;
   const r=rows[0];
   if(!r||!["tenant_id","store_id","stay_id","version_id"].every(k=>uuid(r[k]))||r.version_id!==versionId||
    r.channel!=="marketpass"||!profiles.includes(r.profile)||typeof r.vin!=="string"||!/^[A-HJ-NPR-Z0-9]{17}$/.test(r.vin)||
    !settingsRoles.includes(r.role)||!hex(r.grant_revision))return null;
   const after=clock(ports.now);
   const expiresMs=Math.min(iso(s.expiresAt),after+GRANT_TTL_MS);
   if(!(expiresMs>after))return null;
   return Object.freeze({authority:"autolabels-dealer-admin",verified:true,current:true,canManageSettings:true,
    rooftopVerified:true,custodyVerified:true,inStock:true,
    tenant:r.tenant_id,store:r.store_id,stay:r.stay_id,versionId:r.version_id,actor:s.userId,
    channel:r.channel,profile:r.profile,vin:r.vin,sessionRevision:s.sessionRevision,grantRevision:r.grant_revision,
    expiresAt:new Date(expiresMs).toISOString()});
  }catch{return null;}
 };
}

const bool=v=>v===true||v===false;
const rev=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(v);
const modes={newMode:["original","factory"],usedMode:["original","actual-enhanced","representative","intelligent"],
 cpoMode:["original","actual-enhanced","representative","intelligent"],seasonMode:["year-round","automatic"]};
const channels=["marketpass","customer-room","website-vdp","website-srp","inventory-feed","my-domain-inventory","website-marketing","my-domain-marketing","social"];
const rooftopKeys=["enabled","preparation","geographic","seasonal","marketpass","customerRoom","websiteInventory","inventoryFeed",
 "myDomainInventory","marketing","usedEnhancement","representativeUsed","cpo"];
function validProjection(p,store){
 if(!p||p.store?.id!==store||!uuid(p.tenant)||!settingsRoles.includes(p.role)||!hex(p.memberRevision))return false;
 if(!bool(p.store.active)||!bool(p.store.subscribed))return false;
 const g=p.platform;
 if(!g||!rev(g.revision)||!["enabled","preparation","paidGeneration","delivery"].every(k=>bool(g[k])))return false;
 if(p.rooftop!==null&&(!p.rooftop||!rev(p.rooftop.revision)||!rooftopKeys.every(k=>bool(p.rooftop[k]))))return false;
 const q=p.preferences;
 if(q!==null&&(!q||!["revision","platformRevision","rooftopRevision"].every(k=>rev(q[k]))||!bool(q.current)||
  !Object.entries(modes).every(([k,v])=>v.includes(q[k]))||!Array.isArray(q.channels)||!q.channels.every(c=>channels.includes(c))))return false;
 if(!Array.isArray(p.vinOverrides)||p.vinOverrides.length>5000)return false;
 return p.vinOverrides.every(o=>o&&uuid(o.stay)&&/^[A-HJ-NPR-Z0-9]{17}$/.test(o.vin)&&["new","used","cpo"].includes(o.condition)&&
  Array.isArray(o.heads)&&o.heads.every(h=>h&&channels.includes(h.channel)&&profiles.includes(h.profile)&&rev(h.revision)&&uuid(h.versionId)&&
   ["assign","rollback","original","suppress"].includes(h.action)));
}

// Studio projection: GET only, same-origin, bearer session, store id from the
// exact path. Returns JSON with no-store, or a bodiless 404 for every denial so
// a probe cannot tell "not a member" from "no such store".
const noStore={"cache-control":"private, no-store, max-age=0","pragma":"no-cache","x-content-type-options":"nosniff",
 "cross-origin-resource-policy":"same-origin","referrer-policy":"no-referrer"};
const deny=()=>new Response(null,{status:404,headers:{...noStore,"content-length":"0"}});
export function createImageStudioProjectionHandler(config,ports){
 const origin=config?.origin;
 const enabled=config?.enabled===true&&typeof origin==="string"&&/^https:\/\/[^/]+$/.test(origin)&&
  ["verifySession","queryProjection","now"].every(k=>typeof ports?.[k]==="function");
 return async function handle(request,storeId){
  if(!enabled)return deny();
  try{
   if(!(request instanceof Request)||request.method!=="GET"||!uuid(storeId))return deny();
   const url=new URL(request.url);
   if(url.origin!==origin||url.pathname!=="/api/marketpass/admin/image-studio/"+storeId||url.search!==""||url.hash!==""||
    request.headers.get("sec-fetch-site")!=="same-origin")return deny();
   const o=request.headers.get("origin");if(o!==null&&o!==origin)return deny();
   const s=await verifiedSession(ports,request,clock(ports.now));
   if(!s)return deny();
   const p=await ports.queryProjection(s.userId,storeId);
   if(!validProjection(p,storeId))return deny();
   const body=JSON.stringify({...p,generatedAt:new Date(clock(ports.now)).toISOString()});
   return new Response(body,{status:200,headers:{...noStore,"content-type":"application/json"}});
  }catch{return deny();}
 };
}
