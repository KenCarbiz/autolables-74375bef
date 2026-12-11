// Database-backed integration test for the artwork reference exchange producer.
// Real: PostgreSQL (psql child processes as the service_role stand-in, one
// persistent session per producer/consumer instance), the migration functions, the
// real producer and consumer factories, the real runtime ports and HTTP handler,
// and real HTTP on 127.0.0.1.
// Emulated: the AutoFilm consumer's own context reads (the real ones read
// AutoFilm's tables; here they call the same SQL functions as a separate
// session), and the climate revision source (the schema has none; the production
// function returns NULL and a test-only stand-in is installed after the
// fail-closed case has been shown).
// Needs ALX_DB (a scratch database name starting alx_) and the libpq environment.
import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {createServer} from "node:http";
import {randomBytes,createHmac,randomUUID} from "node:crypto";
import {Readable} from "node:stream";
import {createArtworkReferenceProducer,createArtworkReferenceConsumer,ARTWORK_TRANSPORT} from "./artwork-reference-exchange.mjs";
import {parseArtworkExchangeKeys,createArtworkExchangePorts,createArtworkExchangeHandler} from "./artwork-exchange-runtime.mjs";

const AF_TRANSPORT=process.env.ALX_AF_TRANSPORT?await import(process.env.ALX_AF_TRANSPORT):null;
const DB=process.env.ALX_DB;
if(!DB||!/^alx_[A-Za-z0-9_]+$/.test(DB)||!process.env.PGHOST||spawnSync("psql",["-X","-At","-d",DB,"-c","select 1"],{encoding:"utf8"}).status!==0){
 console.error("SKIPPED: no scratch PostgreSQL available (set ALX_DB to a database named alx_*, plus PGHOST/PGPORT/PGUSER). This test cannot run without one.");
 process.exit(3);
}
const VIN="1HGCM82633A004352",PROFILE="wide-16x9";

