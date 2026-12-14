// Destination runtime authority against real PostgreSQL: the server port in
// destination-byte-authority.mjs over the transactional executor whose
// sessions are psql children running as service_role. Real: PostgreSQL, the
// 20261211100100 and 20261211104000 functions, the destination resolver's
// eligibility contract and every primary read. Synthetic: fixture rows
// (alx_test.world, alx_test.add_inventory). No bytes are read or served here.
// Needs ALX_DB (a scratch database named alx_*) and the libpq environment.
import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {createTransactionalSqlExecutor} from "./server-authority-ports.mjs";
import {createDestinationByteAuthority} from "./destination-byte-authority.mjs";
import {DESTINATION_DELIVERY_CONTRACT} from "./destination-delivery.mjs";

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
let sqlCalls=0;
const pooled=createTransactionalSqlExecutor(pool());
const execute=(sql,params,o)=>{sqlCalls++;return pooled(sql,params,o);};
// Native geometry from the pinned manifest KenCarbiz/marketpass-artwork
// manifests/native-screen-profiles-v1.json revision 2026-12-11-r2 (blob 8c8d937).
const nativeProfiles=[["mp-ref02-desktop",1920,1080],["mp-ref02-desktop-hidpi",2560,1440],["mp-ref02-tablet",1600,1200],["mp-ref02-mobile",1280,960],
 ["mp-ref02-ultrawide",3440,1440],["inventory-oem-classic-3x2",1920,1280],["inventory-oem-classic-4x3",1920,1440],["inventory-oem-classic-square",1280,1280],
 ["inventory-oem-signature-3x2",1920,1280],["inventory-oem-signature-4x3",1920,1440],["inventory-oem-signature-square",1280,1280],
 ["cr-desktop-wide",1920,382],["cr-desktop",1536,382],["cr-tablet",1536,486],["cr-mobile",780,576],["cr-showroom",3440,1440]].map(([id,width,height])=>({id,width,height}));
