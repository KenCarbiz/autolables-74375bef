import assert from "node:assert/strict";
import {createPrivateStorageAdapter} from "./private-storage-adapter.mjs";
async function runAdapterCases(assert) {
  const tenant="12345678-1234-1234-1234-123456789abc",key=tenant+"/"+("a".repeat(64))+".webp",bytes=Uint8Array.of(1,2,3,4);
  const config={enabled:true,origin:"https://testproject.supabase.co",tenant,apiKey:"test-key",accessToken:"test-token",timeoutMs:1000};
  let last,requests=0,cancelled=0;
  function response(status=200,headers={},chunks=[bytes],redirected=false) {
    let i=0;const reader={read:async()=>i<chunks.length?{done:false,value:chunks[i++]}:{done:true},cancel:async()=>{cancelled++},releaseLock:()=>{}};
    return {status,redirected,headers:{get:k=>headers[k]??null},body:{getReader:()=>reader,cancel:async()=>{cancelled++}}};
  }
  let next=()=>response(201);
  const transport=async(url,options)=>{last={url,options};requests++;return next()};
  const adapter=createPrivateStorageAdapter(config,transport,()=>({signal:{aborted:false},abort(){this.signal.aborted=true}}));
  const metadata={contentType:"image/webp",cacheControl:"private, no-store"};
  let passed=0;const check=async(fn)=>{await fn();passed++};
  await check(async()=>{assert.equal(await adapter.putIfAbsent(key,bytes,metadata),"created");assert.equal(last.options.headers["x-upsert"],"false");assert.equal(last.options.redirect,"error");assert.equal(last.url,config.origin+"/storage/v1/object/marketpass-private-media/"+key)});
  await check(async()=>{next=()=>response(409);assert.equal(await adapter.putIfAbsent(key,bytes,metadata),"exists")});
  for(const status of [400,401,403,404,429,500,302])await check(async()=>{next=()=>response(status);await assert.rejects(()=>adapter.putIfAbsent(key,bytes,metadata))});
  await check(async()=>{next=()=>response(201,{},[],true);await assert.rejects(()=>adapter.putIfAbsent(key,bytes,metadata))});
  for(const bad of ["../"+key,key.replace(tenant,"22345678-1234-1234-1234-123456789abc"),key+"?x=1",key.replace(".webp",".svg")])await check(async()=>{const before=requests;await assert.rejects(()=>adapter.readPrivate(bad,{maxBytes:4}));assert.equal(requests,before)});
  await check(async()=>{next=()=>response(200,{"content-type":"image/webp","content-length":"4"},[bytes.slice(0,2),bytes.slice(2)]);const a=await adapter.readPrivate(key,{maxBytes:4});assert.equal(a.bytes.join(","),"1,2,3,4");assert.equal(last.url,config.origin+"/storage/v1/object/authenticated/marketpass-private-media/"+key)});
  await check(async()=>{next=()=>response(200,{"content-type":"image/webp"});assert.equal((await adapter.readPrivate(key,{maxBytes:4})).bytes.length,4)});
  for(const [headers,chunks] of [[{"content-type":"image/png"},[bytes]],[{"content-type":"image/webp","content-length":"5"},[bytes]],[{"content-type":"image/webp"},[bytes,bytes]],[{"content-type":"image/webp","content-length":"3"},[bytes]],[{"content-type":"image/webp","content-encoding":"gzip"},[bytes]],[{"content-type":"image/webp"},[]]])await check(async()=>{next=()=>response(200,headers,chunks);await assert.rejects(()=>adapter.readPrivate(key,{maxBytes:4}))});
  await check(async()=>{const before=requests;await assert.rejects(()=>adapter.readPrivate(key,{maxBytes:0}));assert.equal(requests,before)});
  await check(async()=>{const before=requests;await assert.rejects(()=>adapter.putIfAbsent(key,bytes,{...metadata,contentType:"image/png"}));assert.equal(requests,before)});
  await check(async()=>{next=()=>{throw Error("test-token")};try{await adapter.readPrivate(key,{maxBytes:4});throw Error("unexpected")}catch(e){assert.equal(e.message,"private storage request failed")}});
  for(const change of [{enabled:false},{origin:"https://testproject.supabase.co.evil.example"},{origin:"http://testproject.supabase.co"},{accessToken:"test\nheader"},{timeoutMs:0}])await check(async()=>assert.throws(()=>createPrivateStorageAdapter({...config,...change},transport)));
  // R2: the caller's signal is linked to the adapter's own controller.
  await check(async()=>{
    let seen=null;
    const stalled=createPrivateStorageAdapter({...config,timeoutMs:5000},async(url,options)=>{seen=options.signal;return new Promise((_,reject)=>options.signal.addEventListener("abort",()=>reject(Error("aborted")),{once:true}))});
    const caller=new AbortController();
    const pending=stalled.readPrivate(key,{maxBytes:4},{signal:caller.signal});
    await new Promise(r=>setTimeout(r,5));
    assert.equal(seen.aborted,false);caller.abort();const t=Date.now();
    await assert.rejects(pending,/private storage request failed/);assert.equal(seen.aborted,true);
    assert.ok(Date.now()-t<500,"the caller's abort, not the 5 s storage timeout, ended the request");
  });
  await check(async()=>{
    const before=requests,caller=new AbortController();caller.abort();
    await assert.rejects(()=>adapter.readPrivate(key,{maxBytes:4},{signal:caller.signal}));assert.equal(requests,before);
  });
  await check(async()=>{const before=requests;await assert.rejects(()=>adapter.readPrivate(key,{maxBytes:4},{signal:{aborted:false}}));assert.equal(requests,before)});
  const bucketReply=(record,status=200,type="application/json")=>({status,redirected:false,headers:{get:k=>k==="content-type"?type:null},text:async()=>typeof record==="string"?record:JSON.stringify(record),body:{cancel:async()=>{}}});
  await check(async()=>{next=()=>bucketReply({id:"marketpass-private-media",name:"marketpass-private-media",public:false,file_size_limit:2097152});assert.equal(await adapter.assertPrivateBucket(),true);assert.equal(last.url,config.origin+"/storage/v1/bucket/marketpass-private-media");assert.equal(last.options.method,"GET")});
  for(const reply of [bucketReply({id:"marketpass-private-media",public:true}),bucketReply({id:"marketpass-private-media"}),bucketReply({id:"other",public:false}),
    bucketReply({id:"marketpass-private-media",public:false,file_size_limit:104857600}),bucketReply({id:"marketpass-private-media",public:false},404),
    bucketReply({id:"marketpass-private-media",public:false},200,"text/html"),bucketReply("x".repeat(20000)),bucketReply("not json")])
    await check(async()=>{next=()=>reply;await assert.rejects(()=>adapter.assertPrivateBucket(),/private storage request failed/)});
  return passed;
}
console.log(`${await runAdapterCases(assert)} private storage adapter cases passed`);
