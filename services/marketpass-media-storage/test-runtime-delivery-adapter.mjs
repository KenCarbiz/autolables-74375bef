import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createMarketpassDeliveryRuntime} from "./runtime-delivery-adapter.mjs";
const sha=async b=>createHash("sha256").update(b).digest("hex");
const u=n=>"10000000-0000-4000-8000-"+String(n).padStart(12,"0");
const bytes=Uint8Array.of(1,2,3,4),objectSha=await sha(bytes);
const scope={tenant:u(1),store:u(2),stay:u(3),channel:"marketpass",profile:"wide-16x9",versionId:u(4)};
const req={method:"GET",tenant:u(99),store:u(99)};
const date=ms=>new Date(ms).toISOString(),expiresAt=date(10000);
const request={...scope,verified:true,current:true,accessRevision:"request-1",expiresAt};
const billing={...scope,verified:true,current:true,app:"autolabels",status:"active",billingRevision:"billing-1",expiresAt:date(9000)};
const evidence={...scope,verified:true,current:true,placementApproved:true,appearanceVerified:true,regionVerified:true,evidenceRevision:"e-1",
 policyRevision:"policy",settingsRevision:"mpc1:1:2:3",sourceKind:"factory",configurationSha:"a".repeat(64),masterSourceSha:"b".repeat(64),backgroundSha:"c".repeat(64),
 sourceRevision:"source",publicationRevision:"pub",mediaRevision:"media",custodySeq:"2",snapshotRevision:"3",snapshotSha:"d".repeat(64),expiresAt:date(8000)};
const row={tenant_id:scope.tenant,store_id:scope.store,stay_id:scope.stay,channel:scope.channel,profile:scope.profile,
 policy_revision:evidence.policyRevision,settings_revision:evidence.settingsRevision,source_revision:evidence.sourceRevision,publication_revision:evidence.publicationRevision,media_revision:evidence.mediaRevision,
 custody_seq:"2",snapshot_revision:"3",snapshot_sha:evidence.snapshotSha,version_id:scope.versionId,rendition_id:u(5),head_revision:"1",object_sha:objectSha,mime_type:"image/webp",byte_count:"4",width:1600,height:900,eligible_until:date(20000)};
function fixture(){
 const f={r:{...request},b:{...billing},e:{...evidence},row:{...row},now:1,auth:0,bill:0,ev:0,query:0,read:0,hook:null,queryHook:null,cached:null};
 f.ports={verifyRequest:async()=>{f.auth++;return f.r},readBillingAuthority:async s=>{f.bill++;assert.deepEqual(s,scope);return f.b},
 readCurrentEvidence:async s=>{f.ev++;assert.deepEqual(s,scope);return f.e},
 queryPrimary:async(sql,args)=>{f.query++;assert.match(sql,/FROM public\.mp_private_rendition_lookup_candidate/);assert.ok(sql.includes("$12::text"));assert.deepEqual(args,[scope.tenant,scope.store,scope.stay,scope.channel,scope.profile,evidence.policyRevision,evidence.settingsRevision,scope.versionId,evidence.sourceKind,evidence.configurationSha,evidence.masterSourceSha,evidence.backgroundSha]);if(f.queryHook)f.queryHook();return Array.isArray(f.row)?f.row:[f.row]},
 readPrivate:async(t,key,opt)=>{f.read++;assert.equal(t,scope.tenant);assert.equal(key,scope.tenant+"/"+objectSha+".webp");assert.equal(opt.maxBytes,4);if(f.hook)f.hook();return {mime:"image/webp",bytes:bytes.slice()}},
 sha256:sha,now:()=>f.now};
 f.serve=createMarketpassDeliveryRuntime({enabled:true},f.ports);
 return f;
}
let n=0;
const check=(value,msg)=>{assert.ok(value,msg);n++};
let f=fixture(),r=await f.serve(req,scope.versionId);
check(r.status===200&&r.body.length===4&&f.auth===2&&f.bill===2&&f.ev===2&&f.query===2&&f.read===1,"exact primary lookup and repeated authoritative reads");
check(r.headers["cache-control"].includes("no-store"),"no-store preserved");
f=fixture();r=await createMarketpassDeliveryRuntime({},f.ports)(req,scope.versionId);check(r.status===404&&f.auth===0,"default off");
f=fixture();delete f.ports.readBillingAuthority;check((await createMarketpassDeliveryRuntime({enabled:true},f.ports)(req,scope.versionId)).status===404,"missing authority disabled");
for(const [obj,key,val] of [
 ["r","verified",false],["r","current",false],["r","channel","customer-room"],["r","versionId",u(9)],["r","expiresAt",date(1)],
 ["b","verified",false],["b","current",false],["b","status","trial"],["b","status","canceled"],["b","app","autofilm"],["b","tenant",u(9)],["b","store",u(9)],["b","expiresAt",date(1)],
 ["e","verified",false],["e","regionVerified",false],["e","appearanceVerified",false],["e","placementApproved",false],["e","stay",u(9)],["e","snapshotSha","bad"],["e","custodySeq",2],["e","expiresAt",date(1)]
]){f=fixture();f[obj][key]=val;check((await f.serve(req,scope.versionId)).status===404&&f.read===0,obj+" "+key+" rejected")}
for(const [key,val] of [["tenant_id",u(9)],["store_id",u(9)],["stay_id",u(9)],["source_revision","stale"],["media_revision","stale"],["publication_revision","stale"],["snapshot_sha","e".repeat(64)],["snapshot_revision","4"],["custody_seq","3"],["settings_revision","mpc1:9:9:9"],["head_revision",9007199254740992],["byte_count","99999999"]]){
 f=fixture();f.row[key]=val;check((await f.serve(req,scope.versionId)).status===404&&f.read===0,"row mismatch "+key)}
