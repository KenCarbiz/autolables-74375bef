// Unmounted server-only candidate. Admin preview is not customer authorization.
// Only already-deliverable MarketPASS versions are supported; never read pending
// review objects or arbitrary keys. No hosted route, credentials or grants.
import {createMarketpassDeliveryRuntime} from "./runtime-delivery-adapter.mjs";
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const token=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const digest=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const profiles=["wide-16x9","compact-4x3","landscape-4x3","landscape-3x2","square-1x1","ultrawide-3440x1440"];
const noStore={"cache-control":"private, no-store, max-age=0","cdn-cache-control":"no-store","surrogate-control":"no-store","pragma":"no-cache","x-content-type-options":"nosniff","cross-origin-resource-policy":"same-origin","referrer-policy":"no-referrer"};
const deny=()=>new Response(null,{status:404,headers:{...noStore,"content-length":"0"}});
const strictOrigin=value=>{
 try{const u=new URL(value);return u.protocol==="https:"&&u.origin===value&&u.username===""&&u.password===""}catch{return false}
};
const expiry=v=>typeof v==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v)?Date.parse(v):NaN;

export function createAdminArtworkPreview(config,ports){
 const enabled=config?.enabled===true&&strictOrigin(config.origin)&&["readAdminGrant","readBillingAuthority","readCurrentEvidence","queryPrimary","readPrivate","sha256","now"].every(k=>typeof ports?.[k]==="function");
 if(!enabled)return async()=>deny();
 const origin=config.origin;
 const now=()=>{const n=ports.now();if(!Number.isSafeInteger(n)||n<1000000000000||n>9999999999999)throw Error("invalid clock");return n};
 return async function preview(request,versionId){
  try{
   if(!(request instanceof Request)||!uuid(versionId)||!["GET","HEAD"].includes(request.method))return deny();
   const url=new URL(request.url);
   // An eventual trusted router must pass only an exact version path parameter.
   // Reject URL claims/query tokens and cross-origin or non-browser fetches.
   if(url.origin!==origin||url.pathname!=="/api/marketpass/admin/artwork-preview/"+versionId||url.search!==""||url.hash!==""||request.headers.get("sec-fetch-site")!=="same-origin")return deny();
   const suppliedOrigin=request.headers.get("origin");
   if(suppliedOrigin!==null&&suppliedOrigin!==origin)return deny();
   if(request.headers.has("x-mp-media-proof")||request.headers.has("x-mp-media-signature"))return deny();
   const runtime=createMarketpassDeliveryRuntime({enabled:true},{
    ...ports,now,cache:undefined,
    verifyRequest:async(req,id,o)=>{
     // Trusted port MUST authenticate the session, check current rooftop-level
     // can_manage_settings, role revocation, exact stay custody and active version.
     // It may not use a browser claim, tenant-only membership or customer grant.
     const g=await ports.readAdminGrant(req,id,o);
     if(!g||g.authority!=="autolabels-dealer-admin"||g.verified!==true||g.current!==true||
      g.canManageSettings!==true||g.rooftopVerified!==true||g.custodyVerified!==true||g.inStock!==true||
      !["tenant","store","stay","actor","versionId"].every(k=>uuid(g[k]))||g.versionId!==id||g.channel!=="marketpass"||
      !profiles.includes(g.profile)||typeof g.vin!=="string"||!/^[A-HJ-NPR-Z0-9]{17}$/.test(g.vin)||
      !token(g.sessionRevision)||!token(g.grantRevision)||!(expiry(g.expiresAt)>now()))return null;
     // Bind administrative identity and inventory stay into the existing gateway's
     // two fresh request checks. Do not expose identity or access proof to client.
     const scope={tenant:g.tenant,store:g.store,stay:g.stay,channel:g.channel,profile:g.profile,versionId:g.versionId};
     const expiresAt=g.expiresAt;
     const accessRevision=await ports.sha256(new TextEncoder().encode(JSON.stringify(["mp-admin-preview-v1",g.actor,g.sessionRevision,g.grantRevision,g.vin,...Object.values(scope),expiresAt])));
     if(!digest(accessRevision)||!(expiry(expiresAt)>now()))return null;
     return Object.freeze({...scope,verified:true,current:true,accessRevision,expiresAt});
    }
   });
   const result=await runtime(request,versionId);
   if(result.status!==200)return deny();
   const mime=result.headers["content-type"],length=Number(result.headers["content-length"]);
   if(!["image/png","image/webp","image/jpeg"].includes(mime)||!Number.isInteger(length)||length<1||length>16777216)return deny();
   if(request.method==="GET"&&(!(result.body instanceof Uint8Array)||result.body.length!==length)||request.method==="HEAD"&&result.body!==null)return deny();
   return new Response(request.method==="HEAD"?null:result.body,{status:200,headers:{...noStore,"content-type":mime,"content-length":String(length),"accept-ranges":"none"}});
  }catch{return deny();}
 };
}
