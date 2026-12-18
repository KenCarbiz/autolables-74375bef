// Generation worker against real PostgreSQL. Real: the 20261214100000 queue
// functions, leases, write-ahead dispatch, retries, recovery, spend and audit,
// the worker as service_role over the transactional executor, the owner's
// commands as a signed-in owner, private registration through the lifecycle
// completion. Mocked: the generation provider and private storage, in every
// case; nothing calls a network or a paid service. The scratch database is
// switched to mode 'mock' by its owner and back to 'disabled' at the end.
// Needs ALX_DB (a scratch database named alx_*) and the libpq environment.
import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {createTransactionalSqlExecutor} from "./server-authority-ports.mjs";
import {createGenerationWorker,registerMockProvider} from "./generation-worker.mjs";
import {syntheticLineageGate} from "./lineage-test-fixtures.mjs";
const GATE=syntheticLineageGate();
import {inspectWebp} from "./webp-inspect.mjs";
import {loadSharpDecoder} from "./image-decoder.mjs";
import {realWebp} from "./image-test-fixtures.mjs";
import http from "node:http";
import {readFileSync} from "node:fs";
import {createOpenAIProviderPort} from "../marketpass-generation-providers/openai-worker-port.mjs";
import {sharpToLosslessWebp} from "../marketpass-generation-providers/pilot-plate-runner.mjs";
import {createOpenAISendForTest,registerOpenAIPortForTest} from "../marketpass-generation-providers/test-support/openai-loopback.mjs";
import {bindVehicleItem,createVehicleComposer} from "../marketpass-generation-providers/vehicle-job-binding.mjs";
import {syntheticConfigurationSha,syntheticConfigurations,syntheticPlates} from "../marketpass-generation-providers/test-support/vehicle-binding-fixtures.mjs";

