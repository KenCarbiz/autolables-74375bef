import assert from "node:assert/strict";
import {resolveShowroomBranding} from "./showroom-branding.mjs";
const u=n=>"10000000-0000-4000-8000-"+String(n).padStart(12,"0");
const clock=1700000000000,until=new Date(clock+60000).toISOString();
const scope={tenant:u(1),store:u(2)};
const revisions={platformRevision:"1",rooftopRevision:"2",preferenceRevision:"3"};
const geometry={geometry:"showroom-1",family:"signature-v1",profile:"wide-16x9",lighting:"daylight"};
function fixture(){
 return {...scope,...revisions,...geometry,channel:"marketpass",nowMs:clock,
 controls:{...scope,...revisions,current:true,enabled:true,subscribed:true,preparationAllowed:true,channelAllowed:true,brandingAllowed:true},
 facility:{...scope,...geometry,id:u(3),sha:"a".repeat(64),current:true,approved:true,blankSignVerified:true,signSlotRevision:"slot-1",rightsUntil:until},
 preference:{...scope,current:true,revision:"3",mode:"dealer",signId:u(4)},
 sign:{...scope,...geometry,id:u(4),sha:"b".repeat(64),revision:"1",signSlotRevision:"slot-1",current:true,approved:true,rightsVerified:true,identityVerified:true,fitVerified:true,noCropVerified:true,noUnapprovedOemMarks:true,rightsUntil:until}};
}
let n=0;
function hold(s,reason){const r=resolveShowroomBranding(s);assert.equal(r.action,"hold");assert.equal(r.reason,reason);assert.equal(r.paidDispatch,false);assert.equal(r.publicationAuthorized,false);n++;}
let s=fixture(),r=resolveShowroomBranding(s);assert.equal(r.action,"prepare-branded");assert.equal(r.sign.id,s.sign.id);assert.equal(r.facilitySha,s.facility.sha);assert.equal(r.paidDispatch,false);assert.equal(r.publicationAuthorized,false);n++;
s=fixture();s.preference.mode="neutral";delete s.sign;s.controls.brandingAllowed=false;r=resolveShowroomBranding(s);assert.equal(r.action,"prepare-neutral");assert.equal(r.sign,null);n++;
for(const [k,v] of [["subscribed",false],["enabled",false],["current",false],["channelAllowed",false],["preparationAllowed",false],["store",u(8)],["preferenceRevision","4"]]){s=fixture();s.controls[k]=v;hold(s,"controls-not-current");}
for(const [k,v] of [["tenant",u(8)],["geometry","wrong"],["profile","square-1x1"],["family","retail-inventory-v1"],["lighting","dusk"],["approved",false],["blankSignVerified",false],["rightsUntil",new Date(clock).toISOString()],["sha","bad"]]){s=fixture();s.facility[k]=v;hold(s,"facility-not-approved");}
for(const [k,v] of [["mode","unknown"],["revision","4"],["store",u(9)],["current",false]]){s=fixture();s.preference[k]=v;hold(s,"preference-not-current");}
s=fixture();s.controls.brandingAllowed=false;hold(s,"branding-not-granted");
for(const [k,v] of [["store",u(9)],["tenant",u(9)],["id",u(9)],["approved",false],["rightsVerified",false],["identityVerified",false],["fitVerified",false],["noCropVerified",false],["noUnapprovedOemMarks",false],["geometry","wrong"],["signSlotRevision","other"],["profile","square-1x1"],["family","retail-inventory-v1"],["lighting","dusk"],["rightsUntil",new Date(clock).toISOString()],["revision","9223372036854775808"],["sha","bad"]]){s=fixture();s.sign[k]=v;hold(s,"sign-not-approved");}
s=fixture();s.channel="website-vdp";s.lighting="dusk";hold(s,"retail-daylight-required");
s=fixture();s.profile="not-real";hold(s,"invalid-scope");
s=fixture();s.platformRevision="9223372036854775808";hold(s,"invalid-scope");
console.log(n+" showroom branding policy cases passed");
