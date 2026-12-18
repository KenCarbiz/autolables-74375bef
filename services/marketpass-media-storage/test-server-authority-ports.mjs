// Database-free contract for server-authority-ports.mjs: the transactional
// executor (fake session), the port mapping (fake executor), proof key config
// and proof issuance with real HMAC. The real-PostgreSQL run is
// test-server-authority-integration.mjs.
import assert from "node:assert/strict";
import {createTransactionalSqlExecutor,createServerAuthorityPorts,parseMediaProofKeys,mediaProofVerifierConfig,createMediaProofIssuer} from "./server-authority-ports.mjs";
import {createSignedMediaRequestVerifier} from "./runtime-authority-adapters.mjs";
import {PRIMARY_LOOKUP_SQL} from "./runtime-delivery-adapter.mjs";

let n=0;
const test=async fn=>{await fn();n++;};
const u=k=>"30000000-0000-4000-8000-"+String(k).padStart(12,"0");
const hex=b=>b.toString(16).padStart(2,"0").repeat(32);

// Executor over a fake session.
function fakeSession({stall=false}={}){
 const s={log:[],cancelled:0,released:[],resolveStall:null};
 s.query=async(sql,params)=>{
  s.log.push([sql,params]);
  if(stall&&!/^(BEGIN|COMMIT|ROLLBACK|SELECT set_config)/.test(sql))return new Promise((resolve,reject)=>{s.resolveStall=reject;});
  return sql.startsWith("SELECT 1")?[{x:1}]:[];
 };
 s.cancel=async()=>{s.cancelled++;s.resolveStall?.(Error("canceling statement due to user request"));};
 s.release=async discard=>{s.released.push(discard);};
 return s;
}
await test(async()=>{
 const s=fakeSession();const ex=createTransactionalSqlExecutor({connect:async()=>s});
 const rows=await ex("SELECT 1 AS x",[],{signal:new AbortController().signal,statementTimeoutMs:250});
 assert.deepEqual(rows,[{x:1}]);
 assert.deepEqual(s.log.map(x=>x[0]),["BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY","SELECT set_config('statement_timeout',$1,true)","SELECT 1 AS x","COMMIT"]);
 assert.deepEqual(s.log[1][1],["250ms"]);assert.deepEqual(s.released,[false]);
});
await test(async()=>{
 const s=fakeSession({stall:true});const ex=createTransactionalSqlExecutor({connect:async()=>s});
 const c=new AbortController();
 const p=ex("SELECT pg_sleep(30)",[],{signal:c.signal,statementTimeoutMs:5000});
 await new Promise(r=>setTimeout(r,10));c.abort();
 await assert.rejects(p,/sql failed/);
 assert.equal(s.cancelled,1,"the abort cancels the running statement");
 assert.ok(s.log.some(x=>x[0]==="ROLLBACK"));assert.deepEqual(s.released,[true],"a cancelled session is discarded");
});
await test(async()=>{
 let connects=0;const ex=createTransactionalSqlExecutor({connect:async()=>{connects++;return fakeSession();}});
 const c=new AbortController();c.abort();
 await assert.rejects(ex("SELECT 1",[],{signal:c.signal,statementTimeoutMs:100}),/aborted/);
 for(const o of [{},{signal:{aborted:false},statementTimeoutMs:100},{signal:new AbortController().signal},{signal:new AbortController().signal,statementTimeoutMs:0},{signal:new AbortController().signal,statementTimeoutMs:30001}])
  await assert.rejects(ex("SELECT 1",[],o),/sql request/);
 assert.equal(connects,0,"nothing connects without a signal and a statement bound");
});

