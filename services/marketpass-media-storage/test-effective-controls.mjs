import assert from "node:assert/strict";
import {effectiveMediaControls} from "./effective-controls.mjs";
function runCases(assert){
 const tenant="a0000000-0000-4000-8000-000000000001",store="a0000000-0000-4000-8000-000000000002";
 const mk=()=>({platform:{revision:"1",enabled:true,preparation:true,paid_generation:true,delivery:true},rooftop:{tenant,store,revision:"1",enabled:true,preparation:true,paid_generation:true,geographic:true,seasonal:true,marketpass:true,customer_room:false,website_inventory:false,inventory_feed:false,my_domain_inventory:false,marketing:false,used_enhancement:false,representative_used:false,cpo:false},entitlement:{tenant,store,current:true,subscribed:true},budget:{tenant,store,current:true,enabled:true,frozen:false},condition:"new",channel:"marketpass"});
 let n=0;const check=f=>{f();n++};
 for(const k of ["prepare","paid","deliver","geographic","seasonal"])check(()=>assert.equal(effectiveMediaControls(mk())[k],true));
 for(const k of ["customer-room","website-vdp","website-srp","inventory-feed","my-domain-inventory","website-marketing","my-domain-marketing","social"])check(()=>{const s=mk();s.channel=k;assert.equal(effectiveMediaControls(s).reason,"channel-disabled")});
 for(const change of [s=>s.budget.frozen=true,s=>s.budget=null,s=>s.budget.store="other",s=>s.platform.paid_generation=false,s=>s.rooftop.paid_generation=false])check(()=>{const s=mk();change(s);assert.equal(effectiveMediaControls(s).paid,false);assert.equal(effectiveMediaControls(s).prepare,true)});
 for(const change of [s=>s.entitlement.current=false,s=>s.entitlement.subscribed=false,s=>s.entitlement.store="other",s=>s.entitlement=null])check(()=>{const s=mk();change(s);assert.equal(effectiveMediaControls(s).reason,"entitlement-required")});
 check(()=>{const s=mk();s.platform={revision:"2",enabled:false,preparation:false,paid_generation:false,delivery:false};assert.equal(effectiveMediaControls(s).reason,"disabled")});
 check(()=>{const s=mk();s.platform.enabled=false;assert.equal(effectiveMediaControls(s).reason,"invalid-controls")});
 check(()=>{const s=mk();s.rooftop.geographic=false;assert.equal(effectiveMediaControls(s).reason,"invalid-controls")});
 check(()=>{const s=mk();s.rooftop.revision=1;assert.equal(effectiveMediaControls(s).reason,"unverified-controls")});
 check(()=>{const s=mk();s.condition="used";assert.equal(effectiveMediaControls(s).reason,"used-disabled")});
 check(()=>{const s=mk();s.condition="used";s.rooftop.used_enhancement=true;assert.equal(effectiveMediaControls(s).actualEnhancement,true);assert.equal(effectiveMediaControls(s).representative,false)});
 check(()=>{const s=mk();s.condition="cpo";s.rooftop.used_enhancement=true;assert.equal(effectiveMediaControls(s).reason,"cpo-disabled")});
 check(()=>{const s=mk();s.condition="cpo";s.rooftop.cpo=true;s.rooftop.representative_used=true;assert.equal(effectiveMediaControls(s).representative,true)});
 check(()=>{const s=mk();s.platform.delivery=false;assert.equal(effectiveMediaControls(s).deliver,false);assert.equal(effectiveMediaControls(s).prepare,true)});
 check(()=>{const s=mk();s.channel="constructor";assert.equal(effectiveMediaControls(s).reason,"invalid-scope")});
 return n;
}
console.log(`${runCases(assert)} control policy cases passed`);
