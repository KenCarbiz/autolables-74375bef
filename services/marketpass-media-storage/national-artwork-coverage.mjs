// Offline coverage planning only. Inputs are operator-controlled evidence, NOT
// browser claims. No provider dispatch, catalog mutation, approval or publication.
// A decoded archive report does not prove visual identity, license or delivery rights.
import {planRegionalLibrary} from "./regional-library-plan.mjs";

const PACKS=["marketpass","customer-room","showroom-backgrounds"];
const KINDS=["oem-reference","composite-hero","device-export","composite-master","background-candidate","design-reference","transparent-master"];
const VERIFIED=["byte-verified-review-required","metadata-review"];
const HOLDS=["identity-mismatch","pixel-budget-exceeded","format-mismatch","dimension-mismatch","animation-hold","orientation-hold","transparency-hold","native-profile-mismatch","decode-hold","size-hold","read-hold"];
const PROFILES={"wide-16x9":[16,9],"compact-4x3":[4,3],"landscape-4x3":[4,3],"landscape-3x2":[3,2],"square-1x1":[1,1],"ultrawide-3440x1440":[43,18]};
const FAMILIES=["signature-v1","retail-inventory-v1","retail-marketing-v1"];
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const token=v=>typeof v==="string"&&v.length>0&&v.length<=256&&v.trim()===v&&!/[\x00-\x1f\x7f]/.test(v);
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const exact=(o,ks)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>own(o,k));
const dim=(w,h)=>Number.isInteger(w)&&Number.isInteger(h)&&w>0&&h>0&&w<=16384&&h<=16384&&w*h<=40000000;
const native=(r,p)=>own(PROFILES,p)&&dim(r.width,r.height)&&Math.abs(r.height*PROFILES[p][0]-r.width*PROFILES[p][1])<=PROFILES[p][0];
const iso=v=>{try{return typeof v==="string"&&new Date(v).toISOString()===v;}catch{return false;}};
const key=(pack,id)=>JSON.stringify([pack,id]);
const sum=(xs,f)=>xs.reduce((n,x)=>n+Number(f(x)),0);

function reconcile(manifests,audits){
 if(!exact(manifests,PACKS)||!audits||typeof audits!=="object"||Array.isArray(audits)||!Object.keys(audits).every(k=>PACKS.includes(k)))throw Error("archive-input");
 const index=new Map(),inventory=[];
 for(const pack of PACKS){
  const m=manifests[pack],a=audits[pack];
  if(!m||m.schema!=="mp-archive-audit-input-v1"||m.production_eligible!==false||!Array.isArray(m.records)||m.records.length<1||m.records.length>20000)throw Error("manifest");
  const seenIds=new Set(),seenPaths=new Set();
  const records=m.records.map(r=>{
   if(!r||!token(r.id)||!token(r.path)||!sha(r.sha256)||!dim(r.width,r.height)||!KINDS.includes(r.kind)||(r.profile!==null&&r.profile!==undefined&&!own(PROFILES,r.profile))||seenIds.has(r.id)||seenPaths.has(r.path.toLowerCase()))throw Error("manifest-record");
   seenIds.add(r.id);seenPaths.add(r.path.toLowerCase());return r;
  });
  const inspected=a!==null&&a!==undefined;
  const reports=new Map();
  if(inspected){
   if(a.schema!=="mp-archive-audit-v1"||a.expected_records!==records.length||a.production_eligible!==0||a.rights_verified!==false||a.appearance_verified!==false||a.archive_modified!==false||!Array.isArray(a.records)||a.records.length!==records.length||!Array.isArray(a.unlisted_image_paths)||a.unlisted_image_paths.length>20000||!a.unlisted_image_paths.every(token))throw Error("audit-report");
   for(const r of a.records){
    if(!r||!seenIds.has(r.id)||reports.has(r.id)||r.production_eligible!==false||!["missing",...VERIFIED,...HOLDS].includes(r.status))throw Error("audit-record");
    reports.set(r.id,r);
   }
  }
  const rows=records.map(r=>{
   const q=reports.get(r.id);
   if(q&&(q.path!==r.path||q.kind!==r.kind||q.expected_sha256!==r.sha256||(q.profile??null)!==(r.profile??null)))throw Error("audit-manifest-mismatch");
   const verified=!!q&&VERIFIED.includes(q.status);
   if(verified&&(q.actual_sha256!==r.sha256||q.width!==r.width||q.height!==r.height||q.orientation!==1||!Number.isInteger(q.byte_count)||q.byte_count<1||q.byte_count>52428800||(r.byte_count!=null&&r.byte_count!==q.byte_count)||q.metadata_present!==(q.status==="metadata-review")))throw Error("audit-byte-mismatch");
   const state=!q?"uninspected":q.status==="missing"?"missing":q.status==="metadata-review"?"metadata-review":verified?"byte-verified-review-required":"held";
   const entry={pack,id:r.id,path:r.path,kind:r.kind,sha:r.sha256,width:r.width,height:r.height,profile:r.profile??null,legacyReview:r.review_state??null,state};
   index.set(key(pack,r.id),entry);return entry;
  });
  const observedCounts=inspected?Object.fromEntries([...new Set(a.records.map(r=>r.status))].sort().map(s=>[s,sum(a.records,r=>r.status===s)])):null;
  if(inspected&&(!a.counts||typeof a.counts!=="object"||Object.keys(a.counts).length!==Object.keys(observedCounts).length||!Object.entries(observedCounts).every(([s,n])=>a.counts[s]===n)))throw Error("audit-counts");
  inventory.push({pack,expected:rows.length,inspected,byteVerified:inspected?sum(rows,r=>VERIFIED.includes(r.state)):null,readyForReview:inspected?sum(rows,r=>r.state==="byte-verified-review-required"):null,metadataReview:inspected?sum(rows,r=>r.state==="metadata-review"):null,missing:inspected?sum(rows,r=>r.state==="missing"):null,held:inspected?sum(rows,r=>r.state==="held"):null,unlisted:inspected?a.unlisted_image_paths.length:null});
 }
 return {index,inventory};
}

