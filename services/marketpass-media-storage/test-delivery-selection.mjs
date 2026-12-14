import assert from "node:assert/strict";
import {chooseDeliveryVariant} from "./delivery-selection.mjs";
function runCases(assert){
 const tenant="a0000000-0000-4000-8000-000000000001",stay="a0000000-0000-4000-8000-000000000002",sha="a".repeat(64);
 const uid=n=>"a0000000-0000-4000-8000-"+String(n).padStart(12,"0");
 const mkProfile=(profile,widths,start,nativeWidth=Math.max(...widths))=>({profile,current:true,deliveryVersion:uid(start),compositionSha:sha,nativeWidth,variants:widths.map((width,i)=>({tenant,stay,profile,current:true,approved:true,deliveryVersion:uid(start),sourceSha:sha,id:uid(start+i+1),sha256:(i+1).toString(16).repeat(64),mime:"image/webp",width,height:Math.round(width*(profile==="wide-16x9"?9/16:18/43)),byteCount:width*100}))});
 const mk=()=>({tenant,stay,current:true,profiles:[mkProfile("wide-16x9",[780,1280,1672,1920,2560],10),mkProfile("ultrawide-3440x1440",[1280,1920,2560,3440],20)]});
 const req=(slotWidth=390,dpr=2,profile="wide-16x9")=>({slotWidth,dpr,profile});
 let n=0;const check=fn=>{fn();n++};
 for(const [w,d,p,result] of [[390,2,"wide-16x9",780],[600,2,"wide-16x9",1280],[836,2,"wide-16x9",1672],[1920,1,"wide-16x9",1920],[1280,2,"wide-16x9",2560],[3440,1,"ultrawide-3440x1440",3440],[780,4,"wide-16x9",1672],[5000,2,"wide-16x9",2560]])check(()=>assert.equal(chooseDeliveryVariant(req(w,d,p),mk()).width,result));
 check(()=>assert.equal(chooseDeliveryVariant(req(5000),mk()).underTarget,true));
 check(()=>{const a=mk();a.profiles.pop();const x=chooseDeliveryVariant(req(3440,1,"ultrawide-3440x1440"),a);assert.equal(x.kind,"unavailable");assert.equal(x.reason,"no-approved-variant")});
check(()=>{const a=mk();a.profiles.shift();const x=chooseDeliveryVariant(req(390,2,"wide-16x9"),a);assert.equal(x.kind,"unavailable");assert.equal(x.reason,"no-approved-variant")});
 check(()=>{const a=mk();a.profiles[0].variants[0].approved=false;assert.equal(chooseDeliveryVariant(req(),a).width,1280)});
 check(()=>{const a=mk();a.profiles[0].variants[0].current=false;assert.equal(chooseDeliveryVariant(req(),a).width,1280)});
 check(()=>{const a=mk();a.profiles[0].variants.reverse();assert.equal(chooseDeliveryVariant(req(),a).width,780)});
 check(()=>{const a=mk();a.current=false;assert.equal(chooseDeliveryVariant(req(),a).kind,"unavailable")});
 check(()=>assert.equal(chooseDeliveryVariant(req(),null).kind,"unavailable"));
 for(const q of [req(0),req(Infinity),req(9000),req(390,0),req(390,9),req(390,2,"constructor"),req(390,2,"unknown")])check(()=>assert.equal(chooseDeliveryVariant(q,mk()).reason,"invalid-request"));
 for(const mutate of [v=>v.tenant=uid(99),v=>v.stay=uid(99),v=>v.deliveryVersion=uid(99),v=>v.sourceSha="b".repeat(64),v=>v.profile="square-1x1",v=>v.sha256="bad",v=>v.width=0,v=>v.height=1,v=>v.mime="image/png",v=>v.byteCount=0])check(()=>{const a=mk();mutate(a.profiles[0].variants[0]);assert.equal(chooseDeliveryVariant(req(),a).reason,"conflicting-evidence")});
 check(()=>{const a=mk();a.profiles[0].variants.push({...a.profiles[0].variants[0],id:uid(99)});assert.equal(chooseDeliveryVariant(req(),a).reason,"conflicting-evidence")});
 check(()=>{const a=mk();a.profiles.push(a.profiles[0]);assert.equal(chooseDeliveryVariant(req(),a).reason,"conflicting-evidence")});
 check(()=>{const a=mk();a.profiles[0].current=false;assert.equal(chooseDeliveryVariant(req(),a).reason,"conflicting-evidence")});
 check(()=>{const a=mk();a.profiles[0].variants=[];assert.equal(chooseDeliveryVariant(req(),a).reason,"no-approved-variant")});
 check(()=>assert.equal(chooseDeliveryVariant(req(390,2,"square-1x1"),mk()).reason,"no-approved-variant"));
 const native=(widths,nativeWidth,profile="wide-16x9")=>({tenant,stay,current:true,profiles:[mkProfile(profile,widths,10,nativeWidth)]});
 for(const slot of [300,390,780,1000,1280,1500,1672,1700,1920,2560,3440,8000]){
  check(()=>{const x=chooseDeliveryVariant(req(slot,1),native([780,1280,1672,1920,2560,3440],1672));assert.equal(x.kind,"prepared");assert.ok(x.width<=1672,"upscaled "+x.width);const want=[780,1280,1672].find(w=>w>=slot)||1672;assert.equal(x.width,want);assert.equal(x.underTarget,x.width<slot)});
 }
 for(const w of [780,1280,1672,1920,2560,3440])check(()=>{const x=chooseDeliveryVariant(req(w,1),native([780,1280,1672,1920,2560,3440],1672));assert.ok(x.width<=1672)});
 check(()=>{const x=chooseDeliveryVariant(req(3440,1,"ultrawide-3440x1440"),native([1280,1920,2560,3440],1672,"ultrawide-3440x1440"));assert.equal(x.width,1280)});
 check(()=>{const a=native([1920,2560],1672);assert.equal(chooseDeliveryVariant(req(390),a).reason,"no-approved-variant")});
 check(()=>{const a=mk();a.profiles.pop();a.profiles[0].nativeWidth=1672;assert.equal(chooseDeliveryVariant(req(3440,1,"ultrawide-3440x1440"),a).reason,"no-approved-variant")});
 for(const bad of [undefined,null,0,-1,1672.5,"1672",NaN,Infinity,16385])check(()=>{const a=native([780,1280,1672],1672);a.profiles[0].nativeWidth=bad;const x=chooseDeliveryVariant(req(390),a);assert.equal(x.kind,"unavailable");assert.equal(x.reason,"native-width-unknown")});
 check(()=>{const a=native([780,1280,1672],1672);delete a.profiles[0].nativeWidth;assert.equal(chooseDeliveryVariant(req(390),a).kind,"unavailable")});
 check(()=>{const x=chooseDeliveryVariant(req(),mk());assert.equal("url" in x,false);assert.equal("storageKey" in x,false)});
 return n;
}
console.log(`${runCases(assert)} delivery selection cases passed`);
