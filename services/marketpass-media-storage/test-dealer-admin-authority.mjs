// Composes the real admin preview boundary with the dealer-admin grant reader.
// Synthetic ports only: no database, credentials, provider or network.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createAdminArtworkPreview} from "./admin-artwork-preview.mjs";
import {bearerToken,createDealerAdminGrantReader,createImageStudioProjectionHandler} from "./dealer-admin-authority.mjs";
const sha=async b=>createHash("sha256").update(b).digest("hex");
const u=n=>"20000000-0000-4000-8000-"+String(n).padStart(12,"0");
const bytes=Uint8Array.of(9,8,7,6,5),objectSha=await sha(bytes);
const origin="https://dealer.example.test",clock=1700000000000,date=o=>new Date(clock+o).toISOString();
const scope={tenant:u(1),store:u(2),stay:u(3),channel:"marketpass",profile:"wide-16x9",versionId:u(4)};
const token="eyJhbGciOiJIUzI1NiJ9.synthetic.session";
const user=u(5);
const grantRow={tenant_id:scope.tenant,store_id:scope.store,stay_id:scope.stay,vin:"JN1TESTADMN000001",channel:"marketpass",profile:"wide-16x9",version_id:scope.versionId,role:"manager",grant_revision:"a".repeat(64)};
const billing={...scope,verified:true,current:true,app:"autolabels",status:"active",billingRevision:"bill-1",expiresAt:date(60000)};
const evidence={...scope,verified:true,current:true,placementApproved:true,appearanceVerified:true,regionVerified:true,evidenceRevision:"ev-1",policyRevision:"policy",settingsRevision:"mpc1:1:2:3",sourceKind:"factory",configurationSha:"a".repeat(64),masterSourceSha:"b".repeat(64),backgroundSha:"c".repeat(64),sourceRevision:"source",publicationRevision:"publication",mediaRevision:"media",custodySeq:"2",snapshotRevision:"3",snapshotSha:"d".repeat(64),expiresAt:date(60000)};
const row={tenant_id:scope.tenant,store_id:scope.store,stay_id:scope.stay,channel:scope.channel,profile:scope.profile,policy_revision:evidence.policyRevision,settings_revision:evidence.settingsRevision,source_revision:evidence.sourceRevision,publication_revision:evidence.publicationRevision,media_revision:evidence.mediaRevision,custody_seq:"2",snapshot_revision:"3",snapshot_sha:evidence.snapshotSha,version_id:scope.versionId,rendition_id:u(6),head_revision:"1",object_sha:objectSha,mime_type:"image/webp",byte_count:String(bytes.length),width:1600,height:900,eligible_until:date(60000)};
const path="/api/marketpass/admin/artwork-preview/"+scope.versionId;
const req=({method="GET",url=origin+path,headers={}}={})=>new Request(url,{method,headers:{"sec-fetch-site":"same-origin",authorization:"Bearer "+token,...headers}});
function fixture(){
 const f={session:{verified:true,userId:user,sessionRevision:"sess-1",expiresAt:date(60000)},rows:[{...grantRow}],
  billing:{...billing},evidence:{...evidence},row:{...row},sessions:0,grantQueries:0,privateReads:0,hook:null,time:clock,seenUsers:[]};
 const readAdminGrant=createDealerAdminGrantReader({enabled:true},{
  verifySession:async t=>{f.sessions++;assert.equal(t,token);return f.session;},
  queryPreviewGrant:async(userId,versionId)=>{f.grantQueries++;f.seenUsers.push(userId);assert.equal(versionId,scope.versionId);return f.rows.map(r=>({...r}));},
  now:()=>f.time});
 f.ports={readAdminGrant,readBillingAuthority:async()=>f.billing,readCurrentEvidence:async()=>f.evidence,queryPrimary:async()=>[f.row],
  readPrivate:async(tenant,key)=>{f.privateReads++;assert.equal(key,tenant+"/"+objectSha+".webp");if(f.hook)f.hook();return {mime:"image/webp",bytes:bytes.slice()};},
  sha256:sha,now:()=>f.time};
 f.serve=createAdminArtworkPreview({enabled:true,origin},f.ports);
 return f;
}
let cases=0;
async function denied(f,r=req(),reads=0){const res=await f.serve(r,scope.versionId);assert.equal(res.status,404);assert.equal((await res.arrayBuffer()).byteLength,0);assert.equal(f.privateReads,reads);cases++;}

// Positive: exact bytes, no-store, grant read on both gateway passes.
let f=fixture();let res=await f.serve(req(),scope.versionId);
assert.equal(res.status,200);assert.deepEqual(new Uint8Array(await res.arrayBuffer()),bytes);
assert.match(res.headers.get("cache-control"),/no-store/);assert.equal(f.grantQueries,2);assert.deepEqual(f.seenUsers,[user,user]);cases++;

// Bearer parsing: only "Bearer <token>".
assert.equal(bearerToken(new Request(origin,{headers:{authorization:"Basic abc"}})),null);
assert.equal(bearerToken(new Request(origin,{headers:{authorization:"Bearer short"}})),null);
assert.equal(bearerToken(new Request(origin)),null);cases+=3;

// Missing or rejected session.
f=fixture();await denied(f,new Request(origin+path,{headers:{"sec-fetch-site":"same-origin"}}));assert.equal(f.sessions,0);
for(const [k,v] of [["verified",false],["userId","not-a-uuid"],["sessionRevision",""],["expiresAt",date(0)]]){f=fixture();f.session[k]=v;await denied(f);assert.equal(f.grantQueries,0);}
f=fixture();f.session=null;await denied(f);

