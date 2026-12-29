import assert from "node:assert/strict";
import {ARTWORK_CONTRACT,validateCrossPlatformArtwork} from "./cross-platform-artwork.mjs";
import {parseArtworkExchangeKeys,createArtworkExchangePorts,createArtworkExchangeHandler,ARTWORK_DISCLOSURE} from "./artwork-exchange-runtime.mjs";

let cases=0;
async function test(fn){await fn();cases++;}
const hex=(n,len=32)=>Array.from({length:len},()=>n.toString(16).padStart(2,"0")).join("");
const pair=(id,a,b)=>({id,requestKey:hex(a),responseKey:hex(b)});
const parse=v=>parseArtworkExchangeKeys(typeof v==="string"?v:JSON.stringify(v));

// Keys.
await test(()=>{const c=parse([pair("k1",1,2)]);assert.equal(c.enabled,true);assert.equal(c.keys.length,1);assert.ok(c.keys[0].requestKey instanceof Uint8Array&&c.keys[0].requestKey.length===32);assert.equal(c.keys[0].id,"k1");});
await test(()=>assert.equal(parse([pair("a",1,2),pair("b",3,4),pair("c",5,6),pair("d",7,8)]).keys.length,4));
await test(()=>assert.equal(parse([pair("a",1,2),pair("b",3,4),pair("c",5,6),pair("d",7,8),pair("e",9,10)]),null));
await test(()=>assert.equal(parse([]),null));
await test(()=>assert.equal(parse([pair("a",1,1)]),null));
await test(()=>assert.equal(parse([pair("a",1,2),pair("a",3,4)]),null));
await test(()=>assert.equal(parse([{id:"a",requestKey:hex(1,31),responseKey:hex(2)}]),null));
await test(()=>assert.equal(parse([{id:"a",requestKey:hex(1,129),responseKey:hex(2)}]),null));
await test(()=>assert.equal(parse([{id:"a",requestKey:hex(1,128),responseKey:hex(2,128)}]).keys[0].requestKey.length,128));
await test(()=>assert.equal(parse([{id:"a",requestKey:"zz".repeat(32),responseKey:hex(2)}]),null));
await test(()=>assert.equal(parse([{id:"a",requestKey:hex(1)+"0",responseKey:hex(2)}]),null));
await test(()=>assert.equal(parse([{id:"-a",requestKey:hex(1),responseKey:hex(2)}]),null));
await test(()=>assert.equal(parse([{id:"a",requestKey:hex(1),responseKey:hex(2),extra:1}]),null));
await test(()=>assert.equal(parse({id:"a"}),null));
await test(()=>assert.equal(parse("not json"),null));
await test(()=>assert.equal(parseArtworkExchangeKeys(undefined),null));
await test(()=>assert.equal(parseArtworkExchangeKeys(null),null));
await test(()=>{const c=parse([{id:"a",requestKey:hex(10).toUpperCase(),responseKey:hex(11)}]);assert.equal(c.keys[0].requestKey[0],10);});
await test(()=>{const logs=[];const orig=[console.log,console.error,console.warn,console.info];for(const k of ["log","error","warn","info"])console[k]=(...a)=>logs.push(a.join(" "));
 try{parse("{bad");parse([pair("a",1,1)]);}finally{[console.log,console.error,console.warn,console.info]=orig;}assert.equal(logs.length,0);});

