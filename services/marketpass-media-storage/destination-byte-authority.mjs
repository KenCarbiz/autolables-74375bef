// Server-only byte authority for destination delivery, over real SQL reads. The
// destination resolver and the runtime-authority ports decide eligibility; this
// port decides whether bytes may be served, from current primary reads only:
// the signed-request grant, delivery evidence,
// the fenced primary lookup, the rooftop billing mapping and billing authority.
// It returns opaque pins for the private gateway. It never reads or streams
// bytes, signs URLs, writes rows, publishes or dispatches generation.
// Customer Room is held: no read is issued for it.
import {DESTINATION_DELIVERY_CONTRACT} from "./destination-delivery.mjs";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
const specRoot=new URL("../../scripts/marketpass-media/",import.meta.url);
const profileBytes=readFileSync(new URL("native-screen-profiles-r2.pinned.json",specRoot));
const profileBlob=createHash("sha1").update("blob "+profileBytes.length+"\0").update(profileBytes).digest("hex");
if(profileBlob!=="8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c")throw Error("native manifest pin mismatch");
const pinnedProfiles=new Map(JSON.parse(profileBytes).profiles.map(p=>[p.id,p]));
const candidate=JSON.parse(readFileSync(new URL("composition-contract-v1.json",specRoot),"utf8")).device_profiles.clean_start_candidate;
if(candidate.native_manifest.git_blob!==profileBlob)throw Error("native contract pin mismatch");
const expectedStoredProfile=Object.freeze({...candidate.stored_profile_map});


const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const slug=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const isSignal=v=>v!==null&&typeof v==="object"&&typeof v.aborted==="boolean"&&typeof v.addEventListener==="function";
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const ms=v=>{const n=typeof v==="string"&&/^\d{13}$/.test(v)?Number(v):typeof v==="bigint"?Number(v):v;return Number.isSafeInteger(n)&&n>=1000000000000&&n<=9999999999999?n:NaN;};
const text=v=>typeof v==="bigint"?v.toString():typeof v==="number"&&Number.isSafeInteger(v)?String(v):v;

export const BYTE_CHANNELS=Object.freeze({
 marketpass:Object.freeze(["marketpass"]),
 inventory:Object.freeze(["website-vdp","website-srp","inventory-feed","my-domain-inventory"])
});
export const BYTE_AUDIENCE=Object.freeze({
 marketpass:"autolabels-private-marketpass-media",
 inventory:"autolabels-private-inventory-media"
});
export const BYTE_HELD_DESTINATIONS=Object.freeze({"customer-room":"customer-room-compositions-not-pinned"});
const DELIVERY_PROFILES=Object.freeze({"wide-16x9":[16,9],"compact-4x3":[4,3],"landscape-4x3":[4,3],"landscape-3x2":[3,2],"square-1x1":[1,1],"ultrawide-3440x1440":[43,18]});

const GRANT_SQL=`SELECT grant_id::text,issuer,audience,environment,tenant_id::text,store_id::text,stay_id::text,channel,profile,
 version_id::text,access_revision,verified,current,expires_ms::text
 FROM public.mp_media_request_grant_current($1::uuid,$2::text,$3::text,$4::text,$5::uuid,$6::uuid,$7::uuid,$8::text,$9::text,$10::uuid,$11::text)`;
const EVIDENCE_SQL=`SELECT verified,current,placement_approved,appearance_verified,region_verified,evidence_revision,policy_revision,
 settings_revision,source_kind,configuration_sha,master_source_sha,background_sha,custody_seq,snapshot_revision,snapshot_sha,expires_ms::text
 FROM public.mp_media_delivery_evidence($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::uuid)`;
const LOOKUP_SQL=`SELECT tenant_id::text,store_id::text,stay_id::text,channel,profile,version_id::text,head_revision::text,rendition_id::text,
 object_sha,mime_type,byte_count::text,width,height,(extract(epoch FROM eligible_until)*1000)::bigint::text AS eligible_ms,custody_seq::text,snapshot_revision::text,snapshot_sha
 FROM public.mp_private_rendition_lookup_service($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::text,$8::uuid,$9::text,$10::text,$11::text,$12::text)`;
