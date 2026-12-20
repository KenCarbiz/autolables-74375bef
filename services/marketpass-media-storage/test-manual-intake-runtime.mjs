// Unit cases for the manual intake runtime adapters: real ES256/RS256 signature
// verification with locally generated synthetic keys, and the port wiring with a
// recording query stub. The database half is proven by
// test-manual-artwork-intake-integration.mjs against disposable PostgreSQL.
import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPairSync, sign, createHmac } from "node:crypto";
import { createSupabaseSessionVerifier, createManualIntakePorts, createManualIntakeReconciler } from "./manual-intake-runtime.mjs";

const ISS="https://fixture-staging.supabase.co/auth/v1";
const USER="20000000-0000-4000-8000-000000000001", SESSION="20000000-0000-4000-8000-000000000002";
const ec=generateKeyPairSync("ec",{namedCurve:"P-256"}), rsa=generateKeyPairSync("rsa",{modulusLength:2048}), other=generateKeyPairSync("ec",{namedCurve:"P-256"});
const jwk=(pair,kid,alg)=>({...pair.publicKey.export({format:"jwk"}),kid,alg,use:"sig"});
const KEYS=[jwk(ec,"ec-1","ES256"),jwk(rsa,"rsa-1","RS256")];
const b64=v=>Buffer.from(typeof v==="string"?v:JSON.stringify(v)).toString("base64url");
const now=Math.floor(Date.now()/1000);
const base={iss:ISS,aud:"authenticated",role:"authenticated",sub:USER,session_id:SESSION,aal:"aal2",iat:now-5,exp:now+600};
function jwt(claims={},{kid="ec-1",alg="ES256",key=ec.privateKey,header={}}={}){
 const h=b64({alg,kid,typ:"JWT",...header}),p=b64({...base,...claims});
 const data=Buffer.from(h+"."+p);
 const sig=alg==="ES256"?sign("sha256",data,{key,dsaEncoding:"ieee-p1363"}):alg==="RS256"?sign("sha256",data,key):createHmac("sha256","shared").update(data).digest();
 return h+"."+p+"."+sig.toString("base64url");
}
const verifier=createSupabaseSessionVerifier({issuer:ISS,keys:KEYS});

test("valid ES256 and RS256 multi-factor tokens verify to the user and session",()=>{
 for(const t of [jwt(),jwt({},{kid:"rsa-1",alg:"RS256",key:rsa.privateKey})]){
  const c=verifier.verify(t);
  assert.deepEqual({...c},{userId:USER,sessionId:SESSION,aal:"aal2",expiresAt:base.exp});
 }
});

test("forged, expired, wrong-issuer, single-factor, anonymous or malformed tokens are refused",()=>{
 const bad=[
  jwt({},{key:other.privateKey}), jwt({exp:now-1}), jwt({iss:"https://other.supabase.co/auth/v1"}), jwt({aud:"anon"}),
  jwt({role:"service_role"}), jwt({aal:"aal1"}), jwt({is_anonymous:true}), jwt({sub:"admin"}), jwt({session_id:undefined}),
  jwt({iat:now+3600}), jwt({nbf:now+3600}), jwt({},{alg:"HS256"}), jwt({},{alg:"none"}), jwt({},{kid:"missing"}),
  jwt({},{kid:"rsa-1",alg:"ES256"}), jwt({},{header:{crit:["b64"]}}),
  jwt().split(".").slice(0,2).join(".")+".", jwt()+"x", "a.b.c", "", null, "x".repeat(9000),
 ];
 for(const t of bad)assert.equal(verifier.verify(t),null,String(t).slice(0,40));
 const tampered=jwt().split(".");tampered[1]=b64({...base,sub:"20000000-0000-4000-8000-000000000009"});
 assert.equal(verifier.verify(tampered.join(".")),null);
});

test("the verifier refuses shared secrets, private keys, duplicate ids and non-https issuers at construction",()=>{
 for(const keys of [[{kty:"oct",k:"c2VjcmV0",kid:"h",alg:"HS256"}],[{...ec.privateKey.export({format:"jwk"}),kid:"p",alg:"ES256"}],[KEYS[0],KEYS[0]],[],[{...KEYS[0],use:"enc"}]])
  assert.throws(()=>createSupabaseSessionVerifier({issuer:ISS,keys}));
 assert.throws(()=>createSupabaseSessionVerifier({issuer:"http://fixture.supabase.co/auth/v1",keys:KEYS}));
});

function req(token){return new Request("https://staging.example.test/x",{method:"POST",headers:{authorization:"Bearer "+token}});}
const GRANT={ticketId:"20000000-0000-4000-8000-00000000000a",actorId:USER,sessionId:SESSION,tenantId:"20000000-0000-4000-8000-00000000000b",expectedSha256:"a".repeat(64)};

