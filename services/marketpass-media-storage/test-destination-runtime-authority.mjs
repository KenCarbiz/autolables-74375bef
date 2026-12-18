import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync,mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {loadHistoricalDigests} from "./historical-digest-gate.mjs";
import {createDestinationResolver} from "./destination-delivery.mjs";
import {createDestinationRuntimeAuthority} from "./destination-runtime-authority.mjs";

const here=fileURLToPath(new URL(".",import.meta.url));
const contract=JSON.parse(readFileSync(join(here,"../../scripts/marketpass-media/composition-contract-v1.json"),"utf8"));
const realPin=JSON.parse(readFileSync(join(here,"../../scripts/marketpass-media/artwork-repository-pin.json"),"utf8"));
const h=s=>createHash("sha256").update(s).digest("hex");
const id=n=>"c0000000-0000-4000-8000-"+String(n).padStart(12,"0");
const HIST=[h("hist-a")];
const mf=new TextEncoder().encode(JSON.stringify({record_count:1,records:[{sha256:HIST[0]}]}));
const gate=loadHistoricalDigests(mf,{...realPin,manifest_sha256:h(mf),expected_records:1});
const RECEIPTS=new Map();
const att=x=>{const r=h("receipt:"+x);RECEIPTS.set(r,x);return {origin:"original-provider-generation",providerReceiptSha256:r}};
const resolver=createDestinationResolver(contract,gate,{registry:new Set(),receipts:RECEIPTS});
let n=0;const check=async f=>{await f();n++};

const NOW=Date.parse("2026-12-14T05:00:00.000Z"),LATER="2026-12-14T05:10:00.000Z",PAST="2026-12-14T04:59:00.000Z";
const VIN="5N1DL1GS9PC374214",CFG=h("cfg");
const slotOf=(d,v)=>{const p=resolver.plan[d];return {destination:d,backgroundVersion:v,compositionCode:p.codes[v][0],deviceProfile:p.profiles[0]}};
const SLOTS=[slotOf("inventory","straight-on"),slotOf("inventory","angled"),slotOf("marketpass","cinematic"),slotOf("marketpass","daylight")];

function world(slot,over=()=>{}){
 const p=resolver.plan[slot.destination];
 const scope={tenant:id(1),store:id(2),stay:id(3),destination:slot.destination};
 const w={calls:[],clockMs:NOW,
  verify:{verified:true,current:true,...scope,deviceProfile:slot.deviceProfile,accessRevision:"acc1",expiresAt:LATER},
  billing:{...scope,verified:true,current:true,app:"autolabels",status:"active",destinations:["inventory","marketpass"],billingRevision:"bill1",expiresAt:LATER},
  stay:{...scope,verified:true,current:true,expiresAt:LATER,vin:VIN,condition:"new",inStock:true,custodyVerified:true,destinationEnabled:true,configurationSha:CFG,
   revisions:{platform:"1",rooftop:"2",preferences:"3",configuration:"4",policy:"5",season:"6",head:"7"},
   policy:{revision:"p1",factoryAllowed:true,actualAllowed:true,representativeAllowed:false,cpoAllowed:true}},
  head:{...scope,backgroundVersion:slot.backgroundVersion,compositionCode:slot.compositionCode,deviceProfile:slot.deviceProfile,verified:true,current:true,
   head:{versionId:id(10),revision:"7",action:"assign",retired:false,asset:{tenant:id(1),store:id(2),stay:id(3),vin:VIN,family:p.family,pack:p.pack,
    compositionCode:slot.compositionCode,deviceProfile:slot.deviceProfile,backgroundVersion:slot.backgroundVersion,sha256:h("asset"+slot.destination+slot.backgroundVersion),
    backgroundSha:h("bg"),sourceSha:h("src"),lineage:[],calibrationOnly:false,ancestry:{[h("asset"+slot.destination+slot.backgroundVersion)]:[],[h("bg")]:[],[h("src")]:[]},rootAttestations:Object.fromEntries([h("asset"+slot.destination+slot.backgroundVersion),h("bg"),h("src")].map(x=>[x,att(x)])),approved:true,current:true,approvedBy:id(20),intakeBy:id(21),approvalRevision:"a1",rightsCurrent:true,
    verifiedBytes:true,sourceKind:"factory",appearanceVerified:true,configurationSha:CFG,actualStayVerified:false,disclosureApproved:false}}},
  fallbacks:{...scope,verified:true,current:true,actualPhoto:{authorized:true,tenant:id(1),store:id(2),stay:id(3),vin:VIN,sha256:h("photo")},neutral:null},
  hang:null,throwOn:null};
 over(w);
 const port=(name,key)=>async(arg,o)=>{
  w.calls.push({name,arg,signal:o?.signal,timeoutMs:o?.timeoutMs});
  if(w.throwOn===name)throw Error("boom");
  if(w.hang===name)return new Promise(()=>{});
  if(w.tick?.[name])w.clockMs+=w.tick[name];
  return typeof w[key]==="function"?w[key](arg):w[key];
 };
 w.ports={verifyDestinationRequest:port("verifyDestinationRequest","verify"),readBillingAuthority:port("readBillingAuthority","billing"),
  readStayAuthority:port("readStayAuthority","stay"),readDestinationHead:port("readDestinationHead","head"),readFallbacks:port("readFallbacks","fallbacks"),now:()=>w.clockMs};
 return w;
}
const rt=(w,cfg={})=>createDestinationRuntimeAuthority({enabled:true,destinations:["inventory","marketpass"],portTimeoutMs:50,...cfg},w.ports,resolver);
const REQ={headers:{},body:{tenant:id(99),stay:id(98),destination:"customer-room"}};

