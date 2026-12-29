import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { createManualArtworkIntakeHandler, decodeManualRetailPng, MAX_MANUAL_PNG_BYTES } from "./manual-artwork-intake.mjs";
import { createPrivateStorageAdapter } from "./private-storage-adapter.mjs";

const ORIGIN="https://staging.example.test";
const ID="10000000-0000-4000-8000-000000000001", ACTOR="10000000-0000-4000-8000-000000000002", TENANT="10000000-0000-4000-8000-000000000003";
const CANDIDATE="10000000-0000-4000-8000-000000000004";
const ENDPOINT=ORIGIN+"/api/marketpass/admin/manual-intake/"+ID;
const TOKEN="Bearer fixture-safe-session-token-000";
const SHA=b=>createHash("sha256").update(b).digest("hex");
const signature=Buffer.from([137,80,78,71,13,10,26,10]);
const cfg={enabled:true,environment:"staging",origin:ORIGIN};
function chunk(type,payload){
 const bytes=Buffer.concat([Buffer.from(type,"ascii"),payload]), n=Buffer.alloc(4), sum=Buffer.alloc(4);
 n.writeUInt32BE(payload.length);sum.writeUInt32BE(crc32(bytes));
 return Buffer.concat([n,bytes,sum]);
}
const raster=Buffer.alloc((1920*3+1)*1280);
const compressed=deflateSync(raster);
function png({width=1920,color=2,packed=compressed,extra=[]}={}){
 const ih=Buffer.alloc(13);ih.writeUInt32BE(width,0);ih.writeUInt32BE(1280,4);ih[8]=8;ih[9]=color;
 return Buffer.concat([signature,chunk("IHDR",ih),...extra,chunk("IDAT",packed),chunk("IEND",Buffer.alloc(0))]);
}
const fixture=png();
function highBitChunk(type){
 const b=Buffer.from(fixture);
 for(let off=8;off<b.length;){
  const n=b.readUInt32BE(off),end=off+8+n;
  if(b.toString("latin1",off+4,off+8)===type){
   for(let i=off+4;i<off+8;i++)b[i]|=0x80;
   b.writeUInt32BE(crc32(b.subarray(off+4,end)),end);
   return b;
  }
  off=end+4;
 }
 throw Error("fixture chunk missing");
}
function request(raw=fixture,{url=ENDPOINT,headers={},method="POST",signal}={}){
 return new Request(url,{method,body:method==="POST"?raw:undefined,signal,headers:{
  authorization:TOKEN,origin:ORIGIN,"sec-fetch-site":"same-origin","content-type":"image/png",...headers,
 }});
}
function harness({raw=fixture,grant={},mapGrant=(g)=>g,mapReceipt=(r)=>r,mapIntent=(i)=>i,corrupt=false}={}){
 const g={verified:true,current:true,superAdmin:true,environment:"staging",source:"owner-supplied-fresh",historicalAndLineageChecked:true,
  kind:"oem-background",family:"retail-inventory",profile:"inventory-oem-classic-3x2",facade:"straight-on",width:1920,height:1280,
  mime:"image/png",ticketId:ID,tenantId:TENANT,actorId:ACTOR,expectedSha256:SHA(raw),slotRevision:"1",rightsRevision:"2",
  rightsEvidenceRef:"fixture-owner-ref",catalogRevision:"3",evidenceRevision:"5",sessionId:"10000000-0000-4000-8000-000000000005",expiresAt:new Date(Date.now()+3600000).toISOString(),...grant};
 const counts={auth:0,put:0,read:0,record:0,intent:0}, uploads=new Map(), candidates=new Map();
 const storage=createPrivateStorageAdapter({enabled:true,origin:"https://test-staging.supabase.co",tenant:TENANT,apiKey:"fixture-only",accessToken:"fixture-only"},async(url,init)=>{
  const key=url.slice(url.indexOf("marketpass-private-media/")+"marketpass-private-media/".length);
  assert.equal(key,TENANT+"/"+g.expectedSha256+".png");
  if(init.method==="POST"){
   counts.put++;assert.equal(init.headers["x-upsert"],"false");
   if(uploads.has(key))return new Response(null,{status:409});
   uploads.set(key,Buffer.from(init.body));return new Response(null,{status:201});
  }
  counts.read++;assert.ok(url.includes("/object/authenticated/"));
  const b=Buffer.from(uploads.get(key));if(corrupt)b[0]^=255;
  return new Response(b,{status:200,headers:{"content-type":"image/png","content-length":String(b.length)}});
 });
 const ports={
  async readCurrentGrant({ticketId,request}){counts.auth++;assert.equal(ticketId,ID);return request.headers.get("authorization")===TOKEN?mapGrant(g,counts.auth):null;},
  async recordIntent({grant,sha256,byteCount}){counts.intent++;return mapIntent({intentVersion:1,ticketId:grant.ticketId,tenantId:grant.tenantId,sha256,storageKey:grant.tenantId+"/"+sha256+".png",byteCount});},
  storageForTenant(tenant){assert.equal(tenant,TENANT);return storage;},
  async registerPending({grant,object}){
   counts.record++;assert.equal(object.sha256,grant.expectedSha256);assert.equal(object.width,1920);
   const row={receiptVersion:1,state:"pending-review",approved:false,deliveryEligible:false,ticketId:ID,tenantId:TENANT,actorId:ACTOR,
    candidateId:CANDIDATE,sha256:object.sha256,profile:grant.profile,slotRevision:grant.slotRevision,rightsRevision:grant.rightsRevision,
    catalogRevision:grant.catalogRevision,evidenceRevision:grant.evidenceRevision,sessionId:grant.sessionId,rightsEvidenceRef:grant.rightsEvidenceRef,replayed:candidates.has(ID)};
   const result=mapReceipt(row);
   if(result.state==="pending-review"&&result.approved===false)candidates.set(ID,result);
   return result;
  },
 };
 return {counts,uploads,candidates,ports,run:createManualArtworkIntakeHandler(cfg,ports)};
}

