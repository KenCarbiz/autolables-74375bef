// Server worker for the MarketPASS generation queue (20261214100000 with the
// 20261214110000 lifecycle). Locked in this build: only a provider that declares
// itself a mock is accepted, so no real or paid provider can be wired in.
// Before completion every result is limit-checked, fully decoded to RGBA by the
// required decoder port (exact native canvas, single frame, claimed SHA-256),
// written to private storage, read back, verified by digest and decoded again
// to identical pixels, and registered with its full lineage (configuration, vehicle
// source document, composition and background plate) as read from the database.
// The worker never approves, publishes or delivers.
import {createHash} from "node:crypto";
import {IMAGE_LIMITS,preflightImage} from "./image-decoder.mjs";
import {createServerLineageGate,lineageReachesHistorical,loadHistoricalDigests} from "./historical-digest-gate.mjs";

const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const isSignal=v=>v!==null&&typeof v==="object"&&typeof v.aborted==="boolean";
const decodedOk=(i,spec)=>!!i&&i.format==="webp"&&i.frames===1&&i.channels===4&&sha(i.rgbaSha256)
 &&Number.isSafeInteger(i.width)&&Number.isSafeInteger(i.height)&&i.width===spec?.width&&i.height===spec?.height&&i.rgbaBytes===i.width*i.height*4;
const digestOf=b=>createHash("sha256").update(b).digest("hex");

export const GENERATION_SQL=Object.freeze({
 CLAIM:"SELECT job_id::text,lease_token::text,dispatch_key,reconcile,attempt,spec,provider,model,reserved_cents FROM public.mp_generation_claim($1::text,$2::integer)",
 DISPATCH:"SELECT public.mp_generation_mark_dispatched($1::uuid,$2::uuid) AS dispatch_key",
 LINEAGE:"SELECT public.mp_generation_job_lineage($1::uuid,$2::uuid) AS lineage",
 COMPLETE:"SELECT public.mp_generation_complete_private($1::uuid,$2::uuid,$3::text,$4::integer,$5::text,$6::text,$7::bigint,$8::integer,$9::integer,$10::jsonb) AS outcome",
 FAIL:"SELECT public.mp_generation_fail($1::uuid,$2::uuid,$3::text,$4::boolean) AS outcome"
});
const MOCK_PROVIDERS=new WeakSet();
const OPENAI_PORT=Symbol.for("marketpass.openai-provider-port");
export function registerMockProvider(input){
 if(input?.[OPENAI_PORT]===true)throw Error("the OpenAI provider port is not a mock and cannot be registered here");
 const {generate,lookup,lookupSupported=true}=input??{};
 if(typeof generate!=="function"||typeof lookup!=="function"||typeof lookupSupported!=="boolean")throw new TypeError("mock provider");
 const p=Object.freeze({kind:"mock",lookupSupported,generate:(...a)=>generate(...a),lookup:(...a)=>lookup(...a)});
 MOCK_PROVIDERS.add(p);
 return p;
}
// A refused answer may already be billed: keep its provider evidence in the
// failure record (request id, where the bytes were kept, usage-derived cents)
// ahead of the message, inside the 256-character limit, so reconciliation can
// find it. `kept` is the outcome of retaining the refused bytes: {key} or {error}.
export function failureNote(e,kept){
 const ev=[];
 if(typeof e?.requestId==="string"&&e.requestId)ev.push("request "+e.requestId.slice(0,64));
 if(kept?.key)ev.push("kept "+kept.key);
 else{
  if(sha(e?.pngSha256))ev.push("png "+e.pngSha256);
  if(kept?.error)ev.push("NOT KEPT: "+String(kept.error).slice(0,40));
 }
 if(Number.isSafeInteger(e?.chargeCents))ev.push("cents "+e.chargeCents);
 const msg=String(e?.message??e);
 return ev.length?("["+ev.join("; ")+"] "+msg).slice(0,256):msg;
}
export const REFUSED_KEY_PREFIX="mp-private/generation/refused/";
export const privateKeyFor=digest=>"mp-private/generation/"+digest+".webp";
// Bytes the provider answered with but that were refused. Never an output: no
// completion, lineage or review row refers to this key.
export const refusedKeyFor=(digest,ext)=>REFUSED_KEY_PREFIX+digest+"."+ext;
const KEPT_MAX_BYTES=64*1024*1024;
const isPng=b=>b.length>8&&b[0]===0x89&&b[1]===0x50&&b[2]===0x4e&&b[3]===0x47;
const hasBytes=b=>b instanceof Uint8Array&&b.length>0;
const LINEAGE_KEYS=["backgroundSha","compositionSha","configurationSha","vehicleSourceSha"];
const parseLineage=l=>{
 if(typeof l==="string"){try{l=JSON.parse(l);}catch{return null;}}
 return l&&typeof l==="object"&&JSON.stringify(Object.keys(l).sort())===JSON.stringify(LINEAGE_KEYS)&&LINEAGE_KEYS.every(k=>sha(l[k]))?l:null;
};

