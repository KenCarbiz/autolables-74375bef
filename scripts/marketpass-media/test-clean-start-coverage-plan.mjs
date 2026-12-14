import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {planCleanStart} from "./clean-start-coverage-plan.mjs";
const contract=JSON.parse(readFileSync(new URL("./composition-contract-v1.json",import.meta.url),"utf8"));
// Synthetic native matrix for deterministic local regression. For independent
// acceptance, pass the actual pinned artwork manifest via the environment.
const specs=[
 ...["classic","signature"].flatMap(f=>[["3x2",1920,1280],["4x3",1920,1440]].map(([s,width,height])=>({id:"inventory-oem-"+f+"-"+s,family:"inventory-oem-"+f,width,height}))),
 ...[["desktop",1920,1080],["desktop-hidpi",2560,1440],["tablet",1600,1200],["mobile",1280,960],["ultrawide",3440,1440]].map(([s,width,height])=>({id:"mp-ref02-"+s,family:"marketpass-signature",width,height})),
 ...[["desktop-wide",1920,382],["desktop",1536,382],["tablet",1536,486],["mobile",780,576]].map(([s,width,height])=>({id:"cr-"+s,family:"customer-room-signature",width,height}))
];
const native=process.env.MARKETPASS_NATIVE_PROFILE_MANIFEST?JSON.parse(readFileSync(process.env.MARKETPASS_NATIVE_PROFILE_MANIFEST,"utf8")):{schema:"mpa-native-screen-profiles-v1",revision:"synthetic",profiles:specs};
test("exactly six version slots per OEM; 88 distinct native coverage rows",()=>{const p=planCleanStart(contract,native);assert.equal(p.backgroundVersionSlots,24);assert.equal(p.rows.length,88);assert.equal(new Set(p.rows.map(x=>x.id)).size,88)});
test("planner never authorizes generation, publishing or paid dispatch",()=>{const p=planCleanStart(contract,native);assert.equal(p.generationAuthorized,false);assert.equal(p.publicationAuthorized,false);assert.equal(p.paidDispatch,false);assert.equal(p.historicalArtworkEligible,false);assert.ok(p.rows.every(x=>x.status==="held"&&x.generationAuthorized===false))});
test("Customer Room is not MarketPASS; design remains unapproved",()=>{const p=planCleanStart(contract,native);assert.ok(p.rows.filter(x=>x.destination==="customer-room").every(x=>x.deviceProfile.startsWith("cr-")&&x.compositionVariants.length===0));assert.ok(p.holds.includes("customer-room-design-pending"))});
test("no legacy profile; Hyundai uses signature native inventory",()=>{const p=planCleanStart(contract,native);assert.ok(p.rows.every(x=>x.deviceProfile!=="mp-layered-desktop"));assert.ok(p.rows.filter(x=>x.oem==="hyundai"&&x.destination==="inventory").every(x=>x.deviceProfile.includes("signature")))});
test("missing profile refuses",()=>assert.throws(()=>planCleanStart(contract,{...native,profiles:native.profiles.filter(p=>p.id!=="cr-mobile")}),/missing exact native profile/));
test("duplicate profile refuses",()=>assert.throws(()=>planCleanStart(contract,{...native,profiles:[...native.profiles,native.profiles[0]]}),/duplicate native profile/));
test("wrong profile family refuses",()=>assert.throws(()=>planCleanStart(contract,{...native,profiles:native.profiles.map(p=>p.id==="cr-mobile"?{...p,family:"marketpass-signature"}:p)}),/family mismatch/));
test("unexpected background axis refuses",()=>assert.throws(()=>planCleanStart({...contract,compositions:contract.compositions.map(c=>c.family==="cinematic"?{...c,scene:"daylight"}:c)},native),/unexpected composition axis/));
test("revision mismatch is explicitly held",()=>assert.ok(planCleanStart(contract,{...native,revision:"deliberately-different"}).holds.includes("native-profile-revision-mismatch")));
test("profile missing from the composition contract refuses",()=>assert.throws(()=>planCleanStart({...contract,device_profiles:{...contract.device_profiles,by_family:{...contract.device_profiles.by_family,"retail-inventory":contract.device_profiles.by_family["retail-inventory"].filter(id=>id!=="inventory-oem-classic-3x2")}}},native),/profile absent from composition contract/));
test("Customer Room candidate pins a full commit, blob and the planner's native revision",()=>{
 const c=JSON.parse(readFileSync(new URL("./customer-room-composition-candidate-v1.json",import.meta.url),"utf8"));
 assert.match(c.source.commit,/^[0-9a-f]{40}$/);assert.match(c.source.gitBlob,/^[0-9a-f]{40}$/);
 assert.equal(c.source.repository,"KenCarbiz/marketpass-artwork");assert.equal(c.source.path,"manifests/native-screen-profiles-v1.json");
 assert.equal(c.generationAuthorized,false);assert.equal(c.productionEligible,false);
 assert.ok(c.versions.length===2&&c.versions.every(v=>v.approval==="pending"&&v.geometry===null));
 if(process.env.MARKETPASS_NATIVE_PROFILE_MANIFEST){
  assert.equal(c.source.revision,native.revision);
  const ids=new Map(native.profiles.map(p=>[p.id,p]));
  for(const p of [...c.profiles,...c.optionalProfiles]){const r=ids.get(p.id);assert.ok(r,p.id);assert.equal(r.width,p.width);assert.equal(r.height,p.height);assert.equal(r.family,"customer-room-signature")}
 }
});
