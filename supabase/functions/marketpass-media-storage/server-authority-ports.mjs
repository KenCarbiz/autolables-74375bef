// Server composition of the private media runtime's authority ports (R5) over an
// injected SQL executor, plus the signed media request proof issuer. Plain ES
// module for Node 22 and Deno. Not registered in any deployed function entry
// point; no environment lookup, credential, URL or network call lives here.
//
// execute(sql, params, {signal, statementTimeoutMs}) -> rows (array of objects)
// runs one bound statement against the primary database as the server role.
// Every SQL function called is SECURITY DEFINER, EXECUTE for service_role only
// (20261211100100). Nothing read here is a browser claim or a cached setting.
import {PRIMARY_LOOKUP_SQL} from "./runtime-delivery-adapter.mjs";
import {MEDIA_AUDIENCE,signMediaRequestProof} from "./runtime-authority-adapters.mjs";

const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const slug=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const isSignal=v=>v!==null&&typeof v==="object"&&typeof v.aborted==="boolean"&&typeof v.addEventListener==="function"&&typeof v.removeEventListener==="function";
const ms=v=>{const n=typeof v==="string"&&/^\d{13}$/.test(v)?Number(v):v;return Number.isSafeInteger(n)&&n>=1000000000000&&n<=9999999999999?n:NaN;};
const iso=v=>{const n=ms(v);return Number.isFinite(n)?new Date(n).toISOString():null;};
const text=v=>typeof v==="bigint"?v.toString():typeof v==="number"&&Number.isSafeInteger(v)?String(v):v;
const one=rows=>Array.isArray(rows)&&rows.length===1&&rows[0]&&typeof rows[0]==="object"?rows[0]:null;
const SET_TIMEOUT="SELECT set_config('statement_timeout',$1,true)";

// A transactional executor over a session pool. connect() yields a session with
// query(text, params) -> rows, cancel() (cancels the backend's running statement,
// for example pg_cancel_backend or the driver's cancel request) and
// release(discard). Each call is one READ ONLY transaction with a local statement
// timeout; an abort cancels the running statement and discards the session so a
// late cancel can never reach another caller.
export function createTransactionalSqlExecutor({connect}){
 if(typeof connect!=="function")throw new TypeError("connect");
 return async function execute(sql,params,{signal,statementTimeoutMs}={}){
  if(typeof sql!=="string"||!Array.isArray(params)||!isSignal(signal)||!Number.isInteger(statementTimeoutMs)||statementTimeoutMs<1||statementTimeoutMs>30000)throw Error("sql request");
  if(signal.aborted)throw Error("sql aborted");
  const session=await connect();
  let cancelled=false,pending=null;
  const cancel=()=>{cancelled=true;pending=Promise.resolve().then(()=>session.cancel()).catch(()=>{});};
  signal.addEventListener("abort",cancel,{once:true});
  try{
   await session.query("BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY",[]);
   await session.query(SET_TIMEOUT,[statementTimeoutMs+"ms"]);
   const rows=await session.query(sql,params);
   await session.query("COMMIT",[]);
   if(cancelled||signal.aborted)throw Error("sql aborted");
   return rows;
  }catch{
   try{await session.query("ROLLBACK",[]);}catch{}
   throw Error("sql failed");
  }finally{
   signal.removeEventListener("abort",cancel);
   if(pending)await pending;
   try{await session.release?.(cancelled);}catch{}
  }
 };
}

const LOOKUP_SERVICE_SQL=`SELECT tenant_id,store_id,stay_id,channel,profile,policy_revision,
 snapshot_revision::text AS snapshot_revision,snapshot_sha,version_id,head_revision::text AS head_revision,rendition_id,object_sha,
 mime_type,byte_count::text AS byte_count,width,height,
 to_char(eligible_until AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS eligible_until,
 settings_revision,source_revision,publication_revision,media_revision,custody_seq::text AS custody_seq
 FROM public.mp_private_rendition_lookup_service(
 $1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::text,$8::uuid,
 $9::text,$10::text,$11::text,$12::text)`;
const GRANT_SQL=`SELECT grant_id::text,issuer,audience,environment,tenant_id::text,store_id::text,stay_id::text,channel,profile,
 version_id::text,access_revision,verified,current,expires_ms::text
 FROM public.mp_media_request_grant_current($1::uuid,$2::text,$3::text,$4::text,$5::uuid,$6::uuid,$7::uuid,$8::text,$9::text,$10::uuid,$11::text)`;