// Disclosure wording is the validator's, not a second opinion.
const id=n=>"a0000000-0000-4000-8000-"+String(n).padStart(12,"0");
const sha=c=>c.repeat(64);
function sample(kind){
 const actual=kind==="actual-enhanced";
 const base={scope:{tenantId:id(1),storeId:id(2),instanceId:id(3),vin:"TESTCAR1234567890"},condition:kind==="factory"?"new":"used",
  placement:{app:"autofilm",channel:"marketpass",family:"signature-v1"},
  revisions:{platform:"1",rooftop:"2",preferences:"3",snapshot:"4",head:"5",custodySeq:"0",source:"s1",publication:"p1",media:"m1",policy:"policy",climate:"c1",sign:"sign"},
  identity:{artworkId:id(4),compositionSha:sha("1"),sourceKind:kind,appearanceSha:actual?null:sha("2"),configurationSha:actual?null:sha("3"),sourceSha:sha("4"),backgroundSha:sha("5")},
  rendition:{versionId:id(5),objectSha:sha("6"),mime:"image/webp",byteCount:3,width:1600,height:900,profile:"wide-16x9"}};
 const now=1800000000000,raw={contract:ARTWORK_CONTRACT,...structuredClone(base),disclosure:ARTWORK_DISCLOSURE[kind],issuedAt:new Date(now-1000).toISOString(),expiresAt:new Date(now+10000).toISOString()};
 const expected={...structuredClone(base),expiresAt:new Date(now+20000).toISOString(),transportVerified:true,current:true,entitled:true,placementAuthorized:true,custodyVerified:true,inStock:true};
 return {raw,expected,now};
}
for(const kind of ["factory","actual-enhanced","representative"]){
 await test(()=>{const s=sample(kind);assert.equal(validateCrossPlatformArtwork(s.raw,s.expected,s.now).ok,true,kind);});
 await test(()=>{const s=sample(kind);s.raw.disclosure=s.raw.disclosure+" ";const r=validateCrossPlatformArtwork(s.raw,s.expected,s.now);assert.equal(r.ok,false);assert.equal(r.reason,"disclosure");});
}
await test(()=>assert.deepEqual(Object.keys(ARTWORK_DISCLOSURE).sort(),["actual-enhanced","factory","representative"]));

// Ports.
const claims={scope:{tenantId:id(1),storeId:id(2),instanceId:id(3),vin:"TESTCAR1234567890"},channel:"marketpass",profile:"wide-16x9",grantId:id(7),expiresMs:1800000015000};
const authorityRow={verified:true,current:true,entitled:true,placement_authorized:true,custody_verified:true,in_stock:true,grant_revision:"1",mapping_revision:"2",stay_id:id(9),expires_at:"2027-01-15T08:00:20+00:00"};
function referenceRow(){
 const s=sample("factory"),row={authority_verified:true,authority_current:true,authority_entitled:true,authority_placement_authorized:true,authority_custody_verified:true,authority_in_stock:true,
  authority_grant_revision:"1",authority_mapping_revision:"2",authority_expires_at:new Date(s.now+20000).toISOString()};
 const put=(p,g)=>{Object.assign(row,{[p+"tenant_id"]:g.scope.tenantId,[p+"store_id"]:g.scope.storeId,[p+"instance_id"]:g.scope.instanceId,[p+"vin"]:g.scope.vin,[p+"condition"]:g.condition,
  [p+"platform"]:g.revisions.platform,[p+"rooftop"]:g.revisions.rooftop,[p+"preferences"]:g.revisions.preferences,[p+"snapshot"]:g.revisions.snapshot,[p+"head"]:g.revisions.head,
  [p+"custody_seq"]:g.revisions.custodySeq,[p+"source"]:g.revisions.source,[p+"publication"]:g.revisions.publication,[p+"media"]:g.revisions.media,[p+"policy"]:g.revisions.policy,
  [p+"climate"]:g.revisions.climate,[p+"sign"]:g.revisions.sign,[p+"artwork_id"]:g.identity.artworkId,[p+"composition_sha"]:g.identity.compositionSha,[p+"source_kind"]:g.identity.sourceKind,
  [p+"appearance_sha"]:g.identity.appearanceSha,[p+"configuration_sha"]:g.identity.configurationSha,[p+"source_sha"]:g.identity.sourceSha,[p+"background_sha"]:g.identity.backgroundSha,
  [p+"version_id"]:g.rendition.versionId,[p+"object_sha"]:g.rendition.objectSha,[p+"mime"]:g.rendition.mime,[p+"byte_count"]:g.rendition.byteCount,[p+"width"]:g.rendition.width,
  [p+"height"]:g.rendition.height,[p+"profile"]:g.rendition.profile});};
 put("raw_",s.raw);put("expected_",s.expected);row.raw_expires_at=new Date(s.now+600000).toISOString();
 return {row,s};
}
await test(async()=>{const seen=[];const p=createArtworkExchangePorts({rpc:async(n,a)=>{seen.push([n,a]);return n==="mp_claim_artwork_exchange_nonce"?true:[authorityRow];},now:()=>1800000000000});
 assert.equal(await p.claimNonce({issuer:"autofilm-server",nonce:id(8),expiresMs:1800000010000}),true);
 assert.deepEqual(seen[0],["mp_claim_artwork_exchange_nonce",{p_issuer:"autofilm-server",p_nonce:id(8),p_expires_ms:1800000010000}]);
 const a=await p.readAuthority(claims);
 assert.deepEqual(seen[1][1],{p_tenant:id(1),p_store:id(2),p_instance:id(3),p_vin:"TESTCAR1234567890",p_app:"autofilm",p_channel:"marketpass",p_profile:"wide-16x9",p_grant:id(7)});
 assert.deepEqual(a,{scope:claims.scope,channel:"marketpass",profile:"wide-16x9",grantId:id(7),grantRevision:"1",mappingRevision:"2",verified:true,current:true,entitled:true,placementAuthorized:true,custodyVerified:true,inStock:true,expiresMs:Date.parse("2027-01-15T08:00:20+00:00")});});