const vehicleKeys=["tenant","store","stay","vin","condition","sourceKind","configurationSha","appearanceSha","actualPhotoSha","family","profile","lighting","backgroundSha","compositionSha"];
const vehicleValid=r=>r&&["tenant","store","stay"].every(k=>uuid(r[k]))&&typeof r.vin==="string"&&/^[A-HJ-NPR-Z0-9]{17}$/.test(r.vin)&&FAMILIES.includes(r.family)&&own(PROFILES,r.profile)&&["daylight","dusk"].includes(r.lighting)&&(r.family==="signature-v1"||r.lighting==="daylight")&&sha(r.backgroundSha)&&sha(r.compositionSha)&&
 (r.condition==="new"&&r.sourceKind==="factory"&&sha(r.configurationSha)&&sha(r.appearanceSha)&&r.actualPhotoSha===null||
 ["used","cpo"].includes(r.condition)&&(r.sourceKind==="actual-enhanced"&&r.configurationSha===null&&r.appearanceSha===null&&sha(r.actualPhotoSha)||r.sourceKind==="representative"&&sha(r.configurationSha)&&sha(r.appearanceSha)&&r.actualPhotoSha===null));
const vehicleKey=r=>JSON.stringify(vehicleKeys.map(k=>r[k]));

export function buildNationalArtworkCoverage({manifests,audits={},reviewedAssets=[],regionalRequests=null,vehicleRequests=null,asOf}={}){
 const hold=reason=>({state:"hold",reason,inventory:null,regional:null,vehicles:null,paidDispatch:false,publicationAuthorized:false});
 if(!iso(asOf)||!Array.isArray(reviewedAssets)||reviewedAssets.length>10000||regionalRequests!==null&&(!Array.isArray(regionalRequests)||regionalRequests.length>2000)||vehicleRequests!==null&&(!Array.isArray(vehicleRequests)||vehicleRequests.length>10000))return hold("invalid-input");
 try{
  const {index,inventory}=reconcile(manifests,audits),eligible=[],rejections=[],identities=new Set();
  for(const a of reviewedAssets){
   if(!a||!uuid(a.id)||!uuid(a.tenant)||!PACKS.includes(a.pack)||!token(a.recordId)||!sha(a.sha)||!token(a.reviewRevision))return hold("invalid-review");
   const unique=JSON.stringify([a.tenant,a.id]);
   if(identities.has(unique))return hold("duplicate-review");
   identities.add(unique);
   const r=index.get(key(a.pack,a.recordId));
   let reason=null;
   if(!r||r.sha!==a.sha)reason="archive-link-mismatch";
   else if(r.state!=="byte-verified-review-required")reason="physical-or-metadata-review-required";
   else if(["oem-reference","design-reference","transparent-master"].includes(r.kind)||r.legacyReview==="hold-baked-oem-mark")reason="reference-or-held-source";
   else if(a.current!==true||a.approved!==true||a.rightsCurrent!==true||a.visualVerified!==true||a.geometryVerified!==true||!iso(a.rightsUntil)||Date.parse(a.rightsUntil)<=Date.parse(asOf))reason="review-or-rights-unverified";
   else if(!FAMILIES.includes(a.family)||!["daylight","dusk"].includes(a.lighting)||a.family!=="signature-v1"&&a.lighting!=="daylight"||!native(r,a.profile)||r.profile!==null&&r.profile!==a.profile)reason="native-profile-unverified";
   else if(a.kind==="background"&&(r.kind!=="background-candidate"||!["infiniti","hyundai","nissan","volkswagen"].includes(a.oem)||!["inventory","marketpass","customer-room"].includes(a.destination)||a.destination==="inventory"&&a.season!=="master"||!token(a.geometry)||!token(a.region)||!["master","spring","summer","fall","winter"].includes(a.season)||!["neutral","snow-free","snow"].includes(a.scene)||a.region==="universal"&&(a.season!=="master"||a.scene!=="neutral")||a.region!=="universal"&&a.scene==="neutral"))reason="background-evidence-mismatch";
   else if(a.kind==="vehicle"&&(!["composite-hero","composite-master","device-export"].includes(r.kind)||!vehicleValid(a)||a.identityVerified!==true||a.sourceVerified!==true||a.sourceKind==="representative"&&a.representativeApproved!==true))reason="vehicle-evidence-mismatch";
   else if(!["background","vehicle"].includes(a.kind))reason="unsupported-review-kind";
   if(reason)rejections.push({id:a.id,tenant:a.tenant,reason});else eligible.push({...a});
  }
  // These are evidence-backed planning candidates, not authorization to deliver.
  const regional=regionalRequests===null?null:planRegionalLibrary({requests:regionalRequests,assets:eligible.filter(a=>a.kind==="background"),asOf});
  if(regional?.state==="hold")return hold("regional-"+regional.reason);
  let vehicles=null;
  if(vehicleRequests!==null){
   const seen=new Set(),matches=new Map(),rows=[];
   for(const a of eligible.filter(a=>a.kind==="vehicle")){
    const k=vehicleKey(a),list=matches.get(k)??[];list.push(a.id);matches.set(k,list);
   }
   for(const r of vehicleRequests){
    if(!vehicleValid(r))return hold("invalid-vehicle-demand");
    const k=vehicleKey(r);
    if(seen.has(k))return hold("duplicate-vehicle-demand");seen.add(k);
    const base={tenant:r.tenant,store:r.store,stay:r.stay,vin:r.vin,condition:r.condition,sourceKind:r.sourceKind,family:r.family,profile:r.profile,lighting:r.lighting};
    if(r.current!==true||r.inStock!==true||r.entitled!==true||r.enabled!==true||r.preparationAllowed!==true||r.sourceVerified!==true||r.identityVerified!==true||r.sourceKind==="representative"&&r.representativeApproved!==true){rows.push({...base,state:"not-eligible",assetId:null});continue;}
    const ids=matches.get(k)??[];
    rows.push({...base,state:ids.length===1?"covered-for-review":ids.length>1?"review-conflict":"artwork-gap",assetId:ids.length===1?ids[0]:null});
   }
   vehicles={rows,counts:{demand:rows.length,covered:sum(rows,r=>r.state==="covered-for-review"),gaps:sum(rows,r=>r.state==="artwork-gap"),conflicts:sum(rows,r=>r.state==="review-conflict"),notEligible:sum(rows,r=>r.state==="not-eligible")}};
  }
  const inspected=inventory.filter(x=>x.inspected);
  return {state:"planned",asOf,inventory:{packs:inventory,expected:inventory.reduce((n,x)=>n+x.expected,0),inspectedPacks:inspected.length,verifiedInInspectedPacks:inspected.length?inspected.reduce((n,x)=>n+x.byteVerified,0):null,complete:inspected.length===PACKS.length},review:{acceptedPlanningCandidates:eligible.length,rejections},regional,vehicles,liveEligibleCoverage:null,paidDispatch:false,publicationAuthorized:false};
 }catch(e){return hold(typeof e?.message==="string"&&/^[a-z-]{1,60}$/.test(e.message)?e.message:"evidence-invalid");}
}
