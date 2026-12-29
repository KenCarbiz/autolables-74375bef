// Server-only integrated delivery decision for Inventory, MarketPASS and
// Customer Room. Decides which approved asset a destination may show; it does
// not read bytes, sign URLs, write rows, publish, or dispatch generation. Every
// authority input must come from a current server read, never from the browser.
import {createHash} from "node:crypto";
import {lineageReachesHistorical,rootAttested} from "./historical-digest-gate.mjs";

const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const rev=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
const token=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);

// Destination -> composition family and the contract field that distinguishes
// its two background versions.
const DESTINATIONS=Object.freeze({
 "inventory":Object.freeze({family:"retail-inventory",pack:"retail-inventory-v1",axis:"building_angle"}),
 "marketpass":Object.freeze({family:"cinematic",pack:"signature-v1",axis:"scene"})
});
// Customer Room has its own cr-* canvases that the composition contract
// excludes from the approved compositions. It must not borrow MarketPASS
// profiles; it stays held until its scenes, profile mapping and layout reviews
// are pinned.
const HELD=Object.freeze({"customer-room":"customer-room-compositions-not-pinned"});
const REVISION_KEYS=["platform","rooftop","preferences","configuration","policy","season","head"];
const SOURCE_KINDS=["factory","actual-enhanced","representative"];
// Representative imagery for used and CPO stays ineligible in the initial
// program; enabling it needs its own authorization, not a policy flag.

export const DESTINATION_DELIVERY_CONTRACT="mp-destination-delivery-1.0.0-candidate";

