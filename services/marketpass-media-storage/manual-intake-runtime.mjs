// Trusted runtime adapters for the isolated manual artwork intake worker.
// Never import into the shared Edge bundle or a browser build. Not mounted.
//
// Identity: the worker verifies the caller's Supabase access token itself
// (asymmetric signing keys only) and passes the verified user and session ids to
// the database, which re-checks the live auth.sessions row, the platform
// administrator role, the ticket and every evidence revision. The token alone is
// never sufficient, and nothing from the request body selects scope.
//
// Database: `query(text, values, {signal})` is a parameterised driver call made
// over a login that holds only mp_manual_intake_worker. The worker never owns
// objects, never receives a service-role or owner credential, and can run only
// the six intake functions. Statements are fixed here; callers cannot add SQL.
import { createHash, createPublicKey, verify as verifySignature } from "node:crypto";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA=/^[0-9a-f]{64}$/;
const B64URL=/^[A-Za-z0-9_-]+$/;
const ALGORITHMS=new Map([["ES256",{kty:"EC",crv:"P-256",dsaEncoding:"ieee-p1363",size:64}],["RS256",{kty:"RSA"}]]);

function decodePart(part,limit){
 if(typeof part!=="string"||part.length<2||part.length>limit||!B64URL.test(part))throw Error("token");
 return Buffer.from(part,"base64url");
}

// keys: the project's published JWKS entries (public keys only). A shared-secret
// (HS256) project is refused: the worker must not hold the signing secret.
export function createSupabaseSessionVerifier({issuer,keys,audience="authenticated",requireAal="aal2",maxSkewSeconds=30,now=()=>Date.now()}){
 if(typeof issuer!=="string"||!/^https:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?\/auth\/v1$/.test(issuer))throw Error("verifier issuer");
 if(!Array.isArray(keys)||keys.length<1||keys.length>16)throw Error("verifier keys");
 if(!["aal1","aal2"].includes(requireAal)||!Number.isInteger(maxSkewSeconds)||maxSkewSeconds<0||maxSkewSeconds>120)throw Error("verifier policy");
 const table=new Map();
 for(const jwk of keys){
  const spec=ALGORITHMS.get(jwk?.alg);
  if(!spec||typeof jwk.kid!=="string"||!/^[A-Za-z0-9._-]{1,128}$/.test(jwk.kid)||table.has(jwk.kid)||jwk.kty!==spec.kty
   ||(spec.crv&&jwk.crv!==spec.crv)||"d" in jwk||"k" in jwk||(jwk.use!==undefined&&jwk.use!=="sig"))throw Error("verifier key");
  table.set(jwk.kid,{alg:jwk.alg,spec,key:createPublicKey({key:jwk,format:"jwk"})});
 }
 return Object.freeze({
  // Returns the verified claims, or null. Never throws on hostile input.
  verify(token){
   try{
    if(typeof token!=="string"||token.length>8192)return null;
    const parts=token.split(".");
    if(parts.length!==3)return null;
    const header=JSON.parse(decodePart(parts[0],1024).toString("utf8"));
    const entry=table.get(header?.kid);
    if(!entry||header.alg!==entry.alg||(header.typ!==undefined&&header.typ!=="JWT")||header.crit!==undefined)return null;
    const signature=decodePart(parts[2],1024);
    if(entry.spec.size&&signature.length!==entry.spec.size)return null;
    const signed=Buffer.from(parts[0]+"."+parts[1],"ascii");
    const key=entry.spec.dsaEncoding?{key:entry.key,dsaEncoding:entry.spec.dsaEncoding}:entry.key;
    if(!verifySignature("sha256",signed,key,signature))return null;
    const c=JSON.parse(decodePart(parts[1],6144).toString("utf8"));
    const t=now()/1000;
    const aud=Array.isArray(c?.aud)?c.aud:[c?.aud];
    if(!c||c.iss!==issuer||!aud.includes(audience)||c.role!=="authenticated"||c.is_anonymous===true
     ||typeof c.sub!=="string"||!UUID.test(c.sub)||typeof c.session_id!=="string"||!UUID.test(c.session_id)
     ||c.aal!==requireAal||!Number.isInteger(c.exp)||c.exp<=t||!Number.isInteger(c.iat)||c.iat>t+maxSkewSeconds
     ||(c.nbf!==undefined&&(!Number.isInteger(c.nbf)||c.nbf>t+maxSkewSeconds)))return null;
    return Object.freeze({userId:c.sub,sessionId:c.session_id,aal:c.aal,expiresAt:c.exp});
   }catch{return null;}
  },
 });
}

