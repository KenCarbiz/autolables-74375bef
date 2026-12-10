// Non-production server-side command planning.
export function planVinArtworkChange(current,request){
 const deny=reason=>({ok:false,reason});
 const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
 const rev=(v,zero=true)=>typeof v==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<9223372036854775807n&&(zero||v!=="0");
 const token=v=>typeof v==="string"&&v.length>=1&&v.length<=256&&v===v.trim();
 const sha=v=>typeof v==="string"&&/^[0-9a-f]{64}$/.test(v);
 const channels={"marketpass":"signature-v1","customer-room":"signature-v1","website-vdp":"retail-inventory-v1","website-srp":"retail-inventory-v1","inventory-feed":"retail-inventory-v1","my-domain-inventory":"retail-inventory-v1","website-marketing":"retail-marketing-v1","my-domain-marketing":"retail-marketing-v1","social":"retail-marketing-v1"};
 const profiles=["wide-16x9","compact-4x3","landscape-4x3","landscape-3x2","square-1x1","ultrawide-3440x1440"];
 const scope=["tenant","store","stay","vin","channel","profile"];
 const revisions=["platformRevision","rooftopRevision","preferenceRevision","headRevision","snapshotRevision"];
 const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(v,k));
 if(!current||!["tenant","store","stay","actor"].every(k=>uuid(current[k]))||typeof current.vin!=="string"||!/^[A-HJ-NPR-Z0-9]{17}$/.test(current.vin)||!Object.prototype.hasOwnProperty.call(channels,current.channel)||!profiles.includes(current.profile)||!revisions.every(k=>rev(current[k],k!=="snapshotRevision"))||!["policy","settings","source","publication","media"].every(k=>token(current[k])))return deny("unverified-context");
 // Withdrawal only reduces exposure, so it needs verified authority over the stay
 // and nothing else: a sale, a lapsed subscription or a shutdown must not block it.
 const withdrawal=!!request&&["original","suppress"].includes(request.action);
 if(current.authorized!==true||current.current!==true||(!withdrawal&&(current.inStock!==true||current.custodyVerified!==true||current.subscribed!==true)))return deny("scope-not-current");
 if(!exact(request,[...scope,...revisions,"action","rendition","rollbackVersion","reason"])||!scope.every(k=>request[k]===current[k])||!revisions.every(k=>request[k]===current[k]))return deny("stale-or-wrong-scope");
 if(!["assign","rollback","original","suppress"].includes(request.action)||typeof request.reason!=="string"||request.reason.trim().length<1||request.reason.trim().length>256)return deny("invalid-command");
 const {action}=request;
 if(action==="assign"&&(!uuid(request.rendition)||request.rollbackVersion!==null)||action==="rollback"&&(!uuid(request.rollbackVersion)||request.rendition!==null)||["original","suppress"].includes(action)&&(request.rendition!==null||request.rollbackVersion!==null))return deny("invalid-target");
 if(action==="assign"||action==="rollback"){
  if(current.deliveryAllowed!==true||current.preferenceCurrent!==true||current.channelAllowed!==true||current.placementApproved!==true)return deny("delivery-not-permitted");
  const c=current.candidate;
  if(!c||!uuid(c.id)||!scope.every(k=>c[k]===current[k])||c.family!==channels[current.channel]||!["source","publication","media","policy","settings"].every(k=>c[k]===current[k])||c.current!==true||c.approved!==true||c.rightsCurrent!==true||c.digestBlocked!==false||c.verifiedBytes!==true||!sha(c.sha)||!["factory","actual-enhanced","representative"].includes(c.sourceKind)||!Array.isArray(c.reviewPins)||c.reviewPins.length!==3||!c.reviewPins.every(uuid)||new Set(c.reviewPins).size!==3)return deny("candidate-not-current");
  if(current.condition==="new"){
    if(c.sourceKind!=="factory"||current.factoryAllowed!==true||c.appearanceVerified!==true)return deny("new-appearance-not-permitted");
  }else if(["used","cpo"].includes(current.condition)){
    if(current.condition==="cpo"&&current.cpoAllowed!==true)return deny("cpo-not-permitted");
    if(c.sourceKind==="factory"||c.sourceKind==="actual-enhanced"&&(current.actualAllowed!==true||c.actualStayVerified!==true)||c.sourceKind==="representative"&&(current.representativeAllowed!==true||c.appearanceVerified!==true||c.disclosureApproved!==true))return deny("used-source-not-permitted");
  }else return deny("unknown-condition");
  if(action==="assign"&&c.id!==request.rendition)return deny("candidate-mismatch");
  if(action==="rollback"){
    const h=current.historical;
    if(!h||h.id!==request.rollbackVersion||h.rendition!==c.id||!scope.every(k=>h[k]===current[k])||!rev(h.revision,false)||BigInt(h.revision)>=BigInt(current.headRevision)||!["assign","rollback"].includes(h.action)||!Array.isArray(h.reviewPins)||h.reviewPins.length!==3||!h.reviewPins.every((p,i)=>p===c.reviewPins[i]))return deny("rollback-not-current");
  }
 }
 return {ok:true,command:{tenant:current.tenant,store:current.store,stay:current.stay,channel:current.channel,profile:current.profile,expectedHead:current.headRevision,expectedSnapshot:current.snapshotRevision,action,rendition:request.rendition,rollbackVersion:request.rollbackVersion,actor:current.actor,reason:request.reason.trim(),policy:current.policy,settings:current.settings,source:current.source,publication:current.publication,media:current.media},controlFence:{platformRevision:current.platformRevision,rooftopRevision:current.rooftopRevision,preferenceRevision:current.preferenceRevision},requiresAtomicRecheck:true,publicationAuthorized:false,paidDispatch:false};
}
