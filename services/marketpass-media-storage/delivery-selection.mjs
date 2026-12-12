// Non-production selection candidate.
export function chooseDeliveryVariant(request, authorized) {
  // Pure reference selector. The trusted server MUST resolve the current
  // entitlement, custody, delivery head, approvals and variant lineage first.
  // This function cannot authorize an asset or accept browser-provided rows.
  const profiles={"wide-16x9":[16,9],"compact-4x3":[4,3],"landscape-4x3":[4,3],"landscape-3x2":[3,2],"square-1x1":[1,1],"ultrawide-3440x1440":[43,18]};
  const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  const validProfile=p=>typeof p==="string"&&own(profiles,p);
  const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
  const digest=v=>typeof v==="string"&&/^[0-9a-f]{64}$/.test(v);
  const unavailable=reason=>Object.freeze({kind:"unavailable",reason});
  if(!request||!validProfile(request.profile)||!Number.isFinite(request.slotWidth)||request.slotWidth<1||request.slotWidth>8192||!Number.isFinite(request.dpr)||request.dpr<1||request.dpr>8)return unavailable("invalid-request");
  if(!authorized||authorized.current!==true||!uuid(authorized.tenant)||!uuid(authorized.stay)||!Array.isArray(authorized.profiles)||authorized.profiles.length>6)return unavailable("authorization-required");
  const requested=Math.min(8192,Math.ceil(request.slotWidth*Math.min(request.dpr,2)));
  function readProfile(profile){
    const matching=authorized.profiles.filter(x=>x?.profile===profile);
    if(matching.length!==1)return matching.length?"conflict":null;
    const h=matching[0];
    if(h.current!==true||!uuid(h.deliveryVersion)||!digest(h.compositionSha)||!Array.isArray(h.variants)||h.variants.length>32)return "conflict";
    // Never upscale: without the composition's native width nothing can be proven
    // to be at or below it, so even the smallest variant is withheld.
    if(!Number.isInteger(h.nativeWidth)||h.nativeWidth<1||h.nativeWidth>16384)return "native-unknown";
    const out=[],widths=new Set(),ids=new Set();
    const [rw,rh]=profiles[profile];
    for(const v of h.variants){
      if(!v||v.current!==true||v.approved!==true)continue;
      if(v.tenant!==authorized.tenant||v.stay!==authorized.stay||v.deliveryVersion!==h.deliveryVersion||v.profile!==profile||v.sourceSha!==h.compositionSha||!uuid(v.id)||!digest(v.sha256)||v.mime!=="image/webp"||!Number.isInteger(v.width)||v.width<1||v.width>16384||!Number.isInteger(v.height)||v.height<1||v.height>16384||v.width*v.height>40000000||Math.abs(v.height-v.width*rh/rw)>2||!Number.isInteger(v.byteCount)||v.byteCount<1||v.byteCount>52428800||widths.has(v.width)||ids.has(v.id))return "conflict";
      widths.add(v.width);ids.add(v.id);
      if(v.width<=h.nativeWidth)out.push(v);
    }
    return out.length?out.sort((a,b)=>a.width-b.width):null;
  }
  let profile=request.profile, variants=readProfile(profile),fit="contain";
  if(variants==="conflict")return unavailable("conflicting-evidence");
  if(variants==="native-unknown")return unavailable("native-width-unknown");
  // Only the ultrawide-to-wide substitution is allowed; authorization must
  // independently cover both profiles. Never substitute across vehicle stays.
  if(!variants&&profile==="ultrawide-3440x1440"){
    profile="wide-16x9";variants=readProfile(profile);
  }
  if(variants==="conflict")return unavailable("conflicting-evidence");
  if(variants==="native-unknown")return unavailable("native-width-unknown");
  if(!variants)return unavailable("no-approved-variant");
  const selected=variants.find(v=>v.width>=requested)||variants[variants.length-1];
  return Object.freeze({kind:"prepared",profile,fit,variantId:selected.id,deliveryVersion:selected.deliveryVersion,sha256:selected.sha256,width:selected.width,height:selected.height,byteCount:selected.byteCount,underTarget:selected.width<requested});
}
