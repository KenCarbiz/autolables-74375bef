// Server-only runtime composition candidate. No HTTP endpoint, DB login,
// provider call, environment lookup, or production grant.
import {createPrivateMediaGateway} from "./private-media-gateway.mjs";

const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const digest=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const token=v=>typeof v==="string"&&v.length>=1&&v.length<=256&&!/[\x00-\x1f\x7f]/.test(v);
const revision=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
const profiles=["wide-16x9","compact-4x3","landscape-4x3","landscape-3x2","square-1x1","ultrawide-3440x1440"];
const scopeKeys=["tenant","store","stay","channel","profile","versionId"];
const exactScope=(a,b)=>scopeKeys.every(k=>a[k]===b[k]);
const scopeOf=o=>Object.freeze(Object.fromEntries(scopeKeys.map(k=>[k,o[k]])));
const time=v=>typeof v==="string"?Date.parse(v):NaN;
const toRevision=v=>typeof v==="bigint"?v.toString():typeof v==="number"&&Number.isSafeInteger(v)&&v>=0?String(v):v;
const toSize=v=>{const s=toRevision(v);return revision(s)&&BigInt(s)<=16777216n?Number(s):NaN};
// The gateway hands every port call {signal,timeoutMs}. Each authoritative
// port receives that signal so its transport or SQL statement is cancelled at
// the deadline; a port that ignores it is not a production adapter.
const live=o=>{if(o?.signal?.aborted)throw Error("media deadline");return Object.freeze({signal:o?.signal})};
const statementMs=o=>Number.isInteger(o?.timeoutMs)&&o.timeoutMs>=1?Math.min(o.timeoutMs,10000):2000;
// Exported so the server composition can refuse any other statement.
export const PRIMARY_LOOKUP_SQL=`SELECT tenant_id,store_id,stay_id,channel,profile,policy_revision,
 snapshot_revision::text,snapshot_sha,version_id,head_revision::text,rendition_id,object_sha,
 mime_type,byte_count::text,width,height,eligible_until,settings_revision,source_revision,
 publication_revision,media_revision,custody_seq::text
 FROM public.mp_private_rendition_lookup_candidate(
 $1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::text,$8::uuid,
 $9::text,$10::text,$11::text,$12::text)`;