test("the real bounded decoder fully decodes canonical native RGB PNG, rejects truncated or non-native bytes",()=>{
 assert.deepEqual(decodeManualRetailPng(fixture),{mime:"image/png",width:1920,height:1280,frames:1,orientation:1,metadataSafe:true,complete:true});
 const broken=Buffer.from(fixture);broken[42]^=255;
 for(const bad of [broken,fixture.subarray(0,-1),Buffer.concat([fixture,Buffer.from([0])]),png({width:1536}),png({color:6}),
   png({extra:[chunk("tRNS",Buffer.alloc(6))]}),png({packed:Buffer.concat([compressed,compressed])})])assert.throws(()=>decodeManualRetailPng(bad));
});

test("high-bit chunk type aliases with valid CRCs never pass decoding or reach storage/catalog writes",async()=>{
 for(const type of ["IHDR","IDAT","IEND"]){
  const bad=highBitChunk(type);
  assert.throws(()=>decodeManualRetailPng(bad),/invalid manual PNG/);
  const h=harness({raw:bad});
  assert.equal((await h.run(request(bad))).status,422);
  assert.deepEqual([h.counts.put,h.counts.read,h.counts.record],[0,0,0]);
  assert.equal(h.uploads.size,0);assert.equal(h.candidates.size,0);
 }
});

test("actual same-origin HTTP input creates only one private, hash-verified pending result and replays idempotently",async()=>{
 const h=harness();
 const a=await h.run(request());assert.equal(a.status,201);assert.match(a.headers.get("cache-control"),/no-store/);
 const one=await a.json();
 assert.deepEqual(one,{receiptVersion:1,state:"pending-review",ticketId:ID,candidateId:CANDIDATE,sha256:SHA(fixture),profile:"inventory-oem-classic-3x2",width:1920,height:1280,replayed:false});
 const b=await h.run(request());assert.equal(b.status,200);assert.deepEqual(await b.json(),{...one,replayed:true});
 assert.equal(h.uploads.size,1);assert.equal(h.candidates.size,1);assert.equal(h.counts.read,2);
 assert.ok(Buffer.from([...h.uploads.values()][0]).equals(fixture));
});

test("default off, production, method changes, cross-origin, invalid grant or legacy provenance do not write",async()=>{
 const h=harness();
 for(const run of [createManualArtworkIntakeHandler({...cfg,enabled:false},h.ports),createManualArtworkIntakeHandler({...cfg,environment:"production"},h.ports),createManualArtworkIntakeHandler(cfg,{...h.ports,registerPending:undefined})])
  assert.equal((await run(request())).status,404);
 for(const attempt of [request(fixture,{method:"GET"}),request(fixture,{headers:{origin:"https://other.invalid"}}),request(fixture,{url:ENDPOINT+"?tenant=foreign"}),request(fixture,{headers:{authorization:"Bearer spoofed-same-origin-token"}})])
  assert.equal((await h.run(attempt)).status,404);
 for(const grant of [{superAdmin:false},{source:"legacy"},{historicalAndLineageChecked:false},{facade:"angled"},{expiresAt:new Date(0).toISOString()}]){
  const g=harness({grant});assert.equal((await g.run(request())).status,404);assert.equal(g.counts.put,0);
 }
 assert.equal(h.counts.put,0);assert.equal(h.counts.record,0);
});

