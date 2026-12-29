// Database-backed integration test for the manual artwork intake worker.
// Real: PostgreSQL (the 96 candidate functions, called by a psql session that
// holds only mp_manual_intake_worker), the real handler, PNG decoder, session
// verifier (ES256 with a synthetic key pair), runtime ports, reconciler, private
// storage adapter and HTTP on 127.0.0.1.
// Emulated: the Supabase Storage HTTP API (an in-memory create-only store that
// answers like the REST endpoints the adapter calls) and auth.sessions rows
// (written by the fixture owner, as GoTrue would on sign-in).
// All images are synthetic rasters generated here. Needs ALX_DB and libpq env.
import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {createServer} from "node:http";
import {createHash,generateKeyPairSync,sign,randomUUID} from "node:crypto";
import {deflateSync,crc32} from "node:zlib";
import {Readable} from "node:stream";
import {createManualArtworkIntakeHandler,MAX_MANUAL_PNG_BYTES} from "./manual-artwork-intake.mjs";
import {createPrivateStorageAdapter} from "./private-storage-adapter.mjs";
import {createSupabaseSessionVerifier,createManualIntakePorts,createManualIntakeReconciler} from "./manual-intake-runtime.mjs";

const DB=process.env.ALX_DB;
if(!DB||!/^alx_[A-Za-z0-9_]+$/.test(DB)||!process.env.PGHOST||spawnSync("psql",["-X","-At","-d",DB,"-c","select 1"],{encoding:"utf8"}).status!==0){
 console.error("SKIPPED: no scratch PostgreSQL available (set ALX_DB to a database named alx_*, plus PGHOST/PGPORT/PGUSER). This test cannot run without one.");
 process.exit(3);
}