// Browser-provided authorization claims are ignored: a non-admin user with
// forged role/tenant/store headers still gets no grant.
f=fixture();f.rows=[];await denied(f,req({headers:{"x-role":"owner","x-tenant-id":scope.tenant,"x-store-id":scope.store,"x-can-manage-settings":"true","x-platform-admin":"true"}}));
f=fixture();res=await f.serve(req({headers:{"x-tenant-id":u(99),"x-store-id":u(98)}}),scope.versionId);
assert.equal(res.status,200);assert.deepEqual(f.seenUsers,[user,user]);cases++;

// Server row checks.
for(const [k,v] of [["role","salesperson"],["role","readonly"],["version_id",u(9)],["channel","customer-room"],["profile","banner"],["vin","bad"],["grant_revision","x"],["tenant_id","nope"]]){f=fixture();f.rows[0][k]=v;await denied(f);}
f=fixture();f.rows=[{...grantRow},{...grantRow}];await denied(f);

// Cross-dealership: a grant for another tenant/store never matches the private lookup.
f=fixture();f.rows[0].tenant_id=u(77);await denied(f);
f=fixture();f.rows[0].store_id=u(78);await denied(f);

// Revocation and stale revisions between the two gateway reads.
f=fixture();f.hook=()=>{f.rows=[];};await denied(f,req(),1);
f=fixture();f.hook=()=>{f.rows[0].grant_revision="b".repeat(64);};await denied(f,req(),1);
f=fixture();f.hook=()=>{f.session={...f.session,sessionRevision:"sess-2"};};await denied(f,req(),1);
f=fixture();f.hook=()=>{f.billing.status="canceled";};await denied(f,req(),1);
f=fixture();f.hook=()=>{f.row.snapshot_revision="4";};await denied(f,req(),1);

// Session nearly expired: grant lifetime is capped by the session.
f=fixture();f.session.expiresAt=date(1);f.hook=()=>{f.time=clock+5;};await denied(f,req(),1);

// Disabled reader denies everything.
{const r=createDealerAdminGrantReader({enabled:false},{});assert.equal(await r(req(),scope.versionId),null);cases++;}

// Studio projection handler.
const store=scope.store,ppath="/api/marketpass/admin/image-studio/"+store;
const projection={tenant:scope.tenant,role:"gsm",memberRevision:"c".repeat(64),store:{id:store,active:true,subscribed:true},
 platform:{revision:"11",enabled:true,preparation:true,paidGeneration:false,delivery:true},
 rooftop:{revision:"7",enabled:true,preparation:true,geographic:true,seasonal:false,marketpass:true,customerRoom:false,websiteInventory:false,inventoryFeed:false,myDomainInventory:false,marketing:false,usedEnhancement:true,representativeUsed:false,cpo:false},
 preferences:{revision:"3",platformRevision:"11",rooftopRevision:"7",current:true,newMode:"original",usedMode:"actual-enhanced",cpoMode:"original",seasonMode:"year-round",channels:["marketpass"]},
 vinOverrides:[{stay:scope.stay,vin:"JN1TESTADMN000001",condition:"used",heads:[{channel:"marketpass",profile:"wide-16x9",revision:"1",versionId:scope.versionId,action:"assign"}]}]};
function studio(p=projection,session={verified:true,userId:user,sessionRevision:"s",expiresAt:date(60000)}){
 const calls=[];return {calls,h:createImageStudioProjectionHandler({enabled:true,origin},{verifySession:async()=>session,queryProjection:async(uid,sid)=>{calls.push([uid,sid]);return p===null?null:structuredClone(p);},now:()=>clock})};
}
const sreq=(o={})=>new Request(o.url??origin+ppath,{method:o.method??"GET",headers:{"sec-fetch-site":"same-origin",authorization:"Bearer "+token,...(o.headers??{})}});
let s=studio();res=await s.h(sreq(),store);
assert.equal(res.status,200);assert.match(res.headers.get("content-type"),/application\/json/);assert.match(res.headers.get("cache-control"),/no-store/);
const body=await res.json();assert.equal(body.role,"gsm");assert.deepEqual(s.calls,[[user,store]]);cases++;
for(const r of [sreq({method:"POST"}),sreq({url:origin+ppath+"?tenant="+u(9)}),sreq({url:"https://evil.example.test"+ppath}),sreq({headers:{"sec-fetch-site":"cross-site"}}),
 sreq({headers:{origin:"https://evil.example.test"}}),new Request(origin+ppath,{headers:{"sec-fetch-site":"same-origin"}})]){
 s=studio();res=await s.h(r,store);assert.equal(res.status,404);assert.equal(s.calls.length,0);cases++;
}
s=studio(null);res=await s.h(sreq(),store);assert.equal(res.status,404);cases++;
for(const bad of [
 p=>{p.preferences.channels=["fax"];},p=>{p.store.id=u(55);},p=>{p.role="salesperson";},p=>{p.platform.enabled="yes";},
 p=>{p.vinOverrides[0].heads[0].profile="stretched-21x9";},p=>{p.vinOverrides[0].vin="NOT A VIN";},p=>{p.rooftop.cpo=1;},
]){const p=structuredClone(projection);bad(p);s=studio(p);res=await s.h(sreq(),store);assert.equal(res.status,404);cases++;}
{const p=structuredClone(projection);p.rooftop=null;p.preferences=null;p.vinOverrides=[];s=studio(p);res=await s.h(sreq(),store);assert.equal(res.status,200);cases++;}
s=studio(projection,{verified:true,userId:user,sessionRevision:"s",expiresAt:date(-1)});res=await s.h(sreq(),store);assert.equal(res.status,404);assert.equal(s.calls.length,0);cases++;
console.log(cases+" dealer admin authority cases passed");
