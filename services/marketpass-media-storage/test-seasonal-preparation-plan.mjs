import assert from "node:assert/strict";
import {planSeasonalPreparation} from "./seasonal-preparation-plan.mjs";
const id=n=>"a0000000-0000-4000-8000-"+String(n).padStart(12,"0");
const rule=(season,preferred="snow-free")=>({season,preferred,snowAllowed:preferred==="snow"});
const asOf="2026-12-10T19:00:00.000Z";
function make(region="northeast",store=id(2),tenant=id(1),zone="America/New_York"){
 const months=Array.from({length:12},()=>rule("master"));
 months[0]=rule("winter",region==="northeast"?"snow":"snow-free");
 return {tenant,store,current:true,entitled:true,enabled:true,preparationAllowed:true,geographicAllowed:true,seasonalAllowed:true,seasonMode:"automatic",oem:"infiniti",destination:"marketpass",family:"signature-v1",profile:"wide-16x9",lighting:"daylight",geometry:"g1",locationRevision:"loc1",platformRevision:"1",rooftopRevision:"2",preferenceRevision:"3",climate:{tenant,store,current:true,verified:true,region,revision:"c1",locationRevision:"loc1",evidenceRef:"e1",timeZone:zone,months}};
}
const asset=(r,n,region=r.climate.region,season="winter",scene="snow")=>({tenant:r.tenant,id:id(n),sha:"a".repeat(64),current:true,approved:true,rightsCurrent:true,rightsUntil:"2099-01-01T00:00:00.000Z",oem:r.oem,destination:r.destination,geometry:r.geometry,family:r.family,profile:r.profile,lighting:r.lighting,region,season,scene});
const plan=(requests,assets=[],date=asOf,horizonDays=30)=>planSeasonalPreparation({requests,assets,asOf:date,horizonDays});
let n=0;
function test(fn){fn();n++;}
test(()=>{const r=make(),p=plan([r]);assert.equal(p.state,"planned");assert.equal(p.transitions.length,1);const t=p.transitions[0];assert.equal(t.effectiveAt,"2027-01-01T05:00:00.000Z");assert.equal(t.to.scene,"snow");assert.equal(t.action,"review-artwork-gap");assert.equal(t.requiresFreshAuthorization,true);assert.equal(t.paidDispatch,false);assert.equal(t.publicationAuthorized,false);assert.equal(p.paidDispatch,false);assert.equal(p.publicationAuthorized,false);});
test(()=>{const r=make(),a=asset(r,4),p=plan([r],[a]);assert.equal(p.transitions[0].action,"review-preparation");assert.deepEqual(p.transitions[0].asset,{id:a.id,sha:a.sha});assert.equal(p.transitions[0].planKey,plan([r],[a]).transitions[0].planKey);r.preferenceRevision="4";assert.notEqual(p.transitions[0].planKey,plan([r],[a]).transitions[0].planKey);});
test(()=>{const r=make(),a=asset(r,4);a.rightsCurrent=false;assert.equal(plan([r],[a]).transitions[0].action,"review-artwork-gap");});
test(()=>{const r=make();assert.equal(plan([r],[asset(r,4),asset(r,5)]).transitions[0].action,"review-artwork-conflict");});
test(()=>{const r=make(),a=asset(r,4);assert.equal(plan([r],[a,{...a,season:"spring"}]).transitions[0].action,"review-artwork-conflict");});
test(()=>{const r=make(),a=asset(r,4,"northeast","winter","snow-free");assert.equal(plan([r],[a]).transitions[0].action,"review-artwork-gap");});
test(()=>{const r=make(),r2=make("hawaii",id(3),id(1),"Pacific/Honolulu");const p=plan([r,r2]);assert.deepEqual(p.transitions.map(x=>x.effectiveAt),["2027-01-01T05:00:00.000Z","2027-01-01T10:00:00.000Z"]);assert.equal(p.transitions[1].to.scene,"snow-free");});
test(()=>{const r=make();r.climate.months[3]=rule("spring");const p=plan([r],[],"2027-03-20T12:00:00.000Z");assert.equal(p.transitions[0].effectiveAt,"2027-04-01T04:00:00.000Z");});
test(()=>{const r=make();r.climate.months[0]=rule("master");r.climate.months[2]=rule("spring");const p=plan([r],[],"2027-01-31T18:00:00.000Z");assert.equal(p.transitions[0].effectiveAt,"2027-03-01T05:00:00.000Z");});
test(()=>{const r=make();assert.equal(plan([r],[],asOf,7).skipped[0].reason,"no-transition-in-window");});
test(()=>{const r=make();r.climate.months[0]=rule("master");assert.equal(plan([r]).skipped[0].reason,"no-transition-in-window");});
for(const change of [r=>r.seasonalAllowed=false,r=>r.geographicAllowed=false,r=>r.seasonMode="year-round"]){test(()=>{const r=make();change(r);assert.equal(plan([r]).skipped[0].reason,"automatic-seasonal-disabled");});}
for(const change of [r=>r.climate=null,r=>r.climate.verified=false,r=>r.climate.locationRevision="old",r=>r.climate.store=id(9)]){test(()=>{const r=make();change(r);assert.equal(plan([r]).skipped[0].reason,"climate-unverified");});}
for(const change of [r=>r.current=false,r=>r.entitled=false,r=>r.enabled=false,r=>r.preparationAllowed=false]){test(()=>{const r=make();change(r);assert.equal(plan([r]).skipped[0].reason,"not-eligible");});}
test(()=>{const r=make("south-florida");r.climate.months[0]=rule("winter","snow");assert.equal(plan([r]).skipped[0].reason,"climate-review-required");});
test(()=>{const r=make();delete r.platformRevision;assert.equal(plan([r]).skipped[0].reason,"control-revisions-unverified");});
test(()=>{const r=make(),r2=make("northeast",id(3),id(8));const p=plan([r,r2],[asset(r,4)]);assert.equal(p.transitions[0].action,"review-preparation");assert.equal(p.transitions[1].action,"review-artwork-gap");});
test(()=>{const r=make();assert.equal(plan([r,r]).reason,"duplicate-demand");});
test(()=>assert.equal(plan([make()],[],asOf,31).reason,"invalid-input"));
test(()=>assert.equal(plan([make()],[],"bad").reason,"invalid-clock"));
test(()=>{const r=make();r.destination="inventory";r.family="retail-inventory-v1";const p=plan([r],[asset(r,4)]);assert.equal(p.transitions.length,0);assert.equal(p.skipped[0].reason,"destination-has-no-seasonal-variants");});
for(const [k,v] of [["oem","nissan"],["destination","customer-room"],["geometry","g9"],["profile","landscape-3x2"]]){
 test(()=>{const r=make(),a=asset(r,4);a[k]=v;const t=plan([r],[a]).transitions[0];assert.equal(t.action,"review-artwork-gap",k);assert.equal(t.asset,null,k);});
}
test(()=>{const r=make(),a=asset(r,4);a.rightsUntil="2026-12-20T00:00:00.000Z";const t=plan([r],[a]).transitions[0];assert.equal(t.action,"review-artwork-gap");assert.equal(t.asset,null);});
console.log(n+" seasonal preparation planning cases passed");
