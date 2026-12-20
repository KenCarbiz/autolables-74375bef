// Read-only development planner. Does not dispatch, write assets or grant authorization.
// Counts native profile coverage, not generation jobs; variants and seasons expand only after review.
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
const bytes=readFileSync(new URL("./native-screen-profiles-r2.pinned.json",import.meta.url));
const blob=createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex");
if(blob!=="8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c")throw Error("pinned native manifest blob mismatch");
const pinned=JSON.parse(bytes.toString("utf8"));
const canonical=new Map(pinned.profiles.map(p=>[p.id,p]));
const loadRoom=()=>JSON.parse(readFileSync(new URL("./customer-room-composition-candidate-v1.json",import.meta.url),"utf8"));
export function planCleanStart(contract, native, room=loadRoom()) {
  if (contract?.schema !== "mp-composition-contract-v1" || !Array.isArray(contract.compositions) || native?.schema !== "mpa-native-screen-profiles-v1" || !Array.isArray(native.profiles)) throw new Error("invalid source manifests");
  const candidate=contract.device_profiles?.clean_start_candidate;
  const pin=candidate?.native_manifest;
  if(!pin||pin.commit!=="df7dbe20fd678c59d5571ef4ecca5ec3795c0957"||pin.git_blob!==blob||pin.revision!==pinned.revision||native.revision!==pin.revision)throw Error("native planning revision or pin mismatch");
  if(room?.schema!=="mp-customer-room-composition-candidate-v1"||room.destination!=="customer-room"||room.generationAuthorized!==false||room.productionEligible!==false||room.source?.commit!==pin.commit||room.source?.gitBlob!==blob||room.source?.revision!==pin.revision||room.source?.repository!==pin.repository||room.source?.path!==pin.path)throw Error("Customer Room source pin mismatch");
  if(!Array.isArray(room.versions)||room.versions.length!==2||new Set(room.versions.map(v=>v.id)).size!==2||!room.versions.every(v=>["premium-hero-v1","premium-hero-v2"].includes(v.id)&&v.approval==="pending"&&v.geometry===null))throw Error("Customer Room versions invalid");
  const roomIds=pinned.profiles.filter(p=>p.family==="customer-room-signature"&&!candidate.excluded_initial_profiles.includes(p.id)).map(p=>p.id);
  if(!Array.isArray(room.profiles)||room.profiles.length!==roomIds.length||new Set(room.profiles.map(p=>p.id)).size!==roomIds.length||!room.profiles.every(p=>roomIds.includes(p.id)&&p.width===canonical.get(p.id).width&&p.height===canonical.get(p.id).height))throw Error("Customer Room profile mismatch");
  const ids = new Map();
  for (const p of native.profiles) {
    if (!p || typeof p.id !== "string" || ids.has(p.id) || !Number.isSafeInteger(p.width) || p.width <= 0 || !Number.isSafeInteger(p.height) || p.height <= 0) throw new Error("invalid or duplicate native profile");
    const expected=canonical.get(p.id);
    if(!expected)throw Error("unknown native profile: "+p.id);
    if(p.family!==expected.family)throw Error("native profile family mismatch: "+p.id);
    if(p.width!==expected.width||p.height!==expected.height)throw Error("native profile dimension mismatch: "+p.id);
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
  for(const version of room.versions) slots.push({destination:"customer-room",version:version.id,variants:[],designStatus:"unapproved"});
  const rows=[];
  for(const oem of ["infiniti","nissan","hyundai","volkswagen"]) for(const slot of slots) {
    const family=oem==="hyundai"?"signature":"classic";
    const profiles=slot.destination==="inventory"?["3x2","4x3"].map(s=>`inventory-oem-${family}-${s}`):slot.destination==="marketpass"?["desktop","desktop-hidpi","tablet","mobile","ultrawide"].map(s=>`mp-ref02-${s}`):room.profiles.map(p=>p.id);
    for(const id of profiles) {
      const p=ids.get(id);
      if(!p) throw new Error("missing exact native profile: "+id);
      if(slot.destination!=="customer-room"&&!contract.device_profiles?.by_family?.[slot.destination==="inventory"?"retail-inventory":"cinematic"]?.includes(id)) throw new Error("profile absent from composition contract: "+id);
      const expectedFamily=slot.destination==="inventory"?`inventory-oem-${family}`:slot.destination==="marketpass"?"marketpass-signature":"customer-room-signature";
      if(p.family!==expectedFamily) throw new Error("native profile family mismatch: "+id);
      if(slot.destination!=="customer-room"&&(!Object.hasOwn(candidate.stored_profile_map,id)||candidate.excluded_initial_profiles.includes(id)))throw Error("native profile mapping unavailable: "+id);
      if(slot.destination==="customer-room"&&Object.hasOwn(candidate.stored_profile_map,id))throw Error("Customer Room must remain unmapped");
      rows.push({id:[oem,slot.destination,slot.version,id].join("/"),oem,destination:slot.destination,version:slot.version,compositionVariants:[...slot.variants],deviceProfile:id,width:p.width,height:p.height,status:"held",generationAuthorized:false});
    }
  }
  return {schema:"mp-clean-start-coverage-plan-v1",sourceRevisions:{composition:contract.revision,native:native.revision},excludedInitialProfiles:[...candidate.excluded_initial_profiles],backgroundVersionSlots:slots.length*4,planningRows:rows.length,rows,holds:[...holds],generationAuthorized:false,publicationAuthorized:false,paidDispatch:false,vehicleCatalogStatus:"not-enumerated-until-authoritative-evidence",historicalArtworkEligible:false};
}