// Ports over a fake executor.
const scope={tenant:u(1),store:u(2),stay:u(3),channel:"marketpass",profile:"wide-16x9",versionId:u(4)};
const future=Date.now()+20000;
function fakeExecute(table){
 const calls=[];
 const execute=async(sql,params,o)=>{calls.push({sql,params,o});for(const [re,rows] of table)if(re.test(sql))return typeof rows==="function"?rows(params):rows;return [];};
 return {calls,execute};
}
await test(async()=>{
 const f=fakeExecute([[/mp_private_rendition_lookup_service/,[{ok:1}]]]);
 const p=createServerAuthorityPorts({execute:f.execute});
 const o={signal:new AbortController().signal,statementTimeoutMs:30};
 assert.deepEqual(await p.queryPrimary(PRIMARY_LOOKUP_SQL,Array(12).fill("x"),o),[{ok:1}]);
 assert.equal(f.calls[0].o.statementTimeoutMs,30);assert.equal(f.calls[0].o.signal,o.signal);
 assert.match(f.calls[0].sql,/mp_private_rendition_lookup_service/);
 await assert.rejects(p.queryPrimary("SELECT * FROM public.mp_media_objects",Array(12).fill("x"),o),/refused/);
 await assert.rejects(p.queryPrimary(PRIMARY_LOOKUP_SQL,Array(11).fill("x"),o),/refused/);
 await assert.rejects(p.queryPrimary(PRIMARY_LOOKUP_SQL,Array(12).fill("x"),{}),/signal/);
 assert.equal(f.calls.length,1);
});
await test(async()=>{
 const f=fakeExecute([[/mp_media_delivery_evidence/,[{verified:true,current:true,placement_approved:true,appearance_verified:true,region_verified:true,
  evidence_revision:"e".repeat(64),policy_revision:"policy",settings_revision:"mpc1:1:2:3",source_kind:"factory",configuration_sha:"a".repeat(64),
  master_source_sha:"b".repeat(64),background_sha:"c".repeat(64),source_revision:"s1",publication_revision:"p1",media_revision:"m1",
  custody_seq:"2",snapshot_revision:"3",snapshot_sha:"d".repeat(64),expires_ms:String(future)}]]]);
 const p=createServerAuthorityPorts({execute:f.execute});
 const e=await p.readCurrentEvidence(scope,{signal:new AbortController().signal});
 assert.equal(e.tenant,scope.tenant);assert.equal(e.versionId,scope.versionId);assert.equal(e.regionVerified,true);assert.equal(e.expiresAt,new Date(future).toISOString());
 assert.deepEqual(f.calls[0].params,[scope.tenant,scope.store,scope.stay,"marketpass","wide-16x9",scope.versionId]);
 assert.equal(await p.readCurrentEvidence({...scope,channel:"customer-room"},{signal:new AbortController().signal}),null);
});
await test(async()=>{
 for(const rows of [[],[{},{}],null]){
  const f=fakeExecute([[/./,rows]]);const p=createServerAuthorityPorts({execute:f.execute});
  const o={signal:new AbortController().signal};
  assert.equal(await p.readCurrentEvidence(scope,o),null);assert.equal(await p.readVerifiedMapping(scope,o),null);
 }
 const f=fakeExecute([[/mp_media_billing_authority/,[{authority:"autocurb-billing-v1",verified:true,current:true,tenant_id:u(1),rooftop_id:u(9),app:"autolabels",
  tenant_active:true,rooftop_active:true,status:"active",subscription_revision:"a1",rooftop_grant_revision:"1-b",product_ids:["autolabels"],
  current_period_end_ms:String(future),grant_expires_ms:String(future)},{}]]]);
 const p=createServerAuthorityPorts({execute:f.execute});
 const rows=await p.readAuthorityRows({tenantId:u(1),rooftopId:u(9),app:"autolabels"},{signal:new AbortController().signal});
 assert.equal(rows.length,2,"duplicate billing rows are passed through for the authority to refuse");
 assert.deepEqual(await p.readAuthorityRows({tenantId:u(1),rooftopId:u(9),app:"autofilm"},{signal:new AbortController().signal}),[]);
});

// Proof keys: one key and key id per environment.
const keysText=(o)=>JSON.stringify(o);
const good={"ci-a":{keyId:"a1",secret:hex(1)},"ci-b":{keyId:"b1",secret:hex(2)}};
await test(()=>{
 const k=parseMediaProofKeys(keysText(good));
 assert.ok(k instanceof Map&&k.size===2&&k.get("ci-a").secret.length===32);
 for(const bad of [
  {"ci-a":{keyId:"a1",secret:hex(1)},"ci-b":{keyId:"b1",secret:hex(1)}},
  {"ci-a":{keyId:"a1",secret:hex(1)},"ci-b":{keyId:"b1",secret:hex(1).toUpperCase()}},
  {"ci-a":{keyId:"k",secret:hex(1)},"ci-b":{keyId:"k",secret:hex(2)}},
  {"ci-a":{keyId:"a1",secret:"ab".repeat(31)}},
  {"ci-a":{keyId:"a1",secret:hex(1),extra:1}},
  {"bad env":{keyId:"a1",secret:hex(1)}},
  {},[],
 ])assert.equal(parseMediaProofKeys(keysText(bad)),null,JSON.stringify(bad).slice(0,60));
 assert.equal(parseMediaProofKeys("not json"),null);
 assert.deepEqual(mediaProofVerifierConfig(k,"ci-c"),{enabled:false});
});

