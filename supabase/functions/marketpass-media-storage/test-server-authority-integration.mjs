// R5 against real PostgreSQL: server-authority-ports.mjs over a transactional
// executor whose sessions are psql children running as service_role, with bound
// parameters (\bind), a local statement timeout and backend cancellation. The
// real verifier, billing authority, delivery runtime and gateway sit on top.
// Real: PostgreSQL, the 20261211100000/100100 functions, HMAC, the runtime chain
// through authorization and the fenced primary lookup. Synthetic: fixture rows
// (alx_test.world), and the storage read (a spy: the fixture's object digest is
// not the digest of any bytes, so a served 200 is not reachable here; the test
// proves authorization reached the canonical private read, and every refusal
// stops before it).
// Needs ALX_DB (a scratch database named alx_*) and the libpq environment.
import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {createTransactionalSqlExecutor,createServerAuthorityPorts,parseMediaProofKeys,mediaProofVerifierConfig,createMediaProofIssuer} from "./server-authority-ports.mjs";
import {createSignedMediaRequestVerifier,createScopedBillingAuthority} from "./runtime-authority-adapters.mjs";
import {createMarketpassDeliveryRuntime} from "./runtime-delivery-adapter.mjs";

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
  const s=idle.pop()??new Psql("pool","service_role");all.add(s);await s.ready;
  return {query:(q,p)=>s.query(q,p),cancel:()=>owner.raw("SELECT pg_cancel_backend("+s.pid+");"),
   release:async discard=>{if(discard){all.delete(s);await s.close();}else idle.push(s);},pid:s.pid};
 }};
}
const execute=createTransactionalSqlExecutor(pool());
const server=createServerAuthorityPorts({execute,statementTimeoutMs:3000});
const keyring=parseMediaProofKeys(JSON.stringify({"ci-a":{keyId:"a1",secret:createHash("sha256").update("ci-a-test-only").digest("hex")},
 "ci-b":{keyId:"b1",secret:createHash("sha256").update("ci-b-test-only").digest("hex")}}));
const sha256=async b=>createHash("sha256").update(b).digest("hex");

let cases=0;const failures=[];
async function test(name,fn){try{await fn();cases++;console.log("NOTICE:  ok  "+name);}catch(e){failures.push(name);console.log("FAILED: "+name+": "+(e?.message??e));}}

const ADMIN="66000000-0000-4000-8000-000000000001";
async function world({climate=true}={}){
 const [tenant,store,stay,instance,version]=await ownerRow("SELECT tenant,store,stay,instance,version FROM alx_test.world()");
 if(climate){
  await owner.raw("BEGIN; SELECT set_config('request.jwt.claims','{\"sub\":\""+ADMIN+"\"}',true); SELECT public.mp_set_rooftop_climate("+lit(tenant)+","+lit(store)+
   ",0,40.71,-74.0,'NY','US','America/New_York','northeast','NOAA 1991-2020 normals',1,'integration'); COMMIT;");
  await owner.raw("SELECT alx_test.republish("+[tenant,store,stay,instance].map(lit).join(",")+");");
 }
 const [grantId]=await ownerRow("SELECT public.mp_issue_media_request_grant('ci-a',"+[tenant,store,stay].map(lit).join(",")+",'wide-16x9',"+lit(version)+",clock_timestamp()+interval '10 minutes')");
 return {tenant,store,stay,instance,version,grantId,scope:{tenant,store,stay,channel:"marketpass",profile:"wide-16x9",versionId:version}};
}
await owner.raw(`CREATE OR REPLACE FUNCTION alx_test.republish(p_t uuid,p_s uuid,p_stay uuid,p_i uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE rv bigint; h text;
BEGIN
 SELECT q.revision INTO rv FROM public.mp_snapshot_state q WHERE q.stay_id=p_stay;
 h:=public.mp_publish_snapshot(p_t,p_s,p_stay,rv,'s1','p1','m1',jsonb_build_object('contractVersion','marketpass-shared-1.0.1',
  'vehicle',jsonb_build_object('vin','1HGCM82633A004352'),'scope',jsonb_build_object('vin','1HGCM82633A004352','tenantId',p_t,'storeId',p_s,'instanceId',p_i),
  'media',jsonb_build_object('hero',NULL)),clock_timestamp()+interval '10 minutes');
 IF h IS NULL THEN RAISE EXCEPTION 'republish failed'; END IF;
END $$;`);