class Psql{
 constructor(label,role,env={}){
  this.n=0;this.queue=Promise.resolve();this.out="";this.err="";this.waiters=[];
  this.child=spawn("psql",["-X","-q","-At","-v","ON_ERROR_STOP=0","-d",DB],{stdio:["pipe","pipe","pipe"],env:{...process.env,...env,PGAPPNAME:"alx_"+label}});
  this.child.stdout.on("data",d=>{this.out+=d;this.poke();});
  this.child.stderr.on("data",d=>{this.err+=d;this.poke();});
  this.ready=role?this.run("SET ROLE "+role):Promise.resolve();
 }
 poke(){for(const w of [...this.waiters])w();}
 run(sql){
  const job=this.queue.then(()=>new Promise((resolve,reject)=>{
   const id="@@"+(++this.n)+"@@";
   this.out="";this.err="";
   const done=()=>{
    if(this.out.includes(id+"\n")&&this.err.includes(id+"\n")){
     this.waiters=this.waiters.filter(w=>w!==done);clearTimeout(timer);
     const out=this.out.slice(0,this.out.indexOf(id)).trim(),err=this.err.slice(0,this.err.indexOf(id)).trim();
     err.includes("ERROR")?reject(Error(err.split("\n")[0])):resolve(out);
    }
   };
   const timer=setTimeout(()=>{this.waiters=this.waiters.filter(w=>w!==done);reject(Error("psql timeout"));},60000);
   this.waiters.push(done);
   this.child.stdin.write(sql.replace(/;?\s*$/,";")+"\n\\echo "+id+"\n\\warn "+id+"\n");
  }));
  this.queue=job.catch(()=>{});
  return job;
 }
 async close(){this.child.stdin.end();await new Promise(r=>this.child.on("close",r));}
}
const lit=v=>v===null||v===undefined?"NULL":"'"+String(v).replace(/'/g,"''")+"'";
// A parameterised driver stand-in: values are bound as quoted literals, the
// statement text is the runtime's fixed SQL, rows come back as objects.
const queryOver=(session,hook=null)=>async(text,values,o)=>{
 if(o?.signal?.aborted)throw Error("aborted");
 if(hook)await hook(text,values);
 let sql=text;
 for(let i=values.length;i>=1;i--)sql=sql.split("$"+i).join(lit(values[i-1]));
 const out=await session.run("SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb)::text FROM ("+sql+") q");
 return JSON.parse(out);
};

const owner=new Psql("mi_owner");await owner.ready;
const one=async sql=>(await owner.run(sql)).split("\n")[0];

// ---- Synthetic identity: a GoTrue-shaped ES256 access token per session. ----
const ORIGIN="https://staging-admin.example.test", ISS="https://fixture-staging.supabase.co/auth/v1";
const keys=generateKeyPairSync("ec",{namedCurve:"P-256"});
const verifier=createSupabaseSessionVerifier({issuer:ISS,keys:[{...keys.publicKey.export({format:"jwk"}),kid:"stg-1",alg:"ES256",use:"sig"}]});
function token(user,session,claims={}){
 const b=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
 const t=Math.floor(Date.now()/1000);
 const data=b({alg:"ES256",kid:"stg-1",typ:"JWT"})+"."+b({iss:ISS,aud:"authenticated",role:"authenticated",sub:user,session_id:session,aal:"aal2",iat:t-1,exp:t+600,...claims});
 return data+"."+sign("sha256",Buffer.from(data),{key:keys.privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url");
}

// ---- Emulated Supabase Storage: create-only private bucket. ----
const store={objects:new Map(),public:false,failPutAfterWrite:0,failPutBeforeWrite:0,puts:0,reads:0,bucketChecks:0};
async function storageTransport(url,init){
 const path=new URL(url).pathname;
 if(path==="/storage/v1/bucket/marketpass-private-media"){store.bucketChecks++;
  return new Response(JSON.stringify({id:"marketpass-private-media",name:"marketpass-private-media",public:store.public,file_size_limit:2097152}),{status:200,headers:{"content-type":"application/json"}});}
 const put="/storage/v1/object/marketpass-private-media/", get="/storage/v1/object/authenticated/marketpass-private-media/";
 if(init.method==="POST"&&path.startsWith(put)){
  store.puts++;
  assert.equal(init.headers["x-upsert"],"false");
  if(store.failPutBeforeWrite>0){store.failPutBeforeWrite--;return new Response(null,{status:500});}
  const key=path.slice(put.length);
  if(store.objects.has(key))return new Response(null,{status:409});
  store.objects.set(key,Buffer.from(init.body));
  if(store.failPutAfterWrite>0){store.failPutAfterWrite--;return new Response(null,{status:504});}
  return new Response(null,{status:201});
 }
 if(init.method==="GET"&&path.startsWith(get)){
  store.reads++;
  const b=store.objects.get(path.slice(get.length));
  if(!b)return new Response(null,{status:400});
  return new Response(Buffer.from(b),{status:200,headers:{"content-type":"image/png","content-length":String(b.length)}});
 }
 return new Response(null,{status:404});
}
const makeStorage=async tenant=>createPrivateStorageAdapter({enabled:true,origin:"https://fixture-staging.supabase.co",tenant,apiKey:"fixture-only",accessToken:"fixture-only"},storageTransport);

// ---- Synthetic native 1920x1280 RGB PNG. ----
function chunk(type,payload){const n=Buffer.alloc(4),c=Buffer.alloc(4),body=Buffer.concat([Buffer.from(type,"ascii"),payload]);n.writeUInt32BE(payload.length);c.writeUInt32BE(crc32(body));return Buffer.concat([n,body,c]);}
function png(seed,{noiseRows=0}={}){
 const raster=Buffer.alloc((1920*3+1)*1280);
 let x=seed*2654435761>>>0;
 for(let y=0;y<1280;y++){
  const row=y*(1920*3+1);
  if(y<noiseRows)for(let i=1;i<=1920*3;i++){x^=x<<13;x>>>=0;x^=x>>>17;x^=x<<5;x>>>=0;raster[row+i]=x&255;}
  else raster.fill((seed*37+y)&255,row+1,row+1+1920*3);
 }
 const ih=Buffer.alloc(13);ih.writeUInt32BE(1920,0);ih.writeUInt32BE(1280,4);ih[8]=8;ih[9]=2;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",ih),chunk("IDAT",deflateSync(raster,{level:9})),chunk("IEND",Buffer.alloc(0))]);
}
const sha=b=>createHash("sha256").update(b).digest("hex");

// ---- World: one tenant, one administrator with a multi-factor session. ----
async function newTenant(){return one("SELECT tenant FROM alx_test.world()");}
async function admin({aal="aal2"}={}){
 const user=randomUUID(),session=randomUUID();
 await owner.run(`INSERT INTO public.mp_test_global_admins(id) VALUES(${lit(user)});
  INSERT INTO auth.sessions(id,user_id,aal) VALUES(${lit(session)},${lit(user)},${lit(aal)})`);
 return {user,session,token:token(user,session)};
}
const checker=randomUUID(), reviewer=randomUUID();
async function evidence(tenant,actor,digest,{lineage=true,parent=null,profile="inventory-oem-classic-3x2",rightsFor="1 day"}={}){
 return one(`INSERT INTO public.mp_manual_bg_evidence(tenant_id,uploader_id,reviewed_by,catalog_revision,slot_revision,rights_revision,expected_sha,oem,
  profile,geometry_id,collection_revision,rights_ref,facility_ref,lineage_ref,rights_until,lineage_verified_by,lineage_verified_at,parent_sha)
  VALUES(${lit(tenant)},${lit(actor)},${lit(reviewer)},3,2,1,${lit(digest)},'INFINITI',${lit(profile)},'geo-synthetic','synthetic-collection-1',
  'synthetic-licence-1','synthetic-facility','synthetic-lineage',clock_timestamp()+interval ${lit(rightsFor)},
  ${lineage?lit(checker):"NULL"},${lineage?"clock_timestamp()-interval '1 minute'":"NULL"},${lit(parent)}) RETURNING id`);
}

// The worker connects as its own login that is only a member of the worker
// role, exactly as a deployment would; it never uses the owner's connection.
const LOGIN={PGUSER:"alx_manual_intake_login",PGPASSWORD:"synthetic-"+randomUUID()};
await owner.run(`DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='alx_manual_intake_login') THEN
 CREATE ROLE alx_manual_intake_login LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; END IF; END $$;
 ALTER ROLE alx_manual_intake_login PASSWORD ${lit(LOGIN.PGPASSWORD)};
 GRANT mp_manual_intake_worker TO alx_manual_intake_login`);
const worker=new Psql("mi_worker","mp_manual_intake_worker",LOGIN);await worker.ready;
let hook=null;
const query=queryOver(worker,(t,v)=>hook?.(t,v));
const issue=async(ev,a,rev=1)=>{const [r]=await query("SELECT public.mp_manual_bg_issue($1::uuid,$2::bigint,$3::uuid,$4::uuid) AS r",[ev,String(rev),a.user,a.session]);return r.r;};

const ports=createManualIntakePorts({query,verifier,makeStorage});
const handler=createManualArtworkIntakeHandler({enabled:true,environment:"staging",origin:ORIGIN},ports);
const reconciler=createManualIntakeReconciler({query,makeStorage});
// The worker sits behind a same-origin reverse proxy: it sees the public origin.
const server=createServer(async(req,res)=>{
 try{
  const response=await handler(new Request(ORIGIN+req.url,{method:req.method,headers:req.headers,body:req.method==="POST"?Readable.toWeb(req):undefined,duplex:"half"}));
  const body=Buffer.from(await response.arrayBuffer());
  res.writeHead(response.status,Object.fromEntries(response.headers));res.end(body);
 }catch{res.writeHead(500);res.end();}
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const BASE="http://127.0.0.1:"+server.address().port;
async function upload(ticket,bytes,a,headers={}){
 const res=await fetch(BASE+"/api/marketpass/admin/manual-intake/"+ticket,{method:"POST",body:bytes,headers:{
  authorization:"Bearer "+(a.token??a),origin:ORIGIN,"sec-fetch-site":"same-origin","content-type":"image/png",...headers}});
 const text=await res.text();
 return {status:res.status,body:text?JSON.parse(text):null,headers:res.headers};
}
const rows=async(table,where)=>Number(await one(`SELECT count(*) FROM public.${table} WHERE ${where}`));

let cases=0;
async function check(name,fn){await fn();cases++;console.log("ok  "+name);}

try{
 const tenant=await newTenant(), A=await admin();

 await check("worker identity holds no table privilege and cannot approve, read evidence or write the catalog directly",async()=>{
  for(const sql of ["SELECT count(*) FROM public.mp_manual_bg_evidence","SELECT count(*) FROM public.mp_manual_bg_ticket",
   "INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at) VALUES(gen_random_uuid(),repeat('a',64),'k','image/png',1,1,1,now())",
   "SELECT public.mp_admin_artwork_approve(gen_random_uuid(),'background',gen_random_uuid(),0,repeat('a',64),'p',now(),'e','r')",
   "SET ROLE postgres"])
   await assert.rejects(worker.run(sql),/permission denied/,sql);
  assert.equal(await worker.run("SELECT current_user||'/'||session_user"),"mp_manual_intake_worker/alx_manual_intake_login");
  assert.equal(await one("SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname='alx_manual_intake_login'"),"f");
 });

 const img=png(1), digest=sha(img);
 const ev=await evidence(tenant,A.user,digest);
 const ticket=await issue(ev,A);
 let first;
 await check("exact SHA-256 bytes from a verified administrator session create one private, pending, unapproved candidate",async()=>{
  assert.match(ticket,/^[0-9a-f-]{36}$/);
  first=await upload(ticket,img,A);
  assert.equal(first.status,201);assert.match(first.headers.get("cache-control"),/no-store/);
  assert.deepEqual(Object.keys(first.body).sort(),["candidateId","height","profile","receiptVersion","replayed","sha256","state","ticketId","width"]);
  assert.equal(first.body.sha256,digest);assert.equal(first.body.state,"pending-review");assert.equal(first.body.replayed,false);
  const key=tenant+"/"+digest+".png";
  assert.ok(store.objects.get(key).equals(img));
  assert.equal(await rows("mp_media_objects",`tenant_id=${lit(tenant)} AND sha256=${lit(digest)} AND storage_key=${lit(key)} AND byte_count=${img.length}`),1);
  assert.equal(await rows("mp_background_masters",`id=${lit(first.body.candidateId)} AND object_sha=${lit(digest)} AND family='retail-inventory-v1'`),1);
  assert.equal(await rows("mp_manual_bg_admission",`ticket_id=${lit(ticket)} AND session_id=${lit(A.session)} AND lineage_verified_by=${lit(checker)}`),1);
  assert.equal(await one(`SELECT state FROM public.mp_artwork_approval_state(${lit(tenant)},'background',${lit(first.body.candidateId)},${lit(digest)})`),"unreviewed");
  assert.equal(await rows("mp_media_review_decisions",`background_id=${lit(first.body.candidateId)}`),0);
  assert.equal(await rows("mp_media_renditions",`background_id=${lit(first.body.candidateId)}`),0);
 });

 await check("an identical retry replays the same receipt without a second object, candidate or audit row",async()=>{
  const again=await upload(ticket,img,A);
  assert.equal(again.status,200);assert.deepEqual(again.body,{...first.body,replayed:true});
  assert.equal(await rows("mp_background_masters",`tenant_id=${lit(tenant)} AND object_sha=${lit(digest)}`),1);
  assert.equal(await rows("mp_manual_bg_admission",`ticket_id=${lit(ticket)}`),1);
  assert.equal(await rows("mp_manual_bg_storage_intent",`ticket_id=${lit(ticket)}`),1);
 });

 await check("different bytes on a valid ticket fail the SHA-256 pin before any intent, write or row",async()=>{
  const B=await admin(), good=png(2), ev2=await evidence(tenant,B.user,sha(good)), t2=await issue(ev2,B);
  const puts=store.puts, other=png(3);
  assert.equal((await upload(t2,other,B)).status,422);
  const flipped=Buffer.from(good);flipped[flipped.length-20]^=1;
  assert.equal((await upload(t2,flipped,B)).status,422);
  assert.equal(store.puts,puts);assert.equal(await rows("mp_manual_bg_storage_intent",`ticket_id=${lit(t2)}`),0);
 });

 await check("forged, expired, single-factor, signed-out and other-user tokens are all refused before reading the body",async()=>{
  const B=await admin(), good=png(4), t4=await issue(await evidence(tenant,B.user,sha(good)),B);
  const puts=store.puts;
  const forged=token(B.user,B.session).split(".");forged[2]=Buffer.alloc(64,1).toString("base64url");
  const C=await admin();
  for(const bad of [forged.join("."),token(B.user,B.session,{exp:Math.floor(Date.now()/1000)-5}),token(B.user,B.session,{aal:"aal1"}),
   token(B.user,randomUUID()),C.token,token(C.user,B.session)])
   assert.equal((await upload(t4,good,bad)).status,404);
  const D=await admin({aal:"aal1"});
  assert.equal(await issue(await evidence(tenant,D.user,sha(png(40))),{user:D.user,session:D.session}),null);
  await owner.run(`DELETE FROM auth.sessions WHERE id=${lit(B.session)}`);
  assert.equal((await upload(t4,good,B)).status,404);
  await owner.run(`DELETE FROM public.mp_test_global_admins WHERE id=${lit(C.user)}`);
  assert.equal(await issue(await evidence(tenant,C.user,sha(png(41))),C),null);
  assert.equal(store.puts,puts);assert.equal(await rows("mp_manual_bg_storage_intent",`ticket_id=${lit(t4)}`),0);
 });

 await check("expired and revoked tickets are refused with no write",async()=>{
  const B=await admin(), good=png(5), ev5=await evidence(tenant,B.user,sha(good));
  const expired=await one(`INSERT INTO public.mp_manual_bg_ticket(evidence_id,evidence_revision,tenant_id,actor_id,session_id,issued_at,expires_at)
   VALUES(${lit(ev5)},1,${lit(tenant)},${lit(B.user)},${lit(B.session)},clock_timestamp()-interval '20 minutes',clock_timestamp()-interval '5 minutes') RETURNING id`);
  const revoked=await issue(ev5,B);
  const [r]=await query("SELECT public.mp_manual_bg_revoke($1::uuid,$2::uuid,$3::uuid,$4::text) AS r",[revoked,B.user,B.session,"synthetic revocation"]);
  assert.equal(r.r,true);
  const puts=store.puts;
  assert.equal((await upload(expired,good,B)).status,404);
  assert.equal((await upload(revoked,good,B)).status,404);
  assert.equal(store.puts,puts);
 });

 await check("tenant isolation: bytes registered to one tenant cannot be re-registered for another, and storage keys stay under the ticket's tenant",async()=>{
  const other=await newTenant();
  const ev6=await evidence(other,A.user,digest);
  assert.equal(await issue(ev6,A),null);
  for(const k of store.objects.keys())assert.ok(/^[0-9a-f-]{36}\/[0-9a-f]{64}\.png$/.test(k));
  assert.equal(await rows("mp_media_objects",`sha256=${lit(digest)}`),1);
 });

 await check("historical artwork and unverified or historical lineage are refused at issuance",async()=>{
  const legacy=await one("SELECT min(sha256) FROM public.mp_historical_artwork_digests");
  assert.equal(await issue(await evidence(tenant,A.user,legacy),A),null);
  assert.equal(await issue(await evidence(tenant,A.user,sha(png(7)),{lineage:false}),A),null);
  assert.equal(await issue(await evidence(tenant,A.user,sha(png(8)),{parent:legacy}),A),null);
  assert.equal(await issue(await evidence(tenant,A.user,sha(png(9)),{parent:digest}),A),null);
 });

 await check("an evidence revision during the upload stops it before the private write",async()=>{
  const B=await admin(), good=png(10), ev10=await evidence(tenant,B.user,sha(good)), t10=await issue(ev10,B);
  let reads=0;
  hook=async t=>{if(t.includes("mp_manual_bg_current")&&++reads===2)await owner.run(`UPDATE public.mp_manual_bg_evidence SET revision=2,rights_revision=2 WHERE id=${lit(ev10)}`);};
  const puts=store.puts;
  const r=await upload(t10,good,B);hook=null;
  assert.equal(r.status,409);assert.equal(store.puts,puts);
  assert.equal(await rows("mp_manual_bg_storage_intent",`ticket_id=${lit(t10)}`),0);
 });

 await check("rights withdrawn after the private write: no catalog row, the retained object is reported, never deleted",async()=>{
  const B=await admin(), good=png(11), ev11=await evidence(tenant,B.user,sha(good)), t11=await issue(ev11,B);
  hook=async t=>{if(t.includes("mp_manual_bg_admit"))await owner.run(`UPDATE public.mp_manual_bg_evidence SET revision=2,withdrawn=true WHERE id=${lit(ev11)}`);};
  const r=await upload(t11,good,B);hook=null;
  assert.equal(r.status,409);
  assert.equal(await rows("mp_media_objects",`sha256=${lit(sha(good))}`),0);
  const report=(await reconciler.report()).find(x=>x.ticketId===t11);
  assert.equal(report.object,"verified-unserved");assert.equal(report.action,"retain");assert.equal(report.ticketLive,true);
  assert.ok(store.objects.has(tenant+"/"+sha(good)+".png"));
 });

 await check("a lost database receipt after the private write is unconfirmed; reconciliation reports it; the same-ticket retry registers once",async()=>{
  const B=await admin(), good=png(12), t12=await issue(await evidence(tenant,B.user,sha(good)),B);
  hook=async t=>{if(t.includes("mp_manual_bg_admit")){hook=null;throw Error("connection reset");}};
  assert.equal((await upload(t12,good,B)).status,503);
  let report=(await reconciler.report()).find(x=>x.ticketId===t12);
  assert.equal(report.object,"verified-unserved");
  assert.equal(await rows("mp_media_objects",`sha256=${lit(sha(good))}`),0);
  const retry=await upload(t12,good,B);
  assert.equal(retry.status,201);assert.equal(retry.body.replayed,false);
  report=(await reconciler.report()).find(x=>x.ticketId===t12);
  assert.equal(report,undefined);
  assert.equal(await rows("mp_manual_bg_admission",`ticket_id=${lit(t12)}`),1);
 });

 await check("a storage write whose response is lost or that failed is never claimed; retry verifies the exact private bytes",async()=>{
  const B=await admin(), good=png(13), t13=await issue(await evidence(tenant,B.user,sha(good)),B);
  store.failPutBeforeWrite=1;
  assert.equal((await upload(t13,good,B)).status,503);
  assert.equal((await reconciler.report()).find(x=>x.ticketId===t13).object,"unconfirmed");
  store.failPutAfterWrite=1;
  assert.equal((await upload(t13,good,B)).status,503);
  assert.equal((await reconciler.report()).find(x=>x.ticketId===t13).object,"verified-unserved");
  assert.equal((await upload(t13,good,B)).status,201);
  assert.equal(await rows("mp_manual_bg_admission",`ticket_id=${lit(t13)}`),1);
 });

 await check("a pre-existing different object at the key fails readback and registers nothing",async()=>{
  const B=await admin(), good=png(14), t14=await issue(await evidence(tenant,B.user,sha(good)),B);
  store.objects.set(tenant+"/"+sha(good)+".png",png(15));
  assert.equal((await upload(t14,good,B)).status,503);
  assert.equal(await rows("mp_media_objects",`sha256=${lit(sha(good))}`),0);
  assert.equal((await reconciler.report()).find(x=>x.ticketId===t14).object,"mismatch");
 });

 await check("a bucket that reports public stops the upload before any write",async()=>{
  const B=await admin(), good=png(16), t16=await issue(await evidence(tenant,B.user,sha(good)),B);
  store.public=true;const puts=store.puts;
  assert.equal((await upload(t16,good,B)).status,503);store.public=false;
  assert.equal(store.puts,puts);
 });

 await check("two concurrent identical uploads through two worker sessions produce one candidate and one replay",async()=>{
  const B=await admin(), good=png(17), t17=await issue(await evidence(tenant,B.user,sha(good)),B);
  const w2=new Psql("mi_worker2","mp_manual_intake_worker",LOGIN);await w2.ready;
  const h2=createManualArtworkIntakeHandler({enabled:true,environment:"staging",origin:ORIGIN},createManualIntakePorts({query:queryOver(w2),verifier,makeStorage}));
  const mk=()=>new Request(ORIGIN+"/api/marketpass/admin/manual-intake/"+t17,{method:"POST",body:good,headers:{authorization:"Bearer "+B.token,origin:ORIGIN,"sec-fetch-site":"same-origin","content-type":"image/png"}});
  const [x,y]=await Promise.all([handler(mk()),h2(mk())]);
  assert.deepEqual([x.status,y.status].sort(),[200,201]);
  const [bx,by]=[await x.json(),await y.json()];
  assert.equal(bx.candidateId,by.candidateId);
  assert.equal(await rows("mp_background_masters",`object_sha=${lit(sha(good))}`),1);
  await w2.close();
 });

 await check("the largest accepted input (just under 2 MiB) is accepted within bounded time; one byte over is refused unread",async()=>{
  let lo=0,hi=1280,best=null;
  while(lo<=hi){const mid=(lo+hi)>>1,p=png(18,{noiseRows:mid});if(p.length<=MAX_MANUAL_PNG_BYTES){best=p;lo=mid+1;}else hi=mid-1;}
  assert.ok(best.length>MAX_MANUAL_PNG_BYTES-12000,"fixture is near the limit: "+best.length);
  const B=await admin(), t18=await issue(await evidence(tenant,B.user,sha(best)),B);
  const before=process.memoryUsage().rss, start=performance.now();
  const r=await upload(t18,best,B);
  const ms=performance.now()-start, rss=process.memoryUsage().rss-before;
  assert.equal(r.status,201);assert.ok(ms<10000,"took "+ms+" ms");
  console.log(`    largest accepted ${best.length} bytes in ${ms.toFixed(0)} ms, rss delta ${(rss/1048576).toFixed(1)} MiB`);
  const over=Buffer.concat([best,Buffer.alloc(MAX_MANUAL_PNG_BYTES+1-best.length)]);
  const t19=await issue(await evidence(tenant,B.user,sha(over)),B), puts=store.puts;
  assert.equal((await upload(t19,over,B)).status,422);assert.equal(store.puts,puts);
 });

 await check("nothing in this lane approved, composed, bound or delivered anything",async()=>{
  assert.equal(await rows("mp_media_review_decisions",`background_id IN (SELECT candidate_id FROM public.mp_manual_bg_admission)`),0);
  assert.equal(await rows("mp_media_renditions",`background_id IN (SELECT candidate_id FROM public.mp_manual_bg_admission)`),0);
 });
 console.log(`${cases} manual artwork intake integration cases passed (real PostgreSQL as mp_manual_intake_worker, real handler, verifier and adapter; storage HTTP emulated; synthetic images)`);
}finally{
 hook=null;
 await new Promise(r=>server.close(r));server.closeAllConnections?.();
 await worker.close();await owner.close();
}