// --- construction
await check(()=>assert.throws(()=>createDestinationRuntimeAuthority({enabled:true,destinations:["customer-room"]},world(SLOTS[0]).ports,resolver),/held destination/));
await check(()=>assert.throws(()=>createDestinationRuntimeAuthority({enabled:true,destinations:["social"]},world(SLOTS[0]).ports,resolver),/unknown destination/));
await check(()=>assert.throws(()=>createDestinationRuntimeAuthority({enabled:true,destinations:["inventory","inventory"]},world(SLOTS[0]).ports,resolver),/unknown destination/));
await check(async()=>{const w=world(SLOTS[0]);const x=await createDestinationRuntimeAuthority({enabled:false,destinations:["inventory"]},w.ports,resolver).authorize(REQ,SLOTS[0]);assert.equal(x.reason,"runtime-disabled");assert.equal(w.calls.length,0)});
await check(async()=>{const w=world(SLOTS[0]);const p={...w.ports};delete p.readFallbacks;assert.equal((await createDestinationRuntimeAuthority({enabled:true,destinations:["inventory"]},p,resolver).authorize(REQ,SLOTS[0])).reason,"runtime-disabled")});

// --- happy path on both servable destinations, every background version
for(const s of SLOTS)await check(async()=>{
 const w=world(s);const x=await rt(w).authorize(REQ,s);
 assert.equal(x.kind,"eligible");assert.equal(x.bytesAuthorized,false);assert.equal(x.requiresRuntimeAuthority,true);
 assert.equal(x.publicationAuthorized,false);assert.equal(x.generationAuthorized,false);assert.equal(x.paidDispatch,false);
 assert.equal(x.authorityExpiresAt,LATER);assert.equal(x.accessRevision,"acc1");assert.equal(x.billingRevision,"bill1");
 assert.deepEqual(w.calls.map(c=>c.name),["verifyDestinationRequest","readBillingAuthority","readStayAuthority","readDestinationHead","readFallbacks"]);
 // scope comes from the verified request, never from the browser body
 for(const c of w.calls.slice(1)){assert.equal(c.arg.tenant,id(1));assert.equal(c.arg.stay,id(3));assert.equal(c.arg.destination,s.destination)}
 assert.ok(w.calls.every(c=>c.signal instanceof AbortSignal&&c.timeoutMs===50));
});

// --- Customer Room is held before any port is called, even when enabled ports would say yes
for(const v of ["cinematic","daylight","premium-hero-v1"])await check(async()=>{const w=world(SLOTS[2]);const x=await rt(w).authorize(REQ,{...SLOTS[2],destination:"customer-room",backgroundVersion:v});assert.equal(x.kind,"held");assert.equal(w.calls.length,0)});
await check(async()=>{const w=world(SLOTS[0]);const x=await rt(w,{destinations:["marketpass"]}).authorize(REQ,SLOTS[0]);assert.equal(x.reason,"destination-not-enabled");assert.equal(w.calls.length,0)});

// --- request verification
for(const f of [w=>w.verify=null,w=>w.verify.verified=false,w=>w.verify.current=false,w=>w.verify.tenant="x",w=>w.verify.expiresAt=PAST,w=>w.verify.accessRevision="",
 w=>w.verify.destination="marketpass",w=>w.verify.deviceProfile="mp-ref02-ultrawide"])
 await check(async()=>{const w=world(SLOTS[0],f);const x=await rt(w).authorize(REQ,SLOTS[0]);assert.equal(x.reason,"request-not-verified");assert.equal(w.calls.length,1)});