function runtime(env="ci-a"){
 const state={reads:[]};
 const verifyRequest=createSignedMediaRequestVerifier(mediaProofVerifierConfig(keyring,env),{readCurrentGrant:server.readCurrentGrant,now:Date.now});
 const readBillingAuthority=createScopedBillingAuthority({enabled:true},{readVerifiedMapping:server.readVerifiedMapping,readAuthorityRows:server.readAuthorityRows,now:Date.now});
 state.serve=createMarketpassDeliveryRuntime({enabled:true,portTimeoutMs:5000,requestTimeoutMs:20000},{verifyRequest,readBillingAuthority,
  readCurrentEvidence:server.readCurrentEvidence,queryPrimary:server.queryPrimary,
  readPrivate:async(tenant,key,options,o)=>{state.reads.push({tenant,key,options,o});return {mime:"image/webp",bytes:new Uint8Array(options.maxBytes)};},
  sha256,now:Date.now});
 return state;
}
const issuer=env=>createMediaProofIssuer({keyring,environment:env},{readCurrentGrant:server.readCurrentGrant,now:Date.now});
const signal=()=>new AbortController().signal;
async function attempt(w,{env="ci-a",issueEnv="ci-a",grant=w.grantId}={}){
 const headers=await issuer(issueEnv)({grantId:grant,...w.scope,accessRevision:"1",method:"GET"},{signal:signal()});
 const rt=runtime(env);
 const res=headers?await rt.serve({method:"GET",headers:new Headers(headers)},w.version):null;
 return {headers,res,reads:rt.reads};
}
const reachedRead=(w,r)=>r.reads.length===1&&r.reads[0].tenant===w.tenant&&r.reads[0].key===w.tenant+"/"+"c".repeat(64)+".webp"&&r.reads[0].o.signal instanceof AbortSignal;