const MAPPING_SQL=`SELECT upstream_tenant_id,upstream_rooftop_id::text,mapping_revision,verified,current,expires_ms::text
 FROM public.mp_media_billing_mapping($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::uuid)`;
const BILLING_SQL=`SELECT authority,verified,current,tenant_id,rooftop_id::text,app,status,product_ids,grant_expires_ms::text
 FROM public.mp_media_billing_authority($1::text,$2::uuid,$3::text)`;
export const DESTINATION_BYTE_SQL=Object.freeze({GRANT_SQL,EVIDENCE_SQL,LOOKUP_SQL,MAPPING_SQL,BILLING_SQL});

// nativeProfiles: the pinned native screen profile manifest rows. A destination
// device profile must have an explicit stored-profile mapping and belong to
// the requested destination. Equal aspect ratio is not authority.
export function createDestinationByteAuthority({execute,nativeProfiles,statementTimeoutMs=2000,now=Date.now}){
 if(typeof execute!=="function"||typeof now!=="function"||!Number.isInteger(statementTimeoutMs)||statementTimeoutMs<1||statementTimeoutMs>10000)throw new TypeError("destination byte authority");
 if(!Array.isArray(nativeProfiles)||!nativeProfiles.length)throw new TypeError("native profiles");
 const native=new Map();
 for(const p of nativeProfiles){
  if(!p||typeof p.id!=="string"||native.has(p.id)||!Number.isSafeInteger(p.width)||p.width<1||!Number.isSafeInteger(p.height)||p.height<1)throw new TypeError("native profiles");
  const pinned=pinnedProfiles.get(p.id);
  if(!pinned||pinned.width!==p.width||pinned.height!==p.height)throw new TypeError("native profile geometry");
  native.set(p.id,Object.freeze({width:p.width,height:p.height,family:pinned.family}));
 }
 const run=(sql,params,o)=>{
  if(!isSignal(o?.signal))throw Error("authority signal required");
  if(o.signal.aborted)throw Error("authority aborted");
  return execute(sql,params,Object.freeze({signal:o.signal,statementTimeoutMs}));
 };
 const one=rows=>Array.isArray(rows)&&rows.length===1&&rows[0]&&typeof rows[0]==="object"?rows[0]:null;
 const exactProfile=(destination,deviceProfile,deliveryProfile)=>{
  const n=native.get(deviceProfile);
  if(!n||!own(expectedStoredProfile,deviceProfile)||expectedStoredProfile[deviceProfile]!==deliveryProfile||candidate.excluded_initial_profiles.includes(deviceProfile))return false;
  return destination==="marketpass"?n.family==="marketpass-signature":destination==="inventory"&&["inventory-oem-classic","inventory-oem-signature"].includes(n.family);
 };

 return Object.freeze({async authorize(eligibility,scope,o){
  const out=(kind,reason,extra={})=>Object.freeze({kind,reason,contract:DESTINATION_DELIVERY_CONTRACT,bytesAuthorized:kind==="authorized",
   publicationAuthorized:false,generationAuthorized:false,paidDispatch:false,...extra});
  const deny=reason=>out("denied",reason);
  const s=scope;
  if(s&&own(BYTE_HELD_DESTINATIONS,s.destination))return out("held",BYTE_HELD_DESTINATIONS[s.destination]);
  if(!s||!own(BYTE_CHANNELS,s.destination)||!BYTE_CHANNELS[s.destination].includes(s.channel))return deny("destination-channel");
  const e=eligibility;
  if(!e||e.kind!=="eligible"||e.contract!==DESTINATION_DELIVERY_CONTRACT||e.requiresRuntimeAuthority!==true||e.bytesAuthorized!==false||!sha(e.sha256)||!uuid(e.versionId))return deny("not-eligible");
  if(!["tenant","store","stay","versionId"].every(k=>uuid(s[k]))||s.versionId!==e.versionId||!own(DELIVERY_PROFILES,s.profile))return deny("scope");
  if(!exactProfile(s.destination,s.deviceProfile,s.profile))return deny("profile-not-native");
  const g=s.grant;
  if(!g||!uuid(g.grantId)||!slug(g.environment)||!slug(g.accessRevision))return deny("grant-required");
  const audience=BYTE_AUDIENCE[s.destination];
  const base=[s.tenant,s.store,s.stay,s.channel,s.profile,s.versionId];
  try{
   const gr=one(await run(GRANT_SQL,[g.grantId,"autolabels-server",audience,g.environment,...base,g.accessRevision],o));
   if(!gr||gr.verified!==true||gr.current!==true||gr.audience!==audience||gr.channel!==s.channel||gr.profile!==s.profile||gr.version_id!==s.versionId)return deny("grant");
   const ev=one(await run(EVIDENCE_SQL,base,o));
   if(!ev||ev.verified!==true||ev.current!==true||ev.placement_approved!==true||ev.appearance_verified!==true||ev.region_verified!==true)return deny("evidence");
   const rows=await run(LOOKUP_SQL,[...base.slice(0,5),ev.policy_revision,ev.settings_revision,s.versionId,ev.source_kind,ev.configuration_sha??null,ev.master_source_sha,ev.background_sha],o);
   const lk=one(rows);
   if(!lk)return deny("lookup");
   if(lk.tenant_id!==s.tenant||lk.store_id!==s.store||lk.stay_id!==s.stay||lk.channel!==s.channel||lk.profile!==s.profile||lk.version_id!==s.versionId)return deny("lookup-scope");
   // The resolver's approved digest must be the exact object the primary lookup serves.
   if(!sha(lk.object_sha)||lk.object_sha!==e.sha256)return deny("digest-mismatch");
   if(text(lk.custody_seq)!==text(ev.custody_seq)||text(lk.snapshot_revision)!==text(ev.snapshot_revision)||lk.snapshot_sha!==ev.snapshot_sha)return deny("evidence-stale");
   const nativeTarget=native.get(s.deviceProfile);
   if(lk.width!==nativeTarget.width||lk.height!==nativeTarget.height)return deny("native-dimensions");
   const mp=one(await run(MAPPING_SQL,base,o));
   if(!mp||mp.verified!==true||mp.current!==true||mp.upstream_tenant_id!==s.tenant||!uuid(mp.upstream_rooftop_id))return deny("billing-mapping");
   const bills=await run(BILLING_SQL,[s.tenant,mp.upstream_rooftop_id,"autolabels"],o);
   const b=one(bills);
   if(!b||b.verified!==true||b.current!==true||b.status!=="active"||b.rooftop_id!==mp.upstream_rooftop_id||!Array.isArray(b.product_ids)||!b.product_ids.includes("autolabels"))return deny("billing");
   const t=now();
   const until=Math.min(ms(gr.expires_ms),ms(ev.expires_ms),ms(lk.eligible_ms),ms(mp.expires_ms),ms(b.grant_expires_ms));
   if(!Number.isFinite(until)||!(until>t))return deny("expired");
   if(lk.mime_type!=="image/webp"||!Number.isSafeInteger(lk.width)||!Number.isSafeInteger(lk.height)||!/^[1-9][0-9]{0,8}$/.test(text(lk.byte_count)))return deny("object");
   return out("authorized","current",{destination:s.destination,channel:s.channel,deviceProfile:s.deviceProfile,profile:s.profile,
    versionId:s.versionId,renditionId:lk.rendition_id,sha256:lk.object_sha,mime:lk.mime_type,byteCount:Number(text(lk.byte_count)),
    width:lk.width,height:lk.height,evidenceRevision:ev.evidence_revision,expiresAt:new Date(until).toISOString()});
  }catch{
   return deny("authority-unavailable");
  }
 }});
}
