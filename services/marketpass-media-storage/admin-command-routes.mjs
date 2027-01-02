// Isolated server candidate. Same-origin routes for the Super Admin Image
// Intelligence Command Center and the Dealer Image Studio document. Not mounted
// on any hosted route.
//
// The only browser input that carries authority is the bearer session. It is
// verified by the trusted auth port and then forwarded unchanged to ports.rpc,
// which calls the PostgreSQL function AS THAT USER (Supabase user-scoped client),
// so every function decides for itself: the command center functions require
// the platform Super Admin role, the studio functions require store membership
// (save: a dealer administrator). The settings routes are scoped by the database
// to the caller's own rooftops or group, and the review routes to an
// independent reviewer. No role, tenant or capability is taken from
// the request body; the body only carries the command's own arguments, each
// validated here for shape before the call and again by the database.
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const rev=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(v);
const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const text=(v,max)=>typeof v==="string"&&v.trim().length>=1&&v.length<=max;
const bool=v=>v===true||v===false;
const obj=v=>!!v&&typeof v==="object"&&!Array.isArray(v);
const iso=v=>typeof v==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?Z$/.test(v)&&Number.isFinite(Date.parse(v));
const exact=(o,keys)=>obj(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const kinds=["master","background","rendition"];
const nul=(v,test)=>v===null||test(v);
const int=(v,max)=>Number.isInteger(v)&&v>=1&&v<=max;
const layouts=(v,min)=>Array.isArray(v)&&v.length>=min&&v.length<=8&&v.every(x=>typeof x==="string"&&/^0[1-8]-[a-z]+$/.test(x))&&new Set(v).size===v.length;
const why=v=>text(v,256);
const ref=v=>text(v,256)&&v.trim().length>=3;
const SETTING_MODES=["newMode","usedMode","cpoMode","seasonMode"],SETTING_FLAGS=["newEligible","usedEligible","cpoEligible"];
// A settings document names all seven settings; null means "inherit".
const settings=b=>exact(b,["expectedRevision","document","reason"])&&rev(b.expectedRevision)&&why(b.reason)&&exact(b.document,[...SETTING_MODES,...SETTING_FLAGS])&&
 SETTING_MODES.every(k=>nul(b.document[k],v=>text(v,32)))&&SETTING_FLAGS.every(k=>nul(b.document[k],bool));
const P="/api/marketpass/admin/";
const U="([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})";

// [method, pattern, rpc name, argument builder (returns null when invalid)]
const ROUTES=[
 ["GET",new RegExp(`^${P}command-center/state$`),"mp_admin_command_center",()=>({})],
 ["GET",new RegExp(`^${P}command-center/rooftops$`),"mp_admin_rooftops",()=>({})],
 ["GET",new RegExp(`^${P}command-center/artwork$`),"mp_admin_artwork_library",()=>({})],
 ["GET",new RegExp(`^${P}command-center/artwork/(master|background|rendition)/${U}$`),"mp_admin_artwork_detail",(_b,m)=>({p_kind:m[1],p_asset:m[2]})],
 ["GET",new RegExp(`^${P}command-center/diagnostics$`),"mp_admin_image_diagnostics",()=>({})],
 ["GET",new RegExp(`^${P}image-studio/${U}/document$`),"mp_dealer_image_studio",(_b,m)=>({p_store:m[1]})],
 ["GET",new RegExp(`^${P}image-studio/${U}/history$`),"mp_dealer_image_studio_history",(_b,m)=>({p_store:m[1],p_limit:50})],
 ["POST",new RegExp(`^${P}command-center/platform-controls$`),"mp_admin_set_platform_controls",b=>
  exact(b,["expectedRevision","flags","reason"])&&rev(b.expectedRevision)&&exact(b.flags,["enabled","preparation","paid_generation","delivery"])&&
  Object.values(b.flags).every(bool)&&text(b.reason,256)?{p_expected:b.expectedRevision,p_flags:b.flags,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/platform-policy$`),"mp_admin_set_platform_policy",b=>
  exact(b,["expectedRevision","policy","reason"])&&rev(b.expectedRevision)&&obj(b.policy)&&text(b.reason,256)?{p_expected:b.expectedRevision,p_policy:b.policy,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/emergency-shutdown$`),"mp_admin_emergency_shutdown",b=>
  exact(b,["expectedRevision","engage","confirm","reason"])&&rev(b.expectedRevision)&&bool(b.engage)&&(b.confirm===null||text(b.confirm,32))&&text(b.reason,256)
   ?{p_expected_policy:b.expectedRevision,p_engage:b.engage,p_confirm:b.confirm,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/rooftop-privilege$`),"mp_admin_set_rooftop_privilege",b=>
  exact(b,["tenantId","storeId","expectedRevision","action","reason"])&&uuid(b.tenantId)&&uuid(b.storeId)&&rev(b.expectedRevision)&&
  ["grant","suspend","revoke"].includes(b.action)&&text(b.reason,256)?{p_tenant:b.tenantId,p_store:b.storeId,p_expected:b.expectedRevision,p_action:b.action,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/rooftop-families$`),"mp_admin_set_rooftop_families",b=>
  exact(b,["tenantId","storeId","expectedRevision","cinematic","retailInventory","reason"])&&uuid(b.tenantId)&&uuid(b.storeId)&&rev(b.expectedRevision)&&
  bool(b.cinematic)&&bool(b.retailInventory)&&text(b.reason,256)
   ?{p_tenant:b.tenantId,p_store:b.storeId,p_expected:b.expectedRevision,p_cinematic:b.cinematic,p_retail:b.retailInventory,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/rooftop-controls$`),"mp_admin_set_rooftop_controls",b=>
  exact(b,["tenantId","storeId","platformRevision","expectedRevision","flags","reason"])&&uuid(b.tenantId)&&uuid(b.storeId)&&rev(b.platformRevision)&&
  rev(b.expectedRevision)&&obj(b.flags)&&Object.keys(b.flags).length===14&&Object.values(b.flags).every(bool)&&text(b.reason,256)
   ?{p_tenant:b.tenantId,p_store:b.storeId,p_platform_expected:b.platformRevision,p_expected:b.expectedRevision,p_flags:b.flags,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/artwork-approve$`),"mp_admin_artwork_approve",b=>
  exact(b,["tenantId","assetKind","assetId","expectedRevision","sha256","policyRevision","validUntil","evidence","reason"])&&uuid(b.tenantId)&&kinds.includes(b.assetKind)&&
  uuid(b.assetId)&&rev(b.expectedRevision)&&sha(b.sha256)&&text(b.policyRevision,128)&&iso(b.validUntil)&&text(b.evidence,256)&&text(b.reason,256)
   ?{p_tenant:b.tenantId,p_kind:b.assetKind,p_asset:b.assetId,p_expected:b.expectedRevision,p_digest:b.sha256,p_policy:b.policyRevision,p_valid_until:b.validUntil,p_evidence:b.evidence,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/artwork-revoke$`),"mp_admin_artwork_revoke",b=>
  exact(b,["tenantId","assetKind","assetId","expectedRevision","sha256","policyRevision","reason"])&&uuid(b.tenantId)&&kinds.includes(b.assetKind)&&uuid(b.assetId)&&
  rev(b.expectedRevision)&&sha(b.sha256)&&text(b.policyRevision,128)&&text(b.reason,256)
   ?{p_tenant:b.tenantId,p_kind:b.assetKind,p_asset:b.assetId,p_expected:b.expectedRevision,p_digest:b.sha256,p_policy:b.policyRevision,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/artwork-replace$`),"mp_admin_artwork_replace",b=>
  exact(b,["tenantId","assetKind","oldId","oldExpectedRevision","oldSha256","newId","newExpectedRevision","newSha256","policyRevision","validUntil","reason"])&&
  uuid(b.tenantId)&&kinds.includes(b.assetKind)&&uuid(b.oldId)&&rev(b.oldExpectedRevision)&&sha(b.oldSha256)&&uuid(b.newId)&&rev(b.newExpectedRevision)&&
  sha(b.newSha256)&&text(b.policyRevision,128)&&iso(b.validUntil)&&text(b.reason,256)
   ?{p_tenant:b.tenantId,p_kind:b.assetKind,p_old:b.oldId,p_old_expected:b.oldExpectedRevision,p_old_digest:b.oldSha256,p_new:b.newId,
     p_new_expected:b.newExpectedRevision,p_new_digest:b.newSha256,p_policy:b.policyRevision,p_valid_until:b.validUntil,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/artwork-rollback$`),"mp_admin_artwork_rollback",b=>
  exact(b,["tenantId","assetKind","replacementId","replacementExpectedRevision","previousId","previousExpectedRevision","previousSha256","policyRevision","validUntil","reason"])&&
  uuid(b.tenantId)&&kinds.includes(b.assetKind)&&uuid(b.replacementId)&&rev(b.replacementExpectedRevision)&&uuid(b.previousId)&&rev(b.previousExpectedRevision)&&
  sha(b.previousSha256)&&text(b.policyRevision,128)&&iso(b.validUntil)&&text(b.reason,256)
   ?{p_tenant:b.tenantId,p_kind:b.assetKind,p_replacement:b.replacementId,p_replacement_expected:b.replacementExpectedRevision,p_previous:b.previousId,
     p_previous_expected:b.previousExpectedRevision,p_previous_digest:b.previousSha256,p_policy:b.policyRevision,p_valid_until:b.validUntil,p_reason:b.reason}:null],
 ["GET",new RegExp(`^${P}command-center/compositions$`),"mp_admin_compositions",()=>({})],
 ["POST",new RegExp(`^${P}command-center/composition-enabled$`),"mp_admin_set_composition_enabled",b=>
  exact(b,["code","expectedRevision","enabled","reason"])&&typeof b.code==="string"&&/^(MP|RI)-0[1-4]$/.test(b.code)&&rev(b.expectedRevision)&&bool(b.enabled)&&text(b.reason,256)
   ?{p_code:b.code,p_expected:b.expectedRevision,p_enabled:b.enabled,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/camera-geometry$`),"mp_admin_set_camera_geometry",b=>
  exact(b,["profile","expectedRevision","geometry","reason"])&&typeof b.profile==="string"&&/^[a-z][a-z0-9-]{2,40}$/.test(b.profile)&&rev(b.expectedRevision)&&text(b.reason,256)&&
  (b.geometry===null||exact(b.geometry,["vehicleYawDeg","cameraHeightM","lensMm","steeringDeg","specRef"])&&
   ["vehicleYawDeg","cameraHeightM","lensMm","steeringDeg"].every(k=>Number.isFinite(b.geometry[k]))&&text(b.geometry.specRef,256))
   ?{p_profile:b.profile,p_expected:b.expectedRevision,p_geometry:b.geometry,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/composition-binding$`),"mp_admin_bind_composition",b=>
  exact(b,["tenantId","renditionId","code","deviceProfile","reason","selection"])&&uuid(b.tenantId)&&uuid(b.renditionId)&&typeof b.code==="string"&&/^(MP|RI)-0[1-4]$/.test(b.code)&&
  typeof b.deviceProfile==="string"&&/^[a-z][a-z0-9-]{2,64}$/.test(b.deviceProfile)&&text(b.reason,256)&&
  exact(b.selection,["approvalRevision","cameraFingerprint","cameraRevision","compositionRevision","policyRevision","sha256"])&&
  ["approvalRevision","cameraRevision","compositionRevision"].every(k=>rev(b.selection[k])&&b.selection[k]!=="0")&&
  sha(b.selection.cameraFingerprint)&&sha(b.selection.sha256)&&text(b.selection.policyRevision,128)
   ?{p_tenant:b.tenantId,p_rendition:b.renditionId,p_code:b.code,p_device:b.deviceProfile,p_reason:b.reason,p_selection:b.selection}:null],
 ["POST",new RegExp(`^${P}image-studio/${U}/document$`),"mp_dealer_image_studio_save",(b,m)=>
  exact(b,["expectedRevision","document","reason"])&&rev(b.expectedRevision)&&obj(b.document)&&text(b.reason,256)
   ?{p_store:m[1],p_expected:b.expectedRevision,p_document:b.document,p_reason:b.reason}:null],
 // Platform artwork controls, approvals, photographs, calibration and history (20270102110000).
 ...[["artwork-controls","mp_admin_artwork_controls"],["delivery-candidates","mp_admin_delivery_candidates"],["photographs","mp_admin_vehicle_photographs"],
  ["calibration","mp_admin_calibration_provenance"],["approval-history","mp_admin_approval_history"],["generation-history","mp_admin_generation_history"],
  ["scope-assignments","mp_admin_scope_assignments_read"]].map(([path,rpc])=>["GET",new RegExp(`^${P}command-center/${path}$`),rpc,()=>({})]),
 ["POST",new RegExp(`^${P}command-center/layouts$`),"mp_admin_set_marketpass_layouts",b=>
  exact(b,["condition","expectedRevision","layouts","reason"])&&["new","used","cpo"].includes(b.condition)&&rev(b.expectedRevision)&&layouts(b.layouts,0)&&why(b.reason)
   ?{p_condition:b.condition,p_expected:b.expectedRevision,p_layouts:b.layouts,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/delivery-approve$`),"mp_admin_approve_composition_delivery",b=>
  exact(b,["tenantId","renditionId","compositionSha","objectSha","vehicleSha","backgroundSha","layouts","reason"])&&uuid(b.tenantId)&&uuid(b.renditionId)&&
  ["compositionSha","objectSha","vehicleSha","backgroundSha"].every(k=>sha(b[k]))&&layouts(b.layouts,1)&&why(b.reason)
   ?{p_tenant:b.tenantId,p_rendition:b.renditionId,p_composition_sha:b.compositionSha,p_object_sha:b.objectSha,p_vehicle_sha:b.vehicleSha,p_background_sha:b.backgroundSha,p_layouts:b.layouts,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/delivery-revoke$`),"mp_admin_revoke_artwork_delivery",b=>
  exact(b,["approvalId","reason"])&&uuid(b.approvalId)&&why(b.reason)?{p_approval:b.approvalId,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/calibration-flag$`),"mp_admin_flag_calibration_digest",b=>
  exact(b,["sha256","reason"])&&sha(b.sha256)&&why(b.reason)?{p_sha:b.sha256,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/camera-evidence$`),"mp_admin_submit_camera_evidence",b=>
  exact(b,["profile","expectedRevision","geometryFingerprint","evidenceRef","evidenceSha256","reason"])&&typeof b.profile==="string"&&/^[a-z][a-z0-9-]{2,40}$/.test(b.profile)&&
  rev(b.expectedRevision)&&sha(b.geometryFingerprint)&&ref(b.evidenceRef)&&sha(b.evidenceSha256)&&why(b.reason)
   ?{p_profile:b.profile,p_expected:b.expectedRevision,p_geometry_fingerprint:b.geometryFingerprint,p_evidence_ref:b.evidenceRef,p_evidence_sha256:b.evidenceSha256,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/camera-evidence-review$`),"mp_admin_review_camera_evidence",b=>
  exact(b,["profile","expectedRevision","geometryFingerprint","decision","reason"])&&typeof b.profile==="string"&&/^[a-z][a-z0-9-]{2,40}$/.test(b.profile)&&
  rev(b.expectedRevision)&&sha(b.geometryFingerprint)&&["approved","rejected"].includes(b.decision)&&why(b.reason)
   ?{p_profile:b.profile,p_expected:b.expectedRevision,p_geometry_fingerprint:b.geometryFingerprint,p_decision:b.decision,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/configuration-document$`),"mp_admin_record_configuration_document",b=>
  exact(b,["document"])&&obj(b.document)?{p_document:b.document}:null],
 ["POST",new RegExp(`^${P}command-center/vehicle-decode$`),"mp_admin_record_vehicle_decode",b=>
  exact(b,["sourceRecordId"])&&uuid(b.sourceRecordId)?{p_source_record:b.sourceRecordId}:null],
 ["POST",new RegExp(`^${P}command-center/photograph-intake$`),"mp_admin_intake_vehicle_photograph",b=>
  exact(b,["stayId","sha256","mimeType","byteCount","width","height","sourceRef","rightsEvidenceRef"])&&uuid(b.stayId)&&sha(b.sha256)&&
  ["image/jpeg","image/png","image/webp"].includes(b.mimeType)&&int(b.byteCount,52428800)&&int(b.width,16384)&&int(b.height,16384)&&ref(b.sourceRef)&&ref(b.rightsEvidenceRef)
   ?{p_stay:b.stayId,p_sha:b.sha256,p_mime:b.mimeType,p_bytes:b.byteCount,p_width:b.width,p_height:b.height,p_source_ref:b.sourceRef,p_rights_ref:b.rightsEvidenceRef}:null],
 ["POST",new RegExp(`^${P}command-center/photograph-revoke$`),"mp_admin_revoke_vehicle_photograph",b=>
  exact(b,["photographId","reason"])&&uuid(b.photographId)&&ref(b.reason)?{p_photograph:b.photographId,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/scope-assign$`),"mp_admin_assign_scope",b=>
  exact(b,["tenantId","userId","scope","storeId","reason"])&&uuid(b.tenantId)&&uuid(b.userId)&&["group","store"].includes(b.scope)&&
  (b.scope==="store"?uuid(b.storeId):b.storeId===null)&&why(b.reason)?{p_tenant:b.tenantId,p_user:b.userId,p_scope:b.scope,p_store:b.storeId,p_reason:b.reason}:null],
 ["POST",new RegExp(`^${P}command-center/scope-revoke$`),"mp_admin_revoke_scope",b=>
  exact(b,["assignmentId","reason"])&&uuid(b.assignmentId)&&why(b.reason)?{p_assignment:b.assignmentId,p_reason:b.reason}:null],
 // Independent reviewer.
 ["GET",new RegExp(`^${P}review/queue$`),"mp_reviewer_queue",()=>({})],
 ["POST",new RegExp(`^${P}review/digest-verification$`),"mp_reviewer_verify_digest",b=>
  exact(b,["sha256","calibration","width","height","evidenceRef"])&&sha(b.sha256)&&bool(b.calibration)&&nul(b.width,v=>int(v,16384))&&nul(b.height,v=>int(v,16384))&&
  (b.width===null)===(b.height===null)&&ref(b.evidenceRef)?{p_sha:b.sha256,p_calibration:b.calibration,p_width:b.width,p_height:b.height,p_evidence_ref:b.evidenceRef}:null],
 ["POST",new RegExp(`^${P}review/photograph-decision$`),"mp_reviewer_decide_vehicle_photograph",b=>
  exact(b,["photographId","decision","vinSeen","evidenceRef"])&&uuid(b.photographId)&&["approved","rejected"].includes(b.decision)&&
  nul(b.vinSeen,v=>typeof v==="string"&&/^[A-HJ-NPR-Z0-9]{17}$/.test(v))&&ref(b.evidenceRef)?{p_photograph:b.photographId,p_decision:b.decision,p_vin_seen:b.vinSeen,p_evidence_ref:b.evidenceRef}:null],
 // Dealership settings: the caller's own rooftops and group only.
 ["GET",new RegExp(`^${P}settings/scope$`),"mp_media_scope",()=>({})],
 ["GET",new RegExp(`^${P}settings/stores/${U}$`),"mp_effective_media_settings",(_b,m)=>({p_store:m[1]})],
 ["POST",new RegExp(`^${P}settings/stores/${U}$`),"mp_save_store_media_settings",(b,m)=>
  settings(b)?{p_store:m[1],p_expected:b.expectedRevision,p_document:b.document,p_reason:b.reason}:null],
 ["GET",new RegExp(`^${P}settings/groups/${U}$`),"mp_group_media_settings_read",(_b,m)=>({p_tenant:m[1]})],
 ["POST",new RegExp(`^${P}settings/groups/${U}$`),"mp_save_group_media_settings",(b,m)=>
  settings(b)?{p_tenant:m[1],p_expected:b.expectedRevision,p_document:b.document,p_reason:b.reason}:null],
];

const noStore={"cache-control":"private, no-store, max-age=0","pragma":"no-cache","x-content-type-options":"nosniff",
 "cross-origin-resource-policy":"same-origin","referrer-policy":"no-referrer"};
const deny=()=>new Response(null,{status:404,headers:{...noStore,"content-length":"0"}});
const answer=(status,body)=>new Response(JSON.stringify(body),{status,headers:{...noStore,"content-type":"application/json"}});
// SQLSTATE -> HTTP. Messages are the database's own refusal text (no row data),
// except for constraint violations, whose text names tables and gets a fixed one.
const FAIL={"40001":[409,"stale"],"42501":[403,"forbidden"],"22023":[422,"invalid"],"23514":[422,"invalid"],"55000":[409,"not-ready"],
 "23505":[409,"duplicate","This is already recorded."],"23503":[422,"invalid","The record referred to does not exist."]};

export function createAdminCommandHandler(config,ports){
 const origin=config?.origin;
 const enabled=config?.enabled===true&&typeof origin==="string"&&/^https:\/\/[^/]+$/.test(origin)&&
  ["verifySession","rpc","now"].every(k=>typeof ports?.[k]==="function");
 return async function handle(request){
  if(!enabled)return deny();
  try{
   if(!(request instanceof Request))return deny();
   const url=new URL(request.url);
   if(url.origin!==origin||url.search!==""||url.hash!==""||request.headers.get("sec-fetch-site")!=="same-origin")return deny();
   const o=request.headers.get("origin");if(o!==null&&o!==origin)return deny();
   const route=ROUTES.find(([m,re])=>m===request.method&&re.test(url.pathname));
   if(!route)return deny();
   const h=request.headers.get("authorization");
   const t=typeof h==="string"?/^Bearer ([A-Za-z0-9._-]{20,4096})$/.exec(h):null;
   if(!t)return deny();
   const s=await ports.verifySession(t[1]);
   const n=ports.now();
   if(!s||s.verified!==true||!uuid(s.userId)||!(Date.parse(s.expiresAt)>n))return deny();
   let body={};
   if(request.method==="POST"){
    if(!/^application\/json\b/.test(request.headers.get("content-type")??""))return answer(422,{error:"invalid",message:"JSON body required."});
    const raw=await request.text();
    if(raw.length>256000)return answer(422,{error:"invalid",message:"Request too large."});
    try{body=JSON.parse(raw);}catch{return answer(422,{error:"invalid",message:"Malformed JSON."});}
   }
   const args=route[3](body,route[1].exec(url.pathname));
   if(!args)return answer(422,{error:"invalid",message:"The request does not match the command."});
   const {data,error}=await ports.rpc(t[1],route[2],args);
   if(error){
    const f=FAIL[error.code];
    if(!f)return answer(502,{error:"unavailable",message:"The server could not complete the request."});
    return answer(f[0],{error:f[1],message:f[2]??(typeof error.message==="string"?error.message.slice(0,400):"Refused.")});
   }
   return answer(200,{ok:true,result:data??null});
  }catch{return answer(502,{error:"unavailable",message:"The server could not complete the request."});}
 };
}
