import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync,mkdtempSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {loadHistoricalDigests} from "./historical-digest-gate.mjs";
import {createDestinationResolver} from "./destination-delivery.mjs";

const here=fileURLToPath(new URL(".",import.meta.url));
const contract=JSON.parse(readFileSync(join(here,"../../scripts/marketpass-media/composition-contract-v1.json"),"utf8"));
const realPin=JSON.parse(readFileSync(join(here,"../../scripts/marketpass-media/artwork-repository-pin.json"),"utf8"));
const h=s=>createHash("sha256").update(s).digest("hex");
const id=n=>"b0000000-0000-4000-8000-"+String(n).padStart(12,"0");
let n=0;const check=f=>{f();n++};

// Synthetic historical manifest and pin (no real artwork digests needed).
const HIST=[h("hist-1"),h("hist-2"),h("hist-3"),h("hist-4")];
const manifest=o=>new TextEncoder().encode(JSON.stringify(o));
const goodManifest=manifest({schema:"x",record_count:4,records:HIST.map(s=>({sha256:s}))});
const pinFor=bytes=>({...realPin,manifest_sha256:h(bytes),expected_records:4});
const gate=loadHistoricalDigests(goodManifest,pinFor(goodManifest));

// --- gate
check(()=>{assert.equal(gate.ok,true);assert.equal(gate.size,4);assert.equal(gate.isHistorical(HIST[0]),true);assert.equal(gate.isHistorical(h("new")),false)});
check(()=>{const b=goodManifest.slice();b[b.length-2]^=1;assert.equal(loadHistoricalDigests(b,pinFor(goodManifest)).reason,"manifest-digest")});
check(()=>{const b=manifest({record_count:3,records:HIST.slice(0,3).map(s=>({sha256:s}))});assert.equal(loadHistoricalDigests(b,pinFor(b)).reason,"record-count")});
check(()=>{const b=manifest({record_count:4,records:[HIST[0],HIST[0],HIST[1],HIST[2]].map(s=>({sha256:s}))});assert.equal(loadHistoricalDigests(b,pinFor(b)).reason,"record")});
check(()=>assert.equal(loadHistoricalDigests(goodManifest,realPin).reason,"manifest-digest"));
check(()=>assert.equal(loadHistoricalDigests(goodManifest,{...pinFor(goodManifest),schema:"other"}).reason,"pin"));
check(()=>assert.equal(loadHistoricalDigests("not bytes",pinFor(goodManifest)).reason,"manifest-bytes"));
// Real pinned manifest, only where the private artwork repository is checked out.
const realPath=process.env.MARKETPASS_ORIGINALS_MANIFEST;
let realChecked=false;
if(realPath&&existsSync(realPath)){
 const g=loadHistoricalDigests(new Uint8Array(readFileSync(realPath)),realPin);
 check(()=>{assert.equal(g.ok,true);assert.equal(g.size,realPin.expected_records)});realChecked=true;
 var realGate=g,realSample=JSON.parse(readFileSync(realPath,"utf8")).records.map(r=>r.sha256);
}

// The test plays the server: each synthetic root gets its own receipt, bound to that root's digest.
const RECEIPTS=new Map();
const att=x=>{const r=h("receipt:"+x);RECEIPTS.set(r,x);return {origin:"original-provider-generation",providerReceiptSha256:r}};
const TRUST={registry:new Set([h("bg")]),receipts:RECEIPTS};
const R=createDestinationResolver(contract,gate,TRUST);

// --- destination plan from the composition contract
check(()=>assert.deepEqual(Object.keys(R.plan).sort(),["inventory","marketpass"]));
check(()=>assert.deepEqual([...R.plan.inventory.versions].sort(),["angled","straight-on"]));
check(()=>assert.deepEqual([...R.plan.marketpass.versions].sort(),["cinematic","daylight"]));
check(()=>assert.ok(contract.excluded_profiles?.["cr-*"]||JSON.stringify(contract).includes('"cr-*"')));
check(()=>assert.throws(()=>createDestinationResolver({...contract,compositions:[...contract.compositions,{...contract.compositions[0],code:"MP-99",scene:"dusk"}]},gate),/destination/));
check(()=>assert.throws(()=>createDestinationResolver(contract,{ok:false}),/historical/));

