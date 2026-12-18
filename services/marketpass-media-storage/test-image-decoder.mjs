// Full image decoding for generation output: real WebP/PNG fixtures generated
// at runtime with sharp, run through the worker's decode gate with an in-memory
// private store. Needs ALX_SHARP_MODULE (path or package); fails closed without it.
import assert from "node:assert/strict";
import test from "node:test";
import {createHash} from "node:crypto";
import {createGenerationWorker,registerMockProvider} from "./generation-worker.mjs";
import {syntheticLineageGate} from "./lineage-test-fixtures.mjs";
import {loadSharpDecoder,createSharpDecoder,preflightImage,IMAGE_LIMITS} from "./image-decoder.mjs";
import {realWebp,realPng,animatedWebp} from "./image-test-fixtures.mjs";

const spec=process.env.ALX_SHARP_MODULE;
assert.ok(spec,"ALX_SHARP_MODULE must name the sharp module (path or package)");
const sharp=(await import(spec)).default;
const decoder=await loadSharpDecoder(spec);
const sh=b=>createHash("sha256").update(b).digest("hex");
const W=64,H=48;

function harness({decoder:dec=decoder,provider,store}){
 const calls=[];
 const execute=async(sql)=>{
  calls.push(sql);
  if(sql.includes("mp_generation_claim"))return [{job_id:"11111111-1111-4111-8111-111111111111",lease_token:"22222222-2222-4222-8222-222222222222",dispatch_key:"dk",reconcile:false,attempt:1,spec:{width:W,height:H},provider:"mock",model:"m",reserved_cents:1}];
  if(sql.includes("mark_dispatched"))return [{dispatch_key:"dk"}];
  if(sql.includes("job_lineage"))return [{lineage:{backgroundSha:"a".repeat(64),compositionSha:"b".repeat(64),configurationSha:"c".repeat(64),vehicleSourceSha:"d".repeat(64)}}];
  if(sql.includes("mp_generation_complete_private"))return [{outcome:"completed"}];
  if(sql.includes("mp_generation_fail"))return [{outcome:"failed"}];
  throw Error("unexpected sql");
 };
 const worker=createGenerationWorker({execute,provider,storage:store,decoder:dec,workerId:"w",lineageGate:syntheticLineageGate()});
 return {calls,run:()=>worker.runOnce({signal:new AbortController().signal})};
}
const prov=(bytes,over={})=>registerMockProvider({async generate(){return {bytes,sha256:sh(bytes),actualCents:1,receipt:"r",...over};},async lookup(){return null;}});
function memStore({mutate}={}){
 const m=new Map();
 return {m,store:{kind:"private",async put(k,b){m.set(k,Uint8Array.from(b));return {private:true,sha256:sh(b),byteCount:b.length};},
  async get(k){const b=Uint8Array.from(m.get(k));return {private:true,bytes:mutate?mutate(b):b};}}};
}
const ran=h=>h.calls.some(s=>s.includes("mp_generation_complete_private"));