f=fixture();f.row=[row,row];check((await f.serve(req,scope.versionId)).status===404&&f.read===0,"ambiguous rows denied");
for(const [obj,key,val] of [["r","accessRevision","request-2"],["b","billingRevision","billing-2"],["b","status","paused"],["e","evidenceRevision","e-2"],["e","expiresAt",date(2)]]){
 f=fixture();f.hook=()=>{f[obj][key]=val;if(key==="expiresAt")f.now=2};check((await f.serve(req,scope.versionId)).status===404,"authority changed during bytes: "+key)}
f=fixture();f.ports.cache={read:async()=>({mime:"image/webp",bytes:bytes.slice()}),write:async()=>{throw Error("unexpected write")}};f.serve=createMarketpassDeliveryRuntime({enabled:true},f.ports);
check((await f.serve(req,scope.versionId)).status===200&&f.read===0&&f.bill===2,"cache hit still reauthorizes");
f.b.status="canceled";check((await f.serve(req,scope.versionId)).status===404,"cached bytes never bypass revoked billing");
f=fixture();f.row.snapshot_revision=3n;f.row.custody_seq=2n;f.row.head_revision=1n;f.row.byte_count=4n;check((await f.serve(req,scope.versionId)).status===200,"safe bigint normalization");
f=fixture();f.queryHook=()=>{throw Error("primary unavailable")};check((await f.serve(req,scope.versionId)).status===404&&f.read===0,"primary failure denies");
const stall=()=>new Promise(()=>{});
for(const name of ["verifyRequest","readBillingAuthority","readCurrentEvidence","queryPrimary","readPrivate","sha256"]){
 f=fixture();f.ports[name]=stall;
 let watchdog;
 try{
  r=await Promise.race([createMarketpassDeliveryRuntime({enabled:true,portTimeoutMs:25,requestTimeoutMs:1000},f.ports)(req,scope.versionId),new Promise((_,reject)=>{watchdog=setTimeout(()=>reject(Error("runtime deadline missing: "+name)),1500)})]);
  check(r.status===404&&r.body===null,"runtime stalls fail closed: "+name);
 }finally{clearTimeout(watchdog);}
}
// R2: the trailing {signal} reaches every authoritative port, and a stalled
// port's transport observes the abort; queryPrimary also gets a statement bound.
for(const name of ["verifyRequest","readBillingAuthority","readCurrentEvidence","queryPrimary","readPrivate"]){
 f=fixture();const seen=[];
 f.ports[name]=(...args)=>{const o=args[args.length-1];seen.push(o);return new Promise((_,reject)=>o?.signal?.addEventListener("abort",()=>reject(Error("transport aborted")),{once:true}))};
 let watchdog;
 try{
  r=await Promise.race([createMarketpassDeliveryRuntime({enabled:true,portTimeoutMs:30,requestTimeoutMs:1000},f.ports)(req,scope.versionId),new Promise((_,reject)=>{watchdog=setTimeout(()=>reject(Error("runtime deadline missing: "+name)),1500)})]);
 }finally{clearTimeout(watchdog);}
 check(r.status===404&&seen.length===1&&seen[0].signal instanceof AbortSignal&&seen[0].signal.aborted===true,"stalled "+name+" transport observes abort");
 if(name==="queryPrimary")check(Number.isInteger(seen[0].statementTimeoutMs)&&seen[0].statementTimeoutMs>=1&&seen[0].statementTimeoutMs<=30,"queryPrimary statement timeout bounded by the port deadline");
}
{
 f=fixture();const got={};
 for(const name of ["verifyRequest","readBillingAuthority","readCurrentEvidence","queryPrimary","readPrivate"]){const orig=f.ports[name];f.ports[name]=(...args)=>{(got[name]??=[]).push(args[args.length-1]);return orig(...args)}}
 r=await createMarketpassDeliveryRuntime({enabled:true},f.ports)(req,scope.versionId);
 check(r.status===200&&Object.values(got).flat().every(o=>o.signal instanceof AbortSignal)&&Object.keys(got).length===5&&got.queryPrimary.every(o=>o.statementTimeoutMs>=1&&o.statementTimeoutMs<=2000),"every authoritative port receives a signal on the served path");
}
console.log(n+" runtime delivery adapter cases passed (mock authority/DB/storage, real SHA-256)");
