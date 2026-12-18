// Isolated cases for destination-byte-authority.mjs over a scripted executor.
import assert from "node:assert/strict";
import {createDestinationByteAuthority,DESTINATION_BYTE_SQL as Q,BYTE_CHANNELS} from "./destination-byte-authority.mjs";
import {DESTINATION_DELIVERY_CONTRACT} from "./destination-delivery.mjs";

const T="10000000-0000-4000-8000-000000000001",S="10000000-0000-4000-8000-000000000002",Y="10000000-0000-4000-8000-000000000003";
const V="10000000-0000-4000-8000-000000000004",G="10000000-0000-4000-8000-000000000005",RF="10000000-0000-4000-8000-000000000006",RN="10000000-0000-4000-8000-000000000007";
const SHA="ab".repeat(32),NOW=1800000000000,LATER=String(NOW+60000);
const nativeProfiles=[{id:"inventory-oem-classic-3x2",width:1920,height:1280},{id:"inventory-oem-classic-4x3",width:1920,height:1440},
 {id:"mp-ref02-desktop",width:1920,height:1080},{id:"mp-ref02-ultrawide",width:3440,height:1440},{id:"cr-desktop",width:1536,height:382}];
function rows(over={}){
 const r={
  [Q.GRANT_SQL]:[{grant_id:G,audience:"autolabels-private-inventory-media",channel:"website-vdp",profile:"landscape-3x2",version_id:V,verified:true,current:true,expires_ms:LATER}],
  [Q.EVIDENCE_SQL]:[{verified:true,current:true,placement_approved:true,appearance_verified:true,region_verified:true,evidence_revision:"e1",policy_revision:"policy",
   settings_revision:"s",source_kind:"factory",configuration_sha:"cd".repeat(32),master_source_sha:"ef".repeat(32),background_sha:"01".repeat(32),custody_seq:"0",snapshot_revision:"3",snapshot_sha:"23".repeat(32),expires_ms:LATER}],
  [Q.LOOKUP_SQL]:[{tenant_id:T,store_id:S,stay_id:Y,channel:"website-vdp",profile:"landscape-3x2",version_id:V,rendition_id:RN,object_sha:SHA,mime_type:"image/webp",
   byte_count:"1234",width:1920,height:1280,eligible_ms:LATER,custody_seq:"0",snapshot_revision:"3",snapshot_sha:"23".repeat(32)}],
  [Q.MAPPING_SQL]:[{upstream_tenant_id:T,upstream_rooftop_id:RF,verified:true,current:true,expires_ms:LATER}],
  [Q.BILLING_SQL]:[{verified:true,current:true,status:"active",rooftop_id:RF,product_ids:["autolabels"],grant_expires_ms:LATER}]
 };
 for(const [k,v] of Object.entries(over))r[Q[k]]=typeof v==="function"?v(structuredClone(r[Q[k]])):v;
 return r;
}
function make(over,{throwOn}={}){
 const calls=[];const r=rows(over);
 const a=createDestinationByteAuthority({execute:async(sql,params,o)=>{calls.push({sql,params,o});if(throwOn===sql)throw Error("boom");return r[sql];},nativeProfiles,now:()=>NOW});
 return {a,calls};
}
const eligible=(o={})=>({kind:"eligible",reason:"approved",contract:DESTINATION_DELIVERY_CONTRACT,bytesAuthorized:false,requiresRuntimeAuthority:true,sha256:SHA,versionId:V,...o});
const scope=(o={})=>({destination:"inventory",channel:"website-vdp",tenant:T,store:S,stay:Y,deviceProfile:"inventory-oem-classic-3x2",profile:"landscape-3x2",versionId:V,
 grant:{grantId:G,environment:"ci-a",accessRevision:"1"},...o});
const sig=()=>({signal:new AbortController().signal});
let n=0;const check=async f=>{await f();n++;};

await check(async()=>{const {a,calls}=make();const r=await a.authorize(eligible(),scope(),sig());assert.equal(r.kind,"authorized");assert.equal(r.bytesAuthorized,true);
 assert.equal(r.sha256,SHA);assert.equal(r.byteCount,1234);assert.equal(r.expiresAt,new Date(NOW+60000).toISOString());assert.equal(calls.length,5);
 assert.equal(calls[0].params[2],"autolabels-private-inventory-media");assert.equal(r.publicationAuthorized,false);assert.equal(r.generationAuthorized,false);assert.equal(r.paidDispatch,false)});
// Customer Room: held with no read, whatever else is supplied.
await check(async()=>{const {a,calls}=make();const r=await a.authorize(eligible(),scope({destination:"customer-room",channel:"customer-room",deviceProfile:"cr-desktop"}),sig());
 assert.equal(r.kind,"held");assert.equal(r.reason,"customer-room-compositions-not-pinned");assert.equal(r.bytesAuthorized,false);assert.equal(calls.length,0)});
// Exact native profile only: no 16:9 rendition for an ultrawide slot, no 4:3 slot from 3:2.
await check(async()=>{const {a,calls}=make();const r=await a.authorize(eligible(),scope({destination:"marketpass",channel:"marketpass",deviceProfile:"mp-ref02-ultrawide",profile:"wide-16x9"}),sig());
 assert.equal(r.reason,"profile-not-native");assert.equal(calls.length,0)});
