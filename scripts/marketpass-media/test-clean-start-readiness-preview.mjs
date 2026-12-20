import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {planCleanStart} from "./clean-start-coverage-plan.mjs";
import {projectReadiness} from "./clean-start-readiness-preview.mjs";
const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url),"utf8"));
const room=read("./customer-room-composition-candidate-v1.json");
const contract=read("./composition-contract-v1.json");
const profiles=[
 ...["classic","signature"].flatMap(f=>[["3x2",1920,1280],["4x3",1920,1440]].map(([s,width,height])=>({id:"inventory-oem-"+f+"-"+s,family:"inventory-oem-"+f,width,height}))),
 ...[["desktop",1920,1080],["desktop-hidpi",2560,1440],["tablet",1600,1200],["mobile",1280,960],["ultrawide",3440,1440]].map(([s,width,height])=>({id:"mp-ref02-"+s,family:"marketpass-signature",width,height})),
 ...room.profiles.map(p=>({...p,family:"customer-room-signature"}))
];
const native={schema:"mpa-native-screen-profiles-v1",revision:room.source.revision,profiles};
const plan=()=>planCleanStart(contract,native);
test("separates planning coverage from unknown live inventory and spend",()=>{const p=projectReadiness(plan(),room);assert.equal(p.mode,"planning-only");assert.equal(p.backgroundVersionSlots,24);assert.equal(p.profileCoverageRows,88);assert.deepEqual(p.coverageByDestination,{inventory:16,marketpass:40,"customer-room":32});for(const k of ["liveApprovedArtworkCount","liveQueueCount","actualSpendCents"])assert.equal(p[k],null)});
test("all actions locked and independent review mandatory",()=>{const p=projectReadiness(plan(),room);for(const k of ["canGenerate","canPublish","canDispatchPaid","canApproveArtwork"])assert.equal(p[k],false);assert.ok(p.blockers.includes("independent-review-pending"));assert.ok(p.blockers.includes("native-profile-revision-mismatch"))});
test("rejects authorization supplied by caller",()=>{for(const k of ["generationAuthorized","publicationAuthorized","paidDispatch","historicalArtworkEligible"])assert.throws(()=>projectReadiness({...plan(),[k]:true},room))});
test("rejects missing or duplicate coverage",()=>{const p=plan();assert.throws(()=>projectReadiness({...p,rows:p.rows.slice(1)},room));assert.throws(()=>projectReadiness({...p,rows:[...p.rows,p.rows[0]]},room))});
test("rejects wrong Customer Room dimensions or borrowed profile",()=>{const p=plan();for(const patch of [{width:1920},{deviceProfile:"mp-ref02-desktop"}]){const rows=p.rows.map(r=>r.deviceProfile==="cr-mobile"?{...r,...patch}:r);assert.throws(()=>projectReadiness({...p,rows},room))}});
test("rejects unapproved room contract changed to approved",()=>assert.throws(()=>projectReadiness(plan(),{...room,versions:room.versions.map(v=>({...v,approval:"approved"}))})));
test("detects room revision mismatch",()=>assert.ok(projectReadiness(plan(),{...room,source:{...room.source,revision:"different"}}).blockers.includes("customer-room-source-revision-mismatch")));
test("rejects removal of any mandatory hold",()=>{const p=plan();assert.throws(()=>projectReadiness({...p,holds:p.holds.filter(h=>h!=="generation-not-authorized")},room))});