const EVIDENCE_SQL=`SELECT verified,current,placement_approved,appearance_verified,region_verified,evidence_revision,policy_revision,
 settings_revision,source_kind,configuration_sha,master_source_sha,background_sha,source_revision,publication_revision,media_revision,
 custody_seq,snapshot_revision,snapshot_sha,expires_ms::text
 FROM public.mp_media_delivery_evidence($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::uuid)`;
const MAPPING_SQL=`SELECT upstream_tenant_id,upstream_rooftop_id::text,mapping_revision,verified,current,expires_ms::text
 FROM public.mp_media_billing_mapping($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::uuid)`;
const BILLING_SQL=`SELECT authority,verified,current,tenant_id,rooftop_id::text,app,tenant_active,rooftop_active,status,
 subscription_revision,rooftop_grant_revision,product_ids,current_period_end_ms::text,grant_expires_ms::text
 FROM public.mp_media_billing_authority($1::text,$2::uuid,$3::text)`;
const scopeKeys=["tenant","store","stay","channel","profile","versionId"];
const scopeOk=s=>s&&["tenant","store","stay","versionId"].every(k=>uuid(s[k]))&&s.channel==="marketpass"&&typeof s.profile==="string";
const scopeParams=s=>[s.tenant,s.store,s.stay,s.channel,s.profile,s.versionId];

// Ports for createMarketpassDeliveryRuntime (readCurrentEvidence, queryPrimary),
// createSignedMediaRequestVerifier (readCurrentGrant) and
// createScopedBillingAuthority (readVerifiedMapping, readAuthorityRows).
export function createServerAuthorityPorts({execute,statementTimeoutMs=2000}){
 if(typeof execute!=="function"||!Number.isInteger(statementTimeoutMs)||statementTimeoutMs<1||statementTimeoutMs>10000)throw new TypeError("server authority ports");
 const run=(sql,params,o,bound=statementTimeoutMs)=>{
  if(!isSignal(o?.signal))throw Error("authority signal required");
  if(o.signal.aborted)throw Error("authority aborted");
  return execute(sql,params,Object.freeze({signal:o.signal,statementTimeoutMs:Math.min(bound,statementTimeoutMs)}));
 };
 return Object.freeze({
  async readCurrentGrant(p,o){
   if(!scopeOk(p)||!uuid(p.grantId)||!slug(p.environment)||!slug(p.accessRevision))return null;
   const r=one(await run(GRANT_SQL,[p.grantId,p.issuer,p.audience,p.environment,...scopeParams(p),p.accessRevision],o));
   if(!r)return null;
   return Object.freeze({issuer:r.issuer,audience:r.audience,environment:r.environment,grantId:r.grant_id,tenant:r.tenant_id,store:r.store_id,
    stay:r.stay_id,channel:r.channel,profile:r.profile,versionId:r.version_id,accessRevision:r.access_revision,
    verified:r.verified===true,current:r.current===true,expiresAt:iso(r.expires_ms)});
  },
  async readCurrentEvidence(scope,o){
   if(!scopeOk(scope))return null;
   const r=one(await run(EVIDENCE_SQL,scopeParams(scope),o));
   if(!r)return null;
   return Object.freeze({...Object.fromEntries(scopeKeys.map(k=>[k,scope[k]])),
    verified:r.verified===true,current:r.current===true,placementApproved:r.placement_approved===true,
    appearanceVerified:r.appearance_verified===true,regionVerified:r.region_verified===true,evidenceRevision:r.evidence_revision,
    policyRevision:r.policy_revision,settingsRevision:r.settings_revision,sourceKind:r.source_kind,configurationSha:r.configuration_sha??null,
    masterSourceSha:r.master_source_sha,backgroundSha:r.background_sha,sourceRevision:r.source_revision,publicationRevision:r.publication_revision,
    mediaRevision:r.media_revision,custodySeq:text(r.custody_seq),snapshotRevision:text(r.snapshot_revision),snapshotSha:r.snapshot_sha,
    expiresAt:iso(r.expires_ms)});
  },
  // Only the runtime's own fenced lookup is accepted, and it runs through the
  // service wrapper with the same twelve bound parameters.
  async queryPrimary(sql,params,o){
   if(sql!==PRIMARY_LOOKUP_SQL||!Array.isArray(params)||params.length!==12)throw Error("primary statement refused");
   const bound=Number.isInteger(o?.statementTimeoutMs)&&o.statementTimeoutMs>=1?o.statementTimeoutMs:statementTimeoutMs;
   return run(LOOKUP_SERVICE_SQL,params,o,bound);
  },
  async readVerifiedMapping(s,o){
   if(!scopeOk(s))return null;
   const r=one(await run(MAPPING_SQL,scopeParams(s),o));
   if(!r)return null;
   return Object.freeze({...Object.fromEntries(scopeKeys.map(k=>[k,s[k]])),verified:r.verified===true,current:r.current===true,
    upstreamTenantId:r.upstream_tenant_id,upstreamRooftopId:r.upstream_rooftop_id,mappingRevision:r.mapping_revision,expiresAt:iso(r.expires_ms)});
  },
  async readAuthorityRows(pin,o){
   if(!pin||!uuid(pin.tenantId)||!uuid(pin.rooftopId)||pin.app!=="autolabels")return [];
   const rows=await run(BILLING_SQL,[pin.tenantId,pin.rooftopId,pin.app],o);
   if(!Array.isArray(rows))return null;
   return rows.map(r=>Object.freeze({authority:r.authority,verified:r.verified===true,current:r.current===true,tenantId:r.tenant_id,
    rooftopId:r.rooftop_id,app:r.app,tenantActive:r.tenant_active===true,rooftopActive:r.rooftop_active===true,status:r.status,
    subscriptionRevision:r.subscription_revision,rooftopGrantRevision:r.rooftop_grant_revision,
    productIds:Array.isArray(r.product_ids)?[...r.product_ids]:null,
    currentPeriodEnd:iso(r.current_period_end_ms),grantExpiresAt:iso(r.grant_expires_ms)}));
  }
 });
}