// --- fixtures
const VIN="5N1DL1GS9PC374214",CFG=h("config"),RAW_BG=h("bg"),PHOTO=h("photo"),NEUTRAL=h("neutral");
function slot(dest,ver){const p=R.plan[dest];return {destination:dest,backgroundVersion:ver,compositionCode:p.codes[ver][0],deviceProfile:p.profiles[0]}}
function auth(req,over=x=>x){
 const p=R.plan[req.destination];
 const a={verified:true,current:true,tenant:id(1),store:id(2),stay:id(3),vin:VIN,condition:"new",inStock:true,custodyVerified:true,subscribed:true,
  destinations:{inventory:true,marketpass:true,"customer-room":true},configurationSha:CFG,
  revisions:{platform:"1",rooftop:"2",preferences:"3",configuration:"4",policy:"5",season:"6",head:"7"},
  policy:{revision:"p1",factoryAllowed:true,actualAllowed:true,representativeAllowed:true,cpoAllowed:true},
  head:{versionId:id(10),revision:"7",action:"assign",retired:false,asset:{tenant:id(1),store:id(2),stay:id(3),vin:VIN,family:p.family,pack:p.pack,
   compositionCode:req.compositionCode,deviceProfile:req.deviceProfile,backgroundVersion:req.backgroundVersion,
   sha256:h("asset:"+req.destination+req.backgroundVersion),backgroundSha:RAW_BG,sourceSha:h("src"),lineage:[h("lin")],
   approved:true,current:true,approvedBy:id(20),intakeBy:id(21),approvalRevision:"a1",rightsCurrent:true,verifiedBytes:true,
   sourceKind:"factory",appearanceVerified:true,configurationSha:CFG,actualStayVerified:false,disclosureApproved:false,calibrationOnly:false}},
  fallbacks:{actualPhoto:{authorized:true,tenant:id(1),store:id(2),stay:id(3),vin:VIN,sha256:PHOTO},
   neutral:{approved:true,current:true,tenant:null,family:p.family,deviceProfile:req.deviceProfile,sha256:NEUTRAL}}};
 const r=over(a)||a;
 const as=r.head&&r.head.asset;
 if(as&&as.ancestry===undefined)as.ancestry=Object.fromEntries([as.sha256,as.backgroundSha,as.sourceSha,...(Array.isArray(as.lineage)?as.lineage:[])].filter(x=>typeof x==="string").map(x=>[x,[]]));
 if(as&&as.rootAttestations===undefined)as.rootAttestations=Object.fromEntries([as.sha256,as.backgroundSha,as.sourceSha,...(Array.isArray(as.lineage)?as.lineage:[])].filter(x=>typeof x==="string")
  .map(x=>[x,att(x)]));
 return r;
}
const mod=f=>a=>{f(a);return a};
const ALL=[];for(const d of Object.keys(R.plan))for(const v of R.plan[d].versions)ALL.push(slot(d,v));
check(()=>assert.equal(ALL.length,4));
// Customer Room is held whatever the authority says, and never aliases a MarketPASS slot.
for(const v of [...R.plan.marketpass.versions,"any"])check(()=>{const q={...slot("marketpass",R.plan.marketpass.versions[0]),destination:"customer-room",backgroundVersion:v};const x=R.resolve(q,auth(slot("marketpass",R.plan.marketpass.versions[0])));assert.equal(x.kind,"held");assert.equal(x.reason,"customer-room-compositions-not-pinned");assert.equal(x.sha256,undefined)});
check(()=>assert.equal(R.resolve({destination:"customer-room"},null).kind,"held"));

// --- synthetic end to end: every destination x background version x code x device profile
for(const d of Object.keys(R.plan))for(const v of R.plan[d].versions)for(const code of R.plan[d].codes[v])for(const prof of R.plan[d].profiles)check(()=>{
 const q={destination:d,backgroundVersion:v,compositionCode:code,deviceProfile:prof};const x=R.resolve(q,auth(q));
 assert.equal(x.kind,"eligible");assert.equal(x.source,"factory");assert.equal(x.publicationAuthorized,false);assert.equal(x.generationAuthorized,false);assert.equal(x.paidDispatch,false);
});

