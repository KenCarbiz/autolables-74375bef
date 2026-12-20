// Isolated appearance identity reference, not wired to delivery.
export function appearanceCanonical(input) {
  // Only trusted, reviewed vehicle facts may enter this function. This is not
  // an evidence verifier, permission check, or public API.
  const reject=()=>{throw Error("unverified appearance")};
  const token=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
  const digest=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
  const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(v,k));
  const pack=(v,keys)=>{if(!exact(v,keys)||!keys.every(k=>token(v[k])))reject();return keys.map(k=>v[k])};
  const codes=v=>{if(!Array.isArray(v)||v.length>128||!v.every(token)||new Set(v).size!==v.length)reject();return [...v].sort()};
  if(!exact(input,["kind","scope","profile","configuration","visual","review"])||!["exterior","interior"].includes(input.kind))reject();
  const {kind,scope,profile,configuration,visual,review}=input;
  if(!exact(scope,["tenant","stay","vin","sourceRevision"])||!["tenant","stay"].every(k=>typeof scope[k]==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(scope[k]))||typeof scope.vin!=="string"||!/^[A-HJ-NPR-Z0-9]{17}$/.test(scope.vin)||!token(scope.sourceRevision))reject();
  const p=pack(profile,["camera","lighting","policy"]);
  if(!exact(configuration,["sha","year","make","model","trim"])||!digest(configuration.sha)||!Number.isInteger(configuration.year)||configuration.year<1900||configuration.year>2100||!["make","model","trim"].every(k=>token(configuration[k])))reject();
  if(!exact(review,["verified","current","evidenceRef","profile","sourceRevision","fullConfigurationSha","equivalence","upholsteryVisibility"])||review.verified!==true||review.current!==true||!token(review.evidenceRef)||review.profile!==p.join(":")||review.sourceRevision!==scope.sourceRevision||review.fullConfigurationSha!==configuration.sha)reject();
  // Default groups retain the precise year and trim. Cross-year/trim groups
  // need an independently verified manufacturer evidence identifier.
  const e=review.equivalence;
  if(!exact(e,["mode","group"])||!["exact","reviewed-group"].includes(e.mode)||(e.mode==="exact"?e.group!==null:!token(e.group)))reject();
  const group=e.mode==="exact"?["exact",configuration.year,configuration.trim]:["reviewed-group",e.group];
  let fields;
  if(kind==="exterior"){
    const keys=["body","paint","finish","roof","wheels","visibleTrim","badges","lights","glass","visibleEquipment","upholsteryColor","upholsteryMaterial"];
    if(!exact(visual,keys)||!keys.slice(0,9).every(k=>token(visual[k])))reject();
    if(!["material","not-material"].includes(review.upholsteryVisibility))reject();
    const material=review.upholsteryVisibility==="material";
    if(material&&(!token(visual.upholsteryColor)||!token(visual.upholsteryMaterial)))reject();
    if(!material&&![visual.upholsteryColor,visual.upholsteryMaterial].every(v=>v===null||token(v)))reject();
    fields=[...keys.slice(0,9).map(k=>visual[k]),codes(visual.visibleEquipment),review.upholsteryVisibility,material?[visual.upholsteryColor,visual.upholsteryMaterial]:null];
  }else{
    const keys=["upholsteryColor","upholsteryMaterial","seating","dashboard","interiorTrim","visibleEquipment"];
    if(!exact(visual,keys)||review.upholsteryVisibility!=="interior"||!keys.slice(0,5).every(k=>token(visual[k])))reject();
    fields=[...keys.slice(0,5).map(k=>visual[k]),codes(visual.visibleEquipment)];
  }
  // Domain-separated array encoding. Never reuse old full configuration hashes.
  // Tenant included to avoid cross-tenant identity reuse. VIN, stay and source
  // revision stay in evidence mapping, not the reusable appearance digest.
  return JSON.stringify(["marketpass-appearance-v1",kind,scope.tenant,p,configuration.make,configuration.model,group,fields]);
}
export async function appearanceIdentity(input,sha256) {
  const canonical=appearanceCanonical(input);
  const sha=await sha256(canonical);
  if(typeof sha!=="string"||!/^[a-f0-9]{64}$/.test(sha))throw Error("invalid digest result");
  return Object.freeze({kind:input.kind,appearanceSha:sha,fullConfigurationSha:input.configuration.sha,tenant:input.scope.tenant,stay:input.scope.stay,vin:input.scope.vin,sourceRevision:input.scope.sourceRevision,evidenceRef:input.review.evidenceRef,profileRevision:input.review.profile});
}