// MARKETPASS_MEDIA_PROOF_KEYS (trusted server config, never committed): a JSON
// object mapping each deployment environment to {keyId, secret}, secret hex of
// 32 to 128 bytes. Two environments sharing a secret or a key id, or anything
// malformed, is null: a proof minted for one environment must never verify in
// another.
const HEX=/^(?:[0-9a-f]{2}){32,128}$/;
export function parseMediaProofKeys(textValue){
 try{
  if(typeof textValue!=="string"||textValue.length>8192)return null;
  const o=JSON.parse(textValue);
  if(!o||typeof o!=="object"||Array.isArray(o))return null;
  const envs=Object.keys(o);
  if(envs.length<1||envs.length>8)return null;
  const keys=new Set(),ids=new Set(),out=new Map();
  for(const env of envs){
   const k=o[env];
   if(!slug(env)||!k||typeof k!=="object"||Array.isArray(k)||Object.keys(k).length!==2||!slug(k.keyId)||typeof k.secret!=="string")return null;
   const hex=k.secret.toLowerCase();
   if(!HEX.test(hex))return null;
   if(keys.has(hex)||ids.has(k.keyId))return null;
   keys.add(hex);ids.add(k.keyId);
   out.set(env,Object.freeze({keyId:k.keyId,secret:Uint8Array.from(hex.match(/../g),b=>parseInt(b,16))}));
  }
  return out;
 }catch{return null;}
}

// Verifier config for createSignedMediaRequestVerifier in one explicit
// environment: that environment's key only.
export function mediaProofVerifierConfig(keyring,environment){
 const k=keyring instanceof Map&&slug(environment)?keyring.get(environment):undefined;
 if(!k)return {enabled:false};
 return {enabled:true,audience:MEDIA_AUDIENCE,environment,secret:Uint8Array.from(k.secret)};
}

// The trusted issuer. It mints a proof only for a grant the database reports
// current for exactly these claims, in the configured environment, with that
// environment's key. A proof is not a grant; the verifier re-reads the grant.
export function createMediaProofIssuer({keyring,environment},{readCurrentGrant,now}){
 const k=keyring instanceof Map&&slug(environment)?keyring.get(environment):undefined;
 const live=!!k&&typeof readCurrentGrant==="function"&&typeof now==="function";
 return async function issue({grantId,tenant,store,stay,profile,versionId,accessRevision,method,ttlMs=20000},o){
  if(!live||!Number.isSafeInteger(ttlMs)||ttlMs<1000||ttlMs>30000)return null;
  try{
   const issuedMs=now();
   const claims={issuer:"autolabels-server",audience:MEDIA_AUDIENCE,environment,grantId,tenant,store,stay,channel:"marketpass",profile,versionId,
    accessRevision,method,issuedMs,expiresMs:issuedMs+ttlMs};
   const g=await readCurrentGrant(Object.freeze({...claims}),o);
   if(!g||g.verified!==true||g.current!==true||g.environment!==environment||g.grantId!==grantId||g.accessRevision!==accessRevision||
    !["tenant","store","stay","channel","profile","versionId"].every(x=>g[x]===claims[x]))return null;
   const capped=Math.min(claims.expiresMs,Date.parse(g.expiresAt));
   if(!(capped>issuedMs))return null;
   return await signMediaRequestProof(Uint8Array.from(k.secret),{...claims,expiresMs:capped},()=>issuedMs);
  }catch{return null;}
 };
}