// --- empty production catalog: nothing generated is ever served
for(const q of ALL){
 check(()=>assert.deepEqual([R.resolve(q,auth(q,mod(a=>{a.head=null}))).kind,R.resolve(q,auth(q,mod(a=>{a.head=null}))).source],["fallback","authorized-actual-vin-photo"]));
 check(()=>{const x=R.resolve(q,auth(q,mod(a=>{a.head=null;a.fallbacks.actualPhoto=null})));assert.equal(x.source,"approved-neutral-scenery")});
 check(()=>{const x=R.resolve(q,auth(q,mod(a=>{a.head=null;a.fallbacks={}})));assert.equal(x.kind,"missing");assert.equal(x.sha256,null)});
}

// --- historical artwork never delivered, on any digest, even when approved
for(const q of ALL)for(const f of [a=>a.head.asset.sha256=HIST[0],a=>a.head.asset.backgroundSha=HIST[1],a=>a.head.asset.sourceSha=HIST[2],a=>a.head.asset.lineage=[h("x"),HIST[3]]])
 check(()=>{const x=R.resolve(q,auth(q,mod(f)));assert.equal(x.reason,"historical-artwork");assert.notEqual(x.kind,"eligible");assert.notEqual(x.sha256,HIST[0])});
// ...and never used as a fallback either
for(const q of ALL)check(()=>{const x=R.resolve(q,auth(q));assert.equal(x.bytesAuthorized,false);assert.equal(x.requiresRuntimeAuthority,true)});
check(()=>{const q=ALL[0];const x=R.resolve(q,auth(q,mod(a=>{a.head=null;a.fallbacks.actualPhoto.sha256=HIST[0];a.fallbacks.neutral.sha256=HIST[1]})));assert.equal(x.kind,"missing")});

// --- unapproved assets never delivered
for(const f of [a=>a.head.asset.approved=false,a=>a.head.asset.current=false,a=>a.head.asset.approvedBy=a.head.asset.intakeBy,a=>a.head.asset.approvedBy=null,a=>a.head.asset.approvalRevision=""])
 for(const q of ALL)check(()=>assert.equal(R.resolve(q,auth(q,mod(f))).reason,"not-approved"));
for(const f of [a=>a.head.asset.rightsCurrent=false,a=>a.head.asset.verifiedBytes=false])check(()=>assert.equal(R.resolve(ALL[1],auth(ALL[1],mod(f))).reason,"asset-not-verified"));
check(()=>assert.equal(R.resolve(ALL[0],auth(ALL[0],mod(a=>{a.fallbacks.neutral.approved=false;a.fallbacks.actualPhoto=null;a.head=null}))).kind,"missing"));

// --- tenant and rooftop isolation
for(const k of ["tenant","store","stay"])for(const q of ALL)check(()=>assert.equal(R.resolve(q,auth(q,mod(a=>{a.head.asset[k]=id(99)}))).reason,"cross-scope-asset"));
check(()=>assert.equal(R.resolve(ALL[0],auth(ALL[0],mod(a=>{a.head.asset.vin="1HGCM82633A004352"}))).reason,"cross-scope-asset"));
for(const k of ["tenant","store","stay","vin"])check(()=>{const q=ALL[2];const x=R.resolve(q,auth(q,mod(a=>{a.head=null;a.fallbacks.actualPhoto[k]=k==="vin"?"1HGCM82633A004352":id(98)})));assert.equal(x.source,"approved-neutral-scenery")});
check(()=>{const q=ALL[2];const x=R.resolve(q,auth(q,mod(a=>{a.head=null;a.fallbacks.actualPhoto=null;a.fallbacks.neutral.tenant=id(97)})));assert.equal(x.kind,"missing")});