test("wrong digest, wrong dimensions, declarations or oversized source reject without any storage/catalog calls",async()=>{
 const controls=harness();
 assert.equal((await controls.run(request(png({width:1536})))).status,422);
 assert.equal((await controls.run(request(fixture,{headers:{"content-length":String(MAX_MANUAL_PNG_BYTES+1)}}))).status,422);
 assert.equal((await controls.run(request(fixture,{headers:{"content-type":"image/jpeg"}}))).status,415);
 const bad=png({width:1536}), exactButInvalid=harness({raw:bad});assert.equal((await exactButInvalid.run(request(bad))).status,422);
 const tooLarge=Buffer.alloc(MAX_MANUAL_PNG_BYTES+1), big=harness({raw:tooLarge});assert.equal((await big.run(request(tooLarge))).status,422);
 for(const h of [controls,exactButInvalid,big])assert.deepEqual([h.counts.put,h.counts.record],[0,0]);
});

test("permission revision changes before private write and a stale atomic receipt both fail closed",async()=>{
 const stale=harness({mapGrant:(g,n)=>n===2?{...g,slotRevision:"9"}:g});
 assert.equal((await stale.run(request())).status,409);assert.equal(stale.counts.put,0);assert.equal(stale.counts.record,0);
 const after=harness({mapReceipt:()=>({refused:"stale"})});
 assert.equal((await after.run(request())).status,409);assert.equal(after.candidates.size,0);
 assert.equal(after.uploads.size,1); // still private; committed database handoff never happened
});

test("corrupt private readback or unrelated/approved receipts are not confirmed",async()=>{
 const bad=harness({corrupt:true});assert.equal((await bad.run(request())).status,503);assert.equal(bad.counts.record,0);
 for(const mapReceipt of [r=>({...r,approved:true}),r=>({...r,ticketId:TENANT}),r=>({...r,slotRevision:"9"}),r=>({...r,actorId:TENANT})]){
  const h=harness({mapReceipt});
  assert.deepEqual(await (await h.run(request())).json(),{error:"intake-unconfirmed"});
 }
});

test("the storage intent is recorded before any private write; a stale or mismatched intent writes nothing",async()=>{
 const ok=harness();assert.equal((await ok.run(request())).status,201);assert.equal(ok.counts.intent,1);
 const stale=harness({mapIntent:()=>({refused:"stale"})});
 assert.equal((await stale.run(request())).status,409);assert.deepEqual([stale.counts.put,stale.counts.record],[0,0]);
 for(const mapIntent of [i=>({...i,byteCount:i.byteCount+1}),i=>({...i,sha256:"0".repeat(64)}),i=>({...i,storageKey:"x/"+i.sha256+".png"}),i=>({...i,tenantId:ID}),()=>null]){
  const h=harness({mapIntent});assert.equal((await h.run(request())).status,503);assert.deepEqual([h.counts.put,h.counts.record],[0,0]);
 }
 for(const grant of [{sessionId:"4"},{evidenceRevision:"0"}]){const g=harness({grant});assert.equal((await g.run(request())).status,404);assert.equal(g.counts.intent,0);}
 const h=harness();
 assert.equal((await createManualArtworkIntakeHandler(cfg,{...h.ports,recordIntent:undefined})(request())).status,404);
});

test("a database failure after the private write is reported unconfirmed; the same-ticket retry verifies the retained object and registers once",async()=>{
 let fail=true;
 const h=harness({mapReceipt:r=>{if(fail){fail=false;throw Error("connection reset");}return r;}});
 assert.equal((await h.run(request())).status,503);
 assert.equal(h.uploads.size,1);assert.equal(h.candidates.size,0);
 const retry=await h.run(request());assert.equal(retry.status,201);
 assert.equal(h.uploads.size,1);assert.equal(h.candidates.size,1);assert.equal(h.counts.put,2);assert.equal(h.counts.read,2);
});