export function createDestinationResolver(contract,historical,trust=null){
 if(!contract||contract.schema!=="mp-composition-contract-v1"||!Array.isArray(contract.compositions)||!contract.device_profiles?.by_family)throw Error("composition contract");
 if(!historical||historical.ok!==true||typeof historical.isHistorical!=="function"||!(historical.size>0))throw Error("historical digest gate");
 const plan={};
 for(const [dest,d] of Object.entries(DESTINATIONS)){
  const comps=contract.compositions.filter(c=>c.family===d.family);
  const versions=[...new Set(comps.map(c=>c[d.axis]))];
  const profiles=contract.device_profiles.by_family[d.family];
  // Two background versions per destination is a product requirement; a
  // contract revision that changes that must be reviewed, not absorbed.
  if(versions.length!==2||!versions.every(token)||!Array.isArray(profiles)||!profiles.length)throw Error("destination "+dest);
  plan[dest]=Object.freeze({...d,versions:Object.freeze(versions),profiles:Object.freeze([...profiles]),
   codes:Object.freeze(Object.fromEntries(versions.map(v=>[v,Object.freeze(comps.filter(c=>c[d.axis]===v).map(c=>c.code))])))});
 }
 Object.freeze(plan);
 const blocked=(...ds)=>ds.some(d=>d!==null&&d!==undefined&&historical.isHistorical(d));

 function resolve(request,authority){
  const out=(kind,reason,extra={})=>Object.freeze({kind,reason,...extra,contract:DESTINATION_DELIVERY_CONTRACT,bytesAuthorized:false,requiresRuntimeAuthority:true,publicationAuthorized:false,generationAuthorized:false,paidDispatch:false});
  const deny=reason=>out("denied",reason);
  const r=request;
  if(r&&own(HELD,r.destination))return out("held",HELD[r.destination]);
  if(!r||!own(plan,r.destination))return deny("unknown-destination");
  const p=plan[r.destination];
  if(!p.versions.includes(r.backgroundVersion))return deny("unknown-background-version");
  if(!p.codes[r.backgroundVersion].includes(r.compositionCode))return deny("composition-not-in-version");
  // Exact device profile only: the contract forbids substituting another one.
  if(!p.profiles.includes(r.deviceProfile))return deny("device-profile-not-in-family");

  const a=authority;
  if(!a||a.verified!==true||a.current!==true||!["tenant","store","stay"].every(k=>uuid(a[k]))||typeof a.vin!=="string"||!/^[A-HJ-NPR-Z0-9]{17}$/.test(a.vin))return deny("authority");
  if(!["new","used","cpo"].includes(a.condition))return deny("condition");
  if(!a.revisions||!REVISION_KEYS.every(k=>rev(a.revisions[k])))return deny("revisions");
  if(a.inStock!==true||a.custodyVerified!==true||a.subscribed!==true)return deny("stay-not-deliverable");
  if(a.destinations?.[r.destination]!==true)return deny("destination-disabled");

  const cacheKey=createHash("sha256").update(JSON.stringify([DESTINATION_DELIVERY_CONTRACT,a.tenant,a.store,a.stay,a.vin,a.condition,
   r.destination,r.backgroundVersion,r.compositionCode,r.deviceProfile,...REVISION_KEYS.map(k=>a.revisions[k]),
   a.head?.versionId??null,a.policy?.revision??null])).digest("hex");

  const fallback=reason=>{
   const ph=a.fallbacks?.actualPhoto, ns=a.fallbacks?.neutral;
   if(ph&&ph.authorized===true&&ph.tenant===a.tenant&&ph.store===a.store&&ph.stay===a.stay&&ph.vin===a.vin&&sha(ph.sha256)&&!blocked(ph.sha256))
    return out("fallback",reason,{source:"authorized-actual-vin-photo",sha256:ph.sha256,cacheKey});
   if(ns&&ns.approved===true&&ns.current===true&&ns.family===p.family&&ns.deviceProfile===r.deviceProfile&&sha(ns.sha256)&&!blocked(ns.sha256)&&
    (ns.tenant===null||ns.tenant===a.tenant))
    return out("fallback",reason,{source:"approved-neutral-scenery",sha256:ns.sha256,cacheKey});
   return out("missing",reason,{source:null,sha256:null,cacheKey});
  };

  const h=a.head;
  if(!h)return fallback("no-head");
  if(!uuid(h.versionId)||!rev(h.revision)||h.revision!==a.revisions.head)return deny("head-stale");
  // Suppress withdraws every image from the slot; original restores the
  // dealer's own photo through the normal fallback order.
  if(h.action==="suppress")return out("missing","head-suppress",{source:null,sha256:null,cacheKey});
  if(h.action==="original")return fallback("head-original");
  if(!["assign","rollback"].includes(h.action))return deny("head-action");
  if(h.retired===true)return fallback("head-retired");
  const s=h.asset;
  if(!s)return fallback("no-asset");
  if(s.tenant!==a.tenant||s.store!==a.store||s.stay!==a.stay||s.vin!==a.vin)return deny("cross-scope-asset");
  if(s.family!==p.family||s.pack!==p.pack||s.compositionCode!==r.compositionCode||s.deviceProfile!==r.deviceProfile||s.backgroundVersion!==r.backgroundVersion)return fallback("asset-not-for-slot");
  if(!sha(s.sha256)||!sha(s.backgroundSha)||!(s.sourceSha===null||sha(s.sourceSha))||!Array.isArray(s.lineage)||!s.lineage.every(sha))return deny("asset-digests");
  // Historical artwork is refused on every digest it carries, approved or not.
  if(blocked(s.sha256,s.backgroundSha,s.sourceSha,...s.lineage))return fallback("historical-artwork");
  // Transitive: every parent of every digest must be a known record, and none may reach historical artwork.
  if(s.ancestry===null||typeof s.ancestry!=="object"||Array.isArray(s.ancestry))return fallback("lineage-unverified");
  // A parentless digest is a clean root only with its server attestation (provider receipt, or a registry pin equal to it).
  const att=s.rootAttestations;
  if(att===null||typeof att!=="object"||Array.isArray(att))return fallback("lineage-unverified");
  const roots=[s.sha256,s.backgroundSha,...(s.sourceSha===null?[]:[s.sourceSha]),...s.lineage];
  const walked=lineageReachesHistorical(historical,roots,d=>own(s.ancestry,d)?s.ancestry[d]:null,{rootAttested:d=>own(att,d)&&rootAttested(att[d],d,trust)});
  if(!walked.clean)return fallback(walked.reason==="lineage-reaches-historical-artwork"?"historical-artwork":"lineage-unverified");
  // A calibration candidate is private evidence for a render check, never deliverable artwork.
  if(s.calibrationOnly!==false)return fallback("calibration-only");
  if(s.approved!==true||s.current!==true||!uuid(s.approvedBy)||!uuid(s.intakeBy)||s.approvedBy===s.intakeBy||!token(s.approvalRevision))return fallback("not-approved");
  if(s.rightsCurrent!==true||s.verifiedBytes!==true)return fallback("asset-not-verified");
  if(!SOURCE_KINDS.includes(s.sourceKind))return deny("source-kind");

  const pol=a.policy||{};
  if(a.condition==="new"){
   // New vehicles get factory artwork only for an exact, evidence-backed match.
   if(s.sourceKind!=="factory"||pol.factoryAllowed!==true||s.appearanceVerified!==true||!sha(s.configurationSha)||s.configurationSha!==a.configurationSha)return fallback("new-exact-match-required");
  }else{
   if(a.condition==="cpo"&&pol.cpoAllowed!==true)return fallback("cpo-not-permitted");
   if(s.sourceKind==="factory")return fallback("factory-not-for-preowned");
   if(s.sourceKind==="actual-enhanced"&&(pol.actualAllowed!==true||s.actualStayVerified!==true))return fallback("actual-not-permitted");
   if(s.sourceKind==="representative")return fallback("representative-not-authorized");
  }
  // Eligibility only: bytes still require the destination's runtime authority
  // (verified request, billing and evidence reads) at the gateway.
  return out("eligible","approved",{source:s.sourceKind,sha256:s.sha256,versionId:h.versionId,headRevision:h.revision,cacheKey});
 }
 return Object.freeze({plan,resolve});
}