await check(async()=>{const {a}=make();assert.equal((await a.authorize(eligible(),scope({deviceProfile:"inventory-oem-classic-4x3"}),sig())).reason,"profile-not-native")});
await check(async()=>{const {a}=make();assert.equal((await a.authorize(eligible(),scope({deviceProfile:"unknown-profile"}),sig())).reason,"profile-not-native")});
// Identical ratios and even identical dimensions do not authorize another destination or profile.
await check(async()=>{const {a,calls}=make();const r=await a.authorize(eligible(),scope({deviceProfile:"inventory-oem-classic-4x3",profile:"compact-4x3"}),sig());assert.equal(r.reason,"profile-not-native");assert.equal(calls.length,0)});
await check(async()=>{const {a,calls}=make();const r=await a.authorize(eligible(),scope({deviceProfile:"mp-ref02-desktop",profile:"wide-16x9"}),sig());assert.equal(r.reason,"profile-not-native");assert.equal(calls.length,0)});
await check(async()=>{const {a}=make({LOOKUP_SQL:r=>{r[0].width=960;r[0].height=640;return r}});assert.equal((await a.authorize(eligible(),scope(),sig())).reason,"native-dimensions")});
// Channel must belong to the destination.
for(const [d,c] of [["inventory","marketpass"],["marketpass","website-vdp"],["inventory","social"],["inventory","customer-room"],["social","social"]])
 await check(async()=>{const {a,calls}=make();assert.equal((await a.authorize(eligible(),scope({destination:d,channel:c}),sig())).reason,"destination-channel");assert.equal(calls.length,0)});
// Eligibility is required, and is never itself byte authority.
for(const e of [null,eligible({kind:"fallback"}),eligible({bytesAuthorized:true}),eligible({requiresRuntimeAuthority:false}),eligible({contract:"other"}),eligible({sha256:"x"})])
 await check(async()=>{const {a,calls}=make();assert.equal((await a.authorize(e,scope(),sig())).reason,"not-eligible");assert.equal(calls.length,0)});
await check(async()=>{const {a}=make();assert.equal((await a.authorize(eligible(),scope({grant:null}),sig())).reason,"grant-required")});
await check(async()=>{const {a}=make();assert.equal((await a.authorize(eligible(),scope({versionId:G}),sig())).reason,"scope")});
// Each primary read fails closed.
const planted=[["GRANT_SQL",[],"grant"],["GRANT_SQL",r=>{r[0].current=false;return r},"grant"],["GRANT_SQL",r=>{r[0].audience="autolabels-private-marketpass-media";return r},"grant"],
 ["EVIDENCE_SQL",r=>{r[0].region_verified=false;return r},"evidence"],["EVIDENCE_SQL",r=>{r[0].appearance_verified=false;return r},"evidence"],["EVIDENCE_SQL",[{},{}],"evidence"],
 ["LOOKUP_SQL",[],"lookup"],["LOOKUP_SQL",r=>[...r,...r],"lookup"],["LOOKUP_SQL",r=>{r[0].object_sha="ff".repeat(32);return r},"digest-mismatch"],
 ["LOOKUP_SQL",r=>{r[0].profile="wide-16x9";return r},"lookup-scope"],["LOOKUP_SQL",r=>{r[0].custody_seq="1";return r},"evidence-stale"],
 ["LOOKUP_SQL",r=>{r[0].mime_type="image/png";return r},"object"],["MAPPING_SQL",[],"billing-mapping"],["MAPPING_SQL",r=>{r[0].upstream_tenant_id=S;return r},"billing-mapping"],
 ["BILLING_SQL",r=>{r[0].status="trial";return r},"billing"],["BILLING_SQL",r=>{r[0].product_ids=["autofilm"];return r},"billing"],["BILLING_SQL",r=>[...r,...r],"billing"],
 ["BILLING_SQL",r=>{r[0].grant_expires_ms=String(NOW-1);return r},"expired"],["EVIDENCE_SQL",r=>{r[0].expires_ms="bad";return r},"expired"]];
for(const [k,v,reason] of planted)await check(async()=>{const {a}=make({[k]:v});const r=await a.authorize(eligible(),scope(),sig());assert.equal(r.kind,"denied",k+" "+reason);assert.equal(r.reason,reason);assert.equal(r.bytesAuthorized,false)});
for(const k of Object.keys(Q))await check(async()=>{const {a}=make({},{throwOn:Q[k]});assert.equal((await a.authorize(eligible(),scope(),sig())).reason,"authority-unavailable")});
await check(async()=>{const {a}=make();assert.equal((await a.authorize(eligible(),scope(),{})).reason,"authority-unavailable")});
await check(async()=>{assert.deepEqual(BYTE_CHANNELS.inventory,["website-vdp","website-srp","inventory-feed","my-domain-inventory"]);assert.equal(Object.isFrozen(BYTE_CHANNELS.inventory),true);
 assert.throws(()=>createDestinationByteAuthority({execute:async()=>[],nativeProfiles:[...nativeProfiles,nativeProfiles[0]]}),/native/)});
console.log(n+" destination byte authority cases passed");