const sharpSpec=process.env.ALX_SHARP_MODULE;
if(!sharpSpec){console.error("ERROR: ALX_SHARP_MODULE is required for full image decoding");process.exit(1);}
const sharp=(await import(sharpSpec)).default;
const decoder=await loadSharpDecoder(sharpSpec);
const realBytes=async(w,h,seed)=>{const b=await realWebp(sharp,w,h,Number.parseInt(sh(seed).slice(0,6),16)%200);return {bytes:b,sha256:sh(b)};};
const DB=process.env.ALX_DB;
if(!DB||!/^alx_[A-Za-z0-9_]+$/.test(DB)||spawnSync("psql",["-X","-At","-d",DB,"-c","select 1"],{encoding:"utf8"}).status!==0){
 console.error("SKIPPED: no scratch PostgreSQL available (set ALX_DB to a database named alx_*).");process.exit(3);
}
class Psql{
 constructor(label,role){
  this.n=0;this.queue=Promise.resolve();this.out="";this.err="";this.waiters=[];
  this.child=spawn("psql",["-X","-q","-At","-v","ON_ERROR_STOP=0","-d",DB],{stdio:["pipe","pipe","pipe"],env:{...process.env,PGAPPNAME:"sap_"+label}});
  this.child.stdout.on("data",d=>{this.out+=d;this.poke();});
  this.child.stderr.on("data",d=>{this.err+=d;this.poke();});
  this.ready=(role?this.raw("SET ROLE "+role+";"):Promise.resolve()).then(()=>this.raw("SELECT pg_backend_pid();")).then(p=>{this.pid=Number(p);});
 }
 poke(){for(const w of [...this.waiters])w();}
 raw(text){
  const job=this.queue.then(()=>new Promise((resolve,reject)=>{
   const id="@@"+(++this.n)+"@@";this.out="";this.err="";
   const done=()=>{
    if(this.out.includes(id+"\n")&&this.err.includes(id+"\n")){
     this.waiters=this.waiters.filter(w=>w!==done);
     const out=this.out.slice(0,this.out.indexOf(id)).trim(),err=this.err.slice(0,this.err.indexOf(id)).trim();
     err.includes("ERROR")?reject(Error(err.split("\n")[0])):resolve(out);
    }
   };
   this.waiters.push(done);
   this.child.stdin.write(text+"\n\\echo "+id+"\n\\warn "+id+"\n");
  }));
  this.queue=job.catch(()=>{});
  return job;
 }
 // Bound parameters via psql's \bind; rows come back as JSON.
 query(sql,params){
  if(/^(BEGIN|COMMIT|ROLLBACK)\b/.test(sql))return this.raw(sql+";").then(()=>[]);
  for(const p of params)if(p===null||p===undefined)throw Error("this test session binds no NULL");
  const bind=params.map(p=>"'"+String(p).replace(/\\/g,"\\\\").replace(/'/g,"\\'")+"'").join(" ");
  return this.raw("SELECT coalesce(json_agg(t),'[]'::json)::text FROM (\n"+sql+"\n) t \\bind "+bind+" \\g").then(o=>JSON.parse(o));
 }
 async close(){this.child.stdin.end();await new Promise(r=>this.child.on("close",r));}
}
const owner=new Psql("owner");await owner.ready;
const lit=v=>"'"+String(v).replace(/'/g,"''")+"'";
const ownerRow=async sql=>(await owner.raw(sql+";")).split("|");
const all=new Set();
function pool(){
 const idle=[];
 return {connect:async()=>{
  const s=idle.pop()??new Psql("gen","service_role");all.add(s);await s.ready;
  return {query:(q,p)=>s.query(q,p),cancel:()=>owner.raw("SELECT pg_cancel_backend("+s.pid+");"),
   release:async discard=>{if(discard){all.delete(s);await s.close();}else idle.push(s);},pid:s.pid};
 }};
}
// The transactional executor runs READ ONLY; the worker writes, so it gets a
// read-write variant with the same timeout and cancellation discipline.
function writer({connect}){
 return async(sql,params,{signal,statementTimeoutMs})=>{
  const s=await connect();
  try{
   await s.query("BEGIN",[]);
   await s.query("SELECT set_config('statement_timeout',$1,true)",[statementTimeoutMs+"ms"]);
   const rows=await s.query(sql,params);
   await s.query("COMMIT",[]);
   return rows;
  }catch(e){try{await s.query("ROLLBACK",[]);}catch{}throw e;}
  finally{await s.release(false);}
 };
}
const execute=writer(pool());
const sig=()=>({signal:new AbortController().signal});
const OWNER="71000000-0000-4000-8000-000000000001";
const sh=s=>createHash("sha256").update(s).digest("hex");
const asOwner=sql=>owner.raw("BEGIN; SELECT set_config('request.jwt.claims','{\"sub\":\""+OWNER+"\"}',true); "+sql+"; COMMIT;");
// Test codes map onto cells of the pinned composition matrix.
const CELLS={inventory:{"code-a":["RI-03","angled"],"code-b":["RI-04","angled"],"code-z":["RI-01","straight-on"]},
 marketpass:{"code-a":["MP-01","cinematic"],"code-b":["MP-02","cinematic"],"code-z":["MP-03","daylight"]}};
const spec=(oem,dest,profile,w,h,code="code-a")=>JSON.stringify({oem,destination:dest,backgroundVersion:CELLS[dest][code][1],compositionCode:CELLS[dest][code][0],
 deviceProfile:profile,width:w,height:h,configurationSha:"c".repeat(64),manifestRevision:"2026-12-11-r2"});
function mockProvider({failFirst=0,crashAfterGenerate=false,cost=4}={}){
 const calls={generate:[],lookup:[]};const done=new Map();let fails=failFirst;
 return {calls,done,provider:registerMockProvider({
  async generate({dispatchKey,spec}){calls.generate.push(dispatchKey);
   if(fails>0){fails--;const e=Error("mock 503");e.retryable=true;throw e;}
   const r={...await realBytes(spec.width,spec.height,dispatchKey),actualCents:cost,receipt:"mock:"+dispatchKey};done.set(dispatchKey,r);
   if(crashAfterGenerate)throw Object.assign(Error("worker crashed after provider accepted"),{crash:true});
   return r;},
  async lookup(key){calls.lookup.push(key);return done.get(key)??null;}})};
}
// Private storage fake: records each object with its digest, never public.
function privateStore({failWrites=0,lie=false,corruptReadback=false}={}){
 const objects=new Map();let fails=failWrites;
 return {objects,store:{kind:"private",async put(key,bytes){
  if(fails>0){fails--;throw Error("storage 503");}
  const digest=sh(bytes);objects.set(key,{sha256:digest,private:true,bytes:Uint8Array.from(bytes)});
  return {private:true,sha256:lie?"0".repeat(64):digest,byteCount:bytes.length};},
  async get(key){const o=objects.get(key);if(!o)return null;const b=Uint8Array.from(o.bytes);if(corruptReadback)b[b.length-1]^=1;return {private:true,bytes:b};}}};
}
const shared=privateStore();
let cases=0;const failures=[];
async function test(name,fn){try{await fn();cases++;console.log("NOTICE:  ok  "+name);}catch(e){failures.push(name);console.log("FAILED: "+name+": "+(e?.stack??e));}}

await owner.raw("UPDATE public.mp_generation_control SET mode='mock';");
await owner.raw("INSERT INTO public.mp_generation_owners(user_id) VALUES('"+OWNER+"') ON CONFLICT DO NOTHING;");
await owner.raw("INSERT INTO public.mp_generation_price_book(provider,model,revision,unit_cents,unit_pixels,active) VALUES('mock','mock-1','p1',4,4194304,true) ON CONFLICT DO NOTHING;");
await owner.raw("INSERT INTO public.mp_generation_budget(period_start,cap_cents) VALUES(date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date,1000) ON CONFLICT DO NOTHING;");
let n=0;
async function authorize(oems="ARRAY['infiniti','nissan','hyundai','volkswagen']",maxJobs=50){
 await asOwner("SELECT set_config('alx.auth',public.mp_generation_authorize("+oems+","+maxJobs+",20,1000,clock_timestamp()+interval '1 day','integration')::text,false)");
 return (await owner.raw("SELECT current_setting('alx.auth');"));
}
async function enqueue(auth,s){n++;await asOwner("SELECT * FROM public.mp_generation_enqueue('"+auth+"','int-key-"+String(n).padStart(6,"0")+"','"+s+"'::jsonb)");}
async function drain(worker,max=20){const out=[];for(let i=0;i<max;i++){const r=await worker.runOnce(sig());if(r.state==="idle")break;out.push(r);}return out;}
const row=async sql=>(await owner.raw(sql+";")).split("|");

await test("the worker refuses any provider that is not a mock, and any storage that is not private",async()=>{
 assert.throws(()=>createGenerationWorker({lineageGate:GATE,decoder,execute,provider:mockProvider().provider,storage:{kind:"public",put(){},get(){}},workerId:"w"}),/private storage/);
 assert.throws(()=>createGenerationWorker({lineageGate:GATE,decoder,execute,provider:mockProvider().provider,workerId:"w"}),/private storage/);
 assert.throws(()=>createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:{kind:"live",generate(){},lookup(){}},workerId:"w"}),/locked in this build/);
 assert.throws(()=>createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:{kind:"mock",generate(){},lookup(){}},workerId:"w"}),/locked in this build/);
 assert.throws(()=>createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:{generate(){},lookup(){}},workerId:"w"}),/locked in this build/);
});
await test("a queued job is leased, dispatched under a write-ahead key, generated once and settled",async()=>{
 const a=await authorize();await enqueue(a,spec("infiniti","marketpass","mp-ref02-desktop",1920,1080));
 const m=mockProvider();const w=createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:m.provider,workerId:"w1"});
 const [r]=await drain(w);
 assert.equal(r.state,"succeeded");assert.equal(m.calls.generate.length,1);assert.match(r.dispatchKey,/^mpg:/);
 const [state,actual,reserved,key]=await row("SELECT state,actual_cents,reserved_cents,dispatch_key FROM public.mp_generation_jobs WHERE id='"+r.job+"'");
 assert.deepEqual([state,actual,reserved,key],["succeeded","4","0",r.dispatchKey]);
 const [oState,oKey,oSha,oPrivate,oW,oH,oSrc,oComp,oBg]=await row("SELECT state,storage_key,result_sha,private,width,height,vehicle_source_sha,composition_sha,background_sha FROM public.mp_generation_outputs WHERE job_id='"+r.job+"'");
 assert.equal(oSrc,"9".repeat(64),"the vehicle source document is in the lineage");
 const [mComp,sBg]=await row("SELECT m.composition_sha,s.background_sha FROM public.mp_generation_composition_matrix m JOIN public.mp_generation_slots s USING (composition_code,device_profile) WHERE m.composition_code='MP-01' AND m.device_profile='mp-ref02-desktop'");
 assert.deepEqual([oComp,oBg],[mComp,sBg],"the composition and background plate digests are in the lineage");
 assert.equal(oState,"pending-review");assert.equal(oPrivate,"t");assert.deepEqual([oW,oH],["1920","1080"]);
 assert.equal(oKey,"mp-private/generation/"+oSha+".webp");assert.equal(shared.objects.get(oKey)?.sha256,oSha,"the registered digest is the stored object");
});
await test("transient provider failures retry with the same dispatch key after backoff",async()=>{
 const a=await authorize();await enqueue(a,spec("nissan","inventory","inventory-oem-classic-3x2",1920,1280));
 const m=mockProvider({failFirst:1});const w=createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:m.provider,workerId:"w2"});
 const [first]=await drain(w);assert.equal(first.state,"queued");
 assert.equal((await w.runOnce(sig())).state,"idle","backoff holds the job");
 await owner.raw("UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id='"+first.job+"';");
 const [second]=await drain(w);assert.equal(second.state,"succeeded");
 assert.equal(m.calls.generate.length,2);assert.equal(m.calls.generate[0],m.calls.generate[1],"one key across retries");
});
await test("a worker crash after the provider accepted is reconciled by lookup, never generated twice",async()=>{
 const a=await authorize();await enqueue(a,spec("hyundai","marketpass","mp-ref02-tablet",1600,1200));
 const m=mockProvider({crashAfterGenerate:true});const w=createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:m.provider,workerId:"w3",leaseSeconds:5});
 const [crashed]=await drain(w,1);
 // The crash surfaced as a provider error; simulate the process dying before it
 // could record anything by restoring the dispatched lease and expiring it.
 await owner.raw("UPDATE public.mp_generation_jobs SET state='dispatched',lease_token=gen_random_uuid(),lease_until=clock_timestamp()-interval '1 second',next_attempt_at=clock_timestamp() WHERE id='"+crashed.job+"';");
 const m2=registerMockProvider({generate:async()=>{throw Error("must not generate again")},lookup:m.provider.lookup});
 const w2=createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:m2,workerId:"w4"});
 const [rec]=await drain(w2,1);
 assert.equal(rec.reconciled,true);assert.equal(rec.state,"succeeded");assert.equal(m.calls.generate.length,1);assert.equal(m.calls.lookup.length,1);
});
await test("a reconcile that finds nothing re-queues with the same key instead of spending again blind",async()=>{
 const a=await authorize();await enqueue(a,spec("volkswagen","inventory","inventory-oem-classic-3x2",1920,1280));
 const m=mockProvider();const w=createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:m.provider,workerId:"w5"});
 const [job]=await row("SELECT id FROM public.mp_generation_jobs WHERE state='queued' ORDER BY created_at DESC LIMIT 1");
 await owner.raw("UPDATE public.mp_generation_jobs SET state='dispatched',attempt=1,dispatch_key='mpg:'||id::text,lease_token=gen_random_uuid(),lease_until=clock_timestamp()-interval '1 second' WHERE id='"+job+"';");
 const [rec]=await drain(w,1);
 assert.equal(rec.reconciled,true);assert.equal(rec.state,"queued");assert.equal(m.calls.generate.length,0);
});
await test("two workers never take the same job",async()=>{
 const a=await authorize();
 for(const p of [["mp-ref02-mobile",1280,960],["mp-ref02-desktop-hidpi",2560,1440],["mp-ref02-ultrawide",3440,1440]])await enqueue(a,spec("nissan","marketpass",p[0],p[1],p[2]));
 await owner.raw("UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND spec->>'oem'<>'nissan';");
 const m=mockProvider();
 const ws=[1,2,3].map(i=>createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:m.provider,workerId:"par-"+i}));
 const res=(await Promise.all(ws.map(w=>w.runOnce(sig())))).filter(r=>r.state!=="idle");
 assert.equal(new Set(res.map(r=>r.job)).size,res.length);assert.equal(new Set(m.calls.generate).size,m.calls.generate.length);
});
await test("an invalid provider result is never recorded as success",async()=>{
 const a=await authorize("ARRAY['infiniti']");await enqueue(a,spec("infiniti","inventory","inventory-oem-classic-4x3",1920,1440,"code-z"));
 await owner.raw("UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND spec->>'compositionCode'<>'RI-01';");
 const bad=registerMockProvider({generate:async()=>({resultSha:"not-a-digest",actualCents:4,receipt:"x"}),lookup:async()=>null});
 const [r]=await drain(createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:bad,workerId:"w6"}),1);
 assert.equal(r.state,"queued");
});
await test("a private storage failure retries and never registers an unstored result",async()=>{
 const a=await authorize("ARRAY['volkswagen']");await enqueue(a,spec("volkswagen","marketpass","mp-ref02-desktop",1920,1080,"code-b"));
 await owner.raw("UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND spec->>'compositionCode'<>'MP-02';");
 const flaky=privateStore({failWrites:1});
 const w=createGenerationWorker({lineageGate:GATE,decoder,execute,storage:flaky.store,provider:mockProvider().provider,workerId:"w8"});
 const [r]=await drain(w,1);
 assert.equal(r.state,"queued");assert.equal(flaky.objects.size,0);
 assert.equal((await row("SELECT count(*) FROM public.mp_generation_outputs WHERE job_id='"+r.job+"'"))[0],"0");
 const liar=privateStore({lie:true});
 await owner.raw("UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id='"+r.job+"';");
 const [r2]=await drain(createGenerationWorker({lineageGate:GATE,decoder,execute,storage:liar.store,provider:mockProvider().provider,workerId:"w9"}),1);
 assert.equal(r2.state,"queued","a storage receipt with the wrong digest is not trusted");
});
async function onlyJob(oem,profile,code){
 await owner.raw("UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND NOT (oem='"+oem+"' AND spec->>'deviceProfile'='"+profile+"' AND spec->>'compositionCode'='"+code+"');");
}
await test("a result whose encoded canvas is not the native slot geometry fails without registration",async()=>{
 const a=await authorize("ARRAY['hyundai']");await enqueue(a,spec("hyundai","inventory","inventory-oem-signature-3x2",1920,1280,"code-b"));
 await onlyJob("hyundai","inventory-oem-signature-3x2","RI-04");
 const wrong=registerMockProvider({generate:async({dispatchKey})=>({...await realBytes(1920,1080,dispatchKey),width:1920,height:1280,actualCents:4,receipt:"r"}),lookup:async()=>null});
 const [r]=await drain(createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:wrong,workerId:"w10"}),1);
 assert.equal(r.state,"failed","reported 1920x1280 is ignored; the bytes encode 1920x1080");
 assert.equal((await row("SELECT count(*) FROM public.mp_generation_outputs WHERE job_id='"+r.job+"'"))[0],"0");
});
await test("bytes that are not a valid WebP fail without registration",async()=>{
 const a=await authorize("ARRAY['hyundai']");await enqueue(a,spec("hyundai","marketpass","mp-ref02-tablet",1600,1200,"code-z"));
 await onlyJob("hyundai","mp-ref02-tablet","MP-03");
 const png=registerMockProvider({generate:async()=>({bytes:Uint8Array.from([137,80,78,71,13,10,26,10,...new Array(40).fill(0)]),sha256:sh(Uint8Array.from([137,80,78,71,13,10,26,10,...new Array(40).fill(0)])),actualCents:4,receipt:"r"}),lookup:async()=>null});
 const [r]=await drain(createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:png,workerId:"w11"}),1);
 assert.equal(r.state,"failed");
 const good=await realWebp(sharp,1600,1200,1);const truncated=good.slice(0,good.length-2);
 assert.equal(inspectWebp(truncated).ok,false,"a truncated container is refused");
});
await test("a private storage readback that differs from the written digest is never registered",async()=>{
 const a=await authorize("ARRAY['infiniti']");await enqueue(a,spec("infiniti","marketpass","mp-ref02-mobile",1280,960,"code-z"));
 await onlyJob("infiniti","mp-ref02-mobile","MP-03");
 const bad=privateStore({corruptReadback:true});
 const [r]=await drain(createGenerationWorker({lineageGate:GATE,decoder,execute,storage:bad.store,provider:mockProvider().provider,workerId:"w12"}),1);
 assert.equal(r.state,"queued");
 assert.equal((await row("SELECT count(*) FROM public.mp_generation_outputs WHERE job_id='"+r.job+"'"))[0],"0");
});
await test("the server role cannot use the bare completion that skips private registration",async()=>{
 await assert.rejects(execute("SELECT public.mp_generation_complete(gen_random_uuid(),gen_random_uuid(),repeat('a',64),1,'r')",[],{signal:new AbortController().signal,statementTimeoutMs:3000}),/permission denied/);
});
await test("an emergency stop linearizes with dispatch in both orders, keeps dispatched work and allows it to settle",async()=>{
 const a=await authorize("ARRAY['nissan']");
 for(const p of [["mp-ref02-ultrawide",3440,1440],["mp-ref02-desktop-hidpi",2560,1440],["mp-ref02-tablet",1600,1200]])await enqueue(a,spec("nissan","marketpass",p[0],p[1],p[2],"code-z"));
 await owner.raw("UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND NOT (oem='nissan' AND spec->>'compositionCode'='MP-03' AND spec->>'deviceProfile' IN ('mp-ref02-ultrawide','mp-ref02-desktop-hidpi','mp-ref02-tablet'));");
 const s1=new Psql("race1","service_role"),s2=new Psql("race2","service_role"),stopper=new Psql("stopper");
 for(const x of [s1,s2,stopper]){all.add(x);await x.ready;}
 const lease=async()=>(await s1.raw("SELECT job_id||'|'||lease_token FROM public.mp_generation_claim('race',60);")).split("|");
 const [j1,t1]=await lease(),[j2,t2]=await lease(),[j3,t3]=await lease();
 const waiting=async pid=>(await owner.raw("SELECT count(*) FROM pg_stat_activity WHERE pid="+pid+" AND wait_event_type='Lock';"))==="1";
 const settled=p=>Promise.race([p.then(()=>true,()=>true),new Promise(r=>setTimeout(()=>r(false),400))]);
 // Order 1: a dispatch in flight, then the stop. The stop waits for it.
 await s1.raw("BEGIN; SELECT public.mp_generation_mark_dispatched('"+j1+"','"+t1+"');");
 const stop=stopper.raw("BEGIN; SELECT set_config('request.jwt.claims','{\"sub\":\""+OWNER+"\"}',true); SELECT public.mp_generation_emergency_stop('race certification'); COMMIT;");
 assert.equal(await settled(stop),false,"the stop waits for the in-flight dispatch");
 assert.equal(await waiting(stopper.pid),true,"the stop is blocked on the control row lock");
 await s1.raw("COMMIT;");
 await stop;
 assert.deepEqual((await row("SELECT state,dispatch_key IS NOT NULL FROM public.mp_generation_jobs WHERE id='"+j1+"'")),["dispatched","t"],"work that reached dispatch before the stop is kept");
 assert.deepEqual((await row("SELECT state,attempt,lease_token IS NULL FROM public.mp_generation_jobs WHERE id='"+j2+"'")),["queued","0","t"],"an undispatched lease is re-queued without spending an attempt");
 await assert.rejects(s2.raw("SELECT public.mp_generation_mark_dispatched('"+j3+"','"+t3+"');"),/emergency stop/,"every dispatch after the stop is refused");
 await assert.rejects(s2.raw("SELECT * FROM public.mp_generation_claim('race',60);"),/emergency stop/,"no lease after the stop");
 // Previously dispatched work still settles, and its spend is recorded.
 const lin=await s2.raw("SELECT public.mp_generation_job_lineage('"+j1+"','"+t1+"')::text;");
 const digest=sh("race-result");
 const out=await s2.raw("SELECT public.mp_generation_complete_private('"+j1+"','"+t1+"','"+digest+"',4,'race','mp-private/generation/"+digest+".webp',10,3440,1440,'"+lin+"'::jsonb);");
 assert.equal(out,"succeeded");assert.equal((await row("SELECT actual_cents FROM public.mp_generation_jobs WHERE id='"+j1+"'"))[0],"4");
 const [rev]=await row("SELECT stop_revision FROM public.mp_generation_control");
 await asOwner("SELECT public.mp_generation_emergency_release("+rev+",'race certified')");
 // Order 2: the stop in flight, then a dispatch. The dispatch waits and then sees the stop.
 const [j4,t4]=await lease();
 await stopper.raw("BEGIN; SELECT set_config('request.jwt.claims','{\"sub\":\""+OWNER+"\"}',true); SELECT public.mp_generation_emergency_stop('second race');");
 const late=s2.raw("SELECT public.mp_generation_mark_dispatched('"+j4+"','"+t4+"');");
 assert.equal(await settled(late),false,"the dispatch waits for the in-flight stop");
 assert.equal(await waiting(s2.pid),true,"the dispatch is blocked on the control row lock");
 await stopper.raw("COMMIT;");
 await assert.rejects(late,/emergency stop/,"after the stop commits, the waiting dispatch is refused");
 assert.equal((await row("SELECT state FROM public.mp_generation_jobs WHERE id='"+j4+"'"))[0],"queued","nothing reached the provider");
 const [rev2]=await row("SELECT stop_revision FROM public.mp_generation_control");
 await asOwner("SELECT public.mp_generation_emergency_release("+rev2+",'second race certified')");
});
await test("a provider without lookup: a crash after dispatch is never generated again, never looked up, and ends failed non-retryable",async()=>{
 const a=await authorize("ARRAY['hyundai']");await enqueue(a,spec("hyundai","marketpass","mp-ref02-mobile",1280,960));
 await onlyJob("hyundai","mp-ref02-mobile","MP-01");
 const calls={generate:0,lookup:0};
 const nl=registerMockProvider({lookupSupported:false,generate:async()=>{calls.generate++;throw Error("must not generate again");},lookup:async()=>{calls.lookup++;return null;}});
 const [job]=await row("SELECT id FROM public.mp_generation_jobs WHERE state='queued' AND oem='hyundai' AND spec->>'compositionCode'='MP-01' AND spec->>'deviceProfile'='mp-ref02-mobile' ORDER BY created_at DESC LIMIT 1");
 await owner.raw("UPDATE public.mp_generation_jobs SET state='dispatched',attempt=1,dispatch_key='mpg:'||id::text,lease_token=gen_random_uuid(),lease_until=clock_timestamp()-interval '1 second' WHERE id='"+job+"';");
 const [rec]=await drain(createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:nl,workerId:"w13"}),1);
 assert.equal(rec.reconciled,true);assert.equal(rec.state,"failed");assert.equal(rec.job,job);
 assert.equal(calls.generate,0);assert.equal(calls.lookup,0,"lookup is never called when the provider offers none");
 assert.equal((await row("SELECT state FROM public.mp_generation_jobs WHERE id='"+job+"'"))[0],"failed");
 assert.equal((await row("SELECT count(*) FROM public.mp_generation_outputs WHERE job_id='"+job+"'"))[0],"0");
 assert.equal((await w13Idle()),"idle","a failed job is not claimed again");
});
async function w13Idle(){return (await createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:mockProvider().provider,workerId:"w13b"}).runOnce(sig())).state;}
await test("a provider without lookup: a generate error without an explicit retryable is not retried",async()=>{
 const a=await authorize("ARRAY['infiniti']");await enqueue(a,spec("infiniti","inventory","inventory-oem-classic-4x3",1920,1440,"code-a"));
 await onlyJob("infiniti","inventory-oem-classic-4x3","RI-03");
 const calls={generate:0};
 const nl=registerMockProvider({lookupSupported:false,generate:async()=>{calls.generate++;throw Error("socket hang up");},lookup:async()=>{throw Error("never");}});
 const [r]=await drain(createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:nl,workerId:"w14"}),1);
 assert.equal(r.state,"failed");assert.equal(calls.generate,1);
 const [state,retryable]=await row("SELECT state,(SELECT count(*) FROM public.mp_generation_jobs WHERE id='"+r.job+"' AND next_attempt_at>clock_timestamp())::text FROM public.mp_generation_jobs WHERE id='"+r.job+"'");
 assert.equal(state,"failed");assert.equal(retryable,"0");
});
await test("a provider without lookup retries only an explicit retryable:true, and refuses an invalid result without retry",async()=>{
 const a=await authorize("ARRAY['volkswagen']");await enqueue(a,spec("volkswagen","inventory","inventory-oem-classic-4x3",1920,1440,"code-a"));
 await onlyJob("volkswagen","inventory-oem-classic-4x3","RI-03");
 const nl=registerMockProvider({lookupSupported:false,generate:async()=>{throw Object.assign(Error("transient"),{retryable:true});},lookup:async()=>null});
 const [r]=await drain(createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:nl,workerId:"w15"}),1);
 assert.equal(r.state,"queued");
 await owner.raw("UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id='"+r.job+"';");
 const bad=registerMockProvider({lookupSupported:false,generate:async()=>({resultSha:"not-a-digest",actualCents:4,receipt:"x"}),lookup:async()=>null});
 const [r2]=await drain(createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:bad,workerId:"w16"}),1);
 assert.equal(r2.state,"failed");
});
for(const [label,oem,code,profile,w,h,store] of [["a storage put failure","hyundai","code-a","inventory-oem-signature-3x2",1920,1280,privateStore({failWrites:1})],["a readback mismatch","nissan","code-b","inventory-oem-classic-4x3",1920,1440,privateStore({corruptReadback:true})]]){
 await test("a provider without lookup: "+label+" after generate ends failed, never queued, and generate ran exactly once",async()=>{
  const a=await authorize("ARRAY['"+oem+"']");await enqueue(a,spec(oem,"inventory",profile,w,h,code));
  await onlyJob(oem,profile,CELLS.inventory[code][0]);
  const calls={generate:0,lookup:0};
  const nl=registerMockProvider({lookupSupported:false,generate:async({dispatchKey,spec})=>{calls.generate++;return {...await realBytes(spec.width,spec.height,dispatchKey),actualCents:4,receipt:"mock:"+dispatchKey};},lookup:async()=>{calls.lookup++;return null;}});
  const [r]=await drain(createGenerationWorker({lineageGate:GATE,decoder,execute,storage:store.store,provider:nl,workerId:"w"+(20+cases)}),1);
  assert.equal(r.state,"failed");assert.equal(calls.generate,1);assert.equal(calls.lookup,0);
  assert.equal((await row("SELECT state FROM public.mp_generation_jobs WHERE id='"+r.job+"'"))[0],"failed");
  assert.equal((await row("SELECT count(*) FROM public.mp_generation_outputs WHERE job_id='"+r.job+"'"))[0],"0");
  await owner.raw("UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id='"+r.job+"' AND state='queued';");
  assert.equal((await createGenerationWorker({lineageGate:GATE,decoder,execute,storage:store.store,provider:nl,workerId:"w"+(60+cases)}).runOnce(sig())).state,"idle");
  assert.equal(calls.generate,1);
 });
}
const billedError=(png,over={})=>Object.assign(Error("openai answer refused: charge-above-ceiling"),{retryable:false,png:Buffer.from(png),pngSha256:sh(png),requestId:"req_billed_int",usage:{output_tokens:9},chargeCents:77,...over});
const lastError=async job=>(await owner.raw("SELECT last_error FROM public.mp_generation_jobs WHERE id='"+job+"';"));
await test("a billed refusal without lookup stores its bytes privately, fails non-retryable, generates once and registers nothing",async()=>{
 const a=await authorize("ARRAY['nissan']");await enqueue(a,spec("nissan","inventory","inventory-oem-classic-3x2",1920,1280,"code-b"));
 await onlyJob("nissan","inventory-oem-classic-3x2","RI-04");
 const png=Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,...new Array(80).fill(5)]);
 const calls={generate:0,lookup:0};const st=privateStore();
 const nl=registerMockProvider({lookupSupported:false,generate:async()=>{calls.generate++;throw billedError(png);},lookup:async()=>{calls.lookup++;return null;}});
 const w=createGenerationWorker({lineageGate:GATE,decoder,execute,storage:st.store,provider:nl,workerId:"w-bill-1"});
 const [r]=await drain(w,1);
 assert.equal(r.state,"failed");assert.equal(calls.generate,1);assert.equal(calls.lookup,0);
 const key="mp-private/generation/refused/"+sh(png)+".png";
 assert.deepEqual([...st.objects.keys()],[key]);assert.equal(st.objects.get(key).sha256,sh(png));
 const note=await lastError(r.job);
 assert.ok(note.includes(key),"the failure record names the kept bytes");assert.match(note,/request req_billed_int/);assert.match(note,/cents 77/);
 assert.equal((await row("SELECT count(*) FROM public.mp_generation_outputs WHERE job_id='"+r.job+"'"))[0],"0");
 assert.equal((await w.runOnce(sig())).state,"idle");assert.equal(calls.generate,1,"never generated again");
});
await test("a settle refusal that holds bytes (wrong canvas) is kept privately before the job fails",async()=>{
 const a=await authorize("ARRAY['volkswagen']");await enqueue(a,spec("volkswagen","inventory","inventory-oem-classic-3x2",1920,1280,"code-b"));
 await onlyJob("volkswagen","inventory-oem-classic-3x2","RI-04");
 const wrongBytes=(await realBytes(1920,1080,"refused-canvas")).bytes;const st=privateStore();
 const nl=registerMockProvider({lookupSupported:false,generate:async()=>({bytes:wrongBytes,sha256:sh(wrongBytes),actualCents:4,receipt:"r"}),lookup:async()=>null});
 const [r]=await drain(createGenerationWorker({lineageGate:GATE,decoder,execute,storage:st.store,provider:nl,workerId:"w-bill-2"}),1);
 assert.equal(r.state,"failed");
 const key="mp-private/generation/refused/"+sh(wrongBytes)+".webp";
 assert.deepEqual([...st.objects.keys()],[key]);
 assert.ok((await lastError(r.job)).includes(key));
 assert.equal((await row("SELECT count(*) FROM public.mp_generation_outputs WHERE job_id='"+r.job+"'"))[0],"0");
});
await test("when the refused bytes cannot be stored the job still fails non-retryable with the evidence in its record",async()=>{
 const a=await authorize("ARRAY['hyundai']");await enqueue(a,spec("hyundai","inventory","inventory-oem-signature-4x3",1920,1440,"code-a"));
 await onlyJob("hyundai","inventory-oem-signature-4x3","RI-03");
 const png=Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,...new Array(80).fill(6)]);const st=privateStore({failWrites:1});const calls={generate:0};
 const nl=registerMockProvider({lookupSupported:false,generate:async()=>{calls.generate++;throw billedError(png);},lookup:async()=>null});
 const [r]=await drain(createGenerationWorker({lineageGate:GATE,decoder,execute,storage:st.store,provider:nl,workerId:"w-bill-3"}),1);
 assert.equal(r.state,"failed");assert.equal(calls.generate,1);assert.equal(st.objects.size,0);
 const note=await lastError(r.job);
 assert.match(note,/NOT KEPT/);assert.ok(note.includes("png "+sh(png)));assert.match(note,/request req_billed_int/);
 assert.equal((await row("SELECT count(*) FROM public.mp_generation_outputs WHERE job_id='"+r.job+"'"))[0],"0");
});
// Vehicle job-queue binding (E2b) on SYNTHETIC admission data: the order guides
// that would register real configuration digests do not exist yet. The bound
// spec uses the registered RI-01 code and native revision, so the real gate needs
// only configuration evidence, the plate as the approved slot's background and
// the openai price row; these scratch-only changes are reverted afterwards.
await test("a bound synthetic vehicle job (RI-01) passes the real admission gate, is generated through the OpenAI port on a loopback server, and completes with lineage",async()=>{
 const root=new URL("../../",import.meta.url);
 const manifest=JSON.parse(readFileSync(new URL("scripts/marketpass-media/out/pilot-generation-manifest-v1.json",root),"utf8"));
 const prompts=JSON.parse(readFileSync(new URL("scripts/marketpass-media/out/pilot-prompts-v1.json",root),"utf8"));
 const MODEL=manifest.price_estimate.model;
 const item=manifest.vehicle_images.find(v=>v.id==="vehicle-tucson-signature-3x2");
 const fx=await syntheticPlates(sharp,manifest);
 const cfg=syntheticConfigurationSha(item.spec.vin);
 const bound=bindVehicleItem({manifest,prompts,item:item.id,configurationSha:cfg});
 const pItem=prompts.items.find(i=>i.id===item.id);
 const plate=fx.plates.hyundai["3x2"].sha256;
 const PROFILE=bound.deviceProfile;
 assert.equal(bound.compositionCode,"RI-01");
 const U1="7f000000-0000-4000-8000-000000000001",U2="7f000000-0000-4000-8000-000000000002";
 const png=new Uint8Array(await sharp(Buffer.alloc(1920*1280*3,90),{raw:{width:1920,height:1280,channels:3}}).png().toBuffer());
 const seen=[];
 const server=http.createServer((req,res)=>{const c=[];req.on("data",d=>c.push(d));req.on("end",()=>{seen.push(JSON.parse(Buffer.concat(c).toString("utf8")));
  res.writeHead(200,{"content-type":"application/json","x-request-id":"req_bound_int"});
  res.end(JSON.stringify({model:MODEL,data:[{b64_json:Buffer.from(png).toString("base64")}],usage:{input_tokens:1200,output_tokens:1000,input_tokens_details:{image_tokens:1000,text_tokens:200}}}));});});
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 try{
  await owner.raw("UPDATE public.mp_generation_price_book SET active=false WHERE active;");
  await owner.raw("INSERT INTO public.mp_generation_price_book(provider,model,revision,unit_cents,unit_pixels,active) VALUES('openai',"+lit(MODEL)+",'pilot-synthetic',4,4194304,true) ON CONFLICT DO NOTHING;");
  await owner.raw("INSERT INTO public.mp_generation_configuration_evidence(configuration_sha,oem,model_year,model,catalog_sha256,source_kind,source_document_sha,registered_by) VALUES("+lit(cfg)+",'hyundai',2027,'synthetic-model',"+lit("f".repeat(64))+",'oem-window-sticker',"+lit(item.spec.evidence_document_sha256)+",'"+U1+"');");
  await owner.raw("UPDATE public.mp_generation_slots SET background_sha="+lit(plate)+" WHERE composition_code='RI-01' AND device_profile="+lit(PROFILE)+";");
  const compositions=Object.fromEntries((await owner.raw("SELECT composition_code||'|'||composition_sha FROM public.mp_generation_composition_matrix WHERE device_profile="+lit(PROFILE)+" AND composition_code IN ('RI-01','RI-02') ORDER BY 1;")).split("\n").map(l=>l.split("|")));
  assert.equal(await owner.raw("SELECT public.mp_generation_spec_admissible('"+JSON.stringify(bound)+"'::jsonb);"),"ok","the real admission gate admits the bound spec");
  const a=await authorize("ARRAY['hyundai']");await enqueue(a,JSON.stringify(bound));
  await owner.raw("UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND NOT (spec->>'configurationSha'='"+cfg+"');");
  const send=createOpenAISendForTest({fetchImpl:fetch,baseUrl:"http://127.0.0.1:"+server.address().port+"/v1",apiKey:"sk-test-synthetic",enabled:true});
  const compose=createVehicleComposer({manifest,prompts,approvedPromptsSha256:prompts.prompts_sha256,compositions,configurations:syntheticConfigurations(manifest),plates:fx.plates,readReference:fx.readReference,verifyInputs:()=>({ok:true})});
  const port=createOpenAIProviderPort({send,toLosslessWebp:sharpToLosslessWebp(sharp),compose});
  const st=privateStore();
  const w=createGenerationWorker({lineageGate:GATE,decoder,execute,storage:st.store,provider:registerOpenAIPortForTest(port),workerId:"w-bound"});
  const [r]=await drain(w,1);
  assert.equal(r.state,"succeeded");assert.equal(seen.length,1,"one request reached the loopback server");
  assert.equal(seen[0].prompt,pItem.prompt);assert.equal(seen[0].model,MODEL);assert.equal(seen[0].size,"1920x1280");
  assert.equal(seen[0].images[0].image_url,"data:image/png;base64,"+Buffer.from(fx.bytes.get(plate)).toString("base64"));
  const [oState,oSha,oComp,oBg,oSrc,oKey]=await row("SELECT state,result_sha,composition_sha,background_sha,vehicle_source_sha,storage_key FROM public.mp_generation_outputs WHERE job_id='"+r.job+"'");
  assert.equal(oState,"pending-review");assert.equal(oComp,compositions["RI-01"],"lineage carries the registered composition digest");
  assert.equal(oBg,plate,"lineage carries the approved plate digest");assert.equal(oSrc,item.spec.evidence_document_sha256);
  assert.equal(oKey,"mp-private/generation/"+oSha+".webp");assert.equal(st.objects.get(oKey)?.sha256,oSha);
  const meta=await sharp(Buffer.from(st.objects.get(oKey).bytes)).metadata();assert.deepEqual([meta.format,meta.width,meta.height],["webp",1920,1280]);
 }finally{
  await new Promise(r=>server.close(r));
  await owner.raw("UPDATE public.mp_generation_slots SET background_sha=encode(sha256(convert_to('synthetic-plate:RI-01:'||device_profile,'UTF8')),'hex') WHERE composition_code='RI-01' AND device_profile="+lit(PROFILE)+";");
  await owner.raw("DELETE FROM public.mp_generation_configuration_evidence WHERE configuration_sha="+lit(cfg)+";");
  await owner.raw("UPDATE public.mp_generation_price_book SET active=false WHERE active;");
  await owner.raw("UPDATE public.mp_generation_price_book SET active=true WHERE provider='mock' AND model='mock-1' AND revision='p1';");
 }
});
await test("the audit chain verifies after every worker path, as the server role",async()=>{
 const rows=await execute("SELECT public.mp_generation_audit_verify() AS ok",[],{signal:new AbortController().signal,statementTimeoutMs:3000});
 assert.equal(rows[0].ok,true);
 await assert.rejects(execute("UPDATE public.mp_generation_events SET actor='x'",[],{signal:new AbortController().signal,statementTimeoutMs:3000}));
});
await test("back to disabled: the same worker can no longer claim",async()=>{
 await owner.raw("UPDATE public.mp_generation_control SET mode='disabled';");
 const m=mockProvider();
 await assert.rejects(createGenerationWorker({lineageGate:GATE,decoder,execute,storage:shared.store,provider:m.provider,workerId:"w7"}).runOnce(sig()),/disabled/);
 assert.equal(m.calls.generate.length,0);
});

for(const s of all)await s.close();
await owner.close();
if(failures.length){console.log("FAILED: "+failures.length+" generation worker cases");process.exit(1);}
console.log(cases+" generation worker integration cases passed (real PostgreSQL; provider mocked in every case; no network, no spend)");