// --- authority, stay and per-rooftop destination switches
for(const f of [a=>a.verified=false,a=>a.current=false,a=>a.tenant="x",a=>a.vin="BAD"])check(()=>assert.equal(R.resolve(ALL[0],auth(ALL[0],mod(f))).reason,"authority"));
for(const k of ["inStock","custodyVerified","subscribed"])check(()=>assert.equal(R.resolve(ALL[0],auth(ALL[0],mod(a=>{a[k]=false}))).reason,"stay-not-deliverable"));
for(const q of ALL)check(()=>assert.equal(R.resolve(q,auth(q,mod(a=>{a.destinations[q.destination]=false}))).reason,"destination-disabled"));
check(()=>assert.equal(R.resolve(ALL[0],auth(ALL[0],mod(a=>{a.revisions.head="x"}))).reason,"revisions"));

// --- slot validation and no device-profile substitution
check(()=>assert.equal(R.resolve({...ALL[0],destination:"social"},auth(ALL[0])).reason,"unknown-destination"));
check(()=>assert.equal(R.resolve({...ALL[0],backgroundVersion:"dusk"},auth(ALL[0])).reason,"unknown-background-version"));
check(()=>{const q=slot("marketpass","cinematic");assert.equal(R.resolve({...q,compositionCode:R.plan.marketpass.codes.daylight[0]},auth(q)).reason,"composition-not-in-version")});
check(()=>{const q=slot("marketpass","cinematic");assert.equal(R.resolve({...q,deviceProfile:R.plan.inventory.profiles[0]},auth(q)).reason,"device-profile-not-in-family")});
check(()=>{const q=slot("marketpass","cinematic");assert.equal(R.resolve({...q,deviceProfile:"wide-16x9"},auth(q)).reason,"device-profile-not-in-family")});
check(()=>{const q=slot("marketpass","cinematic");const other=R.plan.marketpass.profiles[1];assert.equal(R.resolve(q,auth(q,mod(a=>{a.head.asset.deviceProfile=other}))).reason,"asset-not-for-slot")});
check(()=>{const q=slot("marketpass","daylight");assert.equal(R.resolve(q,auth(q,mod(a=>{a.head.asset.backgroundVersion="cinematic"}))).reason,"asset-not-for-slot")});
check(()=>{const q=slot("inventory","angled");assert.equal(R.resolve(q,auth(q,mod(a=>{a.head.asset.pack="signature-v1"}))).reason,"asset-not-for-slot")});

// --- new, used and certified pre-owned policies
const used=(c,kind,extra={})=>a=>{a.condition=c;Object.assign(a.head.asset,{sourceKind:kind,...extra})};
for(const q of ALL){
 check(()=>assert.equal(R.resolve(q,auth(q,mod(used("new","representative",{disclosureApproved:true})))).reason,"new-exact-match-required"));
 check(()=>assert.equal(R.resolve(q,auth(q,mod(a=>{a.configurationSha=h("other-config")}))).reason,"new-exact-match-required"));
 check(()=>assert.equal(R.resolve(q,auth(q,mod(a=>{a.head.asset.appearanceVerified=false}))).reason,"new-exact-match-required"));
 check(()=>assert.equal(R.resolve(q,auth(q,mod(a=>{a.policy.factoryAllowed=false}))).reason,"new-exact-match-required"));
 for(const c of ["used","cpo"]){
  check(()=>assert.equal(R.resolve(q,auth(q,mod(used(c,"factory")))).reason,"factory-not-for-preowned"));
  check(()=>assert.equal(R.resolve(q,auth(q,mod(used(c,"actual-enhanced",{actualStayVerified:true})))).kind,"eligible"));
  check(()=>assert.equal(R.resolve(q,auth(q,mod(used(c,"actual-enhanced")))).reason,"actual-not-permitted"));
  // Representative stays ineligible for the initial program even with every flag set.
  check(()=>{const x=R.resolve(q,auth(q,mod(used(c,"representative",{disclosureApproved:true,appearanceVerified:true}))));assert.equal(x.reason,"representative-not-authorized");assert.equal(x.source,"authorized-actual-vin-photo")});
 }
 check(()=>assert.equal(R.resolve(q,auth(q,mod(a=>{used("cpo","actual-enhanced",{actualStayVerified:true})(a);a.policy.cpoAllowed=false}))).reason,"cpo-not-permitted"));
 check(()=>assert.equal(R.resolve(q,auth(q,mod(a=>{used("used","actual-enhanced",{actualStayVerified:true})(a);a.policy.cpoAllowed=false}))).kind,"eligible"));
}