test("ports pass only verified identity to fixed statements and refuse a token for another user or session",async()=>{
 const calls=[];
 const query=async(text,values)=>{calls.push([text,values]);return [{r:text.includes("current")?{...GRANT}:{refused:"stale"}}];};
 const storage={assertPrivateBucket:async()=>true};
 const ports=createManualIntakePorts({query,verifier,makeStorage:async()=>storage});
 assert.deepEqual(await ports.readCurrentGrant({request:req(jwt()),ticketId:GRANT.ticketId}),GRANT);
 assert.deepEqual(calls[0][1],[GRANT.ticketId,USER,SESSION]);
 assert.match(calls[0][0],/^SELECT public\.mp_manual_bg_current\(\$1::uuid,\$2::uuid,\$3::uuid\) AS r$/);
 assert.equal(await ports.readCurrentGrant({request:req(jwt({aal:"aal1"})),ticketId:GRANT.ticketId}),null);
 assert.equal(await ports.readCurrentGrant({request:req(jwt()),ticketId:"../etc"}),null);
 assert.equal(calls.length,1);
 const otherSession=jwt({session_id:"20000000-0000-4000-8000-0000000000ff"});
 assert.deepEqual(await ports.recordIntent({request:req(otherSession),grant:GRANT,sha256:"a".repeat(64),byteCount:300}),{refused:"stale"});
 assert.deepEqual(await ports.registerPending({request:req(otherSession),grant:GRANT,object:{tenant_id:GRANT.tenantId,sha256:GRANT.expectedSha256,byte_count:300}}),{refused:"stale"});
 assert.deepEqual(await ports.registerPending({request:req(jwt()),grant:GRANT,object:{tenant_id:USER,sha256:GRANT.expectedSha256,byte_count:300}}),{refused:"stale"});
 assert.equal(calls.length,1);
 // A grant whose actor or session differs from the verified token is discarded.
 const mismatch=createManualIntakePorts({query:async()=>[{r:{...GRANT,sessionId:"20000000-0000-4000-8000-0000000000ff"}}],verifier,makeStorage:async()=>storage});
 assert.equal(await mismatch.readCurrentGrant({request:req(jwt()),ticketId:GRANT.ticketId}),null);
});

test("storage is handed out only after the bucket proves private",async()=>{
 let checked=0;
 const priv=createManualIntakePorts({query:async()=>[],verifier,makeStorage:async()=>({assertPrivateBucket:async()=>{checked++;return true;}})});
 assert.ok(await priv.storageForTenant(GRANT.tenantId));assert.equal(checked,1);
 const pub=createManualIntakePorts({query:async()=>[],verifier,makeStorage:async()=>({assertPrivateBucket:async()=>{throw Error("bucket is not private");}})});
 await assert.rejects(pub.storageForTenant(GRANT.tenantId));
 assert.equal(await priv.storageForTenant("not-a-tenant"),null);
});

test("reconciliation classifies retained objects and never writes or deletes",async()=>{
 const bytes=Buffer.from("synthetic");
 const rows=[{ticket_id:"t1",tenant_id:GRANT.tenantId,digest:"85e7c3c8c3d12b1ed3e39e3aa3a1e2b6d40f0b6b3b10a1d9c2f9f5ac9a5f3c2e",storage_key:"k1",byte_count:"9",ticket_live:"t"},
  {ticket_id:"t2",tenant_id:GRANT.tenantId,digest:"0".repeat(64),storage_key:"k2",byte_count:"9",ticket_live:"f"},
  {ticket_id:"t3",tenant_id:GRANT.tenantId,digest:"0".repeat(64),storage_key:"k3",byte_count:"9",ticket_live:false}];
 rows[0].digest=(await import("node:crypto")).createHash("sha256").update(bytes).digest("hex");
 const touched=[];
 const storage={readPrivate:async key=>{touched.push(key);if(key==="k3")throw Error("missing");return {mime:"image/png",bytes};},
  putIfAbsent:()=>assert.fail("reconciliation must not write")};
 const r=createManualIntakeReconciler({query:async(text,values)=>{assert.match(text,/mp_manual_bg_unadmitted/);assert.deepEqual(values,["100"]);return rows;},makeStorage:async()=>storage});
 const out=await r.report();
 assert.deepEqual(out.map(x=>[x.ticketId,x.object,x.ticketLive,x.action]),[["t1","verified-unserved",true,"retain"],["t2","mismatch",false,"retain"],["t3","unconfirmed",false,"retain"]]);
 assert.deepEqual(touched,["k1","k2","k3"]);
});
