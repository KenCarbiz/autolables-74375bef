// Synthetic end-to-end lifecycle on a real scratch PostgreSQL database:
// requirement -> queue -> mock generation -> private storage -> completion ->
// independent review -> delivery decision -> replacement -> retirement.
// Run by scripts/test-marketpass-generation-queue.sh with ALG_DB set.
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync,existsSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {loadHistoricalDigests} from "./historical-digest-gate.mjs";
import {createDestinationResolver} from "./destination-delivery.mjs";
import {createDestinationRuntimeAuthority} from "./destination-runtime-authority.mjs";
import {detectMissingArtwork,createMockProvider,createProviderRegistry,enqueueRequirements,createGenerationWorker} from "./generation-engine.mjs";

const DB=process.env.ALG_DB;
if(!DB||!/^alg_[0-9_]+$/.test(DB)){console.log("generation lifecycle: skipped (no scratch ALG_DB)");process.exit(0)}
const here=fileURLToPath(new URL(".",import.meta.url));
const contract=JSON.parse(readFileSync(join(here,"../../scripts/marketpass-media/composition-contract-v1.json"),"utf8"));
const realPin=JSON.parse(readFileSync(join(here,"../../scripts/marketpass-media/artwork-repository-pin.json"),"utf8"));
const h=s=>createHash("sha256").update(s).digest("hex");
const id=n=>"e0000000-0000-4000-8000-"+String(n).padStart(12,"0");
let n=0;const check=async f=>{await f();n++};

// psql with variables interpolated from stdin, so values are always quoted literals.
function sql(text,vars={}){
 const args=["-X","-q","-At","-v","ON_ERROR_STOP=1","-d",DB,...Object.entries(vars).flatMap(([k,v])=>["-v",`${k}=${v===null?"":Array.isArray(v)?"{"+v.join(",")+"}":v}`])];
 const r=spawnSync("psql",args,{input:text,encoding:"utf8"});
 if(r.status!==0)throw Object.assign(Error((r.stderr||"").replace(/^psql:[^ ]* /gm,"").trim()),{sql:true});
 return r.stdout.trim();
}
const rows=t=>t?t.split("\n"):[];

// Historical set: synthetic, plus the real pinned manifest when available.
const SYN=[h("syn-hist")];
const realPath=process.env.MARKETPASS_ORIGINALS_MANIFEST;
let gate,hist=[...SYN];
if(realPath&&existsSync(realPath)){
 const bytes=new Uint8Array(readFileSync(realPath));gate=loadHistoricalDigests(bytes,realPin);assert.equal(gate.ok,true);
 hist.push(...JSON.parse(readFileSync(realPath,"utf8")).records.map(r=>r.sha256));
 const both=new Set(hist);gate={...gate,isHistorical:d=>both.has(d),size:both.size};
}else{
 const mf=new TextEncoder().encode(JSON.stringify({record_count:1,records:[{sha256:SYN[0]}]}));
 gate=loadHistoricalDigests(mf,{...realPin,manifest_sha256:h(mf),expected_records:1});
}
const OWNER=id(1),PLANNER=id(2),WORKER=id(3),REVIEWER=id(5);
sql(`UPDATE mp_gen_control SET owner_user_id=:'o'; INSERT INTO mp_gen_historical_digest SELECT unnest(:'d'::text[]) ON CONFLICT DO NOTHING;`,{o:OWNER,d:hist});

