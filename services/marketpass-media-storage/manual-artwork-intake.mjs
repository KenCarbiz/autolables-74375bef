// Isolated Node worker candidate. Never import into the shared Edge bundle.
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { preparePrivateMediaObject } from "./private-storage.mjs";

export const MAX_MANUAL_PNG_BYTES = 2 * 1024 * 1024;
const WIDTH=1920, HEIGHT=1280, STRIDE=WIDTH*3;
const MIME="image/png";
const ROOT="/api/marketpass/admin/manual-intake/";
const PROFILES=new Map([["inventory-oem-classic-3x2","straight-on"],["inventory-oem-signature-3x2","angled"]]);
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA=/^[0-9a-f]{64}$/;
const REV=/^[1-9][0-9]{0,18}$/;
const TEXT=/^[A-Za-z0-9_.:-]{1,128}$/;
const is=(re,value)=>typeof value==="string"&&re.test(value);
const HEADERS={"cache-control":"private, no-store, max-age=0","cdn-cache-control":"no-store","surrogate-control":"no-store","x-content-type-options":"nosniff","cross-origin-resource-policy":"same-origin","referrer-policy":"no-referrer"};
const pngSignature=Buffer.from([137,80,78,71,13,10,26,10]);
const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc32(bytes){let crc=0xffffffff;for(const byte of bytes)crc=crcTable[(crc^byte)&255]^(crc>>>8);return (crc^0xffffffff)>>>0;}
function paeth(a,b,c){const p=a+b-c,da=Math.abs(p-a),db=Math.abs(p-b),dc=Math.abs(p-c);return da<=db&&da<=dc?a:db<=dc?b:c;}

// First slice deliberately accepts one canonical native format: 8-bit RGB,
// noninterlaced PNG, with only IHDR/IDAT/IEND. No alpha, animation, color-key,
// metadata, profiles, trailing chunks or additional compressed streams. Call
// this outside the Edge isolate with a bounded time/memory worker.
export function decodeManualRetailPng(input){
 const fail=()=>{throw Error("invalid manual PNG")};
 if(!(input instanceof Uint8Array)||input.length<57||input.length>MAX_MANUAL_PNG_BYTES)fail();
 const b=Buffer.from(input.buffer,input.byteOffset,input.byteLength);
 if(!pngSignature.equals(b.subarray(0,8)))fail();
 let off=8,ended=false,header=false,chunkCount=0;
 const data=[];
 while(off<b.length){
  if(++chunkCount>256||b.length-off<12)fail();
  const n=b.readUInt32BE(off),end=off+8+n;
  if(end+4>b.length||crc32(b.subarray(off+4,end))!==b.readUInt32BE(end))fail();
  const typeBytes=b.subarray(off+4,off+8);
  // Buffer's ASCII decoder masks high bits. Validate the actual bytes first;
  // this canonical format only admits the uppercase IHDR/IDAT/IEND names.
  if(!typeBytes.every(byte=>byte>=65&&byte<=90))fail();
  const type=typeBytes.toString("ascii"),part=b.subarray(off+8,end);
  if(type==="IHDR"){
   if(header||off!==8||n!==13||part.readUInt32BE(0)!==WIDTH||part.readUInt32BE(4)!==HEIGHT
    ||part[8]!==8||part[9]!==2||part[10]!==0||part[11]!==0||part[12]!==0)fail();
   header=true;
  }else if(type==="IDAT"){
   if(!header||n===0)fail();data.push(part);
  }else if(type==="IEND"){
   if(n!==0||!data.length||end+4!==b.length)fail();ended=true;break;
  }else fail();
  off=end+4;
 }
 if(!ended)fail();
 const compressed=Buffer.concat(data),length=(STRIDE+1)*HEIGHT;
 const decoded=inflateSync(compressed,{maxOutputLength:length,info:true});
 if(decoded.buffer.length!==length||decoded.engine.bytesWritten!==compressed.length)fail();
 let previous=new Uint8Array(STRIDE),row=new Uint8Array(STRIDE);
 for(let y=0,pos=0;y<HEIGHT;y++){
  const filter=decoded.buffer[pos++];
  if(filter>4)fail();
  for(let x=0;x<STRIDE;x++){
   const a=x>=3?row[x-3]:0,d=previous[x],c=x>=3?previous[x-3]:0;
   const predictor=filter===1?a:filter===2?d:filter===3?((a+d)>>>1):filter===4?paeth(a,d,c):0;
   row[x]=decoded.buffer[pos++]+predictor;
  }
  [row,previous]=[previous,row];
 }
 return {mime:MIME,width:WIDTH,height:HEIGHT,frames:1,orientation:1,metadataSafe:true,complete:true};
}

