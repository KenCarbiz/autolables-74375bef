// Read-only development planner. Does not dispatch, write assets or grant authorization.
// Counts native profile coverage, not generation jobs; variants and seasons expand only after review.
export function planCleanStart(contract, native) {
  if (contract?.schema !== "mp-composition-contract-v1" || !Array.isArray(contract.compositions) || native?.schema !== "mpa-native-screen-profiles-v1" || !Array.isArray(native.profiles)) throw new Error("invalid source manifests");
  const ids = new Map();
  for (const p of native.profiles) {
    if (!p || typeof p.id !== "string" || ids.has(p.id) || !Number.isSafeInteger(p.width) || p.width <= 0 || !Number.isSafeInteger(p.height) || p.height <= 0) throw new Error("invalid or duplicate native profile");
    ids.set(p.id,p);
  }
  const axes = [
    {destination:"inventory",family:"retail-inventory",axis:"building_angle",versions:["straight-on","angled"]},
    {destination:"marketpass",family:"cinematic",axis:"scene",versions:["cinematic","daylight"]}
  ];
  const slots = [];
  const holds = new Set(["system-certification-pending","generation-not-authorized","camera-calibration-pending","customer-room-design-pending","oem-evidence-pending","renderer-acceptance-pending"]);
  if (contract.device_profiles?.source?.revision !== native.revision) holds.add("native-profile-revision-mismatch");
  for (const a of axes) {
    const comps=contract.compositions.filter(c=>c.family===a.family);
    const values=new Set(comps.map(c=>c[a.axis]));
    if(values.size!==2||a.versions.some(v=>!values.has(v))) throw new Error("unexpected composition axis: "+a.destination);
    for(const version of a.versions) {
      const variants=comps.filter(c=>c[a.axis]===version).map(c=>c.code);
      if(variants.length!==2||new Set(variants).size!==2||variants.some(v=>typeof v!=="string"||!v)) throw new Error("missing composition variants: "+a.destination);
      slots.push({destination:a.destination,version,variants});
    }
  }
  // Separate destination and native geometry; visual treatments remain provisional.
  for(const version of ["premium-hero-v1","premium-hero-v2"]) slots.push({destination:"customer-room",version,variants:[],designStatus:"unapproved"});
  const rows=[];
  for(const oem of ["infiniti","nissan","hyundai","volkswagen"]) for(const slot of slots) {
    const family=oem==="hyundai"?"signature":"classic";
    const profiles=slot.destination==="inventory"?["3x2","4x3"].map(s=>`inventory-oem-${family}-${s}`):slot.destination==="marketpass"?["desktop","desktop-hidpi","tablet","mobile","ultrawide"].map(s=>`mp-ref02-${s}`):["desktop-wide","desktop","tablet","mobile"].map(s=>`cr-${s}`);
    for(const id of profiles) {
      const p=ids.get(id);
      if(!p) throw new Error("missing exact native profile: "+id);
      if(slot.destination!=="customer-room"&&!contract.device_profiles?.by_family?.[slot.destination==="inventory"?"retail-inventory":"cinematic"]?.includes(id)) throw new Error("profile absent from composition contract: "+id);
      const expectedFamily=slot.destination==="inventory"?`inventory-oem-${family}`:slot.destination==="marketpass"?"marketpass-signature":"customer-room-signature";
      if(p.family!==expectedFamily) throw new Error("native profile family mismatch: "+id);
      rows.push({id:[oem,slot.destination,slot.version,id].join("/"),oem,destination:slot.destination,version:slot.version,compositionVariants:[...slot.variants],deviceProfile:id,width:p.width,height:p.height,status:"held",generationAuthorized:false});
    }
  }
  return {schema:"mp-clean-start-coverage-plan-v1",sourceRevisions:{composition:contract.revision,native:native.revision},backgroundVersionSlots:slots.length*4,planningRows:rows.length,rows,holds:[...holds],generationAuthorized:false,publicationAuthorized:false,paidDispatch:false,vehicleCatalogStatus:"not-enumerated-until-authoritative-evidence",historicalArtworkEligible:false};
}
