// Draft inventory preparation planning.
export function planInventoryPreparation(s){
 // Server-derived, current evidence only. No enqueue, budget reservation, storage,
 // publish, provider dispatch or authority to activate a customer-facing hero.
 const u=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
 const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
 const token=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
 const channels={"marketpass":"signature-v1","customer-room":"signature-v1","website-vdp":"retail-inventory-v1","website-srp":"retail-inventory-v1","inventory-feed":"retail-inventory-v1","my-domain-inventory":"retail-inventory-v1","website-marketing":"retail-marketing-v1","my-domain-marketing":"retail-marketing-v1","social":"retail-marketing-v1"};
 const profiles=["wide-16x9","compact-4x3","landscape-4x3","landscape-3x2","square-1x1","ultrawide-3440x1440"];
 const hold=reason=>Object.freeze({action:"hold",reason,paidDispatch:false});
 const fallback=reason=>Object.freeze({action:"fallback",reason,paidDispatch:false,order:["authorized-actual-vin-photo","approved-neutral-scenery"]});
 if(!s||!u(s.tenant)||!u(s.store)||!u(s.stay)||typeof s.vin!=="string"||!/^[A-HJ-NPR-Z0-9]{17}$/.test(s.vin)||!["new","used","cpo"].includes(s.condition)||!Object.prototype.hasOwnProperty.call(channels,s.channel)||!profiles.includes(s.profile)||!["inventory-upsert","photo-update","configuration-update","season-prewarm","authorized-backfill","authorized-reprocess","price-only"].includes(s.trigger))return hold("invalid-scope");
 if(s.trigger==="price-only")return hold("price-only-no-image-work");
 if(s.current!==true||s.inStock!==true||s.entitled!==true||s.enabled!==true||s.suppressed!==false)return hold("not-current-or-enabled");
 if(!["policyRevision","settingsRevision","compositorRevision","signRevision","cameraRevision","sourceRevision"].every(k=>token(s[k]))||!["daylight","dusk"].includes(s.lighting)||!["master","spring","summer","fall","winter"].includes(s.season)||!token(s.geometry))return hold("unverified-revisions");
 const family=channels[s.channel];
 if(family!=="signature-v1"&&s.lighting!=="daylight")return hold("retail-daylight-required");
 if(!["original","actual-enhanced","representative","intelligent","factory"].includes(s.mode))return hold("invalid-mode");
 if(s.condition==="new"&&!["factory","original","intelligent"].includes(s.mode))return hold("new-mode-not-supported");
 if(s.condition!=="new"&&s.mode==="factory")return hold("used-factory-forbidden");
 if(s.mode==="original")return fallback("original-mode");
 if(s.condition==="cpo"&&s.cpoEnabled!==true)return fallback("cpo-not-enabled");
 // Actual photo enhancement only for the same current inventory stay;
 // representative requires separately verified visible appearance and consent.
 const actual=s.actual;
 const actualValid=actual&&actual.current===true&&actual.authorized===true&&actual.tenant===s.tenant&&actual.store===s.store&&actual.stay===s.stay&&actual.vin===s.vin&&sha(actual.sha);
 const appearance=s.appearance;
 const appearanceValid=appearance&&appearance.current===true&&appearance.verified===true&&appearance.kind==="exterior"&&appearance.tenant===s.tenant&&appearance.stay===s.stay&&appearance.sourceRevision===s.sourceRevision&&appearance.cameraRevision===s.cameraRevision&&appearance.lighting===s.lighting&&sha(appearance.sha);
 let sourceKind;
 if(s.condition==="new")sourceKind="factory";
 else if(s.mode==="actual-enhanced"||(s.mode==="intelligent"&&actualValid))sourceKind="actual-enhanced";
 else if((s.mode==="representative"||s.mode==="intelligent")&&s.representativeEnabled===true)sourceKind="representative";
 else return fallback("no-authorized-used-source");
 if(sourceKind==="actual-enhanced"&&!actualValid)return fallback("actual-photo-not-verified");
 if(sourceKind!=="actual-enhanced"&&!appearanceValid)return fallback("appearance-not-verified");
 const matchSha=sourceKind==="actual-enhanced"?actual.sha:appearance.sha;
 const bg=s.background;
 if(!bg||bg.current!==true||bg.approved!==true||bg.tenant!==s.tenant||bg.family!==family||bg.profile!==s.profile||bg.lighting!==s.lighting||bg.season!==s.season||bg.geometry!==s.geometry||!sha(bg.sha))return fallback("background-not-approved");
 const master=s.master;
 const masterValid=master&&master.current===true&&master.approved===true&&master.tenant===s.tenant&&master.sourceKind===sourceKind&&master.matchSha===matchSha&&master.cameraRevision===s.cameraRevision&&master.lighting===s.lighting&&sha(master.sha)&&(sourceKind!=="actual-enhanced"||(master.stay===s.stay&&master.store===s.store&&master.vin===s.vin));
 if(master&&!masterValid)return hold("conflicting-master-evidence");
 // Stable composition identity excludes price, budget month and nonvisual
 // full configuration. Current revisions must still be checked before commit.
 const identity=JSON.stringify(["mp-inventory-preparation-v1",s.tenant,s.store,s.stay,s.vin,s.channel,family,s.profile,s.condition,sourceKind,matchSha,bg.sha,masterValid?master.sha:null,s.geometry,s.season,s.lighting,s.cameraRevision,s.policyRevision,s.settingsRevision,s.compositorRevision,s.signRevision]);
 const prepared=s.prepared;
 if(prepared){
  if(prepared.current===true&&prepared.approved===true&&prepared.identity===identity&&sha(prepared.sha)&&masterValid)return Object.freeze({action:"reuse",identity,paidDispatch:false});
  if(prepared.current===true&&prepared.identity===identity)return hold("prepared-awaiting-approval");
 }
 if(masterValid)return Object.freeze({action:"prepare",operation:"compose-approved-master",identity,maxProviderCostCents:0,paidDispatch:false});
 // Missing masters create a reviewable gap, never implicit paid work.
 return Object.freeze({action:"artwork-gap",sourceKind,identity,paidDispatch:false,reason:"missing-approved-master"});
}