function answer(status,result){return new Response(JSON.stringify(result),{status,headers:{...HEADERS,"content-type":"application/json"}});}
function deny(){return new Response(null,{status:404,headers:{...HEADERS,"content-length":"0"}});}
function cleanOrigin(value){try{return typeof value==="string"&&new URL(value).origin===value&&value.startsWith("https://")}catch{return false}}
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const fields=["ticketId","tenantId","actorId","expectedSha256","profile","facade","slotRevision","rightsRevision","rightsEvidenceRef","catalogRevision","evidenceRevision","sessionId","expiresAt"];
function snapshot(grant,ticketId,time){
 if(!grant||grant.verified!==true||grant.current!==true||grant.superAdmin!==true||grant.environment!=="staging"
  ||grant.source!=="owner-supplied-fresh"||grant.historicalAndLineageChecked!==true||grant.kind!=="oem-background"
  ||grant.family!=="retail-inventory"||grant.ticketId!==ticketId||!is(ID,grant.tenantId)||!is(ID,grant.actorId)
  ||!is(SHA,grant.expectedSha256)||!PROFILES.has(grant.profile)||PROFILES.get(grant.profile)!==grant.facade
  ||grant.width!==WIDTH||grant.height!==HEIGHT||grant.mime!==MIME
  ||!["slotRevision","rightsRevision","catalogRevision","evidenceRevision"].every(k=>is(REV,grant[k]))||!is(ID,grant.sessionId)||!is(TEXT,grant.rightsEvidenceRef)
  ||typeof grant.expiresAt!=="string"||!(Date.parse(grant.expiresAt)>time))return null;
 return Object.freeze(Object.fromEntries(fields.map(k=>[k,grant[k]])));
}

async function readBounded(request,signal){
 const size=request.headers.get("content-length");
 if(size!==null&&(!/^[1-9][0-9]{0,6}$/.test(size)||Number(size)>MAX_MANUAL_PNG_BYTES))throw Error("size");
 if(!request.body||signal.aborted)throw Error("body");
 const reader=request.body.getReader(),out=new Uint8Array(MAX_MANUAL_PNG_BYTES);
 const abort=()=>{void reader.cancel().catch(()=>{});};
 signal.addEventListener("abort",abort,{once:true});
 try{
  let n=0;
  for(;;){
   const {done,value}=await reader.read();
   if(signal.aborted)throw Error("aborted");
   if(done)break;
   if(!(value instanceof Uint8Array)||value.length>out.length-n)throw Error("size");
   out.set(value,n);n+=value.length;
  }
  if(n===0||(size!==null&&n!==Number(size)))throw Error("body");
  return out.slice(0,n);
 }finally{signal.removeEventListener("abort",abort);try{await reader.cancel()}catch{}reader.releaseLock();}
}

function pendingReceipt(row,grant,object){
 if(!row||row.receiptVersion!==1||row.state!=="pending-review"||row.approved!==false||row.deliveryEligible!==false
  ||row.ticketId!==grant.ticketId||row.tenantId!==grant.tenantId||row.actorId!==grant.actorId||row.sha256!==object.sha256
  ||row.profile!==grant.profile||row.slotRevision!==grant.slotRevision||row.rightsRevision!==grant.rightsRevision
  ||row.catalogRevision!==grant.catalogRevision||row.evidenceRevision!==grant.evidenceRevision||row.sessionId!==grant.sessionId||row.rightsEvidenceRef!==grant.rightsEvidenceRef||!is(ID,row.candidateId)||typeof row.replayed!=="boolean")return null;
 return {receiptVersion:1,state:"pending-review",ticketId:grant.ticketId,candidateId:row.candidateId,sha256:object.sha256,
  profile:grant.profile,width:object.width,height:object.height,replayed:row.replayed};
}