await test(async()=>{const p=createArtworkExchangePorts({rpc:async()=>"t",now:()=>1});assert.equal(await p.claimNonce({issuer:"x",nonce:"y",expiresMs:1}),false);});
await test(async()=>{const p=createArtworkExchangePorts({rpc:async()=>[{...authorityRow,current:"true",verified:1}],now:()=>1});const a=await p.readAuthority(claims);assert.equal(a.current,false);assert.equal(a.verified,false);});
await test(async()=>{for(const rows of [[],[authorityRow,authorityRow],null,"x"]){const p=createArtworkExchangePorts({rpc:async()=>rows,now:()=>1});await assert.rejects(p.readAuthority(claims));}});
await test(async()=>{const p=createArtworkExchangePorts({rpc:async()=>[{...authorityRow,expires_at:"garbage"}],now:()=>1});await assert.rejects(p.readAuthority(claims));});
await test(async()=>{const {row,s}=referenceRow();const p=createArtworkExchangePorts({rpc:async()=>[row],now:()=>s.now});const ref=await p.readReference({...claims,expiresMs:s.now+15000});
 assert.equal(ref.raw.contract,ARTWORK_CONTRACT);assert.equal(ref.raw.disclosure,ARTWORK_DISCLOSURE.factory);assert.deepEqual(ref.raw.placement,{app:"autofilm",channel:"marketpass",family:"signature-v1"});
 assert.equal(ref.raw.issuedAt,new Date(s.now).toISOString());assert.equal(ref.raw.expiresAt,new Date(s.now+15000).toISOString());
 assert.equal(ref.expected.expiresAt,new Date(s.now+20000).toISOString());assert.equal(ref.expected.transportVerified,true);assert.equal(ref.expected.inStock,true);
 assert.equal(validateCrossPlatformArtwork(ref.raw,ref.expected,s.now).ok,true);assert.ok(ref.raw!==ref.expected&&ref.raw.scope!==ref.expected.scope&&ref.raw.revisions!==ref.expected.revisions&&ref.raw.identity!==ref.expected.identity);});
await test(async()=>{const {row,s}=referenceRow();row.raw_head="6";const p=createArtworkExchangePorts({rpc:async()=>[row],now:()=>s.now});const ref=await p.readReference({...claims,expiresMs:s.now+15000});
 assert.equal(ref.raw.revisions.head,"6");assert.equal(ref.expected.revisions.head,"5");assert.equal(validateCrossPlatformArtwork(ref.raw,ref.expected,s.now).reason,"revisions");});
await test(async()=>{const {row,s}=referenceRow();row.authority_in_stock=false;const p=createArtworkExchangePorts({rpc:async()=>[row],now:()=>s.now});const ref=await p.readReference({...claims,expiresMs:s.now+15000});
 assert.equal(validateCrossPlatformArtwork(ref.raw,ref.expected,s.now).reason,"authority");});
