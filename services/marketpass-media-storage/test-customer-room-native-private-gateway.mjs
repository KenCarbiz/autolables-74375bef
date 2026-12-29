// Local synthetic fixture only; no hosted data, storage or route.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createNativeCustomerRoomGateway} from "./customer-room-native-private-gateway.mjs";
import {loadSharpDecoder} from "./image-decoder.mjs";
import {realWebp,animatedWebp} from "./image-test-fixtures.mjs";
const spec=process.env.ALX_SHARP_MODULE;
assert.ok(spec,"sharp fixture dependency required");
const sharp=(await import(spec)).default,decoder=await loadSharpDecoder(spec);
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const digest=b=>createHash("sha256").update(b).digest("hex");
const bytes=await realWebp(sharp,780,576,11);
const now=Date.parse("2029-01-01T00:00:00Z"),expiresAt="2029-01-01T00:00:30.000Z";
const auth={verified:true,current:true,entitled:true,billingCurrent:true,sceneVerified:true,custodyVerified:true,privateDeliveryAuthorized:true,
 channel:"customer-room",condition:"new",tenantId:id(1),storeId:id(2),instanceId:id(3),vin:"1HGCM82633A004352",
 profile:"cr-mobile",scene:"daylight",grantId:id(4),bindingId:id(5),reviewId:id(6),sessionRevision:"session1",billingRevision:"bill1",sceneRevision:"scene1",expiresAt};
const row={family:"customer-room-signature",bindingId:id(5),reviewId:id(6),compositionCode:"CR-01",compositionSha:"a".repeat(64),
 profile:"cr-mobile",scene:"daylight",objectSha:digest(bytes),width:780,height:576,mime:"image/webp",byteCount:bytes.length,
 configurationSha:"b".repeat(64),appearanceSha:"c".repeat(64),evidenceSha:"d".repeat(64),snapshotRevision:"3",custodySeq:"0",settingsRevision:"1",
 expiresAt,publicationAuthorized:false,bytesAuthorized:false};