// provider: {kind:"mock", generate({dispatchKey,spec,model},{signal}) -> {bytes,actualCents,receipt},
//            lookup(dispatchKey,{signal}) -> same shape or null}
// storage:  {kind:"private", put(key,bytes,{signal}) -> {private:true,sha256,byteCount},
//            get(key,{signal}) -> {private:true,bytes}}
export function createGenerationWorker({execute,provider,storage,decoder,workerId,leaseSeconds=60,statementTimeoutMs=3000,lineageGate}){
 if(typeof execute!=="function")throw new TypeError("execute");
 const mock=!!provider&&MOCK_PROVIDERS.has(provider);
 const gateOk=!!lineageGate&&lineageGate.gate?.ok===true&&typeof lineageGate.gate.isHistorical==="function"&&typeof lineageGate.parentsOf==="function"
  &&typeof lineageGate.rootAttested==="function"&&(lineageGate.ancestry!=="server"||typeof lineageGate.refresh==="function");
 // The transitive historical lineage gate is required for every worker. For a non-mock provider this check stands apart
 // from the provider lock below, so lifting the lock can never admit a real provider without the gate.
 if(!mock&&!gateOk)throw Error("lineage gate required for a non-mock provider; generation provider locked in this build: only a mock provider is accepted");
 if(!mock)
  throw Error("generation provider locked in this build: only a mock provider is accepted");
 if(!storage||storage.kind!=="private"||typeof storage.put!=="function"||typeof storage.get!=="function")throw Error("private storage port required");
 if(!decoder||decoder.kind!=="image-decoder"||typeof decoder.decode!=="function")throw Error("image decoder port required");
 if(!gateOk)throw Error("lineage gate required: a verified historical gate, a parent lookup and a root attestation");
 if(typeof workerId!=="string"||!/^[A-Za-z0-9._-]{1,64}$/.test(workerId)||!Number.isInteger(leaseSeconds)||leaseSeconds<5||leaseSeconds>900)throw new TypeError("worker");
 const run=(sql,params,o)=>{
  if(!isSignal(o?.signal))throw Error("signal required");
  return execute(sql,params,Object.freeze({signal:o.signal,statementTimeoutMs}));
 };
 const one=rows=>Array.isArray(rows)&&rows.length===1?rows[0]:null;
 const fail=async(job,message,retryable,o)=>one(await run(GENERATION_SQL.FAIL,[job.job_id,job.lease_token,String(message).slice(0,256),retryable],o))?.outcome??"lease-lost";

 // Refused bytes are stored privately (put, readback, digest check) before the
 // job is failed. Never throws: a storage failure is reported in the note.
 async function retain(bytes,o){
  const digest=digestOf(bytes);
  if(bytes.length>KEPT_MAX_BYTES)return {digest,error:"too large to keep"};
  const key=refusedKeyFor(digest,isPng(bytes)?"png":"webp");
  try{
   const stored=await storage.put(key,bytes,{signal:o.signal});
   const back=await storage.get(key,{signal:o.signal});
   if(!stored||stored.private!==true||stored.sha256!==digest||stored.byteCount!==bytes.length)return {digest,error:"storage write not verified"};
   if(!back||back.private!==true||!(back.bytes instanceof Uint8Array)||back.bytes.length!==bytes.length||digestOf(back.bytes)!==digest)return {digest,error:"storage readback not verified"};
   return {digest,key};
  }catch(e){return {digest,error:e?.message??e};}
 }

 async function settle(job,r,o){
  // After a result exists the request was dispatched; without lookup a retry would pay again.
  // A terminal refusal that holds image bytes keeps them first: they may be billed.
  const sfail=async(j,m,rt,oo)=>{
   const retry=rt&&provider.lookupSupported!==false;
   if(retry||!hasBytes(r?.bytes))return fail(j,m,retry,oo);
   const kept=await retain(r.bytes,oo);
   return fail(j,failureNote({message:m,pngSha256:kept.digest,chargeCents:r.actualCents},kept),false,oo);
  };
  if(!r||!(r.bytes instanceof Uint8Array)||r.bytes.length<1||!Number.isSafeInteger(r.actualCents)||r.actualCents<0||typeof r.receipt!=="string"||!r.receipt||r.receipt.length>256)
   return sfail(job,"provider returned an invalid result",provider.lookupSupported!==false,o);
  const digest=digestOf(r.bytes);
  if(!sha(r.sha256)||r.sha256!==digest)return sfail(job,"provider digest does not match the encoded bytes",false,o);
  // Limits and exact native geometry are enforced before any pixel is decoded.
  if(lineageGate.gate.isHistorical(digest))return sfail(job,"provider output is a historical artwork digest",false,o);
  const pre=preflightImage(r.bytes,IMAGE_LIMITS);
  if(!pre.ok)return sfail(job,"result refused before decode: "+pre.reason,false,o);
  if(pre.width!==job.spec?.width||pre.height!==job.spec?.height)return sfail(job,"encoded canvas is not the native slot geometry",false,o);
  let img;
  try{img=await decoder.decode(r.bytes,{signal:o.signal,limits:IMAGE_LIMITS});}
  catch(e){return sfail(job,"result failed full decode: "+(e?.message??e),false,o);}
  if(!decodedOk(img,job.spec))return sfail(job,"decoded pixels are not the native slot",false,o);
  const lineage=parseLineage(one(await run(GENERATION_SQL.LINEAGE,[job.job_id,job.lease_token],o))?.lineage);
  if(!lineage)return sfail(job,"job lineage unavailable",true,o);
  const key=privateKeyFor(digest);
  let stored,back;
  try{stored=await storage.put(key,r.bytes,{signal:o.signal});back=await storage.get(key,{signal:o.signal});}
  catch(e){return sfail(job,"private storage failed: "+(e?.message??e),true,o);}
  if(!stored||stored.private!==true||stored.sha256!==digest||stored.byteCount!==r.bytes.length)return sfail(job,"private storage write not verified",true,o);
  if(!back||back.private!==true||!(back.bytes instanceof Uint8Array)||back.bytes.length!==r.bytes.length||digestOf(back.bytes)!==digest)
   return sfail(job,"private storage readback not verified",true,o);
  let again;
  try{again=await decoder.decode(back.bytes,{signal:o.signal,limits:IMAGE_LIMITS});}
  catch(e){return sfail(job,"private storage readback failed decode: "+(e?.message??e),true,o);}
  if(!decodedOk(again,job.spec)||again.rgbaSha256!==img.rgbaSha256)return sfail(job,"private storage readback does not decode identically",true,o);
  return one(await run(GENERATION_SQL.COMPLETE,[job.job_id,job.lease_token,digest,r.actualCents,r.receipt,key,r.bytes.length,img.width,img.height,JSON.stringify(lineage)],o))?.outcome??"lease-lost";
 }

 async function runOnce(o){
  const job=one(await run(GENERATION_SQL.CLAIM,[workerId,leaseSeconds],o));
  if(!job||!uuid(job.job_id))return Object.freeze({state:"idle"});
  if(typeof job.spec==="string")job.spec=JSON.parse(job.spec);
  if(job.reconcile===true){
   // A prior worker may have been billed: ask the provider by the same key and
   // never generate again blind.
   if(provider.lookupSupported===false)return Object.freeze({state:await fail(job,"outcome unknown: provider offers no lookup; held for daily reconciliation",false,o),job:job.job_id,reconciled:true});
   let found;
   try{found=await provider.lookup(job.dispatch_key,{signal:o.signal});}catch(e){return Object.freeze({state:await fail(job,"reconcile lookup failed: "+(e?.message??e),true,o),job:job.job_id,reconciled:true});}
   if(found)return Object.freeze({state:await settle(job,found,o),job:job.job_id,reconciled:true});
   return Object.freeze({state:await fail(job,"dispatch not found at provider",true,o),job:job.job_id,reconciled:true});
  }
  // The database lineage is read before dispatch and handed to the provider so a
  // composer can refuse a request that disagrees with it; no charge exists yet.
  const dispatchLineage=parseLineage(one(await run(GENERATION_SQL.LINEAGE,[job.job_id,job.lease_token],o))?.lineage);
  if(!dispatchLineage)return Object.freeze({state:await fail(job,"job lineage unavailable before dispatch",false,o),job:job.job_id});
  {
   const roots=LINEAGE_KEYS.map(k=>dispatchLineage[k]);
   let lookup=lineageGate;
   // A server gate returns this job's own lookup; nothing shared between concurrent jobs is consulted.
   if(lineageGate.ancestry==="server"){
    try{lookup=await lineageGate.refresh(roots,(sql,params)=>run(sql,params,o));}
    catch(e){return Object.freeze({state:await fail(job,"lineage ancestry unavailable before dispatch: "+(e?.message??e),false,o),job:job.job_id});}
    if(!lookup||typeof lookup.parentsOf!=="function"||typeof lookup.rootAttested!=="function")
     return Object.freeze({state:await fail(job,"lineage ancestry unavailable before dispatch: no lookup",false,o),job:job.job_id});
   }
   const x=lineageReachesHistorical(lineageGate.gate,roots,lookup.parentsOf,{rootAttested:lookup.rootAttested});
   if(!x.clean)return Object.freeze({state:await fail(job,"lineage refused before dispatch: "+x.reason,false,o),job:job.job_id});
  }
  const key=one(await run(GENERATION_SQL.DISPATCH,[job.job_id,job.lease_token],o))?.dispatch_key;
  if(!key)return Object.freeze({state:"not-dispatched",job:job.job_id});
  let result;
  try{result=await provider.generate(Object.freeze({dispatchKey:key,spec:job.spec,model:job.model,lineage:Object.freeze({...dispatchLineage})}),{signal:o.signal});}
  catch(e){
   const billed=hasBytes(e?.png);
   // Without lookup, an answer that carried image bytes is never retried: it was billed.
   const retryable=provider.lookupSupported===false?e?.retryable===true&&!billed:e?.retryable!==false;
   // A refused answer that carried image bytes is kept before the job is failed.
   if(retryable||!billed)return Object.freeze({state:await fail(job,failureNote(e),retryable,o),job:job.job_id});
   const kept=await retain(e.png,o);
   return Object.freeze({state:await fail(job,failureNote(e,kept),false,o),job:job.job_id});
  }
  return Object.freeze({state:await settle(job,result,o),job:job.job_id,dispatchKey:key});
 }
 return Object.freeze({runOnce});
}

// The construction path the runner uses: the historical gate is loaded from the pinned manifest bytes (refused unless
// they hash to the pin), and the lineage gate reads each job's ancestry from the server (mp_generation_lineage_ancestry)
// through the same service-role executor before dispatch. Still mock-only: createGenerationWorker keeps the provider lock.
export function createServerGenerationWorker({historical,trust,...worker}){
 const gate=loadHistoricalDigests(historical?.manifestBytes,historical?.pin);
 if(gate.ok!==true)throw Error("historical gate refused: "+gate.reason);
 const lineageGate=createServerLineageGate({gate,records:trust?.records??{},registry:trust?.registry,receipts:trust?.receipts});
 return createGenerationWorker({...worker,lineageGate});
}