await test(async()=>{const p=createArtworkExchangePorts({rpc:async()=>[],now:()=>1});assert.equal(await p.readReference(claims),null);});
await test(async()=>{const {row,s}=referenceRow();row.raw_source_kind="mystery";const p=createArtworkExchangePorts({rpc:async()=>[row],now:()=>s.now});assert.equal(await p.readReference({...claims,expiresMs:s.now+15000}),null);});

function nativeReferenceFixture(){
 const {row,s}=referenceRow(), reviewId=id(77);
 for(const p of ["raw_","expected_"])Object.assign(row,{
  [p+"family"]:"customer-room-signature",[p+"composition_code"]:"CR-01",[p+"scene"]:"daylight",
  [p+"profile"]:"cr-mobile",[p+"width"]:780,[p+"height"]:576,[p+"policy"]:reviewId
 });
 const approval={family:"customer-room-signature",reviewId,compositionSha:row.raw_composition_sha,profile:"cr-mobile",scene:"daylight",
  width:780,height:576,reviewEvidenceSha:sha("7"),publicationAuthorized:false,bytesAuthorized:false};
 return {row,s,approval,c:{...claims,channel:"customer-room",profile:"cr-mobile",expiresMs:s.now+15000}};
}
await test(async()=>{
 const f=nativeReferenceFixture(),seen=[];
 const p=createArtworkExchangePorts({now:()=>f.s.now,rpc:async(n,a,o)=>{
  seen.push({n,a,o});
  return n==="mp_cr_native_review_current"?f.approval:[f.row];
 }});
 const r=await p.readReference(f.c);
 assert.equal(validateCrossPlatformArtwork(r.raw,r.expected,f.s.now).ok,true);
 assert.deepEqual(seen.map(x=>x.n),["mp_artwork_exchange_reference","mp_cr_native_review_current"]);
 assert.deepEqual(seen[1].a,{p_tenant:f.c.scope.tenantId,p_store:f.c.scope.storeId,p_code:"CR-01",p_profile:"cr-mobile",p_scene:"daylight",p_sha:f.approval.compositionSha});
 assert.equal(r.raw.revisions.policy,f.approval.reviewId);
 assert.equal(seen[1].o.signal,seen[0].o.signal);
});
for(const change of [
 f=>f.approval=null,
 f=>f.approval={...f.approval,reviewId:id(88)},
 f=>f.approval={...f.approval,reviewEvidenceSha:null},
 f=>f.approval={...f.approval,publicationAuthorized:true},
 f=>f.approval={...f.approval,bytesAuthorized:true},
 f=>f.approval={...f.approval,width:781},
 f=>f.approval={...f.approval,scene:"dusk"},
 f=>f.approval={...f.approval,profile:"cr-tablet"},
 f=>f.approval={...f.approval,compositionSha:sha("8")},
 f=>f.row.expected_family="signature-v1",
 f=>f.row.raw_composition_code="MP-01",
 f=>f.row.raw_scene="dusk",
 f=>f.row.raw_policy=id(88),
 f=>f.row.raw_composition_sha=sha("9"),
 f=>f.row.expected_profile="cr-tablet",
 f=>f.c.channel="marketpass"
])await test(async()=>{
 const f=nativeReferenceFixture();change(f);
 const p=createArtworkExchangePorts({now:()=>f.s.now,rpc:async n=>n==="mp_cr_native_review_current"?f.approval:[f.row]});
 assert.equal(await p.readReference(f.c),null);
});
await test(async()=>{
 const f=nativeReferenceFixture();
 const p=createArtworkExchangePorts({now:()=>f.s.now,rpc:async n=>n==="mp_cr_native_review_current"?Promise.reject(Error("review unavailable")):[f.row]});
 await assert.rejects(p.readReference(f.c),/review unavailable/);
});
await test(async()=>{
 const f=nativeReferenceFixture();
 const p=createArtworkExchangePorts({now:()=>f.s.now,deadlineMs:30,rpc:async n=>n==="mp_cr_native_review_current"?new Promise(()=>{}):[f.row]});
 await assert.rejects(p.readReference(f.c),/deadline/);
});