let cases=0;
async function check(fn){await fn();cases++;}
function fixture(opts={}){
 const s={a:{...auth},r:{...row},time:now,auths:0,lookups:0,reads:0};
 const ports={now:()=>s.time,decoder,authorizeSession:async()=>{s.auths++;return s.a;},lookupNative:async a=>{s.lookups++;return a.tenantId===auth.tenantId&&a.storeId===auth.storeId?s.r:null;},
 readPrivate:async(t,k,o)=>{s.reads++;assert.equal(t,auth.tenantId);assert.equal(k,t+"/"+s.r.objectSha+".webp");assert.equal(o.maxBytes,s.r.byteCount);assert.ok(o.signal);return {private:true,mime:"image/webp",bytes};},...opts};
 return {s,ports,serve:createNativeCustomerRoomGateway({enabled:true},ports)};
}
const get={method:"GET"};
async function denied(f,req=get,idv=auth.bindingId){const r=await f.serve(req,idv);assert.equal(r.status,404);assert.equal(r.body,null);assert.equal(r.headers["content-length"],"0");assert.ok(r.headers["cache-control"].includes("no-store"));}
await check(async()=>{const f=fixture();const r=await f.serve(get,auth.bindingId);assert.equal(r.status,200);assert.deepEqual(r.body,bytes);assert.equal(f.s.auths,2);assert.equal(f.s.lookups,2);assert.equal(f.s.reads,1);assert.equal(r.headers["accept-ranges"],"none");assert.equal(r.headers.location,undefined);assert.equal(r.headers.etag,undefined);});
await check(async()=>{const f=fixture();const r=await f.serve({method:"HEAD"},auth.bindingId);assert.equal(r.status,200);assert.equal(r.body,null);assert.equal(f.s.auths,2);});
await check(async()=>{const f=fixture();assert.equal((await createNativeCustomerRoomGateway({},f.ports)(get,auth.bindingId)).status,404);assert.equal(f.s.auths,0);});
await check(async()=>{const f=fixture();await denied(f,{method:"POST"});await denied(f,get,"../private");assert.equal(f.s.auths,0);});
for(const k of ["verified","current","entitled","billingCurrent","sceneVerified","custodyVerified","privateDeliveryAuthorized"])await check(async()=>{const f=fixture();f.s.a[k]=false;await denied(f);assert.equal(f.s.reads,0);});
for(const [k,v] of [["condition","used"],["condition","cpo"],["channel","marketpass"],["profile","wide-16x9"],["scene","winter"],["tenantId",id(9)],["storeId",id(9)],["reviewId",id(9)],["bindingId",id(9)],["expiresAt","2020-01-01"]])await check(async()=>{const f=fixture();f.s.a[k]=v;await denied(f);assert.equal(f.s.reads,0);});
for(const [k,v] of [["family","signature-v1"],["profile","cr-tablet"],["scene","dusk"],["width",781],["height",575],["mime","image/png"],["byteCount",16777217],["publicationAuthorized",true],["bytesAuthorized",true],["snapshotRevision","0"],["objectSha","bad"],["expiresAt","2020-01-01"]])await check(async()=>{const f=fixture();f.s.r[k]=v;await denied(f);assert.equal(f.s.reads,0);});
await check(async()=>{const f=fixture({readPrivate:async()=>({private:false,mime:"image/webp",bytes})});await denied(f);});
await check(async()=>{const f=fixture({readPrivate:async()=>({private:true,mime:"image/webp",bytes:Uint8Array.from(bytes,x=>x^1)})});await denied(f);});
await check(async()=>{const f=fixture({decoder:{kind:"image-decoder",decode:async()=>{throw Error("decode failure");}}});await denied(f);});
await check(async()=>{const f=fixture({decoder:{kind:"image-decoder",decode:async()=>({format:"webp",width:780,height:576,frames:1,channels:4,rgbaBytes:1,rgbaSha256:"a".repeat(64)})}});await denied(f);});
for(const b of [await realWebp(sharp,781,576,12),await animatedWebp(sharp,780,576)])await check(async()=>{const f=fixture({readPrivate:async()=>({private:true,mime:"image/webp",bytes:b})});f.s.r.objectSha=digest(b);f.s.r.byteCount=b.length;await denied(f);});
for(const [k,v] of [["billingRevision","bill2"],["sceneRevision","scene2"],["sessionRevision","session2"],["current",false]])await check(async()=>{const f=fixture({readPrivate:async()=>{f.s.a[k]=v;return {private:true,mime:"image/webp",bytes};}});await denied(f);assert.equal(f.s.auths,2);});
for(const [k,v] of [["custodySeq","1"],["settingsRevision","2"],["snapshotRevision","4"],["objectSha","f".repeat(64)],["reviewId",id(9)]])await check(async()=>{const f=fixture({readPrivate:async()=>{f.s.r[k]=v;return {private:true,mime:"image/webp",bytes};}});await denied(f);});
await check(async()=>{const f=fixture({readPrivate:async()=>{f.s.time=Date.parse(expiresAt);return {private:true,mime:"image/webp",bytes};}});await denied(f);});
await check(async()=>{let signal;const f=fixture({authorizeSession:async(_r,_i,o)=>{signal=o.signal;return new Promise(()=>{});}});const r=await createNativeCustomerRoomGateway({enabled:true,requestTimeoutMs:20},f.ports)(get,auth.bindingId);assert.equal(r.status,404);assert.equal(signal.aborted,true);});
await check(async()=>{const f=fixture();const r=await f.serve({method:"GET",headers:{range:"bytes=0-1","if-none-match":"x"}},auth.bindingId);assert.equal(r.status,200);assert.equal(r.body.length,bytes.length);assert.equal(f.s.auths,2);});
console.log(cases+" native private gateway cases passed (real decoder, synthetic private storage and authority ports)");
