import assert from "node:assert/strict";
import {ARTWORK_CONTRACT} from "./cross-platform-artwork.mjs";
import {createArtworkReferenceProducer,createArtworkReferenceConsumer} from "./artwork-reference-exchange.mjs";

const id=n=>"a0000000-0000-4000-8000-"+String(n).padStart(12,"0");
const start=1700000000000,iso=n=>new Date(n).toISOString();
const keyPair=(id,n)=>({id,requestKey:new Uint8Array(32).fill(n),responseKey:new Uint8Array(32).fill(n+1)});
const primary=keyPair("key-1",17),rotated=keyPair("key-2",31);
function fixture(channel="marketpass"){
 const target={scope:{tenantId:id(1),storeId:id(2),instanceId:id(3),vin:"TESTCAR1234567890"},channel,profile:"wide-16x9",grantId:id(7),grantRevision:"grant-1",mappingRevision:"map-1"};
 const raw={contract:ARTWORK_CONTRACT,scope:structuredClone(target.scope),condition:"new",placement:{app:"autofilm",channel,family:"signature-v1"},revisions:{platform:"1",rooftop:"2",preferences:"3",snapshot:"4",head:"5",custodySeq:"6",source:"source-1",publication:"pub-1",media:"media-1",policy:"policy-1",climate:"climate-1",sign:"sign-1"},identity:{artworkId:id(4),compositionSha:"a".repeat(64),sourceKind:"factory",appearanceSha:"b".repeat(64),configurationSha:"c".repeat(64),sourceSha:"d".repeat(64),backgroundSha:"e".repeat(64)},rendition:{versionId:id(channel==="customer-room"?6:5),objectSha:"f".repeat(64),mime:"image/webp",byteCount:1024,width:1600,height:900,profile:target.profile},disclosure:"Vehicle illustration — not actual VIN photography.",issuedAt:iso(start-1000),expiresAt:iso(start+10000)};
 const authority={...structuredClone(target),verified:true,current:true,entitled:true,placementAuthorized:true,custodyVerified:true,inStock:true,expiresMs:start+14000};
 const expected={scope:structuredClone(raw.scope),condition:raw.condition,placement:structuredClone(raw.placement),revisions:structuredClone(raw.revisions),identity:structuredClone(raw.identity),rendition:structuredClone(raw.rendition),transportVerified:true,current:true,entitled:true,placementAuthorized:true,custodyVerified:true,inStock:true,expiresAt:iso(start+14000)};
 const f={target,raw,authority,expected,now:start,seen:new Set(),authorityReads:0,referenceReads:0,contextReads:0,claims:0,exchanges:0,lastRequest:null,lastReply:null};
 f.producerPorts={now:()=>f.now,readAuthority:async()=>{f.authorityReads++;return structuredClone(f.authority);},claimNonce:async c=>{f.claims++;const k=c.issuer+":"+c.nonce;if(f.seen.has(k))return false;f.seen.add(k);return true;},readReference:async()=>{f.referenceReads++;return {raw:structuredClone(f.raw),expected:structuredClone(f.expected)};}};
 f.producer=createArtworkReferenceProducer({enabled:true,keys:[primary]},f.producerPorts);
 f.consumerPorts={now:()=>f.now,readContext:async()=>{f.contextReads++;return {authority:structuredClone(f.authority),expected:structuredClone(f.expected)};},exchange:async request=>{f.exchanges++;f.lastRequest=request;const reply=await f.producer(request);f.lastReply=reply;return reply;}};
 f.consumer=createArtworkReferenceConsumer({enabled:true,keys:[primary],activeKeyId:primary.id},f.consumerPorts);
 return f;
}
let cases=0;
async function test(fn){await fn();cases++;}
const reject=async f=>assert.equal(await f.consumer(f.target),null);
await test(async()=>{const f=fixture(),r=await f.consumer(f.target);assert.equal(r.ok,true);assert.equal(r.publicationAuthorized,false);assert.equal(r.requiresFreshGatewayAuthorization,true);assert.equal(r.paidDispatch,false);assert.equal(f.authorityReads,2);assert.equal(f.referenceReads,2);assert.equal(f.contextReads,2);assert.equal(f.claims,1);assert.equal(f.exchanges,1);assert.equal(r.reference.rendition.versionId,id(5));assert.ok(!f.lastReply.body.includes("https://"));assert.equal(await f.producer(f.lastRequest),null);});
await test(async()=>{const f=fixture("customer-room"),r=await f.consumer(f.target);assert.equal(r.reference.placement.channel,"customer-room");assert.equal(r.reference.rendition.versionId,id(6));});
await test(async()=>{const f=fixture();f.consumer=createArtworkReferenceConsumer({enabled:false,keys:[primary],activeKeyId:primary.id},f.consumerPorts);await reject(f);assert.equal(f.exchanges,0);});
await test(async()=>{const f=fixture();f.producer=createArtworkReferenceProducer({enabled:false,keys:[primary]},f.producerPorts);await reject(f);assert.equal(f.claims,0);});
await test(async()=>{const f=fixture();f.producer=createArtworkReferenceProducer({enabled:true,keys:[primary]}, {...f.producerPorts,claimNonce:undefined});await reject(f);});
await test(async()=>{const f=fixture();f.consumer=createArtworkReferenceConsumer({enabled:true,keys:[{...primary,responseKey:primary.requestKey}],activeKeyId:primary.id},f.consumerPorts);await reject(f);assert.equal(f.exchanges,0);});
await test(async()=>{const f=fixture();f.consumer=createArtworkReferenceConsumer({enabled:true,keys:[rotated],activeKeyId:rotated.id},f.consumerPorts);await reject(f);assert.equal(f.authorityReads,0);});
await test(async()=>{const f=fixture();f.producer=createArtworkReferenceProducer({enabled:true,keys:[primary,rotated]},f.producerPorts);f.consumer=createArtworkReferenceConsumer({enabled:true,keys:[rotated],activeKeyId:rotated.id},f.consumerPorts);assert.equal((await f.consumer(f.target)).ok,true);});
await test(async()=>{const f=fixture();f.consumer=createArtworkReferenceConsumer({enabled:true,keys:[{...primary,responseKey:rotated.responseKey}],activeKeyId:primary.id},f.consumerPorts);await reject(f);assert.ok(f.lastReply);});
await test(async()=>{const f=fixture();f.consumer=createArtworkReferenceConsumer({enabled:true,keys:[{...primary,requestKey:rotated.requestKey}],activeKeyId:primary.id},f.consumerPorts);await reject(f);assert.equal(f.claims,0);});
for(const field of ["current","verified","entitled","placementAuthorized","custodyVerified","inStock"]){await test(async()=>{const f=fixture();f.authority[field]=false;await reject(f);assert.equal(f.exchanges,0);});}
for(const field of ["current","verified","entitled","placementAuthorized","custodyVerified","inStock"]){await test(async()=>{const f=fixture();f.producerPorts.readAuthority=async()=>({...structuredClone(f.authority),[field]:false});await reject(f);assert.equal(f.claims,0);});}
for(const field of ["tenantId","storeId","instanceId","vin"]){await test(async()=>{const f=fixture();f.target.scope[field]=field==="vin"?"TESTCAR1234567891":id(99);await reject(f);assert.equal(f.exchanges,0);});}
for(const field of ["channel","profile","grantId","grantRevision","mappingRevision"]){await test(async()=>{const f=fixture();f.target[field]={channel:"customer-room",profile:"square-1x1",grantId:id(99),grantRevision:"grant-2",mappingRevision:"map-2"}[field];await reject(f);assert.equal(f.exchanges,0);});}
await test(async()=>{const f=fixture();f.consumerPorts.exchange=async req=>f.producer({...req,body:req.body.replace("marketpass","customer-room")});await reject(f);assert.equal(f.claims,0);});
await test(async()=>{const f=fixture();f.consumerPorts.exchange=async req=>{const reply=await f.producer(req);return {...reply,body:reply.body.replace("TESTCAR1234567890","TESTCAR1234567891")};};await reject(f);});
await test(async()=>{const f=fixture();await f.consumer(f.target);const old=f.lastReply;f.consumerPorts.exchange=async()=>old;await reject(f);});
await test(async()=>{const f=fixture();f.consumerPorts.exchange=async req=>{const [a,b]=await Promise.all([f.producer(req),f.producer(req)]);assert.equal([a,b].filter(Boolean).length,1);return a??b;};assert.equal((await f.consumer(f.target)).ok,true);assert.equal(f.claims,2);});
await test(async()=>{const f=fixture();f.producerPorts.claimNonce=async()=>false;await reject(f);assert.equal(f.referenceReads,0);});
await test(async()=>{const f=fixture();f.producerPorts.claimNonce=async()=>{throw Error("unavailable")};await reject(f);assert.equal(f.referenceReads,0);});
await test(async()=>{const f=fixture();f.consumerPorts.exchange=async req=>{f.now+=15000;return f.producer(req);};await reject(f);assert.equal(f.claims,0);});
await test(async()=>{const f=fixture();f.consumerPorts.exchange=async req=>{const reply=await f.producer(req);f.now+=10000;return reply;};await reject(f);});
await test(async()=>{const f=fixture();f.producerPorts.readReference=async()=>{f.referenceReads++;if(f.referenceReads===2)f.expected.revisions.head="8";return {raw:structuredClone(f.raw),expected:structuredClone(f.expected)};};await reject(f);});
await test(async()=>{const f=fixture();f.producerPorts.readAuthority=async()=>{f.authorityReads++;return {...structuredClone(f.authority),inStock:f.authorityReads===1};};await reject(f);});
await test(async()=>{const f=fixture();f.consumerPorts.readContext=async()=>{f.contextReads++;return {authority:{...structuredClone(f.authority),entitled:f.contextReads===1},expected:structuredClone(f.expected)};};await reject(f);});
await test(async()=>{const f=fixture();f.consumerPorts.readContext=async()=>{f.contextReads++;const expected=structuredClone(f.expected);if(f.contextReads===2)expected.revisions.media="media-2";return {authority:structuredClone(f.authority),expected};};await reject(f);});
await test(async()=>{const f=fixture();f.raw.expiresAt=iso(start+14001);await reject(f);});
await test(async()=>{const f=fixture();f.raw.url="https://example.invalid/image.webp";await reject(f);});
await test(async()=>{const f=fixture();f.raw.placement.channel="customer-room";await reject(f);});
await test(async()=>{const f=fixture();f.raw.rendition.versionId=id(99);await reject(f);});
await test(async()=>{const f=fixture();f.consumerPorts.exchange=async()=>{throw Error("transport down");};await reject(f);});