// Deadline.
await test(async()=>{const p=createArtworkExchangePorts({rpc:()=>new Promise(()=>{}),now:()=>1,deadlineMs:30});const t=Date.now();
 for(const call of [()=>p.claimNonce({issuer:"autofilm-server",nonce:id(8),expiresMs:1}),()=>p.readAuthority(claims),()=>p.readReference(claims)])await assert.rejects(call(),/deadline/);
 assert.ok(Date.now()-t<1000);});
// R2: the rpc transport receives a signal that aborts at the deadline.
await test(async()=>{const seen=[];const p=createArtworkExchangePorts({rpc:(name,args,o)=>{seen.push(o);return new Promise((_,reject)=>o.signal.addEventListener("abort",()=>reject(Error("transport aborted")),{once:true}));},now:()=>1,deadlineMs:30});
 for(const call of [()=>p.claimNonce({issuer:"autofilm-server",nonce:id(8),expiresMs:1}),()=>p.readAuthority(claims),()=>p.readReference(claims)])await assert.rejects(call(),/deadline/);
 assert.equal(seen.length,3);for(const o of seen){assert.ok(o.signal instanceof AbortSignal);assert.equal(o.signal.aborted,true);assert.equal(o.statementTimeoutMs,30);}});
await test(async()=>{const seen=[];const p=createArtworkExchangePorts({rpc:async(name,args,o)=>{seen.push(o);return true;},now:()=>1,deadlineMs:500});
 assert.equal(await p.claimNonce({issuer:"autofilm-server",nonce:id(8),expiresMs:1}),true);assert.equal(seen.length,1);assert.equal(seen[0].signal.aborted,false);});
await test(async()=>{const p=createArtworkExchangePorts({rpc:()=>{throw Error("sync boom");},now:()=>1});await assert.rejects(p.readAuthority(claims),/sync boom/);});
await test(()=>{for(const bad of [0,-1,1.5,10001,"5"])assert.throws(()=>createArtworkExchangePorts({rpc:async()=>1,now:()=>1,deadlineMs:bad}));assert.throws(()=>createArtworkExchangePorts({now:()=>1}));});
await test(()=>{const p=createArtworkExchangePorts({rpc:async()=>1,now:()=>1});assert.ok(Object.isFrozen(p));assert.deepEqual(Object.keys(p).sort(),["claimNonce","now","readAuthority","readReference"]);});

// Handler.
const URL_OK="http://x.invalid/artwork-exchange/v1";
const post=(body,extra={})=>new Request(extra.url??URL_OK,{method:extra.method??"POST",headers:extra.headers??{"content-type":"application/json"},body});
const envelope={keyId:"k1",body:"{}",signature:"a".repeat(64)};
const handler=(opts={})=>{const calls=[];const h=createArtworkExchangeHandler({enabled:true,produce:async e=>{calls.push(e);return opts.reply===undefined?{keyId:"k1",body:"r",signature:"b".repeat(64)}:opts.reply;},...opts.cfg});return {h,calls};};
async function denied(res){assert.equal(res.status,404);assert.equal(await res.text(),"");return [...res.headers].map(([k,v])=>k+":"+v).sort().join("|");}
await test(async()=>{const {h,calls}=handler();const res=await h(post(JSON.stringify(envelope)));assert.equal(res.status,200);assert.equal(res.headers.get("content-type"),"application/json");assert.equal(res.headers.get("cache-control"),"no-store");
 assert.deepEqual(await res.json(),{keyId:"k1",body:"r",signature:"b".repeat(64)});assert.deepEqual(calls,[envelope]);});
