// Three real-world rooftop climates on the same instant must not share a
// seasonal default. Synthetic catalog; no geocoding, storage or network.
import assert from "node:assert/strict";
import {selectRegionalBackground} from "./regional-season.mjs";
const id=n=>"30000000-0000-4000-8000-"+String(n).padStart(12,"0");
const rule=(season,snowAllowed=false,preferred="snow-free")=>({season,snowAllowed,preferred});
const months={
 // Hartford: reviewed snow months Dec-Feb.
 northeast:[rule("winter",true,"snow"),rule("winter",true,"snow"),rule("spring"),rule("spring"),rule("spring"),rule("summer"),rule("summer"),rule("summer"),rule("fall"),rule("fall"),rule("fall"),rule("winter",true,"snow")],
 // Miami and Phoenix: no snow in any month.
 "south-florida":Array.from({length:12},(_,i)=>rule(i>=4&&i<=9?"summer":"master")),
 "desert-lowland":Array.from({length:12},(_,i)=>rule(i>=2&&i<=4?"spring":i>=5&&i<=8?"summer":"master")),
};
const zones={northeast:"America/New_York","south-florida":"America/New_York","desert-lowland":"America/Phoenix"};
const catalog=[["northeast","winter","snow"],["northeast","winter","snow-free"],["northeast","master","snow-free"],
 ["south-florida","master","snow-free"],["south-florida","summer","snow-free"],["south-florida","master","snow"],
 ["desert-lowland","master","snow-free"],["desert-lowland","summer","snow-free"],["desert-lowland","master","snow"],
 ["universal","master","neutral"]];
function rooftop(region,store,asOf="2026-12-10T17:00:00.000Z"){
 const tenant=id(1);
 const s={tenant,store,oem:"infiniti",destination:"marketpass",enabled:true,entitled:true,family:"signature-v1",profile:"wide-16x9",lighting:"daylight",geometry:"g1",locationRevision:"loc-"+region,asOf,prewarmEnabled:false,
  climate:{tenant,store,current:true,verified:true,region,revision:"clim-"+region,locationRevision:"loc-"+region,evidenceRef:"noaa-normals",timeZone:zones[region],months:months[region]},assets:[]};
 s.assets=catalog.map(([r,season,scene],i)=>({tenant,oem:s.oem,destination:s.destination,rightsUntil:"2099-01-01T00:00:00.000Z",id:id(100+i),sha:String((i%9)+1).repeat(64),current:true,approved:true,rightsCurrent:true,family:s.family,profile:s.profile,lighting:s.lighting,geometry:s.geometry,region:r,season,scene}));
 return s;
}
let n=0;const check=f=>{f();n++;};
const hartford=selectRegionalBackground(rooftop("northeast",id(2)));
const miami=selectRegionalBackground(rooftop("south-florida",id(3)));
const phoenix=selectRegionalBackground(rooftop("desert-lowland",id(4)));
check(()=>{assert.equal(hartford.action,"select");assert.equal(hartford.background.region,"northeast");assert.equal(hartford.background.scene,"snow");});
check(()=>{assert.equal(miami.background.region,"south-florida");assert.equal(miami.background.scene,"snow-free");});
check(()=>{assert.equal(phoenix.background.region,"desert-lowland");assert.equal(phoenix.background.scene,"snow-free");});
check(()=>assert.equal(new Set([hartford.background.id,miami.background.id,phoenix.background.id]).size,3));
// Every month of the year: Florida and Arizona never select snow, even though
// a draft snow asset exists in their own region and in New England.
for(let m=0;m<12;m++){
 const asOf=new Date(Date.UTC(2026,m,15,17)).toISOString();
 for(const r of ["south-florida","desert-lowland"])check(()=>{const x=selectRegionalBackground(rooftop(r,id(5),asOf));assert.equal(x.background.region,r);assert.notEqual(x.background.scene,"snow");});
 check(()=>{const x=selectRegionalBackground(rooftop("northeast",id(6),asOf));assert.equal(x.background.region,"northeast");assert.equal(x.background.scene==="snow",[0,1,11].includes(m));});
}
// No cross-region substitution: a missing Phoenix asset falls to the neutral master, not to a Florida or New England scene.
check(()=>{const s=rooftop("desert-lowland",id(7));s.assets=s.assets.filter(a=>a.region!=="desert-lowland");const x=selectRegionalBackground(s);assert.equal(x.background.region,"universal");assert.equal(x.background.scene,"neutral");});
// Unverified or mismatched geography uses the neutral master only.
for(const mutate of [s=>{s.climate.verified=false},s=>{s.climate.current=false},s=>{s.climate.store=id(99)},s=>{s.climate.tenant=id(98)},s=>{s.climate.locationRevision="moved"},s=>{s.climate=null},s=>{s.climate.region="universal"}])
 check(()=>{const s=rooftop("northeast",id(8));mutate(s);const x=selectRegionalBackground(s);assert.equal(x.background.region,"universal");assert.equal(x.background.scene,"neutral");assert.equal(x.climateRevision,null);});
// Local calendar: 04:30Z on Dec 1 is still November in Phoenix.
check(()=>assert.equal(selectRegionalBackground(rooftop("desert-lowland",id(9),"2026-12-01T04:30:00.000Z")).localMonth,11));
// Disabled or unentitled rooftops hold; no paid dispatch from selection.
for(const k of ["enabled","entitled"])check(()=>{const s=rooftop("northeast",id(10));s[k]=false;const x=selectRegionalBackground(s);assert.equal(x.action,"hold");assert.equal(x.paidDispatch,false);});
console.log(n+" regional rooftop cases passed");