const authority=createDestinationByteAuthority({execute,nativeProfiles,statementTimeoutMs:3000});
const signal=()=>({signal:new AbortController().signal});
let cases=0;const failures=[];
async function test(name,fn){try{await fn();cases++;console.log("NOTICE:  ok  "+name);}catch(e){failures.push(name);console.log("FAILED: "+name+": "+(e?.message??e));}}
const ADMIN="66000000-0000-4000-8000-000000000001";
async function world({climate=true,native=false}={}){
 const [tenant,store,stay,instance,version]=await ownerRow("SELECT tenant,store,stay,instance,version FROM alx_test.world("+(native?"1920,1080":"1600,900")+")");
 if(climate){
  await owner.raw("BEGIN; SELECT set_config('request.jwt.claims','{\"sub\":\""+ADMIN+"\"}',true); SELECT public.mp_set_rooftop_climate("+lit(tenant)+","+lit(store)+
   ",0,40.71,-74.0,'NY','US','America/New_York','northeast','NOAA 1991-2020 normals',1,'integration'); COMMIT;");
  await owner.raw("SELECT alx_test.republish("+[tenant,store,stay,instance].map(lit).join(",")+");");
 }
 return {tenant,store,stay,instance,version};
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

const eligible=(versionId,sha256)=>({kind:"eligible",reason:"approved",contract:DESTINATION_DELIVERY_CONTRACT,bytesAuthorized:false,requiresRuntimeAuthority:true,
 publicationAuthorized:false,generationAuthorized:false,paidDispatch:false,source:"factory",sha256,versionId});
async function inventoryWorld(channel="website-vdp"){
 const w=await world();
 const [version,rendition,objectSha]=await ownerRow("SELECT version,rendition,object_sha FROM alx_test.add_inventory("+[w.tenant,w.store,w.stay,w.instance,channel].map(lit).join(",")+")");
 const [grantId]=await ownerRow("SELECT public.mp_issue_destination_request_grant('ci-a',"+lit(channel)+","+[w.tenant,w.store,w.stay].map(lit).join(",")+",'landscape-3x2',"+lit(version)+",clock_timestamp()+interval '10 minutes')");
 const scope={destination:"inventory",channel,tenant:w.tenant,store:w.store,stay:w.stay,deviceProfile:"inventory-oem-classic-3x2",profile:"landscape-3x2",versionId:version,
  grant:{grantId,environment:"ci-a",accessRevision:"1"}};
 return {...w,inv:{version,rendition,objectSha,grantId},scope};
}

await test("Inventory bytes are authorized only from current primary reads, for the exact approved object",async()=>{
 const w=await inventoryWorld();
 const r=await authority.authorize(eligible(w.inv.version,w.inv.objectSha),w.scope,signal());
 assert.equal(r.kind,"authorized",r.reason);assert.equal(r.bytesAuthorized,true);assert.equal(r.sha256,w.inv.objectSha);assert.equal(r.renditionId,w.inv.rendition);
 assert.equal(r.width,1920);assert.equal(r.height,1280);assert.equal(r.publicationAuthorized,false);assert.equal(r.generationAuthorized,false);
 assert.equal("url" in r,false);assert.equal("storageKey" in r,false);assert.ok(Date.parse(r.expiresAt)>Date.now());
});
await test("every Inventory channel is served only by its own head and grant",async()=>{
 for(const ch of ["website-srp","inventory-feed","my-domain-inventory"]){
  const w=await inventoryWorld(ch);
  const r=await authority.authorize(eligible(w.inv.version,w.inv.objectSha),w.scope,signal());
  assert.equal(r.kind,"authorized",ch+": "+r.reason);
  const other=await authority.authorize(eligible(w.inv.version,w.inv.objectSha),{...w.scope,channel:"website-vdp"},signal());
  assert.equal(other.kind,"denied");
 }
});
await test("eligibility alone is never byte authority: no grant, no bytes",async()=>{
 const w=await inventoryWorld();
 const r=await authority.authorize(eligible(w.inv.version,w.inv.objectSha),{...w.scope,grant:undefined},signal());
 assert.equal(r.kind,"denied");assert.equal(r.reason,"grant-required");assert.equal(r.bytesAuthorized,false);
});
await test("a resolver digest that is not the served object is refused",async()=>{
 const w=await inventoryWorld();
 const r=await authority.authorize(eligible(w.inv.version,"a".repeat(64)),w.scope,signal());
 assert.equal(r.reason,"digest-mismatch");
});
await test("a revoked grant stops delivery on the next read",async()=>{
 const w=await inventoryWorld();
 assert.equal((await authority.authorize(eligible(w.inv.version,w.inv.objectSha),w.scope,signal())).kind,"authorized");
 await owner.raw("SELECT public.mp_revoke_media_request_grant("+lit(w.inv.grantId)+",1);");
 const r=await authority.authorize(eligible(w.inv.version,w.inv.objectSha),w.scope,signal());
 assert.equal(r.reason,"grant");
});
await test("an inactive entitlement stops Inventory delivery",async()=>{
 const w=await inventoryWorld();
 await owner.raw("UPDATE public.app_entitlements SET status='trial' WHERE tenant_id="+lit(w.tenant)+" AND app_slug='autolabels';");
 const r=await authority.authorize(eligible(w.inv.version,w.inv.objectSha),w.scope,signal());
 assert.equal(r.kind,"denied");assert.equal(r.reason,"billing");
});
await test("an Inventory grant is not MarketPASS authority, and the MarketPASS head is not Inventory",async()=>{
 const w=await inventoryWorld();
 const r=await authority.authorize(eligible(w.inv.version,w.inv.objectSha),{...w.scope,destination:"marketpass",channel:"marketpass"},signal());
 assert.equal(r.kind,"denied");
 const m=await authority.authorize(eligible(w.version,w.inv.objectSha),{...w.scope,versionId:w.version},signal());
 assert.equal(m.kind,"denied");
});
await test("MarketPASS refuses a legacy same-aspect non-native rendition",async()=>{
 const w=await world();
 const [grantId]=await ownerRow("SELECT public.mp_issue_media_request_grant('ci-a',"+[w.tenant,w.store,w.stay].map(lit).join(",")+",'wide-16x9',"+lit(w.version)+",clock_timestamp()+interval '10 minutes')");
 const [sha]=await ownerRow("SELECT r.object_sha FROM public.mp_media_renditions r WHERE r.stay_id="+lit(w.stay)+" AND r.channel='marketpass'");
 const scope={destination:"marketpass",channel:"marketpass",tenant:w.tenant,store:w.store,stay:w.stay,deviceProfile:"mp-ref02-desktop",profile:"wide-16x9",versionId:w.version,grant:{grantId,environment:"ci-a",accessRevision:"1"}};
 const result=await authority.authorize(eligible(w.version,sha),scope,signal());
 assert.equal(result.kind,"denied");assert.equal(result.reason,"native-dimensions");assert.equal(result.bytesAuthorized,false);
});
await test("MarketPASS runs through the same port with its own grant and native 16:9 profile",async()=>{
 const w=await world({native:true});
 const [grantId]=await ownerRow("SELECT public.mp_issue_media_request_grant('ci-a',"+[w.tenant,w.store,w.stay].map(lit).join(",")+",'wide-16x9',"+lit(w.version)+",clock_timestamp()+interval '10 minutes')");
 const [sha]=await ownerRow("SELECT r.object_sha FROM public.mp_media_renditions r WHERE r.stay_id="+lit(w.stay)+" AND r.channel='marketpass'");
 const scope={destination:"marketpass",channel:"marketpass",tenant:w.tenant,store:w.store,stay:w.stay,deviceProfile:"mp-ref02-desktop",profile:"wide-16x9",versionId:w.version,
  grant:{grantId,environment:"ci-a",accessRevision:"1"}};
 const r=await authority.authorize(eligible(w.version,sha),scope,signal());
 assert.equal(r.kind,"authorized",r.reason);assert.equal(r.width,1920);assert.equal(r.height,1080);
 const ultra=await authority.authorize(eligible(w.version,sha),{...scope,deviceProfile:"mp-ref02-ultrawide"},signal());
 assert.equal(ultra.reason,"profile-not-native");
});
await test("Customer Room is held without a single database read",async()=>{
 const w=await world();
 await owner.raw("SELECT alx_test.add_customer_room("+[w.tenant,w.store,w.stay,w.instance].map(lit).join(",")+");");
 const before=sqlCalls;
 const r=await authority.authorize(eligible(w.version,"a".repeat(64)),{destination:"customer-room",channel:"customer-room",tenant:w.tenant,store:w.store,stay:w.stay,
  deviceProfile:"cr-desktop",profile:"wide-16x9",versionId:w.version,grant:{grantId:w.version,environment:"ci-a",accessRevision:"1"}},signal());
 assert.equal(r.kind,"held");assert.equal(r.bytesAuthorized,false);assert.equal(sqlCalls,before);
});

for(const s of all)await s.close();
await owner.close();
if(failures.length){console.log("FAILED: "+failures.length+" destination byte authority cases");process.exit(1);}
console.log(cases+" destination byte authority integration cases passed (real PostgreSQL as service_role; fixture rows synthetic; no bytes served)");
