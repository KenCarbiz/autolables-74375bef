import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createAdminArtworkPreview} from "./admin-artwork-preview.mjs";
const sha=async bytes=>createHash("sha256").update(bytes).digest("hex");
const u=n=>"10000000-0000-4000-8000-"+String(n).padStart(12,"0");
const bytes=Uint8Array.of(1,2,3,4),objectSha=await sha(bytes);
const origin="https://dealer.example.test",clock=1700000000000,date=offset=>new Date(clock+offset).toISOString();
const scope={tenant:u(1),store:u(2),stay:u(3),channel:"marketpass",profile:"wide-16x9",versionId:u(4)};
const grant={...scope,authority:"autolabels-dealer-admin",verified:true,current:true,canManageSettings:true,rooftopVerified:true,custodyVerified:true,inStock:true,actor:u(5),vin:"TESTVIN1234567890",sessionRevision:"session-1",grantRevision:"grant-1",expiresAt:date(10000)};
const billing={...scope,verified:true,current:true,app:"autolabels",status:"active",billingRevision:"bill-1",expiresAt:date(10000)};
const evidence={...scope,verified:true,current:true,placementApproved:true,appearanceVerified:true,regionVerified:true,evidenceRevision:"ev-1",policyRevision:"policy",settingsRevision:"mpc1:1:2:3",sourceKind:"factory",configurationSha:"a".repeat(64),masterSourceSha:"b".repeat(64),backgroundSha:"c".repeat(64),sourceRevision:"source",publicationRevision:"publication",mediaRevision:"media",custodySeq:"2",snapshotRevision:"3",snapshotSha:"d".repeat(64),expiresAt:date(10000)};
const row={tenant_id:scope.tenant,store_id:scope.store,stay_id:scope.stay,channel:scope.channel,profile:scope.profile,policy_revision:evidence.policyRevision,settings_revision:evidence.settingsRevision,source_revision:evidence.sourceRevision,publication_revision:evidence.publicationRevision,media_revision:evidence.mediaRevision,custody_seq:"2",snapshot_revision:"3",snapshot_sha:evidence.snapshotSha,version_id:scope.versionId,rendition_id:u(6),head_revision:"1",object_sha:objectSha,mime_type:"image/webp",byte_count:"4",width:1600,height:900,eligible_until:date(10000)};
const path="/api/marketpass/admin/artwork-preview/"+scope.versionId;
function request({method="GET",url=origin+path,headers={"sec-fetch-site":"same-origin"}}={}){return new Request(url,{method,headers});}
function fixture(){
 const f={grant:{...grant},billing:{...billing},evidence:{...evidence},row:{...row},grantReads:0,privateReads:0,hook:null,time:clock};
 f.ports={
  readAdminGrant:async(req,id)=>{f.grantReads++;assert.equal(id,scope.versionId);return f.grant;},
  readBillingAuthority:async()=>f.billing,readCurrentEvidence:async()=>f.evidence,queryPrimary:async()=>[f.row],
  readPrivate:async(tenant,key,options)=>{f.privateReads++;assert.equal(tenant,scope.tenant);assert.equal(key,scope.tenant+"/"+objectSha+".webp");assert.equal(options.maxBytes,4);if(f.hook)f.hook();return {mime:"image/webp",bytes:bytes.slice()};},
  sha256:sha,now:()=>f.time
 };
 f.serve=createAdminArtworkPreview({enabled:true,origin},f.ports);return f;
}
let cases=0;
async function deny(f,req=request(),id=scope.versionId,expectedReads=0){
 const res=await f.serve(req,id);assert.equal(res.status,404);assert.equal((await res.arrayBuffer()).byteLength,0);assert.match(res.headers.get("cache-control"),/no-store/);assert.equal(f.privateReads,expectedReads);cases++;
}
let f=fixture();let res=await f.serve(request(),scope.versionId);
assert.equal(res.status,200);assert.deepEqual(new Uint8Array(await res.arrayBuffer()),bytes);assert.equal(res.headers.get("content-type"),"image/webp");assert.match(res.headers.get("cache-control"),/no-store/);assert.equal(res.headers.get("access-control-allow-origin"),null);assert.equal(f.grantReads,2);assert.equal(f.privateReads,1);cases++;
f=fixture();res=await f.serve(request({method:"HEAD"}),scope.versionId);assert.equal(res.status,200);assert.equal((await res.arrayBuffer()).byteLength,0);assert.equal(f.grantReads,2);cases++;
f=fixture();f.serve=createAdminArtworkPreview({enabled:false,origin},f.ports);await deny(f);
for(const req of [request({method:"POST"}),request({url:"https://other.example.test"+path}),request({url:origin+path+"?token=test"}),request({url:origin+"/wrong"}),request({headers:{}}),request({headers:{"sec-fetch-site":"cross-site"}}),request({headers:{"sec-fetch-site":"same-origin","origin":"https://other.example.test"}}),request({headers:{"sec-fetch-site":"same-origin","x-mp-media-proof":"test"}})]){
 f=fixture();await deny(f,req);assert.equal(f.grantReads,0);
}
for(const [key,value] of [["authority","customer"],["verified",false],["current",false],["canManageSettings",false],["rooftopVerified",false],["custodyVerified",false],["inStock",false],["versionId",u(9)],["channel","customer-room"],["vin","bad"],["sessionRevision",""],["grantRevision",""],["expiresAt",date(0)]]){
 f=fixture();f.grant[key]=value;await deny(f);
}
for(const [key,value] of [["actor",u(9)],["grantRevision","grant-2"],["sessionRevision","session-2"],["inStock",false],["expiresAt",date(0)]]){
 f=fixture();f.hook=()=>{f.grant[key]=value;};await deny(f,request(),scope.versionId,1);
}
f=fixture();f.billing.status="canceled";await deny(f);
f=fixture();f.row.store_id=u(9);await deny(f);
f=fixture();f.hook=()=>{f.billing.status="canceled";};await deny(f,request(),scope.versionId,1);
f=fixture();f.hook=()=>{f.row.snapshot_revision="4";};await deny(f,request(),scope.versionId,1);
console.log(cases+" private admin artwork preview cases passed");