// Required trusted ports (manual-intake-runtime.mjs implements them; not mounted):
// readCurrentGrant authenticates the live session and reads the current ticket;
// recordIntent durably records the exact digest/size before any private write so
// an unconfirmed write is always reconcilable; storageForTenant returns a
// tenant-bound adapter whose bucket was verified private; registerPending
// re-checks everything atomically and inserts the pending-only candidate. No
// catalog approval, renderer, generation, or delivery grant is reachable.
export function createManualArtworkIntakeHandler(config,ports){
 if(config?.enabled!==true||config.environment!=="staging"||!cleanOrigin(config.origin)
   ||!["readCurrentGrant","recordIntent","storageForTenant","registerPending"].every(k=>typeof ports?.[k]==="function"))return async()=>deny();
 return async function intake(request){
  if(!(request instanceof Request)||request.method!=="POST")return deny();
  const url=new URL(request.url),id=url.pathname.slice(ROOT.length),bearer=request.headers.get("authorization")??"";
  if(url.origin!==config.origin||url.search||url.hash||!url.pathname.startsWith(ROOT)||!is(ID,id)
    ||request.headers.get("origin")!==config.origin||request.headers.get("sec-fetch-site")!=="same-origin"
    ||!/^Bearer [A-Za-z0-9._-]{20,4096}$/.test(bearer))return deny();
  if(request.headers.get("content-type")!==MIME||![null,"identity"].includes(request.headers.get("content-encoding")))return answer(415,{error:"unsupported-file"});
  const signal=AbortSignal.any([request.signal,AbortSignal.timeout(10000)]);
  try{
   const read=async()=>snapshot(await ports.readCurrentGrant({request,ticketId:id,signal}),id,Date.now());
   const grant=await read();
   if(!grant||signal.aborted)return deny();
   let bytes,decode;
   try{
    bytes=await readBounded(request,signal);
    if(hash(bytes)!==grant.expectedSha256)throw Error("digest");
    decode=decodeManualRetailPng(bytes);
   }catch{return answer(422,{error:"invalid-file-or-ticket-digest"});}
   const beforeWrite=await read();
   if(signal.aborted||!beforeWrite||fields.some(k=>beforeWrite[k]!==grant[k]))return answer(409,{error:"stale-intake-ticket"});
   const intent=await ports.recordIntent({request,grant,sha256:grant.expectedSha256,byteCount:bytes.length,signal});
   if(intent?.refused==="stale")return answer(409,{error:"stale-intake-ticket"});
   if(!intent||intent.ticketId!==grant.ticketId||intent.tenantId!==grant.tenantId||intent.sha256!==grant.expectedSha256
    ||intent.byteCount!==bytes.length||intent.storageKey!==grant.tenantId+"/"+grant.expectedSha256+".png"||signal.aborted)
    return answer(503,{error:"intake-unconfirmed"});
   const storage=await ports.storageForTenant(grant.tenantId,{signal});
   if(!storage||signal.aborted)return answer(503,{error:"intake-unconfirmed"});
   const object=await preparePrivateMediaObject({tenant:grant.tenantId,bytes,mime:MIME,expectedSha:grant.expectedSha256,expectedWidth:WIDTH,expectedHeight:HEIGHT},{
    sha256:hash,decode:()=>decode, // fully decoded the same digest-pinned immutable input above
    putIfAbsent:(key,data,meta)=>storage.putIfAbsent(key,data,meta,{signal}),
    readPrivate:(key,meta)=>storage.readPrivate(key,meta,{signal}),
   });
   if(signal.aborted)return answer(503,{error:"intake-unconfirmed"});
   const row=await ports.registerPending({request,grant,object,signal});
   if(row?.refused==="stale")return answer(409,{error:"stale-intake-ticket"});
   const receipt=pendingReceipt(row,grant,object);
   if(!receipt||signal.aborted)return answer(503,{error:"intake-unconfirmed"});
   return answer(receipt.replayed?200:201,receipt);
  }catch{return answer(503,{error:"intake-unconfirmed"});}
 };
}