// --- head lifecycle: stale, retired, withdrawn, replaced, rolled back
check(()=>assert.equal(R.resolve(ALL[0],auth(ALL[0],mod(a=>{a.head.revision="6"}))).reason,"head-stale"));
for(const q of ALL)check(()=>assert.equal(R.resolve(q,auth(q,mod(a=>{a.head.retired=true}))).reason,"head-retired"));
for(const q of ALL){
 check(()=>{const x=R.resolve(q,auth(q,mod(a=>{a.head.action="suppress"})));assert.equal(x.kind,"missing");assert.equal(x.reason,"head-suppress");assert.equal(x.sha256,null)});
 check(()=>{const x=R.resolve(q,auth(q,mod(a=>{a.head.action="original"})));assert.equal(x.kind,"fallback");assert.equal(x.source,"authorized-actual-vin-photo");assert.equal(x.sha256,PHOTO)});
}
check(()=>assert.equal(R.resolve(ALL[0],auth(ALL[0],mod(a=>{a.head.action="publish"}))).reason,"head-action"));
for(const q of ALL)check(()=>{
 const before=R.resolve(q,auth(q));
 const after=R.resolve(q,auth(q,mod(a=>{a.revisions.head="8";a.head.revision="8";a.head.versionId=id(11);a.head.asset.sha256=h("replacement")})));
 assert.equal(after.kind,"eligible");assert.notEqual(after.cacheKey,before.cacheKey);assert.equal(after.sha256,h("replacement"));
});
check(()=>{const q=ALL[3];const x=R.resolve(q,auth(q,mod(a=>{a.head.action="rollback";a.head.versionId=id(12)})));assert.equal(x.kind,"eligible");assert.equal(x.versionId,id(12))});
check(()=>{const q=ALL[3];const x=R.resolve(q,auth(q,mod(a=>{a.head.action="rollback";a.head.asset.sha256=HIST[0]})));assert.equal(x.reason,"historical-artwork")});

// --- cache invalidation: every revision, the head version and policy move the key
for(const q of ALL){
 const base=R.resolve(q,auth(q)).cacheKey;
 check(()=>assert.equal(R.resolve(q,auth(q)).cacheKey,base));
 for(const k of ["platform","rooftop","preferences","configuration","policy","season"])check(()=>assert.notEqual(R.resolve(q,auth(q,mod(a=>{a.revisions[k]="900"}))).cacheKey,base));
 check(()=>assert.notEqual(R.resolve(q,auth(q,mod(a=>{a.policy.revision="p2"}))).cacheKey,base));
 check(()=>assert.notEqual(R.resolve(q,auth(q,mod(a=>{a.head.versionId=id(13)}))).cacheKey,base));
 check(()=>assert.notEqual(R.resolve(q,auth(q,mod(a=>{a.condition="used";a.head.asset.sourceKind="actual-enhanced";a.head.asset.actualStayVerified=true}))).cacheKey,base));
}
check(()=>{const keys=new Set(ALL.map(q=>R.resolve(q,auth(q)).cacheKey));assert.equal(keys.size,ALL.length)});
check(()=>{const q=ALL[0];assert.notEqual(R.resolve(q,auth(q,mod(a=>{a.store=id(50);a.head.asset.store=id(50);a.fallbacks.actualPhoto.store=id(50)}))).cacheKey,R.resolve(q,auth(q)).cacheKey)});

// --- every real historical digest is refused on every destination
if(realChecked){
 const RR=createDestinationResolver(contract,realGate,TRUST);
 check(()=>{for(const q of ALL)for(const d of realSample){
  const x=RR.resolve(q,auth(q,mod(a=>{a.head.asset.sha256=d})));
  assert.equal(x.reason,"historical-artwork");assert.notEqual(x.sha256,d);
 }});
}