// an inventory grant cannot open a MarketPASS slot and vice versa
await check(async()=>{const w=world(SLOTS[2],w=>{w.verify.destination="inventory"});assert.equal((await rt(w).authorize(REQ,SLOTS[2])).reason,"request-not-verified")});

// --- billing
for(const f of [w=>w.billing=null,w=>w.billing.tenant=id(77),w=>w.billing.store=id(77),w=>w.billing.stay=id(77),w=>w.billing.destination="marketpass",
 w=>w.billing.verified=false,w=>w.billing.current=false,w=>w.billing.app="autofilm",w=>w.billing.status="past_due",w=>w.billing.destinations=["marketpass"],
 w=>w.billing.billingRevision="",w=>w.billing.expiresAt=PAST])
 await check(async()=>{const w=world(SLOTS[0],f);assert.equal((await rt(w).authorize(REQ,SLOTS[0])).reason,"billing-not-current")});

// --- stay, head and fallbacks must be scoped exactly
for(const f of [w=>w.stay=null,w=>w.stay.tenant=id(77),w=>w.stay.stay=id(77),w=>w.stay.destination="marketpass",w=>w.stay.verified=false,w=>w.stay.expiresAt=PAST])
 await check(async()=>{const w=world(SLOTS[1],f);assert.equal((await rt(w).authorize(REQ,SLOTS[1])).reason,"stay-not-current")});
for(const f of [w=>w.head.tenant=id(77),w=>w.head.store=id(77),w=>w.head.backgroundVersion="straight-on",w=>w.head.deviceProfile="inventory-oem-classic-4x3",w=>w.head.compositionCode="RI-04",w=>w.head.current=false])
 await check(async()=>{const w=world(SLOTS[1],f);assert.equal((await rt(w).authorize(REQ,SLOTS[1])).reason,"head-not-current")});
for(const f of [w=>w.fallbacks=null,w=>w.fallbacks.stay=id(77),w=>w.fallbacks.verified=false])
 await check(async()=>{const w=world(SLOTS[3],f);assert.equal((await rt(w).authorize(REQ,SLOTS[3])).reason,"fallbacks-not-current")});

// --- resolver rules still apply on top of runtime authority
await check(async()=>{const w=world(SLOTS[0],w=>{w.head=null});const x=await rt(w).authorize(REQ,SLOTS[0]);assert.equal(x.kind,"fallback");assert.equal(x.decision.source,"authorized-actual-vin-photo")});
await check(async()=>{const w=world(SLOTS[2],w=>{w.head.head.asset.sha256=HIST[0]});const x=await rt(w).authorize(REQ,SLOTS[2]);assert.equal(x.reason,"historical-artwork")});
await check(async()=>{const w=world(SLOTS[2],w=>{w.stay.destinationEnabled=false});assert.equal((await rt(w).authorize(REQ,SLOTS[2])).reason,"destination-disabled")});
await check(async()=>{const w=world(SLOTS[2],w=>{w.head.head.asset.approved=false});assert.equal((await rt(w).authorize(REQ,SLOTS[2])).reason,"not-approved")});
await check(async()=>{const w=world(SLOTS[0],w=>{w.stay.condition="used";w.head.head.asset.sourceKind="representative";w.head.head.asset.disclosureApproved=true;w.stay.policy.representativeAllowed=true});assert.equal((await rt(w).authorize(REQ,SLOTS[0])).reason,"representative-not-authorized")});