function bearer(request){
 const value=request?.headers?.get?.("authorization")??"";
 const m=/^Bearer ([A-Za-z0-9._-]{20,8192})$/.exec(value);
 return m?m[1]:null;
}
function single(rows){
 if(!Array.isArray(rows)||rows.length!==1||!rows[0]||typeof rows[0]!=="object")throw Error("database answer");
 const r=rows[0].r;
 return typeof r==="string"?JSON.parse(r):r??null;
}

const SQL=Object.freeze({
 current:"SELECT public.mp_manual_bg_current($1::uuid,$2::uuid,$3::uuid) AS r",
 begin:"SELECT public.mp_manual_bg_begin($1::uuid,$2::uuid,$3::uuid,$4::text,$5::bigint) AS r",
 admit:"SELECT public.mp_manual_bg_admit($1::uuid,$2::uuid,$3::uuid,$4::text,$5::bigint) AS r",
 unadmitted:"SELECT ticket_id,tenant_id,digest,storage_key,byte_count::text AS byte_count,ticket_live FROM public.mp_manual_bg_unadmitted($1::integer)",
});

// Ports for createManualArtworkIntakeHandler. makeStorage(tenant) returns the
// tenant-bound private storage adapter (createPrivateStorageAdapter); its bucket
// is re-verified private before every write.
export function createManualIntakePorts({query,verifier,makeStorage}){
 if(typeof query!=="function"||typeof verifier?.verify!=="function"||typeof makeStorage!=="function")throw Error("intake ports");
 // The session is verified again at each step: a token that expired, or whose
 // user or session differs from the ticket's, stops the request there.
 const identity=(request,grant)=>{
  const claims=verifier.verify(bearer(request));
  if(!claims||(grant&&(claims.userId!==grant.actorId||claims.sessionId!==grant.sessionId)))return null;
  return claims;
 };
 return Object.freeze({
  async readCurrentGrant({request,ticketId,signal}){
   const claims=identity(request,null);
   if(!claims||typeof ticketId!=="string"||!UUID.test(ticketId))return null;
   const grant=single(await query(SQL.current,[ticketId,claims.userId,claims.sessionId],{signal}));
   if(!grant||grant.actorId!==claims.userId||grant.sessionId!==claims.sessionId||grant.ticketId!==ticketId)return null;
   return grant;
  },
  async recordIntent({request,grant,sha256,byteCount,signal}){
   if(!identity(request,grant)||!SHA.test(sha256)||!Number.isSafeInteger(byteCount))return {refused:"stale"};
   return single(await query(SQL.begin,[grant.ticketId,grant.actorId,grant.sessionId,sha256,String(byteCount)],{signal}));
  },
  async storageForTenant(tenant,{signal}={}){
   if(typeof tenant!=="string"||!UUID.test(tenant))return null;
   const storage=await makeStorage(tenant);
   await storage.assertPrivateBucket({signal});
   return storage;
  },
  async registerPending({request,grant,object,signal}){
   if(!identity(request,grant)||object?.tenant_id!==grant.tenantId||object.sha256!==grant.expectedSha256)return {refused:"stale"};
   return single(await query(SQL.admit,[grant.ticketId,grant.actorId,grant.sessionId,object.sha256,String(object.byte_count)],{signal}));
  },
 });
}

// Read-only reconciliation of storage intents that never reached admission (a
// private write whose database receipt was lost or refused). Each object is
// read back privately and classified; nothing is deleted, reissued, admitted or
// served. A live ticket's owner completes it by retrying the same upload.
export function createManualIntakeReconciler({query,makeStorage}){
 if(typeof query!=="function"||typeof makeStorage!=="function")throw Error("reconciler ports");
 return Object.freeze({
  async report({limit=100,signal}={}){
   const rows=await query(SQL.unadmitted,[String(Math.min(Math.max(Number(limit)|0,1),500))],{signal});
   const out=[];
   for(const row of rows){
    const bytes=Number(row.byte_count);
    const entry={ticketId:row.ticket_id,tenantId:row.tenant_id,sha256:row.digest,storageKey:row.storage_key,byteCount:bytes,
     ticketLive:row.ticket_live===true||row.ticket_live==="t",action:"retain"};
    try{
     const storage=await makeStorage(row.tenant_id);
     const stored=await storage.readPrivate(row.storage_key,{maxBytes:bytes},{signal});
     const digest=createHash("sha256").update(stored.bytes).digest("hex");
     entry.object=stored.bytes.length===bytes&&digest===row.digest?"verified-unserved":"mismatch";
    }catch{entry.object="unconfirmed";}
    out.push(Object.freeze(entry));
   }
   return out;
  },
 });
}
