// R7: the real chain createMarketpassDeliveryRuntime -> createPrivateMediaGateway
// -> createPrivateStorageReadPort -> createPrivateStorageAdapter, over a fake
// fetch transport that answers with real Request/Response objects, plus one real
// fetch over 127.0.0.1 for cancellation. SHA-256 is real (Web Crypto). The
// authority ports are synthetic: this proves the storage bridge, not authority.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {createMarketpassDeliveryRuntime} from "./runtime-delivery-adapter.mjs";
import {createPrivateStorageReadPort} from "./private-storage-adapter.mjs";

const sha=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),v=>v.toString(16).padStart(2,"0")).join("");
const u=n=>"20000000-0000-4000-8000-"+String(n).padStart(12,"0");
const TENANT_A=u(1),TENANT_B=u(11);
const bytes=Uint8Array.from({length:4096},(_,i)=>(i*31+7)&255),objectSha=await sha(bytes);
const ORIGIN="https://chaintest.supabase.co";
const date=ms=>new Date(ms).toISOString();
let n=0;
const check=(value,msg)=>{assert.ok(value,msg);n++;};

function authority(tenant){
 const scope={tenant,store:u(2),stay:u(3),channel:"marketpass",profile:"wide-16x9",versionId:u(4)};
 const evidence={...scope,verified:true,current:true,placementApproved:true,appearanceVerified:true,regionVerified:true,evidenceRevision:"e-1",
  policyRevision:"policy",settingsRevision:"mpc1:1:2:3",sourceKind:"factory",configurationSha:"a".repeat(64),masterSourceSha:"b".repeat(64),backgroundSha:"c".repeat(64),
  sourceRevision:"source",publicationRevision:"pub",mediaRevision:"media",custodySeq:"2",snapshotRevision:"3",snapshotSha:"d".repeat(64),expiresAt:date(8000)};
 const row={tenant_id:tenant,store_id:scope.store,stay_id:scope.stay,channel:scope.channel,profile:scope.profile,
  policy_revision:"policy",settings_revision:"mpc1:1:2:3",source_revision:"source",publication_revision:"pub",media_revision:"media",
  custody_seq:"2",snapshot_revision:"3",snapshot_sha:"d".repeat(64),version_id:scope.versionId,rendition_id:u(5),head_revision:"1",
  object_sha:objectSha,mime_type:"image/webp",byte_count:String(bytes.length),width:1600,height:900,eligible_until:date(20000)};
 return {scope,ports:{
  verifyRequest:async()=>({...scope,verified:true,current:true,accessRevision:"request-1",expiresAt:date(10000)}),
  readBillingAuthority:async()=>({...scope,verified:true,current:true,app:"autolabels",status:"active",billingRevision:"billing-1",expiresAt:date(9000)}),
  readCurrentEvidence:async()=>evidence,
  queryPrimary:async()=>[row],
  sha256:sha,now:()=>1}};
}
const config=tenant=>({enabled:true,origin:ORIGIN,tenant,apiKey:"chain-key",accessToken:"chain-token",timeoutMs:5000});

// Fake fetch: real Request parsing, real Response with a streamed body.
function fakeFetch(handler){
 const t={calls:[],signals:[]};
 t.fetch=async(url,init)=>{
  const request=new Request(url,init);
  t.calls.push(request);t.signals.push(init.signal);
  return handler(request,init.signal);
 };
 return t;
}
const storageOk=request=>{
 const path=new URL(request.url).pathname;
 const key=path.replace("/storage/v1/object/authenticated/marketpass-private-media/","");
 if(request.method!=="GET"||request.headers.get("authorization")!=="Bearer chain-token"||request.headers.get("apikey")!=="chain-key"||request.redirect!=="error")return new Response(null,{status:403});
 if(key!==TENANT_A+"/"+objectSha+".webp")return new Response(null,{status:404});
 return new Response(new ReadableStream({start(c){c.enqueue(bytes.slice(0,1000));c.enqueue(bytes.slice(1000));c.close();}}),
  {status:200,headers:{"content-type":"image/webp","content-length":String(bytes.length)}});
};
const serve=(a,readPrivate,extra={})=>createMarketpassDeliveryRuntime({enabled:true,portTimeoutMs:200,requestTimeoutMs:2000,...extra},{...a.ports,readPrivate});
const req={method:"GET",headers:new Headers()};