// --- fail closed on throws, hangs, aborts and expiry during the reads
for(const name of ["verifyDestinationRequest","readBillingAuthority","readStayAuthority","readDestinationHead","readFallbacks"]){
 await check(async()=>{const w=world(SLOTS[0],w=>{w.throwOn=name});assert.equal((await rt(w).authorize(REQ,SLOTS[0])).reason,"authority-unavailable")});
 await check(async()=>{const w=world(SLOTS[0],w=>{w.hang=name});const t=Date.now();const x=await rt(w).authorize(REQ,SLOTS[0]);assert.equal(x.reason,"authority-unavailable");assert.ok(Date.now()-t<1000);assert.equal(w.calls.at(-1).signal.aborted,true)});
}
await check(async()=>{const w=world(SLOTS[0]);const ac=new AbortController();ac.abort();assert.equal((await rt(w).authorize(REQ,SLOTS[0],{signal:ac.signal})).reason,"authority-unavailable");assert.equal(w.calls.length,0)});
await check(async()=>{const w=world(SLOTS[0],w=>{w.tick={readStayAuthority:11*60*1000}});assert.equal((await rt(w).authorize(REQ,SLOTS[0])).reason,"stay-not-current")});
await check(async()=>{const w=world(SLOTS[0],w=>{w.tick={readFallbacks:11*60*1000}});assert.equal((await rt(w).authorize(REQ,SLOTS[0])).reason,"authority-expired")});
await check(async()=>{const w=world(SLOTS[0],w=>{w.stay.expiresAt="2026-12-14T05:01:00.000Z"});assert.equal((await rt(w).authorize(REQ,SLOTS[0])).authorityExpiresAt,"2026-12-14T05:01:00.000Z")});
await check(async()=>{const w=world(SLOTS[0]);w.ports.now=()=>12;assert.equal((await rt(w).authorize(REQ,SLOTS[0])).reason,"authority-unavailable")});

// --- planted defects
const src=readFileSync(join(here,"destination-runtime-authority.mjs"),"utf8");
const dir=mkdtempSync(join(tmpdir(),"mp-dra-"));
async function planted(name,from,to,probe){
 assert.ok(src.includes(from),"plant target missing: "+name);
 const f=join(dir,name+".mjs");writeFileSync(f,src.replace(from,to));
 const {createDestinationRuntimeAuthority:C}=await import(pathToFileURL(f).href);
 assert.equal(await probe(C),true,"planted defect not caught: "+name);n++;
}
const mk=(C,w,cfg={})=>C({enabled:true,destinations:["inventory","marketpass"],portTimeoutMs:50,...cfg},w.ports,resolver);
await planted("held-gate",'if(slot&&own(HELD,slot.destination))return result("held",HELD[slot.destination]);','',async C=>{const w=world(SLOTS[2]);const x=await mk(C,w).authorize(REQ,{...SLOTS[2],destination:"customer-room"});return x.kind!=="held"});
await planted("destination-binding","v.destination!==slot.destination||","",async C=>{const w=world(SLOTS[2],w=>{for(const k of ["verify","billing","stay","fallbacks","head"])w[k].destination="inventory"});const x=await mk(C,w).authorize(REQ,SLOTS[2]);return x.reason!=="request-not-verified"});
// Defence in depth: with every read consistently scoped to the inventory grant, the MarketPASS slot is still refused.
await check(async()=>{const w=world(SLOTS[2],w=>{for(const k of ["verify","billing","stay","fallbacks","head"])w[k].destination="inventory"});assert.equal((await rt(w).authorize(REQ,SLOTS[2])).reason,"request-not-verified")});
await planted("billing-scope","if(!same(b,scope,SCOPE)||","if(",async C=>{const w=world(SLOTS[0],w=>{w.billing.tenant=id(77)});return (await mk(C,w).authorize(REQ,SLOTS[0])).kind==="eligible"});
await planted("billing-destination","!b.destinations.includes(scope.destination)||","",async C=>{const w=world(SLOTS[0],w=>{w.billing.destinations=["marketpass"]});return (await mk(C,w).authorize(REQ,SLOTS[0])).kind==="eligible"});
await planted("head-scope",'if(h!==null&&(!same(h,slotScope,[...SCOPE,"backgroundVersion","compositionCode","deviceProfile"])||','if(h!==null&&(',async C=>{const w=world(SLOTS[1],w=>{w.head.store=id(77)});return (await mk(C,w).authorize(REQ,SLOTS[1])).kind==="eligible"});
await planted("deadline","timer=setTimeout(()=>{ac.abort();rej(Error(\"deadline\"))},portMs)","timer=0",async C=>{const w=world(SLOTS[0],w=>{w.hang="readFallbacks"});const x=await Promise.race([mk(C,w).authorize(REQ,SLOTS[0]),new Promise(r=>setTimeout(()=>r("hung"),300))]);return x==="hung"});
await planted("expiry-recheck","if(!future(expiresAt,n))return result(\"denied\",\"authority-expired\");","",async C=>{const w=world(SLOTS[0],w=>{w.tick={readFallbacks:11*60*1000}});return (await mk(C,w).authorize(REQ,SLOTS[0])).kind==="eligible"});

console.log(`destination runtime authority: ${n} checks passed (fake ports; not production integration)`);
