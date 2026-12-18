import assert from "node:assert/strict";
import {planRegionalLibrary} from "./regional-library-plan.mjs";
const id=n=>"a0000000-0000-4000-8000-"+String(n).padStart(12,"0");
const asOf="2026-12-10T19:00:00.000Z";
const rule=(season,snowAllowed=false,preferred="snow-free")=>({season,snowAllowed,preferred});
const make=(tenant=id(1),store=id(2),region="northeast")=>({tenant,store,current:true,entitled:true,enabled:true,preparationAllowed:true,geographicAllowed:true,seasonalAllowed:true,seasonMode:"automatic",oem:"infiniti",destination:"marketpass",family:"signature-v1",profile:"wide-16x9",lighting:"daylight",geometry:"g1",locationRevision:"loc1",climate:{tenant,store,current:true,verified:true,region,revision:"c1",locationRevision:"loc1",evidenceRef:"e1",timeZone:"America/New_York",months:Array.from({length:12},(_,i)=>i===11&&region==="northeast"?rule("winter",true,"snow"):rule("master"))}});
const asset=(r,n,region,season,scene)=>({tenant:r.tenant,id:id(n),sha:"a".repeat(64),current:true,approved:true,rightsCurrent:true,rightsUntil:"2099-01-01T00:00:00.000Z",oem:r.oem,destination:r.destination,family:r.family,profile:r.profile,lighting:r.lighting,geometry:r.geometry,region,season,scene});
const plan=(requests,assets=[])=>planRegionalLibrary({requests,assets,asOf});
let n=0;
function test(fn){fn();n++;}
test(()=>{const r=make(),p=plan([r]);assert.equal(p.state,"planned");assert.deepEqual(p.counts,{required:4,covered:0,gaps:4,conflicts:0});assert.equal(p.requests[0].activeSlot.scene,"snow");assert.equal(p.paidDispatch,false);assert.equal(p.publicationAuthorized,false);});
test(()=>{const r=make(),p=plan([r],[asset(r,3,"northeast","winter","snow-free")]);assert.equal(p.requests[0].state,"fallback-covered");assert.equal(p.requests[0].selectedAssetId,id(3));assert.equal(p.counts.covered,1);});
test(()=>{const r=make(),p=plan([r],[asset(r,3,"northeast","winter","snow"),asset(r,4,"northeast","winter","snow")]);assert.equal(p.requests[0].state,"ambiguous-artwork");assert.equal(p.requests[0].selectedAssetId,null);assert.equal(p.counts.conflicts,1);});
for(const region of ["south-florida","gulf-coast","desert-lowland","coastal-california","interior-california","hawaii"]){
 test(()=>{const r=make(id(1),id(2),region),p=plan([r]);assert.equal(p.counts.required,2);assert.equal(p.requests[0].activeSlot.scene,"snow-free");assert.ok(p.slots.every(s=>s.scene!=="snow"));});
 test(()=>{const r=make(id(1),id(2),region);r.climate.months[11]=rule("winter",true,"snow");const p=plan([r]);assert.equal(p.requests[0].state,"climate-review-required");assert.equal(p.slots.length,0);});
}
for(const change of [r=>r.climate=null,r=>r.climate.verified=false,r=>r.climate.locationRevision="old",r=>r.climate.store=id(9),r=>r.geographicAllowed=false]){
 test(()=>{const r=make();change(r);const p=plan([r]);assert.equal(p.slots.length,1);assert.equal(p.requests[0].activeSlot.region,"universal");assert.equal(p.requests[0].climateRevision,null);});
}
for(const change of [r=>r.current=false,r=>r.entitled=false,r=>r.enabled=false,r=>r.preparationAllowed=false]){
 test(()=>{const r=make();change(r);const p=plan([r]);assert.equal(p.requests[0].state,"not-eligible");assert.equal(p.slots.length,0);});
}
test(()=>{const r=make();r.seasonMode="year-round";const p=plan([r]);assert.equal(p.counts.required,2);assert.equal(p.requests[0].activeSlot.season,"master");});
test(()=>{const r=make();r.seasonalAllowed=false;const p=plan([r]);assert.equal(p.counts.required,2);assert.equal(p.requests[0].activeSlot.season,"master");});
test(()=>{const r=make(),r2=make(id(1),id(8));const p=plan([r,r2]);assert.equal(p.counts.required,4);assert.ok(p.slots.every(s=>s.rooftops.length===2));});
test(()=>{const r=make(),r2=make(id(7),id(8));const p=plan([r,r2],[asset(r,3,"northeast","winter","snow")]);assert.equal(p.counts.required,8);assert.equal(p.counts.covered,1);assert.equal(p.requests[1].state,"artwork-gap");});
test(()=>{const r=make(),a=asset(r,3,"northeast","winter","snow");a.profile="ultrawide-3440x1440";assert.equal(plan([r],[a]).counts.covered,0);});
test(()=>{const r=make(),a=asset(r,3,"northeast","winter","snow");a.rightsCurrent=false;assert.equal(plan([r],[a]).counts.covered,0);});
test(()=>{const r=make();assert.equal(plan([r,r]).reason,"duplicate-demand");});
test(()=>{const r=make();r.climate.timeZone="bad-zone";assert.equal(plan([r]).requests[0].state,"climate-review-required");});
test(()=>{const r=make();r.family="retail-inventory-v1";r.lighting="dusk";assert.equal(plan([r]).reason,"invalid-demand");});
test(()=>assert.equal(planRegionalLibrary({requests:[make()],assets:[],asOf:"bad"}).reason,"invalid-clock"));
// A background never fills a slot of another OEM, destination, camera geometry, native profile, family, lighting or tenant.
for(const [k,v] of [["oem","hyundai"],["destination","customer-room"],["geometry","g2"],["profile","landscape-3x2"],["family","retail-marketing-v1"],["lighting","dusk"],["tenant",id(9)]]){
 test(()=>{const r=make(),a=asset(r,3,"northeast","winter","snow"),u=asset(r,4,"universal","master","neutral");a[k]=v;u[k]=v;const p=plan([r],[a,u]);assert.equal(p.counts.covered,0,k);assert.equal(p.requests[0].state,"artwork-gap",k);assert.equal(p.requests[0].selectedAssetId,null,k);});
}
test(()=>{const r=make(),c={...make(),destination:"customer-room"},m=asset(r,3,"northeast","winter","snow"),x=asset(c,4,"northeast","winter","snow");const p=plan([r,c],[m,x]);assert.deepEqual(p.requests.map(q=>[q.destination,q.selectedAssetId]),[["marketpass",id(3)],["customer-room",id(4)]]);});
for(const k of ["oem","destination"]){
 test(()=>{const r=make();delete r[k];assert.equal(plan([r]).reason,"invalid-demand");});
 test(()=>{const r=make(),a=asset(r,3,"northeast","winter","snow");delete a[k];assert.equal(plan([r],[a]).counts.covered,0);});
}
test(()=>{const r=make();r.destination="inventory";r.family="retail-inventory-v1";const p=plan([r],[asset(r,3,"northeast","winter","snow"),asset(r,4,"northeast","master","snow-free")]);assert.equal(p.requests[0].activeSlot.season,"master");assert.equal(p.requests[0].selectedAssetId,id(4));assert.ok(p.slots.every(s=>s.season==="master"));});
console.log(n+" regional library planning cases passed");
