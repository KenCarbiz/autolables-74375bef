import assert from "node:assert/strict";
import {selectRegionalBackground} from "./regional-season.mjs";
function runCases(assert){
 const id=n=>"a0000000-0000-4000-8000-"+String(n).padStart(12,"0"),tenant=id(1),store=id(2);
 const rule=(season,snowAllowed=false,preferred="snow-free")=>({season,snowAllowed,preferred});
 const mk=()=>{const s={tenant,store,enabled:true,entitled:true,family:"signature-v1",profile:"wide-16x9",lighting:"dusk",geometry:"g1",locationRevision:"loc1",asOf:"2026-12-10T19:00:00.000Z",prewarmEnabled:true,climate:{tenant,store,current:true,verified:true,region:"northeast",revision:"c1",locationRevision:"loc1",evidenceRef:"e1",timeZone:"America/New_York",months:[rule("winter",true,"snow"),rule("winter",true,"snow"),...Array.from({length:8},()=>rule("summer")),rule("fall"),rule("winter",true,"snow")]},assets:[]};s.assets=[["northeast","winter","snow"],["northeast","winter","snow-free"],["northeast","fall","snow-free"],["universal","master","neutral"],["south-florida","master","snow-free"],["desert-lowland","master","snow-free"],["south-florida","master","snow"]].map(([region,season,scene],i)=>({tenant,id:id(i+3),sha:String(i+1).repeat(64),current:true,approved:true,rightsCurrent:true,family:s.family,profile:s.profile,lighting:s.lighting,geometry:s.geometry,region,season,scene}));return s};
 let n=0;const check=f=>{f();n++};
 check(()=>assert.equal(selectRegionalBackground(mk()).background.scene,"snow"));
 for(const region of ["south-florida","desert-lowland"]){check(()=>{const s=mk();s.climate.region=region;s.climate.months=Array.from({length:12},()=>rule("master"));const x=selectRegionalBackground(s);assert.equal(x.background.region,region);assert.equal(x.background.scene,"snow-free")})}
 for(const mutate of [s=>s.climate=null,s=>s.climate.locationRevision="stale",s=>s.climate.store=id(99),s=>s.climate.verified=false])check(()=>{const s=mk();mutate(s);assert.equal(selectRegionalBackground(s).background.region,"universal")});
 for(const mutate of [s=>s.assets[0].approved=false,s=>s.assets[0].rightsCurrent=false,s=>s.assets[0].tenant=id(99),s=>s.assets[0].geometry="other"])check(()=>{const s=mk();mutate(s);assert.equal(selectRegionalBackground(s).background.scene,"snow-free")});
 check(()=>{const s=mk();s.assets.push({...s.assets[0],id:id(99)});assert.equal(selectRegionalBackground(s).reason,"conflicting-backgrounds")});
 check(()=>{const s=mk();s.asOf="2026-12-01T02:00:00.000Z";const x=selectRegionalBackground(s);assert.equal(x.localMonth,11);assert.equal(x.prewarm.background.scene,"snow")});
 check(()=>{const s=mk();s.asOf="2026-12-01T05:00:00.000Z";assert.equal(selectRegionalBackground(s).localMonth,12)});
 check(()=>{const s=mk();s.asOf="2026-02-30T00:00:00.000Z";assert.equal(selectRegionalBackground(s).action,"hold")});
 check(()=>{const s=mk();s.climate.timeZone="bad-zone";assert.equal(selectRegionalBackground(s).action,"hold")});
 check(()=>{const s=mk();s.climate.region="south-florida";s.climate.months=Array.from({length:12},()=>rule("master"));s.override={tenant,store,authorized:true,climateRevision:"c1",region:"south-florida",season:"winter",scene:"snow"};assert.equal(selectRegionalBackground(s).reason,"invalid-override")});
 check(()=>{const s=mk();s.override={tenant,store,authorized:true,climateRevision:"c1",region:"northeast",season:"winter",scene:"snow-free"};assert.equal(selectRegionalBackground(s).background.scene,"snow-free")});
 check(()=>{const s=mk();s.assets=[];assert.equal(selectRegionalBackground(s).action,"artwork-gap")});
 check(()=>{const s=mk();s.family="retail-inventory-v1";assert.equal(selectRegionalBackground(s).reason,"retail-daylight-required")});
 check(()=>assert.equal(selectRegionalBackground(mk()).paidDispatch,false));
 return n;
}
console.log(`${runCases(assert)} regional seasonal cases passed`);
