import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { preparePrivateMediaObject } from "./private-storage.mjs";
async function runStorageCases(assert,sha256) {
  const tenant="12345678-1234-1234-1234-123456789abc",other="22345678-1234-1234-1234-123456789abc";
  const bytes=Uint8Array.of(1,2,3,4),digest=await sha256(bytes);
  const input={tenant,bytes,mime:"image/webp",expectedSha:digest,expectedWidth:1200,expectedHeight:675};
  const objects=new Map();let writes=0,creates=0;
  const ports={sha256,decode:async()=>({mime:"image/webp",width:1200,height:675,frames:1,orientation:1,metadataSafe:true,complete:true}),
    putIfAbsent:async(k,b,m)=>{writes++;if(objects.has(k))return "exists";creates++;objects.set(k,{bytes:b,mime:m.contentType});return "created"},
    readPrivate:async k=>objects.get(k)};
  let passed=0;
  const check=async(name,fn)=>{await fn();passed++};
  await check("first verified object",async()=>{const a=await preparePrivateMediaObject(input,ports);assert.equal(a.storage_key,tenant+"/"+digest+".webp");assert.equal(a.byte_count,4);assert.equal(Object.isFrozen(a),true);assert.equal("url" in a,false)});
  await check("idempotent reuse",async()=>{await preparePrivateMediaObject(input,ports);assert.equal(creates,1)});
  await check("tenant isolation",async()=>{await preparePrivateMediaObject({...input,tenant:other},ports);assert.equal(creates,2)});
  await check("parallel duplicate",async()=>{await Promise.all([preparePrivateMediaObject(input,ports),preparePrivateMediaObject(input,ports)]);assert.equal(creates,2)});
  for(const [name,change] of [["path traversal",{tenant:"../x"}],["noncanonical tenant",{tenant:tenant.toUpperCase()}],["invalid sha",{expectedSha:"bad"}],["digest mismatch",{expectedSha:"f".repeat(64)}],["unsupported MIME",{mime:"image/svg+xml"}],["empty",{bytes:new Uint8Array()}],["wrong dimensions",{expectedWidth:1201}],["pixel bomb",{expectedWidth:16000,expectedHeight:16000}],["noninteger dimensions",{expectedWidth:1.2}],["invalid buffer",{bytes:[1,2,3]}]]) {
    await check(name,async()=>{const before=writes;await assert.rejects(()=>preparePrivateMediaObject({...input,...change},ports));assert.equal(writes,before)});
  }
  for(const [name,change] of [["animation",{frames:2}],["metadata",{metadataSafe:false}],["orientation",{orientation:6}],["truncated",{complete:false}],["wrong decoded MIME",{mime:"image/png"}]]) {
    await check(name,async()=>{const before=writes;await assert.rejects(()=>preparePrivateMediaObject(input,{...ports,decode:async()=>({...await ports.decode(),...change})}));assert.equal(writes,before)});
  }
  await check("uncertain write",async()=>assert.rejects(()=>preparePrivateMediaObject(input,{...ports,putIfAbsent:async()=>"unknown"})));
  await check("missing readback",async()=>assert.rejects(()=>preparePrivateMediaObject(input,{...ports,readPrivate:async()=>null})));
  await check("corrupt collision",async()=>assert.rejects(()=>preparePrivateMediaObject(input,{...ports,readPrivate:async()=>({bytes:Uint8Array.of(1,2,3,5),mime:input.mime})})));
  await check("wrong readback MIME",async()=>assert.rejects(()=>preparePrivateMediaObject(input,{...ports,readPrivate:async()=>({bytes,mime:"image/png"})})));
  await check("readback digest mismatch",async()=>{let calls=0;await assert.rejects(()=>preparePrivateMediaObject(input,{...ports,sha256:async b=>++calls===1?sha256(b):"0".repeat(64)}))});
  return passed;
}
const n=await runStorageCases(assert,async bytes=>createHash("sha256").update(bytes).digest("hex"));
console.log(`${n} private storage contract cases passed`);