// --- planted defects: each guard is proven able to fail its own case
const src=readFileSync(join(here,"destination-delivery.mjs"),"utf8");
const dir=mkdtempSync(join(tmpdir(),"mp-dd-"));
async function planted(name,from,to,probe){
 const pairs=Array.isArray(from)?from:[[from,to]];let body=src;
 for(const [x,y] of pairs){assert.ok(body.includes(x),"plant target missing: "+name);body=body.replace(x,y)}
 const f=join(dir,name+".mjs");writeFileSync(f,body.replace('"./historical-digest-gate.mjs"',JSON.stringify(pathToFileURL(join(here,"historical-digest-gate.mjs")).href)));
 const {createDestinationResolver:C}=await import(pathToFileURL(f).href);
 assert.equal(probe(C(contract,gate,TRUST)),true,"planted defect not caught: "+name);n++;
}
await planted("historical",[["if(blocked(s.sha256,s.backgroundSha,s.sourceSha,...s.lineage))","if(false)"],["if(!walked.clean)return fallback(","if(false)return fallback("]],"",X=>{const q=ALL[0];return X.resolve(q,auth(q,mod(a=>{a.head.asset.sha256=HIST[0]}))).kind==="eligible"});
await planted("second-person","s.approvedBy===s.intakeBy||","",X=>{const q=ALL[0];return X.resolve(q,auth(q,mod(a=>{a.head.asset.approvedBy=a.head.asset.intakeBy}))).kind==="eligible"});
await planted("exact-match","s.configurationSha!==a.configurationSha","false",X=>{const q=ALL[0];return X.resolve(q,auth(q,mod(a=>{a.configurationSha=h("other")}))).kind==="eligible"});
await planted("cross-scope","if(s.tenant!==a.tenant||","if(",X=>{const q=ALL[0];return X.resolve(q,auth(q,mod(a=>{a.head.asset.tenant=id(99)}))).kind==="eligible"});
await planted("representative-hold",'if(s.sourceKind==="representative")return fallback("representative-not-authorized");','',X=>{const q=ALL[0];return X.resolve(q,auth(q,mod(used("used","representative",{disclosureApproved:true})))).kind==="eligible"});
await planted("suppress-missing",'if(h.action==="suppress")return out("missing","head-suppress",{source:null,sha256:null,cacheKey});','if(h.action==="suppress")return fallback("head-suppress");',X=>{const q=ALL[0];return X.resolve(q,auth(q,mod(a=>{a.head.action="suppress"}))).kind!=="missing"});
await planted("customer-room-hold",'if(r&&own(HELD,r.destination))return out("held",HELD[r.destination]);','',X=>{const q={...slot("marketpass","cinematic"),destination:"customer-room"};return X.resolve(q,auth(slot("marketpass","cinematic"))).kind!=="held"});
await planted("cache-revision","...REVISION_KEYS.map(k=>a.revisions[k]),","",X=>{const q=ALL[0];return X.resolve(q,auth(q)).cacheKey===X.resolve(q,auth(q,mod(a=>{a.revisions.season="900"}))).cacheKey});


