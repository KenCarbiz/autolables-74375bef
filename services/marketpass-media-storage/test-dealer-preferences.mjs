import assert from "node:assert/strict";
import {resolveDealerMediaPreferences} from "./dealer-preferences.mjs";
function runCases(a){
 const tenant="a0000000-0000-4000-8000-000000000001",store="a0000000-0000-4000-8000-000000000002";
 const mk=()=>{const g={tenant,store,current:true,canManageSettings:true,subscribed:true,platformRevision:"1",rooftopRevision:"2",preferenceRevision:"3",channels:["marketpass","customer-room"],factory:true,actualEnhancement:true,representative:false,cpo:false,geographic:true,seasonal:true};return [g,{tenant,store,platformRevision:"1",rooftopRevision:"2",preferenceRevision:"3",newMode:"factory",usedMode:"actual-enhanced",cpoMode:"original",seasonMode:"automatic",channels:["marketpass"]}]};
 let n=0;const check=fn=>{fn();n++};
 check(()=>a.equal(resolveDealerMediaPreferences(...mk()).valid,true));
 for(const change of [g=>g.current=false,g=>g.canManageSettings=false,g=>g.subscribed=false,g=>g.channels=["constructor"],g=>g.representative="true"])check(()=>{const [g,d]=mk();change(g);a.equal(resolveDealerMediaPreferences(g,d).reason,"not-authorized")});
 for(const change of [d=>d.store="other",d=>d.tenant="other",d=>d.platformRevision="2",d=>d.rooftopRevision="3",d=>d.preferenceRevision="4",d=>d.budget=999,d=>d.snow=true])check(()=>{const [g,d]=mk();change(d);a.equal(resolveDealerMediaPreferences(g,d).reason,"stale-or-wrong-scope")});
 for(const change of [d=>d.newMode="representative",d=>d.usedMode="factory",d=>d.seasonMode="snow",d=>d.channels=["marketpass","marketpass"]])check(()=>{const [g,d]=mk();change(d);a.equal(resolveDealerMediaPreferences(g,d).reason,"invalid-preference")});
 check(()=>{const [g,d]=mk();g.factory=false;a.equal(resolveDealerMediaPreferences(g,d).reason,"factory-not-granted")});
 check(()=>{const [g,d]=mk();d.usedMode="representative";a.equal(resolveDealerMediaPreferences(g,d).reason,"used-or-cpo-mode-not-granted")});
 check(()=>{const [g,d]=mk();d.cpoMode="actual-enhanced";a.equal(resolveDealerMediaPreferences(g,d).reason,"used-or-cpo-mode-not-granted")});
 check(()=>{const [g,d]=mk();g.seasonal=false;a.equal(resolveDealerMediaPreferences(g,d).reason,"seasonal-not-granted")});
 check(()=>{const [g,d]=mk();d.channels=["website-vdp"];a.equal(resolveDealerMediaPreferences(g,d).reason,"channel-not-granted")});
 check(()=>{const [g,d]=mk();d.usedMode="intelligent";a.equal(resolveDealerMediaPreferences(g,d).usedAllowedSources.join(","),"actual-enhanced")});
 check(()=>{const [g,d]=mk();g.actualEnhancement=false;d.usedMode="intelligent";a.equal(resolveDealerMediaPreferences(g,d).valid,false)});
 check(()=>{const [g,d]=mk();d.channels=["marketpass","customer-room"];a.equal(resolveDealerMediaPreferences(g,d).preferences.channels.join(","),"customer-room,marketpass")});
 return n;
}
console.log(`${runCases(assert)} dealer preference cases passed`);