await test(async()=>{const {h}=handler();const res=await h(post(JSON.stringify(envelope),{headers:{"content-type":"application/json; charset=utf-8"}}));assert.equal(res.status,200);});
await test(async()=>{const {h,calls}=handler({reply:null});const sig=await denied(await h(post(JSON.stringify(envelope))));assert.equal(calls.length,1);
 const others=[];
  others.push(await denied(await h(new Request(URL_OK,{method:"PUT",headers:{"content-type":"application/json"},body:"{}"}))));
 others.push(await denied(await h(new Request(URL_OK,{method:"GET"}))));
 others.push(await denied(await h(new Request(URL_OK,{method:"HEAD"}))));
 others.push(await denied(await h(new Request(URL_OK,{method:"DELETE"}))));
 others.push(await denied(await h(post("{}",{url:"http://x.invalid/artwork-exchange/v2"}))));
 others.push(await denied(await h(post("{}",{url:"http://x.invalid/artwork-exchange/v1/"}))));
 others.push(await denied(await h(post("{}",{url:"http://x.invalid/artwork-exchange/v1?x=1"}))));
 others.push(await denied(await h(post("{}",{url:"http://x.invalid/"}))));
 others.push(await denied(await h(post("{}",{headers:{"content-type":"text/plain"}}))));
 others.push(await denied(await h(post("{}",{headers:{}}))));
 others.push(await denied(await h(post("x".repeat(20001)))));
 others.push(await denied(await h(post("not json"))));
 others.push(await denied(await h(post(new Uint8Array([0xff,0xfe,0x7b])))));
 others.push(await denied(await h(post(""))));
 for(const s of others)assert.equal(s,sig);});
await test(async()=>{const {h,calls}=handler();const good=JSON.stringify(envelope);const sig=await denied(await createArtworkExchangeHandler({enabled:true,produce:async()=>null})(post(good)));
 const variants=[post(good,{headers:{"content-type":"text/plain"}}),post(good,{headers:{}}),post(good,{headers:{"content-type":"application/jsonx"}}),post(good,{headers:{"content-type":"text/html; application/json"}}),
  post(good,{url:"http://x.invalid/artwork-exchange/v2"}),post(good,{url:"http://x.invalid/artwork-exchange/v1/"}),post(good,{url:"http://x.invalid/artwork-exchange/v1?a=1"}),
  new Request(URL_OK,{method:"PUT",headers:{"content-type":"application/json"},body:good}),new Request(URL_OK,{method:"PATCH",headers:{"content-type":"application/json"},body:good})];
 for(const v of variants)assert.equal(await denied(await h(v)),sig);
 assert.equal(calls.length,0,"none of them reached the producer");});
await test(async()=>{const {h,calls}=handler();const big=new Request(URL_OK,{method:"POST",headers:{"content-type":"application/json","content-length":"20001"},body:"{}"});await denied(await h(big));assert.equal(calls.length,0);});
await test(async()=>{const {h,calls}=handler();const stream=new ReadableStream({start(c){c.enqueue(new Uint8Array(15000));c.enqueue(new Uint8Array(15000));c.close();}});
 await denied(await h(new Request(URL_OK,{method:"POST",headers:{"content-type":"application/json"},body:stream,duplex:"half"})));assert.equal(calls.length,0);});
await test(async()=>{const {h,calls}=handler({cfg:{maxBytes:10}});await denied(await h(post(JSON.stringify(envelope))));assert.equal(calls.length,0);});
await test(async()=>{for(const enabled of [false,undefined,"on",1,"true",null]){const calls=[];const h=createArtworkExchangeHandler({enabled,produce:async e=>{calls.push(e);return {};}});await denied(await h(post(JSON.stringify(envelope))));assert.equal(calls.length,0);}});
await test(async()=>{const h=createArtworkExchangeHandler({enabled:true,produce:async()=>{throw Error("boom");}});await denied(await h(post(JSON.stringify(envelope))));});
await test(async()=>{const h=createArtworkExchangeHandler({enabled:true,produce:async()=>{throw Error("http://secret.invalid/bucket");}});const res=await h(post(JSON.stringify(envelope)));assert.equal(await res.text(),"");});
await test(async()=>{const h=createArtworkExchangeHandler({enabled:true});await denied(await h(post(JSON.stringify(envelope))));});
await test(async()=>{const {h}=handler({cfg:{path:"/other/path"}});await denied(await h(post("{}")));const ok=await h(post(JSON.stringify(envelope),{url:"http://x.invalid/other/path"}));assert.equal(ok.status,200);});
console.log(cases+" artwork exchange runtime cases passed (keys, ports with fake rpc, deadline, HTTP handler; no database)");