// --- transitive historical lineage and calibration-only candidates are never delivered
for(const q of ALL){
 const parent=h("parent:"+q.destination+q.backgroundVersion),grand=h("grand:"+q.destination+q.backgroundVersion);
 check(()=>{const x=R.resolve(q,auth(q,mod(a=>{const s=a.head.asset;s.ancestry={[s.sha256]:[parent],[parent]:[grand],[grand]:[HIST[0]],[s.backgroundSha]:[],[s.sourceSha]:[],[s.lineage[0]]:[]}})));
  assert.equal(x.reason,"historical-artwork");assert.notEqual(x.kind,"eligible")});
 check(()=>{const x=R.resolve(q,auth(q,mod(a=>{const s=a.head.asset;s.ancestry={[s.sha256]:[parent],[s.backgroundSha]:[],[s.sourceSha]:[],[s.lineage[0]]:[]}})));
  assert.equal(x.reason,"lineage-unverified");assert.notEqual(x.kind,"eligible")});
 check(()=>{const x=R.resolve(q,auth(q,mod(a=>{a.head.asset.ancestry=null})));assert.equal(x.reason,"lineage-unverified")});
 check(()=>{const x=R.resolve(q,auth(q,mod(a=>{a.head.asset.rootAttestations=null})));assert.equal(x.reason,"lineage-unverified")});
 check(()=>{const x=createDestinationResolver(contract,gate).resolve(q,auth(q));assert.equal(x.reason,"lineage-unverified")});
 check(()=>{const x=createDestinationResolver(contract,gate,{registry:new Set([RAW_BG]),receipts:new Set([h("other-receipt")])}).resolve(q,auth(q));assert.equal(x.reason,"lineage-unverified")});
 check(()=>{const x=createDestinationResolver(contract,gate,{registry:new Set(),receipts:RECEIPTS}).resolve(q,auth(q,mod(a=>{const s=a.head.asset;s.rootAttestations={[s.sha256]:att(s.sha256),[s.sourceSha]:att(s.sourceSha),[s.lineage[0]]:att(s.lineage[0]),[s.backgroundSha]:{origin:"owner-supplied-reference",registryId:"ref-x",registrySha256:s.backgroundSha}}})));
  assert.equal(x.reason,"lineage-unverified")});
 check(()=>{const x=R.resolve(q,auth(q,mod(a=>{a.head.asset.rootAttestations={}})));assert.equal(x.reason,"lineage-unverified")});
 check(()=>{const x=R.resolve(q,auth(q,mod(a=>{const s=a.head.asset;s.rootAttestations={[s.sha256]:att(s.sha256),[s.sourceSha]:att(s.sourceSha),[s.lineage[0]]:att(s.lineage[0]),[s.backgroundSha]:{origin:"owner-supplied-reference",registryId:"ref-x",registrySha256:h("other")}}})));
  assert.equal(x.reason,"lineage-unverified")});
 check(()=>{const x=R.resolve(q,auth(q,mod(a=>{const s=a.head.asset;s.rootAttestations={[s.sha256]:att(s.sha256),[s.sourceSha]:att(s.sourceSha),[s.lineage[0]]:att(s.lineage[0]),[s.backgroundSha]:{origin:"owner-supplied-reference",registryId:"ref-x",registrySha256:s.backgroundSha}}})));
 // A receipt bound to another digest does not attest this root (the same receipt reused for every root).
 check(()=>{const x=R.resolve(q,auth(q,mod(a=>{const s=a.head.asset;const one=att(s.sourceSha);s.rootAttestations={[s.sha256]:one,[s.sourceSha]:one,[s.lineage[0]]:one,[s.backgroundSha]:one}})));
  assert.equal(x.reason,"lineage-unverified")});
  assert.notEqual(x.reason,"lineage-unverified")});
 check(()=>{const x=R.resolve(q,auth(q,mod(a=>{const s=a.head.asset;s.ancestry={[s.sha256]:[parent],[parent]:[s.sha256],[s.backgroundSha]:[],[s.sourceSha]:[],[s.lineage[0]]:[]}})));assert.equal(x.reason,"lineage-unverified")});
 for(const v of [true,undefined,"yes"])check(()=>{const x=R.resolve(q,auth(q,mod(a=>{a.head.asset.calibrationOnly=v})));assert.equal(x.reason,"calibration-only");assert.notEqual(x.kind,"eligible");assert.notEqual(x.sha256,auth(q).head.asset.sha256)});
}

await planted("lineage","if(!walked.clean)return fallback(","if(false)return fallback(",X=>{const q=ALL[0];const g=h("g");return X.resolve(q,auth(q,mod(a=>{const s=a.head.asset;s.ancestry={[s.sha256]:[g],[g]:[HIST[0]],[s.backgroundSha]:[],[s.sourceSha]:[],[s.lineage[0]]:[]}}))).kind==="eligible"});
await planted("calibration-only","if(s.calibrationOnly!==false)return fallback(","if(false)return fallback(",X=>{const q=ALL[0];return X.resolve(q,auth(q,mod(a=>{a.head.asset.calibrationOnly=true}))).kind==="eligible"});
console.log(`destination delivery: ${n} checks passed${realChecked?" (real pinned manifest verified)":" (real manifest not present; synthetic gate only)"}`);
