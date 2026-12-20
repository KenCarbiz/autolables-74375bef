import assert from "node:assert/strict";
import {buildNationalArtworkCoverage as build} from "./national-artwork-coverage.mjs";
const id=n=>"a0000000-0000-4000-8000-"+String(n).padStart(12,"0");
const asOf="2026-12-10T19:00:00.000Z", rightsUntil="2027-12-10T19:00:00.000Z";
const digest=c=>c.repeat(64);
const packNames=["marketpass","customer-room","showroom-backgrounds"];
function fixture(){
 const record=(kind,sha256,id)=>({id,path:id+".png",kind,sha256,width:1600,height:900,profile:null});
 const manifests=Object.fromEntries(packNames.map((p,i)=>[p,{schema:"mp-archive-audit-input-v1",production_eligible:false,records:[record(["composite-hero","device-export","background-candidate"][i],digest(["a","b","c"][i]),p)]}]));
 const audit=m=>({schema:"mp-archive-audit-v1",expected_records:1,production_eligible:0,rights_verified:false,appearance_verified:false,archive_modified:false,unlisted_image_paths:[],counts:{"byte-verified-review-required":1},records:m.records.map(r=>({id:r.id,path:r.path,kind:r.kind,expected_sha256:r.sha256,actual_sha256:r.sha256,profile:null,width:r.width,height:r.height,orientation:1,byte_count:1024,metadata_present:false,production_eligible:false,status:"byte-verified-review-required"}))});
 const audits=Object.fromEntries(packNames.map(p=>[p,audit(manifests[p])]));
 const common={tenant:id(1),family:"signature-v1",profile:"wide-16x9",lighting:"daylight",current:true,approved:true,rightsCurrent:true,visualVerified:true,geometryVerified:true,rightsUntil,reviewRevision:"review-1"};
 const vehicle={...common,id:id(5),pack:"marketpass",recordId:"marketpass",sha:digest("a"),kind:"vehicle",store:id(2),stay:id(3),vin:"TESTCAR1234567890",condition:"new",sourceKind:"factory",configurationSha:digest("d"),appearanceSha:digest("e"),actualPhotoSha:null,backgroundSha:digest("c"),compositionSha:digest("f"),identityVerified:true,sourceVerified:true};
 const background={...common,id:id(6),pack:"showroom-backgrounds",recordId:"showroom-backgrounds",sha:digest("c"),kind:"background",oem:"infiniti",destination:"marketpass",geometry:"g1",region:"universal",season:"master",scene:"neutral"};
 const regional={tenant:id(1),store:id(2),oem:"infiniti",destination:"marketpass",family:common.family,profile:common.profile,lighting:common.lighting,geometry:"g1",current:true,entitled:true,enabled:true,preparationAllowed:true,geographicAllowed:false,seasonalAllowed:false,seasonMode:"year-round",climate:null};
 const request={...vehicle,current:true,inStock:true,entitled:true,enabled:true,preparationAllowed:true};
 return {manifests,audits,reviewedAssets:[vehicle,background],regionalRequests:[regional],vehicleRequests:[request],asOf};
}
let n=0;
function test(fn){fn();n++;}
test(()=>{const f=fixture(),p=build(f);assert.equal(p.state,"planned");assert.equal(p.inventory.expected,3);assert.equal(p.inventory.verifiedInInspectedPacks,3);assert.equal(p.review.acceptedPlanningCandidates,2);assert.equal(p.regional.counts.covered,1);assert.equal(p.vehicles.counts.covered,1);assert.equal(p.liveEligibleCoverage,null);assert.equal(p.publicationAuthorized,false);assert.equal(p.paidDispatch,false);});
test(()=>{const f=fixture();f.audits={};f.regionalRequests=null;f.vehicleRequests=null;const p=build(f);assert.equal(p.inventory.verifiedInInspectedPacks,null);assert.equal(p.regional,null);assert.equal(p.vehicles,null);assert.equal(p.review.acceptedPlanningCandidates,0);});
test(()=>{const f=fixture();delete f.audits.marketpass;const p=build(f);assert.equal(p.inventory.complete,false);assert.equal(p.inventory.verifiedInInspectedPacks,2);assert.equal(p.vehicles.counts.gaps,1);});
test(()=>{const f=fixture(),r=f.audits.marketpass.records[0];r.status="metadata-review";r.metadata_present=true;f.audits.marketpass.counts={"metadata-review":1};const p=build(f);assert.equal(p.inventory.verifiedInInspectedPacks,3);assert.equal(p.vehicles.counts.gaps,1);});
test(()=>{const f=fixture(),r=f.audits.marketpass.records[0];r.status="missing";f.audits.marketpass.counts={missing:1};const p=build(f);assert.equal(p.inventory.packs[0].missing,1);assert.equal(p.vehicles.counts.gaps,1);});
for(const change of [f=>f.audits.marketpass.records[0].actual_sha256=digest("9"),f=>f.audits.marketpass.records[0].width=1,f=>f.audits.marketpass.records[0].expected_sha256=digest("9"),f=>f.audits.marketpass.counts["byte-verified-review-required"]=0,f=>f.audits.marketpass.production_eligible=1]){
 test(()=>{const f=fixture();change(f);assert.equal(build(f).state,"hold");});
}
for(const change of [a=>a.approved=false,a=>a.rightsUntil=asOf,a=>a.visualVerified=false,a=>a.geometryVerified=false,a=>a.sourceVerified=false,a=>a.identityVerified=false,a=>a.profile="ultrawide-3440x1440",a=>a.sha=digest("9")]){
 test(()=>{const f=fixture();change(f.reviewedAssets[0]);const p=build(f);assert.equal(p.vehicles.counts.gaps,1);assert.equal(p.review.rejections.length,1);});
}
for(const change of [r=>r.tenant=id(7),r=>r.store=id(8),r=>r.stay=id(9),r=>r.configurationSha=digest("9"),r=>r.appearanceSha=digest("9"),r=>r.backgroundSha=digest("9"),r=>r.compositionSha=digest("9"),r=>r.profile="ultrawide-3440x1440"]){
 test(()=>{const f=fixture();change(f.vehicleRequests[0]);assert.equal(build(f).vehicles.counts.gaps,1);});
}
for(const change of [r=>r.inStock=false,r=>r.entitled=false,r=>r.sourceVerified=false,r=>r.identityVerified=false]){
 test(()=>{const f=fixture();change(f.vehicleRequests[0]);const p=build(f);assert.equal(p.vehicles.counts.notEligible,1);assert.equal(p.vehicles.counts.covered,0);});
}
test(()=>{const f=fixture();f.reviewedAssets.push({...f.reviewedAssets[0],id:id(7)});assert.equal(build(f).vehicles.counts.conflicts,1);});
test(()=>{const f=fixture();f.reviewedAssets.push(f.reviewedAssets[0]);assert.equal(build(f).reason,"duplicate-review");});
test(()=>{const f=fixture();f.vehicleRequests.push(f.vehicleRequests[0]);assert.equal(build(f).reason,"duplicate-vehicle-demand");});
test(()=>{const f=fixture();f.manifests["showroom-backgrounds"].records[0].review_state="hold-baked-oem-mark";assert.equal(build(f).regional.counts.gaps,1);});
test(()=>{const f=fixture();f.reviewedAssets[1].tenant=id(9);assert.equal(build(f).regional.counts.gaps,1);});
test(()=>{const f=fixture();f.reviewedAssets[1].geometry="other";assert.equal(build(f).regional.counts.gaps,1);});
test(()=>{const f=fixture();Object.assign(f.reviewedAssets[1],{destination:"inventory",region:"northeast",season:"winter",scene:"snow"});assert.ok(JSON.stringify(build(f)).includes("background-evidence-mismatch"));});
for(const k of ["oem","destination"])test(()=>{const f=fixture();delete f.reviewedAssets[1][k];assert.ok(JSON.stringify(build(f)).includes("background-evidence-mismatch"));});
test(()=>{const f=fixture();for(const p of [f.reviewedAssets[0],f.vehicleRequests[0]])Object.assign(p,{condition:"used",sourceKind:"actual-enhanced",configurationSha:null,appearanceSha:null,actualPhotoSha:digest("d")});assert.equal(build(f).vehicles.counts.covered,1);f.vehicleRequests[0].actualPhotoSha=digest("e");assert.equal(build(f).vehicles.counts.gaps,1);});
test(()=>{const f=fixture();for(const p of [f.reviewedAssets[0],f.vehicleRequests[0]])Object.assign(p,{condition:"cpo",sourceKind:"representative",representativeApproved:true});assert.equal(build(f).vehicles.counts.covered,1);f.reviewedAssets[0].representativeApproved=false;assert.equal(build(f).vehicles.counts.gaps,1);});
console.log(n+" national artwork coverage planning cases passed");