// Issuance and consumption with real HMAC; the grant read is a fake current grant.
await test(async()=>{
 const keyring=parseMediaProofKeys(keysText(good));
 const now=()=>1800000000000;
 const grant={grantId:u(7),...scope,accessRevision:"1"};
 const readCurrentGrant=async(p,o)=>{
  assert.ok(o.signal instanceof AbortSignal);
  return p.environment==="ci-a"&&p.grantId===grant.grantId?{issuer:p.issuer,audience:p.audience,environment:"ci-a",grantId:grant.grantId,...scope,
   accessRevision:"1",verified:true,current:true,expiresAt:new Date(now()+15000).toISOString()}:null;
 };
 const issueA=createMediaProofIssuer({keyring,environment:"ci-a"},{readCurrentGrant,now});
 const headers=await issueA({...grant,method:"GET"},{signal:new AbortController().signal});
 assert.ok(headers&&headers["x-mp-media-proof"].includes(".ci-a."));
 const req=h=>({method:"GET",headers:new Headers(h)});
 const verifierA=createSignedMediaRequestVerifier(mediaProofVerifierConfig(keyring,"ci-a"),{readCurrentGrant,now});
 const ok=await verifierA(req(headers),scope.versionId,{signal:new AbortController().signal});
 assert.ok(ok&&ok.verified===true&&ok.tenant===scope.tenant,"same-environment proof verifies");
 assert.equal(Date.parse(ok.expiresAt),now()+15000,"proof expiry capped by the grant");
 const verifierB=createSignedMediaRequestVerifier(mediaProofVerifierConfig(keyring,"ci-b"),{readCurrentGrant:async()=>{throw Error("must not read")},now});
 assert.equal(await verifierB(req(headers),scope.versionId,{signal:new AbortController().signal}),null,"cross-environment replay refused");
 const issueB=createMediaProofIssuer({keyring,environment:"ci-b"},{readCurrentGrant,now});
 assert.equal(await issueB({...grant,method:"GET"},{signal:new AbortController().signal}),null,"no proof for a grant of another environment");
 assert.equal(await issueA({...grant,accessRevision:"2",method:"GET"},{signal:new AbortController().signal}),null,"no proof for a stale access revision");
 assert.equal(await createMediaProofIssuer({keyring,environment:"ci-z"},{readCurrentGrant,now})({...grant,method:"GET"}),null,"unconfigured environment issues nothing");
});
// The verifier hands the server grant port the runtime's signal.
await test(async()=>{
 const keyring=parseMediaProofKeys(keysText(good));
 const now=()=>1800000000000;
 const f=fakeExecute([[/mp_media_request_grant_current/,p=>[{grant_id:p[0],issuer:p[1],audience:p[2],environment:p[3],tenant_id:p[4],store_id:p[5],stay_id:p[6],
  channel:p[7],profile:p[8],version_id:p[9],access_revision:p[10],verified:true,current:true,expires_ms:String(now()+15000)}]]]);
 const server=createServerAuthorityPorts({execute:f.execute});
 const issue=createMediaProofIssuer({keyring,environment:"ci-a"},{readCurrentGrant:server.readCurrentGrant,now});
 const headers=await issue({grantId:u(7),...scope,accessRevision:"1",method:"HEAD"},{signal:new AbortController().signal});
 const verify=createSignedMediaRequestVerifier(mediaProofVerifierConfig(keyring,"ci-a"),{readCurrentGrant:server.readCurrentGrant,now});
 const signal=new AbortController().signal;
 const r=await verify({method:"HEAD",headers:new Headers(headers)},scope.versionId,{signal});
 assert.ok(r&&r.verified===true);assert.equal(f.calls.at(-1).o.signal,signal);
});
console.log(n+" server authority port cases passed (fake session and executor, real HMAC; database run is the integration test)");
