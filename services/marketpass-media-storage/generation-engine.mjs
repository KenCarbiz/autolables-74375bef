// Server-only generation engine candidate. Disabled unless explicitly enabled,
// and even then the database queue refuses every claim until the owner has
// authorized, enabled and released the emergency stop. Only mock providers are
// registered in this repository; no real provider adapter exists here.
export const GENERATION_ENGINE="mp-generation-engine-1.0.0-candidate";

const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const provId=v=>typeof v==="string"&&/^[a-z0-9-]{1,64}$/.test(v);

// Missing artwork is detected from resolver decisions, not from the catalog
// alone, so a slot the dealer suppressed or kept on their own photo is never
// queued, and Customer Room (held) never produces a requirement.
const GENERATABLE=new Set(["no-head","no-asset","asset-not-for-slot","head-retired","historical-artwork"]);
export function detectMissingArtwork(entries){
 const requirements=[],holds=[];
 for(const e of Array.isArray(entries)?entries:[]){
  const {slot,authority:a,decision:d}=e||{};
  if(!d||!slot||!a)continue;
  if(d.kind==="eligible"||d.kind==="denied"||d.kind==="held")continue;
  if(!GENERATABLE.has(d.reason)){holds.push({slot,reason:d.reason});continue}
  const base={tenant:a.tenant,store:a.store,stay:a.stay,vin:a.vin,condition:a.condition,destination:slot.destination,
   backgroundVersion:slot.backgroundVersion,compositionCode:slot.compositionCode,deviceProfile:slot.deviceProfile,backgroundSha:e.backgroundSha??null};
  if(a.condition==="new"){
   if(a.policy?.factoryAllowed!==true||!sha(a.configurationSha)){holds.push({slot,reason:"configuration-evidence-required"});continue}
   requirements.push(Object.freeze({...base,sourceKind:"factory",configurationSha:a.configurationSha,vehicleSourceSha:null}));
  }else if(a.condition==="used"||a.condition==="cpo"){
   const ph=a.fallbacks?.actualPhoto;
   if(a.policy?.actualAllowed!==true||(a.condition==="cpo"&&a.policy?.cpoAllowed!==true)||!ph||ph.authorized!==true||ph.stay!==a.stay||!sha(ph.sha256)){holds.push({slot,reason:"vehicle-photo-required"});continue}
   requirements.push(Object.freeze({...base,sourceKind:"actual-enhanced",configurationSha:null,vehicleSourceSha:ph.sha256}));
  }
 }
 return Object.freeze({requirements:Object.freeze(requirements),holds:Object.freeze(holds)});
}

export function createMockProvider({id="mock-provider",costCents=25,fail=()=>null}={}){
 if(!provId(id)||!Number.isSafeInteger(costCents)||costCents<0)throw Error("mock provider");
 return Object.freeze({id,mock:true,
  estimateCents:()=>costCents,
  async generate(job,{signal}={}){
   if(signal?.aborted)throw Object.assign(Error("aborted"),{retryable:true});
   const f=fail(job);
   if(f)throw Object.assign(Error(f.message||"mock failure"),{retryable:f.retryable===true});
   // Synthetic bytes derived from the job identity; never an image model output.
   const bytes=new TextEncoder().encode("MOCK-GENERATION|"+job.id+"|"+job.attempts+"|"+job.device_profile);
   return {bytes,mime:"image/webp",costCents};
  }});
}

export function createProviderRegistry(providers){
 const map=new Map();
 for(const p of providers||[]){
  if(!p||!provId(p.id)||typeof p.generate!=="function"||typeof p.estimateCents!=="function"||map.has(p.id))throw Error("provider");
  // Only mock providers can be registered by this candidate.
  if(p.mock!==true)throw Error("only mock providers are permitted in this candidate");
  map.set(p.id,p);
 }
 return Object.freeze({get:id=>map.get(id)??null,ids:()=>[...map.keys()],
  estimate:(id,req)=>{const p=map.get(id);if(!p)throw Error("unknown provider");const c=p.estimateCents(req);if(!Number.isSafeInteger(c)||c<0)throw Error("estimate");return c}});
}

// Enqueue only with a cost estimate from the registered provider.
export async function enqueueRequirements(ports,registry,{requestedBy,providerId},requirements){
 if(!uuid(requestedBy)||!provId(providerId))throw Error("enqueue scope");
 const out=[];
 for(const r of requirements){
  const estimateCents=registry.estimate(providerId,r);
  out.push(await ports.enqueue({...r,requestedBy,provider:providerId,estimateCents}));
 }
 return out;
}

// One worker pass. Bytes reach private storage and are verified before the
// database records completion; any failure releases the reservation.
export function createGenerationWorker(config,ports,registry){
 const enabled=config?.enabled===true&&uuid(config.workerId)&&["claim","complete","fail","recover","putPrivate","sha256"].every(k=>typeof ports?.[k]==="function");
 const timeoutMs=Number.isInteger(config?.timeoutMs)&&config.timeoutMs>0?Math.min(config.timeoutMs,120000):30000;
 return Object.freeze({async runOnce({limit=5,leaseSeconds=120,batchId=null}={}){
  if(!enabled)return Object.freeze({ran:false,reason:"engine-disabled"});
  await ports.recover(config.workerId);
  const jobs=await ports.claim(config.workerId,limit,leaseSeconds,batchId);
  const results=[];
  for(const job of jobs){
   const p=registry.get(job.provider);
   if(!p){results.push({job:job.id,result:await ports.fail(config.workerId,job.id,"provider not registered",false)});continue}
   const ac=new AbortController();const timer=setTimeout(()=>ac.abort(),timeoutMs);
   try{
    const g=await p.generate(job,{signal:ac.signal});
    if(!(g?.bytes instanceof Uint8Array)||g.mime!=="image/webp"||!Number.isSafeInteger(g.costCents))throw Object.assign(Error("invalid provider output"),{retryable:false});
    const digest=await ports.sha256(g.bytes);
    const key=`mp-private/${job.tenant_id}/${digest}.webp`;
    const stored=await ports.putPrivate(job.tenant_id,key,g.bytes);
    if(!stored||stored.private!==true||stored.sha256!==digest)throw Object.assign(Error("private storage not verified"),{retryable:true});
    const output=await ports.complete(config.workerId,job.id,g.costCents,digest,job.background_sha,job.vehicle_source_sha,
     [job.configuration_sha,job.vehicle_source_sha,job.background_sha].filter(Boolean),key);
    results.push({job:job.id,result:"succeeded",output,sha256:digest});
   }catch(e){
    results.push({job:job.id,result:await ports.fail(config.workerId,job.id,String(e?.message||e).slice(0,256),e?.retryable===true),error:String(e?.message||e)});
   }finally{clearTimeout(timer)}
  }
  return Object.freeze({ran:true,claimed:jobs.length,results});
 }});
}