// Happy path through the whole chain.
{
 const t=fakeFetch(storageOk),a=authority(TENANT_A);
 const port=createPrivateStorageReadPort(config(TENANT_A),t.fetch);
 const r=await serve(a,port)(req,a.scope.versionId);
 check(r.status===200&&r.body.length===bytes.length&&await sha(r.body)===objectSha,"bytes served through runtime, gateway, bridge and adapter with a verified digest");
 check(t.calls.length===1&&new URL(t.calls[0].url).pathname==="/storage/v1/object/authenticated/marketpass-private-media/"+TENANT_A+"/"+objectSha+".webp","one authenticated canonical read under the bound tenant");
 check(t.signals[0] instanceof AbortSignal,"transport receives an AbortSignal");
 check(port.tenant===TENANT_A&&Object.isFrozen(port),"bridge is explicitly bound to one tenant");
}
// Cross-tenant: the authoritative scope names tenant B, the bridge is bound to A.
{
 const t=fakeFetch(storageOk),a=authority(TENANT_B);
 const r=await serve(a,createPrivateStorageReadPort(config(TENANT_A),t.fetch))(req,a.scope.versionId);
 check(r.status===404&&r.body===null&&t.calls.length===0,"cross-tenant scope denied before any storage I/O");
}
// Direct bridge misuse: wrong tenant or keys outside "<tenant>/" never reach fetch.
{
 const t=fakeFetch(storageOk);
 const port=createPrivateStorageReadPort(config(TENANT_A),t.fetch);
 const good=TENANT_A+"/"+objectSha+".webp";
 for(const [tenant,key,label] of [
  [TENANT_B,good,"other tenant with own-tenant key"],
  [TENANT_B,TENANT_B+"/"+objectSha+".webp","other tenant with its own key"],
  [TENANT_A,TENANT_B+"/"+objectSha+".webp","bound tenant with another tenant's key"],
  [TENANT_A,TENANT_A+"/../"+TENANT_B+"/"+objectSha+".webp","traversal out of the tenant prefix"],
  [TENANT_A,TENANT_A+"/x/"+objectSha+".webp","nested path under the tenant"],
  [TENANT_A,TENANT_A+objectSha+".webp","tenant prefix without separator"],
  [TENANT_A,"/"+good,"leading slash"],
  [TENANT_A,good+"?download=1","query suffix"],
  [TENANT_A,null,"missing key"],
  [" "+TENANT_A,good,"padded tenant"]
 ]){
  await assert.rejects(()=>port(tenant,key,{maxBytes:bytes.length}));
  check(t.calls.length===0,"refused before I/O: "+label);
 }
 const r=await port(TENANT_A,good,{maxBytes:bytes.length});
 check(r.mime==="image/webp"&&r.bytes.length===bytes.length&&t.calls.length===1,"bound tenant and canonical key read");
}
// Corrupt bytes from storage fail the digest and are never served.
{
 const t=fakeFetch(()=>new Response(bytes.map(v=>v^1),{status:200,headers:{"content-type":"image/webp"}})),a=authority(TENANT_A);
 const r=await serve(a,createPrivateStorageReadPort(config(TENANT_A),t.fetch))(req,a.scope.versionId);
 check(r.status===404&&t.calls.length===1,"storage bytes with a different digest denied");
}
// A redirecting or wrong-type storage response denies.
for(const [label,make] of [["redirect",()=>Response.redirect("https://elsewhere.example/x",302)],["content type",()=>new Response(bytes,{status:200,headers:{"content-type":"image/png"}})]]){
 const t=fakeFetch(make),a=authority(TENANT_A);
 const r=await serve(a,createPrivateStorageReadPort(config(TENANT_A),t.fetch))(req,a.scope.versionId);
 check(r.status===404,"storage "+label+" denied");
}
// R2 through the chain: a body that stalls is cancelled at the gateway deadline;
// the fake transport observes its signal abort and the stream is cancelled.
{
 let cancelled=false;
 const t=fakeFetch((request,signal)=>new Response(new ReadableStream({
  start(c){c.enqueue(bytes.slice(0,10));},
  pull(){return new Promise(()=>{});},
  cancel(){cancelled=true;}
 }),{status:200,headers:{"content-type":"image/webp"}}));
 const a=authority(TENANT_A);
 const started=performance.now();
 const r=await serve(a,createPrivateStorageReadPort(config(TENANT_A),t.fetch),{portTimeoutMs:60})(req,a.scope.versionId);
 await new Promise(res=>setTimeout(res,20));
 check(r.status===404&&performance.now()-started<1500,"stalled storage body denied at the port deadline");
 check(t.signals.length===1&&t.signals[0].aborted===true,"stalled storage transport observes the gateway's abort");
 check(cancelled,"stalled storage body stream is cancelled");
}
// R2 with a real fetch over 127.0.0.1: the server sees its socket closed when
// the gateway deadline elapses, long before the storage timeout (5 s).
{
 let closed=null,opened=0;
 const server=createServer((rq,rs)=>{
  opened++;
  rs.writeHead(200,{"content-type":"image/webp","content-length":String(bytes.length)});
  rs.write(Buffer.from(bytes.slice(0,100)));
  rq.socket.on("close",()=>{closed=performance.now();});
 });
 await new Promise(res=>server.listen(0,"127.0.0.1",res));
 const local="http://127.0.0.1:"+server.address().port;
 const transport=(url,init)=>fetch(local+new URL(url).pathname,init);
 const a=authority(TENANT_A);
 const started=performance.now();
 const r=await serve(a,createPrivateStorageReadPort(config(TENANT_A),transport),{portTimeoutMs:150})(req,a.scope.versionId);
 for(let i=0;i<100&&closed===null;i++)await new Promise(res=>setTimeout(res,10));
 server.closeAllConnections?.();await new Promise(res=>server.close(res));
 check(r.status===404&&opened===1,"real stalled storage response denied");
 check(closed!==null&&closed-started<1500,"real storage socket closed by the abort, not by the 5 s storage timeout");
}
console.log(n+" private storage chain cases passed (real runtime, gateway, bridge and adapter; fake and loopback fetch; synthetic authority)");