// All ports must be provided by trusted server infrastructure. The local UI
// entitlement hook and browser claims are NOT authorities. Initial candidate
// deliberately supports only MarketPASS; AutoFilm and other channels deny.
export function createMarketpassDeliveryRuntime(config,ports){
 const enabled=config?.enabled===true;
 const required=["verifyRequest","readBillingAuthority","readCurrentEvidence","queryPrimary","readPrivate","sha256","now"];
 if(!enabled||!required.every(k=>typeof ports?.[k]==="function")){
  return createPrivateMediaGateway({enabled:false},{});
 }
 const now=ports.now;
 const future=v=>Number.isFinite(time(v))&&time(v)>now();
 async function authorizeRequest(request,id,o){
  const r=await ports.verifyRequest(request,id,live(o));
  if(!r||r.verified!==true||r.current!==true||r.versionId!==id||r.channel!=="marketpass"||
   !["tenant","store","stay"].every(k=>uuid(r[k]))||!profiles.includes(r.profile)||
   !token(r.accessRevision)||!future(r.expiresAt))return null;
  const scope=scopeOf(r), accessRevision=r.accessRevision, accessExpiry=r.expiresAt;
  // Must be a current authoritative server read, not a cached UI gate or an
  // unverified email lookup. Both billing and evidence must bind this scope.
  const b=await ports.readBillingAuthority(scope,live(o));
  if(!b||!exactScope(b,scope)||b.verified!==true||b.current!==true||
   b.app!=="autolabels"||b.status!=="active"||!token(b.billingRevision)||!future(b.expiresAt))return null;
  const billingRevision=b.billingRevision,billingExpiry=b.expiresAt;
  const e=await ports.readCurrentEvidence(scope,live(o));
  if(!e||!exactScope(e,scope)||e.verified!==true||e.current!==true||
   e.placementApproved!==true||e.appearanceVerified!==true||e.regionVerified!==true||
   !token(e.evidenceRevision)||!token(e.policyRevision)||!/^mpc1:[0-9]+:[0-9]+:[0-9]+$/.test(e.settingsRevision)||
   !["factory","representative","actual-enhanced"].includes(e.sourceKind)||
   !(digest(e.configurationSha)||(e.sourceKind==="actual-enhanced"&&e.configurationSha===null))||
   !digest(e.masterSourceSha)||!digest(e.backgroundSha)||!digest(e.snapshotSha)||
   !["sourceRevision","publicationRevision","mediaRevision"].every(k=>token(e[k]))||
   !revision(e.custodySeq)||!revision(e.snapshotRevision)||e.snapshotRevision==="0"||
   !future(e.expiresAt))return null;
  const authorityExpiresAt=new Date(Math.min(time(accessExpiry),time(billingExpiry),time(e.expiresAt))).toISOString();
  if(!future(authorityExpiresAt))return null;
  const bound={tenant:scope.tenant,store:scope.store,stay:scope.stay,channel:scope.channel,profile:scope.profile,
   policyRevision:e.policyRevision,settingsRevision:e.settingsRevision,sourceKind:e.sourceKind,
   configurationSha:e.configurationSha,masterSourceSha:e.masterSourceSha,backgroundSha:e.backgroundSha,
   sourceRevision:e.sourceRevision,publicationRevision:e.publicationRevision,mediaRevision:e.mediaRevision,
   custodySeq:e.custodySeq,snapshotRevision:e.snapshotRevision,snapshotSha:e.snapshotSha};
  live(o);
  // The deadline is left out: the gateway compares it in order, not for equality.
  const scopeRevision=await ports.sha256(new TextEncoder().encode(JSON.stringify([
   "mp-runtime-binding-v1",id,scope.tenant,scope.store,scope.stay,scope.channel,scope.profile,
   accessRevision,billingRevision,e.evidenceRevision, ...Object.values(bound)
  ])));
  if(!digest(scopeRevision)||!future(authorityExpiresAt))return null;
  return Object.freeze({...bound,authorityExpiresAt,scopeRevision,current:true,entitled:true,channelAuthorized:true,placementApproved:true,appearanceVerified:true,regionVerified:true});
 }
 async function lookupCurrent(a,id,o){
  // Execute using a primary READ COMMITTED connection with separately
  // certified least privilege. Never use service-role RPC as a bypass.
  const rows=await ports.queryPrimary(PRIMARY_LOOKUP_SQL,[a.tenant,a.store,a.stay,a.channel,a.profile,a.policyRevision,
   a.settingsRevision,id,a.sourceKind,a.configurationSha,a.masterSourceSha,a.backgroundSha],
   Object.freeze({signal:live(o).signal,statementTimeoutMs:statementMs(o)}));
  if(!Array.isArray(rows)||rows.length!==1||!rows[0])return null;
  const r=rows[0];
  if(r.tenant_id!==a.tenant||r.store_id!==a.store||r.stay_id!==a.stay||r.channel!==a.channel||
   r.profile!==a.profile||r.policy_revision!==a.policyRevision||r.version_id!==id||
   r.settings_revision!==a.settingsRevision||r.source_revision!==a.sourceRevision||
   r.publication_revision!==a.publicationRevision||r.media_revision!==a.mediaRevision||
   toRevision(r.custody_seq)!==a.custodySeq||toRevision(r.snapshot_revision)!==a.snapshotRevision||
   r.snapshot_sha!==a.snapshotSha||!future(a.authorityExpiresAt))return null;
  const eligible=r.eligible_until instanceof Date?r.eligible_until.toISOString():r.eligible_until;
  if(!future(eligible))return null;
  return Object.freeze({tenant:r.tenant_id,store:r.store_id,stay:r.stay_id,channel:r.channel,profile:r.profile,
   policyRevision:r.policy_revision,snapshotRevision:toRevision(r.snapshot_revision),snapshotSha:r.snapshot_sha,
   versionId:r.version_id,headRevision:toRevision(r.head_revision),renditionId:r.rendition_id,
   objectSha:r.object_sha,mime:r.mime_type,byteCount:toSize(r.byte_count),width:r.width,height:r.height,
   eligibleUntil:new Date(Math.min(time(eligible),time(a.authorityExpiresAt))).toISOString(),
   settingsRevision:r.settings_revision,sourceRevision:r.source_revision,publicationRevision:r.publication_revision,
   mediaRevision:r.media_revision,custodySeq:toRevision(r.custody_seq)});
 }
 return createPrivateMediaGateway({enabled:true,portTimeoutMs:config.portTimeoutMs,requestTimeoutMs:config.requestTimeoutMs},{authorizeRequest,lookupCurrent,
  readPrivate:(tenant,key,options,o)=>ports.readPrivate(tenant,key,options,live(o)),sha256:bytes=>ports.sha256(bytes),now,
  ...(ports.cache?{cache:ports.cache}:{})});
}