test("a valid WebP is fully decoded, stored, read back and completed",async()=>{
 const bytes=await realWebp(sharp,W,H,1);
 const d=await decoder.decode(bytes);
 assert.equal(d.width,W);assert.equal(d.height,H);assert.equal(d.frames,1);assert.equal(d.rgbaBytes,W*H*4);
 const s=memStore(),h=harness({provider:prov(bytes),store:s.store});
 assert.equal((await h.run()).state,"completed");assert.ok(ran(h));assert.equal(s.m.size,1);
});
test("a truncated body with a valid header is refused",async()=>{
 const full=await realWebp(sharp,W,H,2,{noise:true});
 const cut=full.slice(0,Math.floor(full.length*0.6));
 // Repair RIFF framing so only a pixel decode can notice the missing data.
 const b=Buffer.from(cut);b.writeUInt32LE(b.length-8,4);b.writeUInt32LE(b.length-20,16);
 const bytes=new Uint8Array(b);
 const s=memStore(),h=harness({provider:prov(bytes),store:s.store});
 assert.equal((await h.run()).state,"failed");assert.ok(!ran(h));
 assert.deepEqual([...s.m], [[`mp-private/generation/refused/${sh(bytes)}.webp`, bytes]]);
 assert.equal(preflightImage(bytes).ok,true,"header and framing alone accept it");
});
test("corrupted bytes are refused by the decoder or, where they still decode, by the digest",async()=>{
 const full=await realWebp(sharp,W,H,3,{noise:true});
 // Damage to the coded tables and early stream is rejected by the pixel decoder itself.
 const early=Uint8Array.from(full);for(let i=30;i<60;i++)early[i]^=0xff;
 await assert.rejects(decoder.decode(early),/./);
 const s=memStore(),h=harness({provider:prov(early,{sha256:sh(early)}),store:s.store});
 assert.equal((await h.run()).state,"failed");assert.ok(!ran(h));
 assert.deepEqual([...s.m], [[`mp-private/generation/refused/${sh(early)}.webp`, early]]);
 // Damage deep in entropy-coded data can decode to wrong pixels; the SHA-256 of the
 // delivered bytes is what binds them, so the provider's digest of the original fails.
 const mid=Uint8Array.from(full);for(let i=0;i<16;i++)mid[Math.floor(full.length*0.5)+i]^=0xff;
 const h2=harness({provider:prov(mid,{sha256:sh(full)}),store:memStore().store});
 assert.equal((await h2.run()).state,"failed");assert.ok(!ran(h2));
});
test("wrong dimensions are refused",async()=>{
 const bytes=await realWebp(sharp,W+2,H,4);
 const h=harness({provider:prov(bytes),store:memStore().store});
 assert.equal((await h.run()).state,"failed");assert.ok(!ran(h));
});
test("an animated WebP is refused",async()=>{
 const bytes=await animatedWebp(sharp,W,H);
 await assert.rejects(decoder.decode(bytes),/./);
 const h=harness({provider:prov(bytes),store:memStore().store});
 assert.equal((await h.run()).state,"failed");assert.ok(!ran(h));
});
test("PNG output is refused by the worker",async()=>{
 const bytes=await realPng(sharp,W,H);
 const h=harness({provider:prov(bytes),store:memStore().store});
 assert.equal((await h.run()).state,"failed");assert.ok(!ran(h));
});
test("an oversize pixel count is refused before any decode",async()=>{
 const bytes=await realWebp(sharp,7000,6000,5,{lossless:true,noise:false}).catch(()=>null);
 assert.ok(bytes&&bytes.length<IMAGE_LIMITS.maxEncodedBytes);
 assert.equal(preflightImage(bytes).reason,"pixel-limit");
 let decodes=0;
 const spy={kind:"image-decoder",async decode(){decodes++;throw Error("must not run");}};
 const h=harness({decoder:spy,provider:prov(bytes),store:memStore().store});
 assert.equal((await h.run()).state,"failed");assert.equal(decodes,0);
 const big=new Uint8Array(IMAGE_LIMITS.maxEncodedBytes+1);
 assert.equal(preflightImage(big).reason,"encoded-too-large");
});
test("a claimed digest that does not match the bytes is refused",async()=>{
 const bytes=await realWebp(sharp,W,H,6);
 const h=harness({provider:prov(bytes,{sha256:"0".repeat(64)}),store:memStore().store});
 assert.equal((await h.run()).state,"failed");assert.ok(!ran(h));
 const h2=harness({provider:prov(bytes,{sha256:undefined}),store:memStore().store});
 assert.notEqual((await h2.run()).state,"completed");
});
test("a storage readback that differs is refused",async()=>{
 const bytes=await realWebp(sharp,W,H,7);
 const flip=harness({provider:prov(bytes),store:memStore({mutate:b=>{b[b.length-1]^=1;return b;}}).store});
 assert.notEqual((await flip.run()).state,"completed");assert.ok(!ran(flip));
 const other=await realWebp(sharp,W,H,8);
 const swap=harness({provider:prov(bytes),store:memStore({mutate:()=>Uint8Array.from(other)}).store});
 assert.notEqual((await swap.run()).state,"completed");assert.ok(!ran(swap));
 // Same bytes digest, different decoded pixels: a decoder that disagrees on readback.
 let n=0;const flaky={kind:"image-decoder",async decode(b,o){const r={...(await decoder.decode(b,o))};if(++n===2)r.rgbaSha256="e".repeat(64);return Object.freeze(r);}};
 const h=harness({decoder:flaky,provider:prov(bytes),store:memStore().store});
 assert.notEqual((await h.run()).state,"completed");assert.ok(!ran(h));
});
test("a missing or malformed decoder is refused at construction",()=>{
 const base={execute(){},provider:prov(new Uint8Array(1)),storage:memStore().store,workerId:"w"};
 assert.throws(()=>createGenerationWorker(base),/image decoder port required/);
 assert.throws(()=>createGenerationWorker({...base,decoder:{kind:"image-decoder"}}),/image decoder port required/);
 assert.throws(()=>createGenerationWorker({...base,decoder:{decode(){}}}),/image decoder port required/);
 assert.throws(()=>createSharpDecoder({}),/sharp module required/);
});
