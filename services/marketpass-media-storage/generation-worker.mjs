// Server worker for the MarketPASS generation queue (20261214100000 with the
// 20261214110000 lifecycle). Locked in this build: only a provider that declares
// itself a mock is accepted, so no real or paid provider can be wired in. Every
// result is written to private storage, verified by digest, and registered with
// its exact native geometry and lineage before the database records completion.
// The worker never approves, publishes or delivers: a result is a candidate for
// independent review.
import {createHash} from "node:crypto";

const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const isSignal=v=>v!==null&&typeof v==="object"&&typeof v.aborted==="boolean";

export const GENERATION_SQL=Object.freeze({
 CLAIM:"SELECT job_id::text,lease_token::text,dispatch_key,reconcile,attempt,spec,provider,model,reserved_cents FROM public.mp_generation_claim($1::text,$2::integer)",
 DISPATCH:"SELECT public.mp_generation_mark_dispatched($1::uuid,$2::uuid) AS dispatch_key",
 COMPLETE:"SELECT public.mp_generation_complete_private($1::uuid,$2::uuid,$3::text,$4::integer,$5::text,$6::text,$7::bigint,$8::integer,$9::integer,$10::text[]) AS outcome",
 FAIL:"SELECT public.mp_generation_fail($1::uuid,$2::uuid,$3::text,$4::boolean) AS outcome"
});
export const privateKeyFor=digest=>"mp-private/generation/"+digest+".webp";

// provider: {kind:"mock", generate({dispatchKey,spec,model},{signal}) -> {bytes,width,height,actualCents,receipt},
//            lookup(dispatchKey,{signal}) -> same shape or null}
// storage:  {kind:"private", put(key,bytes,{signal}) -> {private:true,sha256,byteCount}}
export function createGenerationWorker({execute,provider,storage,workerId,leaseSeconds=60,statementTimeoutMs=3000}){
 if(typeof execute!=="function")throw new TypeError("execute");
 if(!provider||provider.kind!=="mock"||typeof provider.generate!=="function"||typeof provider.lookup!=="function")
  throw Error("generation provider locked in this build: only a mock provider is accepted");
 if(!storage||storage.kind!=="private"||typeof storage.put!=="function")throw Error("private storage port required");
 if(typeof workerId!=="string"||!/^[A-Za-z0-9._-]{1,64}$/.test(workerId)||!Number.isInteger(leaseSeconds)||leaseSeconds<5||leaseSeconds>900)throw new TypeError("worker");
 const run=(sql,params,o)=>{
  if(!isSignal(o?.signal))throw Error("signal required");
  return execute(sql,params,Object.freeze({signal:o.signal,statementTimeoutMs}));
 };
 const one=rows=>Array.isArray(rows)&&rows.length===1?rows[0]:null;
 const fail=async(job,message,retryable,o)=>one(await run(GENERATION_SQL.FAIL,[job.job_id,job.lease_token,String(message).slice(0,256),retryable],o))?.outcome??"lease-lost";

 async function settle(job,r,o){
  const w=job.spec?.width,h=job.spec?.height;
  if(!r||!(r.bytes instanceof Uint8Array)||r.bytes.length<1||!Number.isSafeInteger(r.actualCents)||r.actualCents<0||typeof r.receipt!=="string"||!r.receipt||r.receipt.length>256)
   return fail(job,"provider returned an invalid result",true,o);
  if(r.width!==w||r.height!==h)return fail(job,"provider result is not the native slot geometry",false,o);
  const digest=createHash("sha256").update(r.bytes).digest("hex");
  const key=privateKeyFor(digest);
  let stored;
  try{stored=await storage.put(key,r.bytes,{signal:o.signal});}catch(e){return fail(job,"private storage write failed: "+(e?.message??e),true,o);}
  if(!stored||stored.private!==true||stored.sha256!==digest||stored.byteCount!==r.bytes.length)return fail(job,"private storage not verified",true,o);
  if(!sha(job.spec?.configurationSha))return fail(job,"job has no configuration digest",false,o);
  // A Postgres array literal of hex digests: identical through every driver.
  const lineage="{"+[job.spec.configurationSha].join(",")+"}";
  return one(await run(GENERATION_SQL.COMPLETE,[job.job_id,job.lease_token,digest,r.actualCents,r.receipt,key,r.bytes.length,r.width,r.height,lineage],o))?.outcome??"lease-lost";
 }

 async function runOnce(o){
  const job=one(await run(GENERATION_SQL.CLAIM,[workerId,leaseSeconds],o));
  if(!job||!uuid(job.job_id))return Object.freeze({state:"idle"});
  if(job.reconcile===true){
   // A prior worker may have been billed: ask the provider by the same key and
   // never generate again blind.
   let found;
   try{found=await provider.lookup(job.dispatch_key,{signal:o.signal});}catch(e){return Object.freeze({state:await fail(job,"reconcile lookup failed: "+(e?.message??e),true,o),job:job.job_id,reconciled:true});}
   if(found)return Object.freeze({state:await settle(job,found,o),job:job.job_id,reconciled:true});
   return Object.freeze({state:await fail(job,"dispatch not found at provider",true,o),job:job.job_id,reconciled:true});
  }
  const key=one(await run(GENERATION_SQL.DISPATCH,[job.job_id,job.lease_token],o))?.dispatch_key;
  if(!key)return Object.freeze({state:"not-dispatched",job:job.job_id});
  let result;
  try{result=await provider.generate(Object.freeze({dispatchKey:key,spec:job.spec,model:job.model}),{signal:o.signal});}
  catch(e){return Object.freeze({state:await fail(job,e?.message??e,e?.retryable!==false,o),job:job.job_id});}
  return Object.freeze({state:await settle(job,result,o),job:job.job_id,dispatchKey:key});
 }
 return Object.freeze({runOnce});
}
export const isDigest=sha;
