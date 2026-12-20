import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {appearanceCanonical,appearanceIdentity} from "./appearance-identity.mjs";
function runAppearanceCases(assert) {
  const mk=()=>({kind:"exterior",scope:{tenant:"a0000000-0000-4000-8000-000000000001",stay:"a0000000-0000-4000-8000-000000000002",vin:"5N1DL1GS9PC374214",sourceRevision:"s1"},profile:{camera:"front-left-v1",lighting:"dusk",policy:"appearance-v1"},configuration:{sha:"a".repeat(64),year:2027,make:"INFINITI",model:"QX60",trim:"LUXE"},visual:{body:"BODY-A",paint:"QX1",finish:"metallic",roof:"single",wheels:"W20",visibleTrim:"TRIM-A",badges:"B1",lights:"L1",glass:"G1",visibleEquipment:["P2","P1"],upholsteryColor:"black",upholsteryMaterial:"leather"},review:{verified:true,current:true,evidenceRef:"review-1",profile:"front-left-v1:dusk:appearance-v1",sourceRevision:"s1",fullConfigurationSha:"a".repeat(64),equivalence:{mode:"exact",group:null},upholsteryVisibility:"not-material"}});
  const key=appearanceCanonical(mk());let count=0;
  const check=(fn)=>{fn();count++};
  check(()=>{const a=mk();a.scope.vin="5N1DL1GS9PC374215";a.scope.stay="a0000000-0000-4000-8000-000000000003";a.configuration.sha="b".repeat(64);a.review.fullConfigurationSha=a.configuration.sha;a.visual.upholsteryColor="tan";a.visual.upholsteryMaterial="cloth";assert.equal(appearanceCanonical(a),key)});
  check(()=>{const a=mk();a.visual.visibleEquipment.reverse();assert.equal(appearanceCanonical(a),key)});
  check(()=>{const a=mk();a.scope.sourceRevision="s2";a.review.sourceRevision="s2";assert.equal(appearanceCanonical(a),key)});
  for(const field of ["body","paint","finish","roof","wheels","visibleTrim","badges","lights","glass"])check(()=>{const a=mk();a.visual[field]="DIFFERENT";assert.notEqual(appearanceCanonical(a),key)});
  check(()=>{const a=mk();a.visual.visibleEquipment.push("P3");assert.notEqual(appearanceCanonical(a),key)});
  for(const [k,v] of [["year",2028],["trim","SENSORY"],["make","NISSAN"],["model","QX80"]])check(()=>{const a=mk();a.configuration[k]=v;assert.notEqual(appearanceCanonical(a),key)});
  check(()=>{const a=mk();a.scope.tenant="b0000000-0000-4000-8000-000000000001";assert.notEqual(appearanceCanonical(a),key)});
  check(()=>{const a=mk();a.profile.lighting="daylight";a.review.profile="front-left-v1:daylight:appearance-v1";assert.notEqual(appearanceCanonical(a),key)});
  check(()=>{const a=mk();a.review.upholsteryVisibility="material";const x=appearanceCanonical(a);a.visual.upholsteryColor="tan";assert.notEqual(appearanceCanonical(a),x)});
  check(()=>{const a=mk();a.review.equivalence={mode:"reviewed-group",group:"OEM-VISUAL-GROUP-1"};const x=appearanceCanonical(a);a.configuration.year=2028;a.configuration.trim="SENSORY";assert.equal(appearanceCanonical(a),x);a.review.equivalence.group="OEM-VISUAL-GROUP-2";assert.notEqual(appearanceCanonical(a),x)});
  const interior=()=>{const a=mk();a.kind="interior";a.review.upholsteryVisibility="interior";a.visual={upholsteryColor:"black",upholsteryMaterial:"leather",seating:"seven",dashboard:"dash-1",interiorTrim:"wood",visibleEquipment:["P1"]};return a};
  check(()=>{const a=interior();const x=appearanceCanonical(a);assert.notEqual(x,key);a.visual.upholsteryColor="tan";assert.notEqual(appearanceCanonical(a),x)});
  check(()=>{const a=interior();const x=appearanceCanonical(a);a.visual.upholsteryMaterial="cloth";assert.notEqual(appearanceCanonical(a),x)});
  for(const mutate of [a=>a.review.verified=false,a=>a.review.current=false,a=>a.review.sourceRevision="stale",a=>a.review.fullConfigurationSha="b".repeat(64),a=>a.review.profile="other",a=>a.review.upholsteryVisibility="unknown",a=>a.visual.paint=null,a=>a.visual.wheels="",a=>a.visual.visibleEquipment=["P1","P1"],a=>a.visual.visibleEquipment=null,a=>a.visual.extra="unexpected",a=>a.scope.vin="bad",a=>a.review.equivalence={mode:"reviewed-group",group:null},a=>{a.review.upholsteryVisibility="material";a.visual.upholsteryColor=null},a=>a.configuration.sha="invalid",a=>a.profile.policy="unknown policy"])check(()=>{const a=mk();mutate(a);assert.throws(()=>appearanceCanonical(a))});
  check(()=>{const a=interior();a.visual.upholsteryColor=null;assert.throws(()=>appearanceCanonical(a))});
  check(()=>{const a=interior();a.review.upholsteryVisibility="not-material";assert.throws(()=>appearanceCanonical(a))});
  return count;
}
const count=runAppearanceCases(assert);
assert.equal(createHash("sha256").update("abc").digest("hex"),"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
console.log(`${count} canonical appearance cases passed`);