// --- ports backed by the real queue
const ports={
 enqueue:r=>sql(`SELECT job_id||'|'||created FROM mp_gen_enqueue(:'by',:'t',:'s',:'y',:'vin',:'c',:'dst',:'bv',:'cc',:'dp',:'sk',NULLIF(:'cfg',''),NULLIF(:'vs',''),NULLIF(:'bg',''),:'pv',:'est')`,
  {by:r.requestedBy,t:r.tenant,s:r.store,y:r.stay,vin:r.vin,c:r.condition,dst:r.destination,bv:r.backgroundVersion,cc:r.compositionCode,dp:r.deviceProfile,sk:r.sourceKind,
   cfg:r.configurationSha??"",vs:r.vehicleSourceSha??"",bg:r.backgroundSha??"",pv:r.provider,est:r.estimateCents}),
 claim:(w,l,s,b)=>{const ids=rows(sql(`SELECT c FROM mp_gen_claim(:'w',:'l',:'s',NULLIF(:'b','')::uuid) c`,{w,l,s,b:b??""}));
  return ids.map(i=>JSON.parse(sql(`SELECT row_to_json(j) FROM mp_gen_job j WHERE id=:'i'`,{i})))},
 complete:(w,j,c,d,bg,vs,lin,key)=>sql(`SELECT mp_gen_complete(:'w',:'j',:'c',:'d',NULLIF(:'bg',''),NULLIF(:'vs',''),:'lin'::text[],:'k')`,{w,j,c,d,bg:bg??"",vs:vs??"",lin,k:key}),
 fail:(w,j,e,r)=>sql(`SELECT mp_gen_fail(:'w',:'j',:'e',:'r')`,{w,j,e:e.replace(/[\n']/g," "),r:String(r)}),
 recover:w=>sql(`SELECT mp_gen_recover(:'w')`,{w}),
 sha256:b=>h(b),
 store:new Map(),
 putPrivate(tenant,key,bytes){if(!key.startsWith(`mp-private/${tenant}/`))throw Error("wrong tenant path");this.store.set(key,bytes);return {private:true,sha256:h(this.store.get(key))}}
};
ports.putPrivate=ports.putPrivate.bind(ports);

// --- 1. vehicle identification (synthetic) and image requirements from an empty catalog
const resolver=createDestinationResolver(contract,gate);
const T=id(100),S=id(101),NEW=id(200),USED=id(201),VIN_N="5N1DL1GS9PC374214",VIN_U="KM8J3CA46MU123456";
const PHOTO=h("dealer-photo-used");
const stay=(stayId,vin,condition,cfg)=>({verified:true,current:true,tenant:T,store:S,stay:stayId,vin,condition,inStock:true,custodyVerified:true,subscribed:true,
 destinations:{inventory:true,marketpass:true},configurationSha:cfg,revisions:{platform:"1",rooftop:"1",preferences:"1",configuration:"1",policy:"1",season:"1",head:"0"},
 policy:{revision:"p1",factoryAllowed:true,actualAllowed:true,representativeAllowed:false,cpoAllowed:true},head:null,
 fallbacks:{actualPhoto:condition==="new"?null:{authorized:true,tenant:T,store:S,stay:stayId,vin,sha256:PHOTO},neutral:null}});
const slots=[];for(const d of ["inventory","marketpass"])for(const v of resolver.plan[d].versions)slots.push({destination:d,backgroundVersion:v,compositionCode:resolver.plan[d].codes[v][0],deviceProfile:resolver.plan[d].profiles[0]});
const CFG1=h("oem-evidence-qx60-v1");
const vehicles=[stay(NEW,VIN_N,"new",CFG1),stay(USED,VIN_U,"used",null)];
const entries=[];
for(const a of vehicles)for(const s of slots)entries.push({slot:s,authority:a,decision:resolver.resolve(s,a)});
entries.push({slot:{...slots[2],destination:"customer-room"},authority:vehicles[0],decision:resolver.resolve({...slots[2],destination:"customer-room"},vehicles[0])});
const sup={...vehicles[0],revisions:{...vehicles[0].revisions,head:"3"},head:{versionId:id(50),revision:"3",action:"suppress"}};
entries.push({slot:slots[0],authority:sup,decision:resolver.resolve(slots[0],sup)});
const det=detectMissingArtwork(entries);
await check(()=>{assert.equal(det.requirements.length,8);assert.equal(det.requirements.filter(r=>r.sourceKind==="factory").length,4);assert.equal(det.requirements.filter(r=>r.sourceKind==="actual-enhanced").length,4)});
await check(()=>assert.ok(det.requirements.every(r=>r.destination!=="customer-room")));
await check(()=>assert.ok(det.requirements.filter(r=>r.condition==="used").every(r=>r.vehicleSourceSha===PHOTO)));
await check(()=>{const u=detectMissingArtwork([{...entries[0],authority:{...vehicles[0],configurationSha:null}}]);assert.equal(u.requirements.length,0);assert.equal(u.holds[0].reason,"configuration-evidence-required")});

// --- 2. queue: estimates, idempotent enqueue, locked by default
const registry=createProviderRegistry([createMockProvider({id:"mock-provider",costCents:25,fail:j=>j.attempts===1&&j.destination===slots[3].destination&&j.background_version===slots[3].backgroundVersion&&j.condition==="new"?{message:"mock 503",retryable:true}:null}),
 createMockProvider({id:"mock-historical",costCents:25})]);
await check(()=>assert.throws(()=>createProviderRegistry([{id:"real-provider",estimateCents:()=>1,generate:async()=>({})}]),/only mock/));
const first=await enqueueRequirements(ports,registry,{requestedBy:PLANNER,providerId:"mock-provider"},det.requirements);
const again=await enqueueRequirements(ports,registry,{requestedBy:PLANNER,providerId:"mock-provider"},det.requirements);
await check(()=>{assert.ok(first.every(x=>x.endsWith("|true")));assert.ok(again.every(x=>x.endsWith("|false")));assert.deepEqual(again.map(x=>x.split("|")[0]),first.map(x=>x.split("|")[0]))});
await check(()=>assert.equal(sql(`SELECT count(*) FROM mp_gen_job`),"8"));
const worker=createGenerationWorker({enabled:true,workerId:WORKER,timeoutMs:5000},ports,registry);
await check(async()=>assert.equal((await createGenerationWorker({enabled:false,workerId:WORKER},ports,registry).runOnce()).reason,"engine-disabled"));
await check(async()=>assert.equal((await worker.runOnce({limit:10})).claimed,0));

// --- 3. owner unlock, mocked generation with one retry, private storage, completion
sql(`SELECT mp_gen_set_controls(:'o',true,30,1000); SELECT mp_gen_release_stop(:'o'); SELECT mp_gen_owner_authorize(:'o',50,1000,now()+interval '1 day');`,{o:OWNER});
const pass1=await worker.runOnce({limit:10,batchId:id(900)});
await check(()=>{assert.equal(pass1.claimed,8);assert.equal(pass1.results.filter(r=>r.result==="succeeded").length,7);assert.equal(pass1.results.filter(r=>r.result==="queued").length,1)});
sql(`UPDATE mp_gen_job SET next_attempt_at=now() WHERE status='queued'`);
const pass2=await worker.runOnce({limit:10});
await check(()=>{assert.equal(pass2.claimed,1);assert.equal(pass2.results[0].result,"succeeded")});
await check(()=>{assert.equal(ports.store.size,8);assert.ok([...ports.store.keys()].every(k=>k.startsWith(`mp-private/${T}/`)))});
await check(()=>assert.equal(sql(`SELECT count(*)||','||sum(committed_cents) FROM mp_gen_spend WHERE state='committed'`),"8,200"));

// --- 4. clean start: a provider returning historical bytes cannot complete
const histBytes=new TextEncoder().encode("MOCK-GENERATION|historical");
sql(`INSERT INTO mp_gen_historical_digest VALUES (:'d') ON CONFLICT DO NOTHING`,{d:h(histBytes)});
const histProvider=createMockProvider({id:"mock-historical",costCents:25});
const histRegistry=createProviderRegistry([{...histProvider,async generate(){return {bytes:histBytes,mime:"image/webp",costCents:25}}}]);
await enqueueRequirements(ports,histRegistry,{requestedBy:PLANNER,providerId:"mock-historical"},[{...det.requirements[0],configurationSha:h("cfg-hist-probe")}]);
const hp=await createGenerationWorker({enabled:true,workerId:WORKER},ports,histRegistry).runOnce({limit:5});
await check(()=>{assert.equal(hp.claimed,1);assert.equal(hp.results[0].result,"dead");assert.match(hp.results[0].error,/historical/)});
await check(()=>assert.equal(sql(`SELECT count(*) FROM mp_gen_output WHERE sha256=:'d'`,{d:h(histBytes)}),"0"));
await check(()=>assert.equal(sql(`SELECT count(*) FROM mp_gen_spend WHERE state='reserved'`),"0"));

// --- 5. independent review, then delivery decisions from approved outputs only
const outputs=rows(sql(`SELECT o.id||'|'||o.sha256||'|'||j.stay_id||'|'||j.destination||'|'||j.background_version||'|'||j.composition_code||'|'||j.device_profile||'|'||j.source_kind||'|'||coalesce(j.configuration_sha,'') FROM mp_gen_output o JOIN mp_gen_job j ON j.id=o.job_id ORDER BY o.created_at`)).map(l=>{const [oid,s,y,dst,bv,cc,dp,sk,cfg]=l.split("|");return {oid,sha:s,stay:y,dst,bv,cc,dp,sk,cfg}});
await check(()=>assert.throws(()=>sql(`SELECT mp_gen_review(:'r',:'o','approved')`,{r:WORKER,o:outputs[0].oid}),/independent/));
for(const o of outputs)sql(`SELECT mp_gen_review(:'r',:'o','approved')`,{r:REVIEWER,o:o.oid});
const headFor=(o,rev,a)=>({versionId:o.oid,revision:rev,action:"assign",retired:sql(`SELECT retired_at IS NOT NULL FROM mp_gen_output WHERE id=:'o'`,{o:o.oid})==="t",
 asset:{tenant:T,store:S,stay:o.stay,vin:a.vin,family:resolver.plan[o.dst].family,pack:resolver.plan[o.dst].pack,compositionCode:o.cc,deviceProfile:o.dp,backgroundVersion:o.bv,
  sha256:o.sha,backgroundSha:h("approved-background-"+o.bv),sourceSha:null,lineage:[],
  approved:sql(`SELECT review_status FROM mp_gen_output WHERE id=:'o'`,{o:o.oid})==="approved",current:true,approvedBy:REVIEWER,intakeBy:WORKER,approvalRevision:"r1",
  rightsCurrent:true,verifiedBytes:ports.store.has(`mp-private/${T}/${o.sha}.webp`),sourceKind:o.sk,appearanceVerified:o.sk==="factory",configurationSha:o.cfg||null,actualStayVerified:o.sk==="actual-enhanced",disclosureApproved:false}});
const withHead=(a,head)=>({...a,revisions:{...a.revisions,head:head.revision},head});
for(const o of outputs){
 const a=o.stay===NEW?vehicles[0]:vehicles[1];const s=slots.find(x=>x.destination===o.dst&&x.backgroundVersion===o.bv);
 await check(()=>{const d=resolver.resolve(s,withHead(a,headFor(o,"1",a)));assert.equal(d.kind,"eligible");assert.equal(d.sha256,o.sha);assert.equal(d.bytesAuthorized,false)});
}

// --- 6. the same decision through per-destination runtime authority
const o0=outputs.find(o=>o.stay===NEW&&o.dst==="inventory");const s0=slots.find(x=>x.destination===o0.dst&&x.backgroundVersion===o0.bv);
const LATER=new Date(Date.now()+600000).toISOString();
const scope={tenant:T,store:S,stay:NEW,destination:s0.destination};
const rtPorts={now:()=>Date.now(),
 verifyDestinationRequest:async()=>({verified:true,current:true,...scope,deviceProfile:s0.deviceProfile,accessRevision:"acc",expiresAt:LATER}),
 readBillingAuthority:async sc=>({...sc,verified:true,current:true,app:"autolabels",status:"active",destinations:["inventory","marketpass"],billingRevision:"b",expiresAt:LATER}),
 readStayAuthority:async sc=>({...sc,verified:true,current:true,expiresAt:LATER,vin:VIN_N,condition:"new",inStock:true,custodyVerified:true,destinationEnabled:true,configurationSha:CFG1,
  revisions:{...vehicles[0].revisions,head:"1"},policy:vehicles[0].policy}),
 readDestinationHead:async sc=>({...sc,verified:true,current:true,head:headFor(o0,"1",vehicles[0])}),
 readFallbacks:async sc=>({...sc,verified:true,current:true,actualPhoto:null,neutral:null})};
const runtime=createDestinationRuntimeAuthority({enabled:true,destinations:["inventory","marketpass"]},rtPorts,resolver);
await check(async()=>{const x=await runtime.authorize({},s0);assert.equal(x.kind,"eligible");assert.equal(x.decision.sha256,o0.sha)});
await check(async()=>assert.equal((await runtime.authorize({},{...s0,destination:"customer-room"})).kind,"held"));

// --- 7. replacement after new OEM evidence, then retirement
const CFG2=h("oem-evidence-qx60-v2");
const req2={...det.requirements.find(r=>r.stay===NEW&&r.destination===o0.dst&&r.backgroundVersion===o0.bv),configurationSha:CFG2};
await enqueueRequirements(ports,registry,{requestedBy:PLANNER,providerId:"mock-provider"},[req2]);
const p3=await worker.runOnce({limit:5});
await check(()=>assert.equal(p3.results[0].result,"succeeded"));
const nid=p3.results[0].output;
sql(`SELECT mp_gen_review(:'r',:'o','approved')`,{r:REVIEWER,o:nid});
await check(()=>assert.throws(()=>sql(`SELECT mp_gen_replace(:'x',:'a',:'b')`,{x:PLANNER,a:o0.oid,b:nid}),/owner authorization required/));
sql(`SELECT mp_gen_replace(:'x',:'a',:'b')`,{x:OWNER,a:o0.oid,b:nid});
const a2={...vehicles[0],configurationSha:CFG2,revisions:{...vehicles[0].revisions,configuration:"2"}};
const before=resolver.resolve(s0,withHead(vehicles[0],headFor(o0,"1",vehicles[0])));
const oldNow=resolver.resolve(s0,withHead(a2,headFor(o0,"1",a2)));
const n2={...o0,oid:nid,sha:p3.results[0].sha256,cfg:CFG2};
const newNow=resolver.resolve(s0,withHead(a2,headFor(n2,"2",a2)));
await check(()=>assert.equal(oldNow.reason,"head-retired"));
await check(()=>{assert.equal(newNow.kind,"eligible");assert.equal(newNow.sha256,n2.sha);assert.notEqual(newNow.cacheKey,before.cacheKey)});
sql(`SELECT mp_gen_retire(:'o',:'n','vehicle sold')`,{o:OWNER,n:nid});
await check(()=>{const d=resolver.resolve(s0,withHead(a2,headFor(n2,"2",a2)));assert.equal(d.kind,"missing");assert.equal(d.reason,"head-retired")});

// --- 8. audit and spend invariants
await check(()=>assert.equal(sql(`SELECT mp_gen_audit_verify()`),"t"));
await check(()=>assert.equal(sql(`SELECT bool_and(committed_cents<=reserved_cents) FROM mp_gen_spend WHERE state='committed'`),"t"));
await check(()=>{const acts=rows(sql(`SELECT DISTINCT action FROM mp_gen_audit ORDER BY 1`));for(const a of ["enqueue","claim","complete","fail","review","replace","retire","owner-authorize","set-controls","release-stop"])assert.ok(acts.includes(a),a)});
console.log(`generation lifecycle: ${n} checks passed on ${sql("show server_version")}${realPath&&existsSync(realPath)?` (with ${hist.length-1} real historical digests)`:""}`);