await test("authorized: the signed proof, grant, billing, evidence and fenced lookup reads from PostgreSQL carry the request to the canonical private read",async()=>{
 const w=await world();
 const r=await attempt(w);
 assert.ok(r.headers,"the issuer minted a proof for a current grant");
 assert.ok(reachedRead(w,r),"the runtime reached the private read: "+JSON.stringify(r.reads.map(x=>x.key)));
 assert.equal(r.res.status,404,"the synthetic object digest does not match (no served bytes claimed here)");
});
await test("the evidence read is current with every flag verified, and its values match the fenced lookup",async()=>{
 const w=await world();
 const e=await server.readCurrentEvidence(w.scope,{signal:signal()});
 assert.ok(e&&e.verified&&e.current&&e.placementApproved&&e.appearanceVerified&&e.regionVerified);
 assert.equal(e.sourceKind,"factory");assert.match(e.evidenceRevision,/^[a-f0-9]{64}$/);assert.equal(e.settingsRevision,"mpc1:11:7:3");
 assert.ok(Date.parse(e.expiresAt)>Date.now()&&Date.parse(e.expiresAt)<=Date.now()+31000,"the expiry is a short authority lease");
});
await test("cross-environment replay: a ci-a proof is refused by a ci-b deployment",async()=>{
 const w=await world();
 const r=await attempt(w,{env:"ci-b"});
 assert.ok(r.headers);assert.equal(r.res.status,404);assert.equal(r.reads.length,0);
});
await test("a ci-b issuer cannot mint a proof for a ci-a grant, so a ci-b deployment never serves it",async()=>{
 const w=await world();
 const r=await attempt(w,{env:"ci-b",issueEnv:"ci-b"});
 assert.equal(r.headers,null);
});
await test("a revoked grant is refused at issuance and at verification",async()=>{
 const w=await world();
 const headers=await issuer("ci-a")({grantId:w.grantId,...w.scope,accessRevision:"1",method:"GET"},{signal:signal()});
 await owner.raw("SELECT public.mp_revoke_media_request_grant("+lit(w.grantId)+",1);");
 const rt=runtime();
 assert.equal((await rt.serve({method:"GET",headers:new Headers(headers)},w.version)).status,404);assert.equal(rt.reads.length,0);
 assert.equal(await issuer("ci-a")({grantId:w.grantId,...w.scope,accessRevision:"1",method:"GET"},{signal:signal()}),null);
});
await test("billing: a canceled AutoLabels entitlement is refused before any read",async()=>{
 const w=await world();
 await owner.raw("UPDATE public.app_entitlements SET status='canceled' WHERE tenant_id="+lit(w.tenant)+" AND app_slug='autolabels';");
 const r=await attempt(w);assert.equal(r.res.status,404);assert.equal(r.reads.length,0);
 const rows=await server.readAuthorityRows({tenantId:w.tenant,rooftopId:(await ownerRow("SELECT autofilm_rooftop_id FROM public.mp_autofilm_rooftop_stores WHERE store_id="+lit(w.store)))[0],app:"autolabels"},{signal:signal()});
 assert.equal(rows.length,1);assert.equal(rows[0].status,"canceled");assert.equal(rows[0].current,false);
});
await test("billing: an expired entitlement is never active",async()=>{
 const w=await world();
 await owner.raw("UPDATE public.app_entitlements SET expires_at=clock_timestamp()-interval '1 minute' WHERE tenant_id="+lit(w.tenant)+" AND app_slug='autolabels';");
 const r=await attempt(w);assert.equal(r.res.status,404);assert.equal(r.reads.length,0);
});
await test("billing: an unsubscribed store is refused",async()=>{
 const w=await world();
 await owner.raw("UPDATE public.dealer_stores SET subscription_status='unsubscribed' WHERE id="+lit(w.store)+";");
 const r=await attempt(w);assert.equal(r.res.status,404);assert.equal(r.reads.length,0);
});
await test("billing: a second enabled rooftop mapping for the store (ambiguous) is refused",async()=>{
 const w=await world();
 await owner.raw("INSERT INTO public.mp_autofilm_rooftop_stores(autofilm_rooftop_id,tenant_id,store_id,enabled) VALUES(gen_random_uuid(),"+lit(w.tenant)+","+lit(w.store)+",true);");
 assert.equal(await server.readVerifiedMapping(w.scope,{signal:signal()}),null);
 const r=await attempt(w);assert.equal(r.res.status,404);assert.equal(r.reads.length,0);
});
await test("billing: no mapping is refused",async()=>{
 const w=await world();
 await owner.raw("UPDATE public.mp_autofilm_rooftop_stores SET enabled=false WHERE store_id="+lit(w.store)+";");
 const r=await attempt(w);assert.equal(r.res.status,404);assert.equal(r.reads.length,0);
});
await test("evidence: a rooftop with no verified climate record is not region verified and is refused",async()=>{
 const w=await world({climate:false});
 const e=await server.readCurrentEvidence(w.scope,{signal:signal()});
 assert.ok(e&&e.verified===true&&e.regionVerified===false&&e.current===false);
 const r=await attempt(w);assert.equal(r.res.status,404);assert.equal(r.reads.length,0);
});
await test("evidence: another tenant's scope returns nothing",async()=>{
 const w=await world(),v=await world();
 assert.equal(await server.readCurrentEvidence({...w.scope,tenant:v.tenant},{signal:signal()}),null);
 assert.equal(await server.readVerifiedMapping({...w.scope,store:v.store},{signal:signal()}),null);
});
await test("queryPrimary runs only the runtime's fenced lookup through the service wrapper",async()=>{
 await assert.rejects(server.queryPrimary("SELECT * FROM public.mp_media_objects",Array(12).fill("x"),{signal:signal(),statementTimeoutMs:100}),/refused/);
});
await test("the local statement timeout stops a slow statement on the server",async()=>{
 const started=Date.now();
 await assert.rejects(execute("SELECT pg_sleep(5)",[],{signal:signal(),statementTimeoutMs:200}),/sql failed/);
 assert.ok(Date.now()-started<2000,"stopped by statement_timeout, took "+(Date.now()-started));
});
await test("an abort cancels the running statement on the server and discards the session",async()=>{
 const p=pool();let pid=null;
 const ex=createTransactionalSqlExecutor({connect:async()=>{const s=await p.connect();pid=s.pid;return s;}});
 const c=new AbortController();
 const started=Date.now();
 const job=ex("SELECT pg_sleep(20)",[],{signal:c.signal,statementTimeoutMs:30000});
 await new Promise(r=>setTimeout(r,300));
 const before=await owner.raw("SELECT state FROM pg_stat_activity WHERE pid="+pid+";");
 assert.equal(before,"active","the statement was running");
 c.abort();
 await assert.rejects(job,/sql failed/);
 assert.ok(Date.now()-started<3000,"cancelled, took "+(Date.now()-started));
 let after="active";
 for(let i=0;i<40&&after==="active";i++){after=await owner.raw("SELECT coalesce((SELECT state FROM pg_stat_activity WHERE pid="+pid+"),'gone');");if(after==="active")await new Promise(r=>setTimeout(r,25));}
 assert.notEqual(after,"active","the backend is no longer running pg_sleep");
});
await test("service_role holds EXECUTE on the reads; anon and authenticated hold none, and no role reads the grant table",async()=>{
 const out=await owner.raw(`SELECT bool_and(has_function_privilege('service_role',f,'EXECUTE')) AND NOT bool_or(has_function_privilege('authenticated',f,'EXECUTE')) AND NOT bool_or(has_function_privilege('anon',f,'EXECUTE'))
  AND NOT has_table_privilege('service_role','public.mp_media_request_grants','SELECT') AND NOT has_function_privilege('service_role','public.mp_issue_media_request_grant(text,uuid,uuid,uuid,text,uuid,timestamptz)','EXECUTE')
  FROM unnest(ARRAY['public.mp_media_request_grant_current(uuid,text,text,text,uuid,uuid,uuid,text,text,uuid,text)','public.mp_media_delivery_evidence(uuid,uuid,uuid,text,text,uuid)',
  'public.mp_private_rendition_lookup_service(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,text)','public.mp_media_billing_mapping(uuid,uuid,uuid,text,text,uuid)','public.mp_media_billing_authority(text,uuid,text)']) f;`);
 assert.equal(out,"t");
});
for(const s of all)await s.close().catch(()=>{});
await owner.close();
console.log(failures.length?"FAILED: "+failures.length+" server authority integration cases failed":cases+" server authority integration cases passed (real PostgreSQL as service_role, real HMAC and runtime; fixture rows and storage read synthetic)");
process.exit(failures.length?1:0);