class Psql{
 constructor(label,role){
  this.label=label;this.n=0;this.queue=Promise.resolve();this.out="";this.err="";this.waiters=[];
  this.child=spawn("psql",["-X","-q","-At","-v","ON_ERROR_STOP=0","-d",DB],{stdio:["pipe","pipe","pipe"],env:{...process.env,PGAPPNAME:"alx_"+label}});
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
const lit=v=>v===null||v===undefined?"NULL":typeof v==="number"?String(v):typeof v==="boolean"?String(v):"'"+String(v).replace(/'/g,"''")+"'";
// rpc over a psql session: set-returning functions come back as an array of rows.
// When the port's signal aborts, the statement is cancelled on the server
// (pg_cancel_backend from another session), as a production driver cancels its
// request. Only the abort stops the statement; the deadline race alone does not.
let owner;
const cancellable=(session,pid)=>(sql,o)=>{
 const job=session.run(sql);
 const signal=o?.signal;
 if(pid&&signal){
  const cancel=()=>{owner.run("SELECT pg_cancel_backend("+Number(pid)+")").catch(()=>{});};
  if(signal.aborted)cancel();else signal.addEventListener("abort",cancel,{once:true});
  job.then(()=>signal.removeEventListener("abort",cancel),()=>signal.removeEventListener("abort",cancel));
 }
 return job;
};
const rpcOver=(session,pid=null)=>{
 const run=cancellable(session,pid);
 return async(name,args,o)=>{
  const call="public."+name+"("+Object.values(args).map(lit).join(",")+")";
  if(name==="mp_claim_artwork_exchange_nonce")return (await run("SELECT "+call,o))==="t";
  const out=await run("SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb)::text FROM (SELECT * FROM "+call+") t",o);
  return JSON.parse(out);
 };
};

owner=new Psql("owner");
await owner.ready;
const ownerRows=async sql=>(await owner.run(sql)).split("\n").filter(Boolean).map(l=>l.split("|"));
let seq=0;
async function world(){
 const [r]=await ownerRows("SELECT tenant,store,stay,instance,version,rendition,grant_id,mapping FROM alx_test.world()");
 const [tenant,store,stay,instance,version,rendition,grantId,mapping]=r;
 return {tenant,store,stay,instance,version,rendition,grantId,mapping,n:++seq};
}
const nonceRows=async n=>Number(await owner.run("SELECT count(*) FROM public.mp_artwork_exchange_nonces WHERE nonce="+lit(n)));
const revoke=async w=>{const rev=await owner.run("SELECT revision FROM public.mp_artwork_placement_grants WHERE id="+lit(w.grantId));
 await owner.run("SELECT public.mp_set_artwork_placement_grant_status("+lit(w.grantId)+","+rev+",'revoked','integration test')");};

// Keys never leave this process; nothing prints them.
const k1={id:"k1",requestKey:randomBytes(32),responseKey:randomBytes(32)};
const k2={id:"k2",requestKey:randomBytes(32),responseKey:randomBytes(32)};
const keyText=(...ks)=>JSON.stringify(ks.map(k=>({id:k.id,requestKey:k.requestKey.toString("hex"),responseKey:k.responseKey.toString("hex")})));
const configOf=(...ks)=>parseArtworkExchangeKeys(keyText(...ks));
const secrets=[k1,k2].flatMap(k=>[k.requestKey.toString("hex"),k.responseKey.toString("hex")]);

// A producer instance: own database session, own ports, own HTTP socket.
async function startProducer({label,keys=[k1,k2],deadlineMs=2000,wrap=null,enabled=true}){
 const session=new Psql("prod_"+label,"service_role");
 await session.ready;
 const pid=Number(await session.run("SELECT pg_backend_pid()"));
 const state={calls:{},authorityReads:0};
 const base=rpcOver(session,pid);
 const slow=cancellable(session,pid);
 const rpc=async(name,args,o)=>{state.calls[name]=(state.calls[name]??0)+1;if(wrap)await wrap(name,state,args,o,slow);const out=await base(name,args,o);if(process.env.ALX_TRACE)console.log("TRACE "+label+" "+name+" "+JSON.stringify(out).slice(0,300));return out;};
 const ports=createArtworkExchangePorts({rpc,now:Date.now,deadlineMs});
 const produce=createArtworkReferenceProducer(configOf(...keys),ports);
 const handler=createArtworkExchangeHandler({enabled,produce});
 const server=createServer(async(req,res)=>{
  try{
   const init={method:req.method,headers:req.headers};
   if(req.method!=="GET"&&req.method!=="HEAD"){init.body=Readable.toWeb(req);init.duplex="half";}
   const response=await handler(new Request("http://127.0.0.1:"+server.address().port+req.url,init));
   const body=Buffer.from(await response.arrayBuffer());
   res.writeHead(response.status,Object.fromEntries(response.headers));res.end(body);
   req.resume();
  }catch{res.writeHead(500);res.end();}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 return {session,pid,state,ports,server,url:"http://127.0.0.1:"+server.address().port+"/artwork-exchange/v1",
  async stop(){await new Promise(r=>server.close(r));server.closeAllConnections?.();await session.close();}};
}

const post=(url,body,headers={"content-type":"application/json"})=>fetch(url,{method:"POST",headers,body,redirect:"manual"});
const TRANSPORT=new Set(["date","connection","keep-alive","transfer-encoding","content-length"]);
const shape=async res=>JSON.stringify([res.status,[...res.headers].filter(([k])=>!TRANSPORT.has(k)).sort(),await res.text()]);

// The consumer side. Emulated context reads go through its own session.
async function startConsumer({label,producerUrl,key=k2,keys=[k2],context=null,record=null}){
 const session=new Psql("cons_"+label,"service_role");
 await session.ready;
 const ports=createArtworkExchangePorts({rpc:rpcOver(session),now:Date.now});
 const readContext=context??(async t=>{
  const claims={...t,expiresMs:Date.now()+15000};
  const authority=await ports.readAuthority(claims),ref=await ports.readReference(claims);
  return ref?{authority,expected:ref.expected}:null;
 });
 // With ALX_AF_TRANSPORT set to AutoFilm's artwork_exchange_runtime.mjs, the
 // consumer uses AutoFilm's real transport instead of the local stand-in.
 const exchange=AF_TRANSPORT?(()=>{
  const u=new URL(producerUrl);let last=null;
  const send=AF_TRANSPORT.createArtworkExchangeTransport({origin:u.origin,allowLoopbackHttp:true,fetch:async(...a)=>{const res=await fetch(...a);last=res.status;return res;}});
  if(u.pathname!=="/artwork-exchange/v1")throw Error("AutoFilm transport path differs from the producer path");
  return async request=>{last=null;const reply=await send(request);record?.push({request,status:last});if(!reply)throw Error("refused");return reply;};
 })():async request=>{
  const body=JSON.stringify(request);
  const res=await post(producerUrl,body);
  record?.push({request,status:res.status});
  if(res.status!==200)throw Error("refused");
  return res.json();
 };
 const consumer=createArtworkReferenceConsumer({enabled:true,keys:keys.map(k=>({id:k.id,requestKey:Uint8Array.from(k.requestKey),responseKey:Uint8Array.from(k.responseKey)})),activeKeyId:key.id},{now:Date.now,readContext,exchange});
 return {session,ports,readContext,consumer,async stop(){await session.close();}};
}
async function targetFor(c,w,channel="marketpass",grantId=w.grantId){
 const a=await c.ports.readAuthority({scope:{tenantId:w.tenant,storeId:w.store,instanceId:w.instance,vin:VIN},channel,profile:PROFILE,grantId,expiresMs:Date.now()+15000});
 return {scope:{tenantId:w.tenant,storeId:w.store,instanceId:w.instance,vin:VIN},channel,profile:PROFILE,grantId,grantRevision:a.grantRevision,mappingRevision:a.mappingRevision};
}
// Hand-signed request for cases a well-behaved consumer will not send.
const macInput=(direction,id,body)=>JSON.stringify([ARTWORK_TRANSPORT,direction,id,body]);
const hmac=(key,direction,id,body)=>createHmac("sha256",key).update(macInput(direction,id,body)).digest("hex");
const claimKeys=["protocol","issuer","audience","method","scope","channel","profile","grantId","grantRevision","mappingRevision","nonce","issuedMs","expiresMs"];
function signedClaims(target,{key=k2,mutate=null}={}){
 const n=Date.now();
 const c={protocol:ARTWORK_TRANSPORT,issuer:"autofilm-server",audience:"autolabels-server",method:"POST",...structuredClone(target),nonce:randomUUID(),issuedMs:n,expiresMs:n+14000};
 mutate?.(c);
 const body=JSON.stringify(Object.fromEntries(claimKeys.map(k=>[k,k==="scope"?{tenantId:c.scope.tenantId,storeId:c.scope.storeId,instanceId:c.scope.instanceId,vin:c.scope.vin}:c[k]])));
 return {envelope:{keyId:key.id,body,signature:hmac(key.requestKey,"request",key.id,body)},claims:c};
}

let cases=0;
const ok=(name)=>{cases++;console.log("NOTICE:  ok  "+name);};
const failures=[];
async function test(name,fn){if(process.env.ALX_ONLY&&!name.includes(process.env.ALX_ONLY))return;const slot=()=>Math.floor((Date.now()+30000)/20000);let s0=slot();
 // The authority expiry is quantised to 20 s; an exchange that straddles the boundary is refused by design.
 // Such a case is rerun once, and only when the boundary was actually crossed.
 try{await fn();ok(name);}catch(e){if(slot()!==s0){console.log("RERUN across the 20 s authority boundary: "+name);try{await fn();ok(name);return;}catch(e2){e=e2;}}failures.push(name);console.log("FAILED: "+name+" -- "+(e&&e.message||e));}}

// ---------------------------------------------------------------- fail closed
const A=await startProducer({label:"a"});
const C=await startConsumer({label:"a",producerUrl:A.url});
const w0=await world();
await test("FAIL CLOSED: with no primary climate source a fully authorized head cannot be exchanged",async()=>{
 const t=await targetFor(C,w0);
 assert.equal(await C.consumer(t),null,"the consumer's own context read has no reference, so it sends nothing");
 const s=signedClaims(t);
 const res=await post(A.url,JSON.stringify(s.envelope));
 assert.equal(res.status,404,"a correctly signed request for the same head is refused by the producer");
 assert.equal(await res.text(),"");
 assert.equal(A.state.calls.mp_artwork_exchange_reference,1,"the producer did try to read the reference and got no row");
 assert.equal(await nonceRows(s.claims.nonce),1,"the nonce was consumed before the reference read");
});
await owner.run("SELECT alx_test.emulate_climate()");
console.log("NOTICE:  the climate source is now the test-only stand-in; everything below is the emulated-source path");

// --------------------------------------------------------------- happy path
const w1=await world();
const captured=[];
let C1=await startConsumer({label:"happy",producerUrl:A.url,record:captured});
let t1,result1;
await test("happy path: the real consumer obtains a validated reference over real HTTP",async()=>{
 captured.length=0; // a boundary rerun must not count the refused first attempt
 t1=await targetFor(C1,w1);
 result1=await C1.consumer(t1);
 assert.ok(result1&&result1.ok===true);
 assert.equal(result1.publicationAuthorized,false);assert.equal(result1.paidDispatch,false);assert.equal(result1.requiresFreshGatewayAuthorization,true);
 assert.equal(result1.reference.scope.tenantId,w1.tenant);assert.equal(result1.reference.rendition.versionId,w1.version);
 assert.equal(result1.reference.identity.artworkId,w1.rendition);assert.equal(result1.reference.placement.channel,"marketpass");
 assert.equal(result1.reference.identity.sourceKind,"factory");assert.equal(result1.reference.condition,"new");
 assert.equal(captured.length,1);assert.equal(captured[0].status,200);
});
await test("no key, bucket, URL or secret reaches the consumer or is in the validated reference",async()=>{
 const text=JSON.stringify(result1);
 assert.doesNotMatch(text,/https?:|bucket|storage|secret/i);
 for(const s of secrets)assert.ok(!text.includes(s));
 assert.ok(!text.includes(w1.tenant+"/"),"no tenant/sha storage path");
});
await test("a captured request replayed is refused and the nonce table holds one row for it",async()=>{
 const nonce=JSON.parse(captured[0].request.body).nonce;
 assert.equal(await nonceRows(nonce),1);
 const res=await post(A.url,JSON.stringify(captured[0].request));
 assert.equal(res.status,404);assert.equal(await res.text(),"");
 assert.equal(await nonceRows(nonce),1);
 const res2=await post(A.url,JSON.stringify(captured[0].request));assert.equal(res2.status,404);
 assert.equal(await nonceRows(nonce),1);
});
await test("the successful response body and every refusal carry no URL, bucket or key",async()=>{
 const s=signedClaims(t1);
 const okRes=await post(A.url,JSON.stringify(s.envelope));
 const text=await okRes.text();
 assert.equal(okRes.status,200,"a hand-signed request with the same claims is accepted (control for the signing helper)");
 assert.doesNotMatch(text,/https?:|bucket|storage|secret/i);
 for(const x of secrets)assert.ok(!text.includes(x));
 assert.ok(!text.includes(w1.tenant+"/"),"no tenant/sha storage path");
 const replay=await post(A.url,JSON.stringify(s.envelope));assert.equal(await replay.text(),"");
});

// ----------------------------------------------- two producers share the store
await test("two independent producers (own ports, own database sessions) share the nonce store: accepted by A, refused by B",async()=>{
 const B=await startProducer({label:"b"});
 try{
  assert.notEqual(A.pid,B.pid,"separate backend processes");
  assert.notEqual(A.ports,B.ports);
  const s=signedClaims(t1);
  const a=await post(A.url,JSON.stringify(s.envelope));assert.equal(a.status,200);
  const b=await post(B.url,JSON.stringify(s.envelope));assert.equal(b.status,404);assert.equal(await b.text(),"");
  assert.equal(await nonceRows(s.claims.nonce),1);
  const s2=signedClaims(t1);
  const b2=await post(B.url,JSON.stringify(s2.envelope));assert.equal(b2.status,200,"B accepts a fresh nonce");
  const a2=await post(A.url,JSON.stringify(s2.envelope));assert.equal(a2.status,404,"and A then refuses it");
 }finally{await B.stop();}
});

// ----------------------------------------------------------- revocation races
await test("a grant revoked between the producer's two authority reads is refused",async()=>{
 const w=await world();
 const P=await startProducer({label:"race",wrap:async(name,state)=>{
  if(name==="mp_artwork_exchange_authority"&&++state.authorityReads===2)await revoke(w);
 }});
 const Cx=await startConsumer({label:"race",producerUrl:P.url});
 try{
  const t=await targetFor(Cx,w);
  const s=signedClaims(t);
  const res=await post(P.url,JSON.stringify(s.envelope));
  assert.equal(res.status,404);assert.equal(await res.text(),"");
  assert.equal(P.state.authorityReads,2,"the race hook fired on the second read");
  assert.equal(await nonceRows(s.claims.nonce),1,"the nonce was consumed before the refusal");
 }finally{await P.stop();await Cx.stop();}
});
await test("a grant revoked after a successful exchange refuses the next exchange (consumer locally, and the producer for a stale consumer)",async()=>{
 const w=await world();
 const P=await startProducer({label:"rev"});
 const rec=[];
 const Cx=await startConsumer({label:"rev",producerUrl:P.url,record:rec});
 try{
  const t=await targetFor(Cx,w);
  const stale=await Cx.readContext(t);
  assert.ok(await Cx.consumer(t),"first exchange succeeds");
  await revoke(w);
  assert.equal(await Cx.consumer(t),null,"a current consumer refuses locally");
  assert.equal(rec.length,1,"and sends nothing");
  const Cs=await startConsumer({label:"revstale",producerUrl:P.url,record:rec,context:async()=>structuredClone(stale)});
  try{assert.equal(await Cs.consumer(t),null,"a consumer holding the pre-revocation view is refused by the producer");}finally{await Cs.stop();}
  assert.equal(rec.length,2);assert.equal(rec[1].status,404);
 }finally{await P.stop();await Cx.stop();}
});

// ---------------------------------------------------------------- key rotation
await test("key rotation: producer [k1,k2] serves a k2 consumer and a k1 consumer; after k1 is removed a k1 request is refused",async()=>{
 const w=await world();
 const P=await startProducer({label:"rot",keys:[k1,k2]});
 const Ck2=await startConsumer({label:"rot2",producerUrl:P.url,key:k2,keys:[k2]});
 const Ck1=await startConsumer({label:"rot1",producerUrl:P.url,key:k1,keys:[k1]});
 try{
  const t=await targetFor(Ck2,w);
  assert.ok(await Ck2.consumer(t),"active k2 works");
  assert.ok(await Ck1.consumer(t),"k1 still works while both are configured");
 }finally{await P.stop();}
 const Q=await startProducer({label:"rot-after",keys:[k2]});
 const Ck1b=await startConsumer({label:"rot1b",producerUrl:Q.url,key:k1,keys:[k1]});
 try{
  const t=await targetFor(Ck1b,w);
  assert.equal(await Ck1b.consumer(t),null,"k1 refused after removal");
  assert.equal(Q.state.calls.mp_claim_artwork_exchange_nonce??0,0,"refused before any nonce was consumed");
  const Ck2b=await startConsumer({label:"rot2b",producerUrl:Q.url,key:k2,keys:[k2]});
  try{assert.ok(await Ck2b.consumer(t),"k2 works");}finally{await Ck2b.stop();}
 }finally{await Q.stop();await Ck1.stop();await Ck2.stop();await Ck1b.stop();}
});
await test("a response signed with the request key is refused by the consumer",async()=>{
 const w=await world();
 const P=await startProducer({label:"resp"});
 const Cx=await startConsumer({label:"resp",producerUrl:P.url});
 try{
  const t=await targetFor(Cx,w);
  const honest=await Cx.consumer(t);assert.ok(honest);
  const evil=createArtworkReferenceConsumer({enabled:true,keys:[{id:"k2",requestKey:Uint8Array.from(k2.requestKey),responseKey:Uint8Array.from(k2.responseKey)}],activeKeyId:"k2"},{
   now:Date.now,readContext:Cx.readContext,exchange:async request=>{
    const res=await post(P.url,JSON.stringify(request));const reply=await res.json();
    return {...reply,signature:hmac(k2.requestKey,"response","k2",reply.body)};
   }});
  assert.equal(await evil(t),null);
  const reflect=createArtworkReferenceConsumer({enabled:true,keys:[{id:"k2",requestKey:Uint8Array.from(k2.requestKey),responseKey:Uint8Array.from(k2.responseKey)}],activeKeyId:"k2"},{
   now:Date.now,readContext:Cx.readContext,exchange:async request=>({keyId:"k2",body:request.body,signature:request.signature})});
  assert.equal(await reflect(t),null,"a reflected request is not a response");
 }finally{await P.stop();await Cx.stop();}
});

// ------------------------------------------------------ stale revisions, targets
await test("a stale grant revision is refused (consumer locally, producer for a stale claim)",async()=>{
 const w=await world();
 const t=await targetFor(C,w);
 await owner.run("SELECT public.mp_set_artwork_placement_grant_status("+lit(w.grantId)+",1,'suspended','t')");
 await owner.run("SELECT public.mp_set_artwork_placement_grant_status("+lit(w.grantId)+",2,'active','t')");
 assert.equal(await C.consumer(t),null,"consumer: the target carries revision 1, the row is at 3");
 const res=await post(A.url,JSON.stringify(signedClaims(t).envelope));
 assert.equal(res.status,404,"producer: a claim naming revision 1 is refused");
 const fresh=await targetFor(C,w);assert.equal(fresh.grantRevision,"3");
 assert.ok(await C.consumer(fresh),"the current revision works");
});
await test("a stale mapping revision is refused",async()=>{
 const w=await world();
 const t=await targetFor(C,w);
 await owner.run("UPDATE public.mp_autofilm_rooftop_stores SET enabled=false WHERE store_id="+lit(w.store));
 await owner.run("UPDATE public.mp_autofilm_rooftop_stores SET enabled=true WHERE store_id="+lit(w.store));
 assert.equal(await C.consumer(t),null);
 assert.equal((await post(A.url,JSON.stringify(signedClaims(t).envelope))).status,404);
 const fresh=await targetFor(C,w);assert.equal(fresh.mappingRevision,"3");
 assert.ok(await C.consumer(fresh));
});
await test("cross-dealership: tenant B scope with tenant A's grant is refused",async()=>{
 const wa=await world(),wb=await world();
 const ta=await targetFor(C,wa),tb=await targetFor(C,wb);
 assert.ok((await post(A.url,JSON.stringify(signedClaims(ta).envelope))).status===200,"control: A's own target works");
 const mixed={...tb,grantId:wa.grantId,grantRevision:ta.grantRevision,mappingRevision:tb.mappingRevision};
 const res=await post(A.url,JSON.stringify(signedClaims(mixed).envelope));assert.equal(res.status,404);
 const mixed2={...ta,scope:{...ta.scope,tenantId:wb.tenant}};
 assert.equal((await post(A.url,JSON.stringify(signedClaims(mixed2).envelope))).status,404);
 const mixed3={...ta,scope:{...tb.scope}};
 assert.equal((await post(A.url,JSON.stringify(signedClaims(mixed3).envelope))).status,404);
 assert.equal(await C.consumer(mixed),null,"the consumer refuses it too");
});
await test("a sold car is refused (consumer locally, producer for a stale consumer)",async()=>{
 const w=await world();
 const t=await targetFor(C,w);
 assert.ok(await C.consumer(t));
 const stale=await C.readContext(t);
 await owner.run("SET ROLE service_role");
 await owner.run("SELECT public.vehicle_history_record_milestone("+lit(w.instance)+",'sold',clock_timestamp(),NULL,'integration',NULL,NULL)");
 await owner.run("RESET ROLE");
 assert.equal(await C.consumer(t),null);
 const rec=[];
 const Cs=await startConsumer({label:"sold",producerUrl:A.url,record:rec,context:async()=>structuredClone(stale)});
 try{assert.equal(await Cs.consumer(t),null);assert.equal(rec[0].status,404);}finally{await Cs.stop();}
});
await test("another channel is not authorized by a marketpass grant, and the channels stay independent",async()=>{
 const w=await world();
 const t=await targetFor(C,w);
 assert.equal((await post(A.url,JSON.stringify(signedClaims({...t,channel:"customer-room"}).envelope))).status,404);
 const cr=await owner.run("SELECT alx_test.add_customer_room("+[w.tenant,w.store,w.stay,w.instance].map(lit).join(",")+")");
 const tc=await targetFor(C,w,"customer-room",cr);
 const r=await C.consumer(tc);
 assert.ok(r&&r.reference.placement.channel==="customer-room");
 const tm=await targetFor(C,w);
 const rm=await C.consumer(tm);
 assert.ok(rm&&rm.reference.placement.channel==="marketpass"&&rm.reference.identity.artworkId!==r.reference.identity.artworkId);
 assert.equal((await post(A.url,JSON.stringify(signedClaims({...tc,grantId:w.grantId,grantRevision:tm.grantRevision}).envelope))).status,404,"a customer-room claim with the marketpass grant");
 await revoke({grantId:cr});
 assert.equal(await C.consumer(tc),null);
 assert.ok(await C.consumer(await targetFor(C,w)),"marketpass still works after the customer-room grant is revoked");
});

// ------------------------------------------------------------------ deadlines
await test("a port that never answers is cut off by the deadline: uniform 404, in time, producer survives",async()=>{
 const w=await world();
 const P=await startProducer({label:"hang",deadlineMs:300,wrap:async(name,state)=>{if(name==="mp_artwork_exchange_authority"&&++state.authorityReads===1)await new Promise(()=>{});}});
 try{
  const t=await targetFor(C,w);
  const started=Date.now();
  const res=await post(P.url,JSON.stringify(signedClaims(t).envelope));
  const took=Date.now()-started;
  assert.equal(res.status,404);assert.equal(await res.text(),"");
  assert.ok(took>=250&&took<1500,"cut off by the 300 ms deadline, took "+took);
  const res2=await post(P.url,JSON.stringify(signedClaims(t).envelope));
  assert.equal(res2.status,200,"the next request is served");
 }finally{await P.stop();}
});
await test("a database that is slow (pg_sleep) is cut off by the deadline and the statement itself is cancelled",async()=>{
 const w=await world();
 const P=await startProducer({label:"slow",deadlineMs:300,wrap:async(name,state,args,o,slow)=>{if(name==="mp_artwork_exchange_authority"&&++state.authorityReads===1)await slow("SELECT pg_sleep(20)",o);}});
 try{
  const t=await targetFor(C,w);
  const started=Date.now();
  const res=await post(P.url,JSON.stringify(signedClaims(t).envelope));
  assert.equal(res.status,404);assert.ok(Date.now()-started<1500);
  let state="";
  for(let i=0;i<40;i++){
   state=await owner.run("SELECT coalesce((SELECT state||':'||left(query,40) FROM pg_stat_activity WHERE pid="+P.pid+"),'gone')");
   if(!state.startsWith("active"))break;
   await new Promise(r=>setTimeout(r,25));
  }
  assert.ok(state.startsWith("idle"),"the backend's pg_sleep was cancelled, not left running: "+state);
  assert.ok(Date.now()-started<3000,"cancelled well before the 20 s sleep would end");
  const res2=await post(P.url,JSON.stringify(signedClaims(t).envelope));
  assert.equal(res2.status,200,"the same session serves the next request at once");
 }finally{await P.stop();}
});
await test("a hung nonce claim is cut off and the response is the uniform 404",async()=>{
 const w=await world();
 const P=await startProducer({label:"hangclaim",deadlineMs:300,wrap:async(name)=>{if(name==="mp_claim_artwork_exchange_nonce")await new Promise(()=>{});}});
 try{
  const res=await post(P.url,JSON.stringify(signedClaims(await targetFor(C,w)).envelope));
  assert.equal(res.status,404);assert.equal(await res.text(),"");
 }finally{await P.stop();}
});

// --------------------------------------------------------- uniform HTTP denial
await test("oversize body, wrong method, wrong path and wrong content type all give the identical 404",async()=>{
 const w=await world();
 const t=await targetFor(C,w);
 const good=JSON.stringify(signedClaims(t).envelope);
 const refused=[];
 refused.push(await shape(await post(A.url,"x".repeat(30000))));
 refused.push(await shape(await post(A.url,good,{"content-type":"text/plain"})));
 refused.push(await shape(await post(A.url,good,{})));
 refused.push(await shape(await post(A.url.replace("/v1","/v2"),good)));
 refused.push(await shape(await post(A.url+"/",good)));
 refused.push(await shape(await post(A.url+"?a=1",good)));
 refused.push(await shape(await post(A.url.replace("/artwork-exchange/v1",""),good)));
 refused.push(await shape(await fetch(A.url,{method:"GET"})));
 refused.push(await shape(await fetch(A.url,{method:"PUT",headers:{"content-type":"application/json"},body:good})));
 refused.push(await shape(await fetch(A.url,{method:"DELETE"})));
 refused.push(await shape(await post(A.url,"not json")));
 const forged=JSON.parse(good);forged.signature="0".repeat(64);
 refused.push(await shape(await post(A.url,JSON.stringify(forged))));
 const wrongKey=JSON.parse(good);wrongKey.keyId="nope";
 refused.push(await shape(await post(A.url,JSON.stringify(wrongKey))));
 const replayed=signedClaims(t);await post(A.url,JSON.stringify(replayed.envelope));
 refused.push(await shape(await post(A.url,JSON.stringify(replayed.envelope))));
 assert.equal(new Set(refused).size,1,"every refusal is byte-identical: "+[...new Set(refused)].join(" / "));
 assert.ok(refused[0].startsWith("[404,"));
 assert.ok(refused[0].endsWith(',""]'));
 for(const r of refused){assert.doesNotMatch(r,/https?:|bucket|storage|secret/i);for(const s of secrets)assert.ok(!r.includes(s));}
});
await test("a disabled producer answers the identical 404 and touches the database not at all",async()=>{
 const P=await startProducer({label:"off",enabled:false});
 try{
  const w=await world();
  const t=await targetFor(C,w);
  const res=await post(P.url,JSON.stringify(signedClaims(t).envelope));
  assert.equal(res.status,404);assert.equal(await res.text(),"");
  assert.deepEqual(P.state.calls,{});
 }finally{await P.stop();}
});

// ---------------------------------------------------------------- latency
const BENCH=Number(process.env.ALX_BENCH_N??"0");
if(BENCH>0){
 const w=await world();
 const Pb=await startProducer({label:"bench"});
 const Cb=await startConsumer({label:"bench",producerUrl:Pb.url});
 const t=await targetFor(Cb,w);
 const times=[];let refused=0;
 for(let i=0;i<BENCH;i++){const s=process.hrtime.bigint();const r=await Cb.consumer(t);times.push(Number(process.hrtime.bigint()-s)/1e6);if(!r)refused++;}
 times.sort((a,b)=>a-b);
 const q=p=>times[Math.min(times.length-1,Math.floor(p*times.length))].toFixed(1);
 console.log("BENCH  "+BENCH+" sequential loopback exchanges (consumer -> HTTP -> producer, psql sessions as the database port): p50 "+q(0.5)+" ms, p95 "+q(0.95)+" ms, max "+times[times.length-1].toFixed(1)+" ms, refused "+refused);
 await Pb.stop();await Cb.stop();
}

await A.stop();await C.stop();await C1.stop();await owner.close();
console.log(failures.length?"FAILED: "+failures.length+" integration cases failed":cases+" artwork exchange integration cases passed (real PostgreSQL, real HTTP, real producer and consumer; climate source and consumer context reads emulated)");
process.exit(failures.length?1:0);