const nativeProfiles={"cr-desktop-wide":[1920,382],"cr-desktop":[1536,382],"cr-tablet":[1536,486],"cr-mobile":[780,576],"cr-showroom":[3440,1440]};
function nativeFixture(profile){
 const f=fixture("customer-room"),[width,height]=nativeProfiles[profile];
 f.target.profile=f.authority.profile=profile;
 for(const p of [f.raw,f.expected]){
  p.placement.family="customer-room-signature";
  Object.assign(p.rendition,{profile,width,height});
 }
 return f;
}
for(const profile of Object.keys(nativeProfiles)){
 await test(async()=>{const f=nativeFixture(profile),r=await f.consumer(f.target);assert.equal(r.ok,true);assert.equal(r.reference.rendition.profile,profile);assert.equal(r.reference.placement.family,"customer-room-signature");assert.equal(r.publicationAuthorized,false);assert.equal(r.requiresFreshGatewayAuthorization,true);});
 await test(async()=>{const f=nativeFixture(profile);f.raw.rendition.width++;f.expected.rendition.width++;await reject(f);});
 await test(async()=>{const f=nativeFixture(profile);f.raw.placement.family=f.expected.placement.family="signature-v1";await reject(f);});
 await test(async()=>{const f=nativeFixture(profile);f.target.channel=f.authority.channel=f.raw.placement.channel=f.expected.placement.channel="marketpass";await reject(f);assert.equal(f.exchanges,0);});
 await test(async()=>{const f=nativeFixture(profile);for(const p of [f.raw,f.expected]){p.condition="used";p.identity.sourceKind="representative";}await reject(f);});
 await test(async()=>{const f=nativeFixture(profile);f.raw.rendition.objectSha="0".repeat(64);await reject(f);});
}
console.log(cases+" authenticated artwork exchange cases passed (real Web Crypto, mock authority and nonce ports)");
