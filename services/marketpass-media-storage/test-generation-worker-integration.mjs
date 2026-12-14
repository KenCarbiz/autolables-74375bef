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
import {createGenerationWorker} from "./generation-worker.mjs";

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
const spec=(oem,dest,profile,w,h,code="code-a")=>JSON.stringify({oem,destination:dest,backgroundVersion:dest==="inventory"?"angled":"cinematic",compositionCode:code,
 deviceProfile:profile,width:w,height:h,configurationSha:"c".repeat(64),manifestRevision:"2026-12-11-r2"});
function mockProvider({failFirst=0,crashAfterGenerate=false,cost=4}={}){
 const calls={generate:[],lookup:[]};const done=new Map();let fails=failFirst;
 return {calls,done,provider:{kind:"mock",
  async generate({dispatchKey,spec}){calls.generate.push(dispatchKey);
   if(fails>0){fails--;const e=Error("mock 503");e.retryable=true;throw e;}
   const r={bytes:new TextEncoder().encode("MOCK-GENERATION|"+dispatchKey),width:spec.width,height:spec.height,actualCents:cost,receipt:"mock:"+dispatchKey};done.set(dispatchKey,r);
   if(crashAfterGenerate)throw Object.assign(Error("worker crashed after provider accepted"),{crash:true});
   return r;},
  async lookup(key){calls.lookup.push(key);return done.get(key)??null;}}};
}
// Private storage fake: records each object with its digest, never public.
function privateStore({failWrites=0,lie=false}={}){
 const objects=new Map();let fails=failWrites;
 return {objects,store:{kind:"private",async put(key,bytes){
  if(fails>0){fails--;throw Error("storage 503");}
  const digest=sh(bytes);objects.set(key,{sha256:digest,private:true,bytes});
  return {private:true,sha256:lie?"0".repeat(64):digest,byteCount:bytes.length};}}};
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
 assert.throws(()=>createGenerationWorker({execute,provider:mockProvider().provider,storage:{kind:"public",put(){}},workerId:"w"}),/private storage/);
 assert.throws(()=>createGenerationWorker({execute,provider:mockProvider().provider,workerId:"w"}),/private storage/);
 assert.throws(()=>createGenerationWorker({execute,storage:shared.store,provider:{kind:"live",generate(){},lookup(){}},workerId:"w"}),/locked in this build/);
 assert.throws(()=>createGenerationWorker({execute,storage:shared.store,provider:{generate(){},lookup(){}},workerId:"w"}),/locked in this build/);
});
await test("a queued job is leased, dispatched under a write-ahead key, generated once and settled",async()=>{
 const a=await authorize();await enqueue(a,spec("infiniti","marketpass","mp-ref02-desktop",1920,1080));
 const m=mockProvider();const w=createGenerationWorker({execute,storage:shared.store,provider:m.provider,workerId:"w1"});
 const [r]=await drain(w);
 assert.equal(r.state,"succeeded");assert.equal(m.calls.generate.length,1);assert.match(r.dispatchKey,/^mpg:/);
 const [state,actual,reserved,key]=await row("SELECT state,actual_cents,reserved_cents,dispatch_key FROM public.mp_generation_jobs WHERE id='"+r.job+"'");
 assert.deepEqual([state,actual,reserved,key],["succeeded","4","0",r.dispatchKey]);
 const [oState,oKey,oSha,oPrivate,oW,oH]=await row("SELECT state,storage_key,result_sha,private,width,height FROM public.mp_generation_outputs WHERE job_id='"+r.job+"'");
 assert.equal(oState,"pending-review");assert.equal(oPrivate,"t");assert.deepEqual([oW,oH],["1920","1080"]);
 assert.equal(oKey,"mp-private/generation/"+oSha+".webp");assert.equal(shared.objects.get(oKey)?.sha256,oSha,"the registered digest is the stored object");
});
await test("transient provider failures retry with the same dispatch key after backoff",async()=>{
 const a=await authorize();await enqueue(a,spec("nissan","inventory","inventory-oem-classic-3x2",1920,1280));
 const m=mockProvider({failFirst:1});const w=createGenerationWorker({execute,storage:shared.store,provider:m.provider,workerId:"w2"});
 const [first]=await drain(w);assert.equal(first.state,"queued");
 assert.equal((await w.runOnce(sig())).state,"idle","backoff holds the job");
 await owner.raw("UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id='"+first.job+"';");
 const [second]=await drain(w);assert.equal(second.state,"succeeded");
 assert.equal(m.calls.generate.length,2);assert.equal(m.calls.generate[0],m.calls.generate[1],"one key across retries");
});
await test("a worker crash after the provider accepted is reconciled by lookup, never generated twice",async()=>{
 const a=await authorize();await enqueue(a,spec("hyundai","marketpass","mp-ref02-tablet",1600,1200));
 const m=mockProvider({crashAfterGenerate:true});const w=createGenerationWorker({execute,storage:shared.store,provider:m.provider,workerId:"w3",leaseSeconds:5});
 const [crashed]=await drain(w,1);
 // The crash surfaced as a provider error; simulate the process dying before it
 // could record anything by restoring the dispatched lease and expiring it.
 await owner.raw("UPDATE public.mp_generation_jobs SET state='dispatched',lease_token=gen_random_uuid(),lease_until=clock_timestamp()-interval '1 second',next_attempt_at=clock_timestamp() WHERE id='"+crashed.job+"';");
 const m2={kind:"mock",generate:async()=>{throw Error("must not generate again")},lookup:m.provider.lookup};
 const w2=createGenerationWorker({execute,storage:shared.store,provider:m2,workerId:"w4"});
 const [rec]=await drain(w2,1);
 assert.equal(rec.reconciled,true);assert.equal(rec.state,"succeeded");assert.equal(m.calls.generate.length,1);assert.equal(m.calls.lookup.length,1);
});
await test("a reconcile that finds nothing re-queues with the same key instead of spending again blind",async()=>{
 const a=await authorize();await enqueue(a,spec("volkswagen","inventory","inventory-oem-signature-3x2",1920,1280));
 const m=mockProvider();const w=createGenerationWorker({execute,storage:shared.store,provider:m.provider,workerId:"w5"});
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
 const ws=[1,2,3].map(i=>createGenerationWorker({execute,storage:shared.store,provider:m.provider,workerId:"par-"+i}));
 const res=(await Promise.all(ws.map(w=>w.runOnce(sig())))).filter(r=>r.state!=="idle");
 assert.equal(new Set(res.map(r=>r.job)).size,res.length);assert.equal(new Set(m.calls.generate).size,m.calls.generate.length);
});
await test("an invalid provider result is never recorded as success",async()=>{
 const a=await authorize("ARRAY['infiniti']");await enqueue(a,spec("infiniti","inventory","inventory-oem-classic-4x3",1920,1440,"code-z"));
 await owner.raw("UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND spec->>'compositionCode'<>'code-z';");
 const bad={kind:"mock",generate:async()=>({resultSha:"not-a-digest",actualCents:4,receipt:"x"}),lookup:async()=>null};
 const [r]=await drain(createGenerationWorker({execute,storage:shared.store,provider:bad,workerId:"w6"}),1);
 assert.equal(r.state,"queued");
});
await test("a private storage failure retries and never registers an unstored result",async()=>{
 const a=await authorize("ARRAY['volkswagen']");await enqueue(a,spec("volkswagen","marketpass","mp-ref02-desktop",1920,1080,"code-b"));
 await owner.raw("UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND spec->>'compositionCode'<>'code-b';");
 const flaky=privateStore({failWrites:1});
 const w=createGenerationWorker({execute,storage:flaky.store,provider:mockProvider().provider,workerId:"w8"});
 const [r]=await drain(w,1);
 assert.equal(r.state,"queued");assert.equal(flaky.objects.size,0);
 assert.equal((await row("SELECT count(*) FROM public.mp_generation_outputs WHERE job_id='"+r.job+"'"))[0],"0");
 const liar=privateStore({lie:true});
 await owner.raw("UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id='"+r.job+"';");
 const [r2]=await drain(createGenerationWorker({execute,storage:liar.store,provider:mockProvider().provider,workerId:"w9"}),1);
 assert.equal(r2.state,"queued","a storage receipt with the wrong digest is not trusted");
});
await test("a result that is not the native slot geometry fails without registration",async()=>{
 const a=await authorize("ARRAY['hyundai']");await enqueue(a,spec("hyundai","inventory","inventory-oem-classic-square",1280,1280,"code-b"));
 await owner.raw("UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND NOT (spec->>'deviceProfile'='inventory-oem-classic-square' AND spec->>'compositionCode'='code-b');");
 const wrong={kind:"mock",generate:async({dispatchKey})=>({bytes:new TextEncoder().encode("X|"+dispatchKey),width:1920,height:1080,actualCents:4,receipt:"r"}),lookup:async()=>null};
 const [r]=await drain(createGenerationWorker({execute,storage:shared.store,provider:wrong,workerId:"w10"}),1);
 assert.equal(r.state,"failed");
 assert.equal((await row("SELECT count(*) FROM public.mp_generation_outputs WHERE job_id='"+r.job+"'"))[0],"0");
});
await test("the server role cannot use the bare completion that skips private registration",async()=>{
 await assert.rejects(execute("SELECT public.mp_generation_complete(gen_random_uuid(),gen_random_uuid(),repeat('a',64),1,'r')",[],{signal:new AbortController().signal,statementTimeoutMs:3000}),/permission denied/);
});
await test("the audit chain verifies after every worker path, as the server role",async()=>{
 const rows=await execute("SELECT public.mp_generation_audit_verify() AS ok",[],{signal:new AbortController().signal,statementTimeoutMs:3000});
 assert.equal(rows[0].ok,true);
 await assert.rejects(execute("UPDATE public.mp_generation_events SET actor='x'",[],{signal:new AbortController().signal,statementTimeoutMs:3000}));
});
await test("back to disabled: the same worker can no longer claim",async()=>{
 await owner.raw("UPDATE public.mp_generation_control SET mode='disabled';");
 const m=mockProvider();
 await assert.rejects(createGenerationWorker({execute,storage:shared.store,provider:m.provider,workerId:"w7"}).runOnce(sig()),/disabled/);
 assert.equal(m.calls.generate.length,0);
});

for(const s of all)await s.close();
await owner.close();
if(failures.length){console.log("FAILED: "+failures.length+" generation worker cases");process.exit(1);}
console.log(cases+" generation worker integration cases passed (real PostgreSQL; provider mocked in every case; no network, no spend)");
