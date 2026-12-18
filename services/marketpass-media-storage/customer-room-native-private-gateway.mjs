// Offline candidate only. No route, service credentials, or production activation.
import {createHash} from "node:crypto";
import {CR_NATIVE_GEOMETRY,isNativeCustomerRoomProfile} from "./cross-platform-artwork.mjs";
import {preflightImage,IMAGE_LIMITS} from "./image-decoder.mjs";
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const sha=v=>typeof v==="string"&&/^[0-9a-f]{64}$/.test(v);
const token=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(v);
const rev=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(v);
const max=16777216;
const headers=Object.freeze({"cache-control":"private, no-store, max-age=0","cdn-cache-control":"no-store","surrogate-control":"no-store","pragma":"no-cache","x-content-type-options":"nosniff","cross-origin-resource-policy":"same-origin","referrer-policy":"no-referrer"});
const deny=()=>({status:404,headers:{...headers,"content-length":"0"},body:null});
const authKeys=["tenantId","storeId","instanceId","vin","profile","scene","grantId","bindingId","reviewId","sessionRevision","billingRevision","sceneRevision","expiresAt"];
const rowKeys=["family","bindingId","reviewId","compositionCode","compositionSha","profile","scene","objectSha","width","height","mime","byteCount","configurationSha","appearanceSha","evidenceSha","snapshotRevision","custodySeq","settingsRevision","expiresAt","publicationAuthorized","bytesAuthorized"];
const pick=(o,keys)=>Object.freeze(Object.fromEntries(keys.map(k=>[k,o[k]])));
const same=(a,b,keys)=>keys.every(k=>a[k]===b[k]);
const live=(s,now)=>typeof s==="string"&&Number.isFinite(Date.parse(s))&&Date.parse(s)>now;
export function createNativeCustomerRoomGateway(config,ports){
 const enabled=config?.enabled===true;
 const now=ports?.now??Date.now;
 const timeout=Number.isInteger(config?.requestTimeoutMs)&&config.requestTimeoutMs>=1&&config.requestTimeoutMs<=10000?config.requestTimeoutMs:4000;
 const validPorts=typeof ports?.authorizeSession==="function"&&typeof ports?.lookupNative==="function"&&typeof ports?.readPrivate==="function"&&ports?.decoder?.kind==="image-decoder"&&typeof ports.decoder.decode==="function"&&typeof now==="function";
 function authValid(a,id){
  return a&&["verified","current","entitled","billingCurrent","sceneVerified","custodyVerified","privateDeliveryAuthorized"].every(k=>a[k]===true)
   &&a.channel==="customer-room"&&a.condition==="new"&&a.bindingId===id&&["tenantId","storeId","instanceId","grantId","bindingId","reviewId"].every(k=>uuid(a[k]))
   &&typeof a.vin==="string"&&/^[A-HJ-NPR-Z0-9]{17}$/.test(a.vin)&&isNativeCustomerRoomProfile(a.profile)&&["daylight","dusk"].includes(a.scene)
   &&["sessionRevision","billingRevision","sceneRevision"].every(k=>token(a[k]))&&live(a.expiresAt,now());
 }
 function rowValid(r,a){
  if(!r||r.family!=="customer-room-signature"||r.bindingId!==a.bindingId||r.reviewId!==a.reviewId||r.profile!==a.profile||r.scene!==a.scene)return false;
  const [w,h]=CR_NATIVE_GEOMETRY[a.profile];
  return r.width===w&&r.height===h&&r.mime==="image/webp"&&Number.isSafeInteger(r.byteCount)&&r.byteCount>=1&&r.byteCount<=max
   &&typeof r.compositionCode==="string"&&/^CR-[0-9]{2}$/.test(r.compositionCode)
   &&["compositionSha","objectSha","configurationSha","appearanceSha","evidenceSha"].every(k=>sha(r[k]))
   &&["snapshotRevision","settingsRevision","custodySeq"].every(k=>rev(r[k]))&&r.snapshotRevision!=="0"&&r.settingsRevision!=="0"
   &&r.publicationAuthorized===false&&r.bytesAuthorized===false&&live(r.expiresAt,now());
 }
 return async function serve(request,bindingId){
  if(!enabled||!validPorts||!uuid(bindingId)||!["GET","HEAD"].includes(request?.method))return deny();
  const controller=new AbortController(),method=request.method;
  let timer;
  const expired=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error("native delivery deadline"));},timeout);});
  const options=Object.freeze({signal:controller.signal,timeoutMs:timeout});
  const timed=async fn=>{if(controller.signal.aborted)throw Error("aborted");return Promise.race([expired,Promise.resolve().then(fn)]);};
  async function authorize(){
   const a=await timed(()=>ports.authorizeSession(request,bindingId,options));
   if(!authValid(a,bindingId))return null;
   const scope=pick(a,authKeys);
   const r=await timed(()=>ports.lookupNative(scope,options));
   if(!rowValid(r,scope))return null;
   return {scope,row:pick(r,rowKeys)};
  }
  try{
   const first=await authorize();
   if(!first)return deny();
   const {scope,row}=first;
   // Storage key is derived server-side, never supplied by caller or reference.
   const key=scope.tenantId+"/"+row.objectSha+".webp";
   const found=await timed(()=>ports.readPrivate(scope.tenantId,key,{maxBytes:row.byteCount,...options}));
   if(!found||found.private!==true||found.mime!=="image/webp"||!(found.bytes instanceof Uint8Array)||found.bytes.length!==row.byteCount)return deny();
   const bytes=Uint8Array.from(found.bytes);
   if(createHash("sha256").update(bytes).digest("hex")!==row.objectSha)return deny();
   const pre=preflightImage(bytes,{...IMAGE_LIMITS,maxEncodedBytes:max});
   if(!pre.ok||pre.width!==row.width||pre.height!==row.height)return deny();
   const d=await timed(()=>ports.decoder.decode(bytes.slice(),options));
   if(!d||d.format!=="webp"||d.width!==row.width||d.height!==row.height||d.frames!==1||d.channels!==4||d.rgbaBytes!==row.width*row.height*4||!sha(d.rgbaSha256))return deny();
   const last=await authorize();
   if(!last||!same(scope,last.scope,authKeys)||!same(row,last.row,rowKeys)||!live(last.scope.expiresAt,now())||!live(last.row.expiresAt,now()))return deny();
   return {status:200,headers:{...headers,"content-type":"image/webp","content-length":String(bytes.length),"accept-ranges":"none"},body:method==="HEAD"?null:bytes};
  }catch{return deny();}finally{clearTimeout(timer);controller.abort();}
 };
}
