// Non-production Supabase REST adapter candidate; requires integration certification.
export function createPrivateStorageAdapter(config,transport,makeAbort=()=>new AbortController()) {
  // Server-only candidate. No ambient env lookup, public route or browser client.
  // Explicitly enable only after auditing the selected project's private bucket.
  const {enabled,origin,tenant,apiKey,accessToken}=config;
  if(enabled!==true)throw Error("storage disabled");
  if(typeof origin!=="string"||!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.supabase\.co$/.test(origin))throw Error("storage origin");
  if(typeof tenant!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(tenant))throw Error("storage tenant");
  for(const credential of [apiKey,accessToken])if(typeof credential!=="string"||credential.length<1||credential.length>8192||/[\s\x00-\x1f\x7f]/.test(credential))throw Error("storage credentials");
  const prefix=origin+"/storage/v1/",bucket="marketpass-private-media",limit=52428800;
  const timeout=config.timeoutMs??15000;
  if(!Number.isInteger(timeout)||timeout<100||timeout>30000)throw Error("storage timeout");
  function validate(key) {
    if(typeof key!=="string"||!key.startsWith(tenant+"/")||!/^[0-9a-f-]{36}\/[a-f0-9]{64}\.(png|webp|jpg)$/.test(key))throw Error("storage key");
    return key.endsWith(".png")?"image/png":key.endsWith(".webp")?"image/webp":"image/jpeg";
  }
  // A caller's signal (the gateway's per-port and total deadline) is linked to
  // this request's own controller, so either deadline cancels the transport.
  async function request(path,method,headers,body,consume,caller) {
    if(caller!==undefined&&caller!==null&&(typeof caller.aborted!=="boolean"||typeof caller.addEventListener!=="function"))throw Error("private storage request failed");
    const controller=makeAbort();
    const timer=setTimeout(()=>controller.abort(),timeout);
    const follow=()=>controller.abort();
    caller?.addEventListener("abort",follow,{once:true});
    let response;
    try {
      if(caller?.aborted)controller.abort();
      if(controller.signal.aborted)throw Error("storage aborted");
      response=await transport(prefix+path,{method,headers:{apikey:apiKey,authorization:"Bearer "+accessToken,...headers},body,signal:controller.signal,redirect:"error",cache:"no-store"});
      if(!response||response.redirected||controller.signal.aborted)throw Error("storage response");
      return await consume(response,controller);
    }catch {
      // Do not leak credentials, response bodies, or signed locations to logs.
      throw Error("private storage request failed");
    }finally{
      clearTimeout(timer);
      caller?.removeEventListener("abort",follow);
      try{await response?.body?.cancel()}catch{}
    }
  }
  return Object.freeze({
    // The bucket's own record is the privacy source: a public bucket would serve
    // every object by URL, so any answer other than an exact private record
    // stops the write before it happens.
    async assertPrivateBucket({signal}={}) {
      return request("bucket/"+bucket,"GET",{"accept":"application/json","accept-encoding":"identity","cache-control":"no-cache, no-store"},undefined,async res=>{
        if(res.status!==200||!/^application\/json(;|$)/.test(res.headers.get("content-type")??""))throw Error("bucket metadata");
        const text=await res.text();
        if(text.length>16384)throw Error("bucket metadata size");
        const record=JSON.parse(text);
        if(!record||record.id!==bucket||record.public!==false)throw Error("bucket is not private");
        if(record.file_size_limit!==null&&record.file_size_limit!==undefined&&!(Number.isInteger(record.file_size_limit)&&record.file_size_limit>0&&record.file_size_limit<=limit))throw Error("bucket size limit");
        return true;
      },signal);
    },
    async putIfAbsent(key,bytes,metadata,{signal}={}) {
      const mime=validate(key);
      if(!(bytes instanceof Uint8Array)||bytes.length<1||bytes.length>limit||metadata?.contentType!==mime||metadata?.cacheControl!=="private, no-store")throw Error("storage upload input");
      return request("object/"+bucket+"/"+key,"POST",{"content-type":mime,"cache-control":"private, no-store","x-upsert":"false"},bytes.slice(),async res=>{
        if(res.status===200||res.status===201)return "created";
        if(res.status===409)return "exists"; // worker must verify exact private bytes
        // Do not assume a 400, timeout, or arbitrary provider error is duplicate.
        throw Error("storage write not confirmed");
      },signal);
    },
    async readPrivate(key,{maxBytes},{signal}={}) {
      const mime=validate(key);
      if(!Number.isInteger(maxBytes)||maxBytes<1||maxBytes>limit)throw Error("storage read limit");
      return request("object/authenticated/"+bucket+"/"+key,"GET",{"accept":mime,"accept-encoding":"identity","cache-control":"no-cache, no-store"},undefined,async (res,controller)=>{
        if(res.status!==200||res.headers.get("content-type")!==mime)throw Error("storage read metadata");
        const encoding=res.headers.get("content-encoding");
        if(encoding!==null&&encoding!=="identity")throw Error("storage encoding");
        const length=res.headers.get("content-length");
        if(length!==null&&(!/^[0-9]+$/.test(length)||!Number.isSafeInteger(Number(length))||Number(length)<1||Number(length)>maxBytes))throw Error("storage content length");
        if(!res.body)throw Error("storage body missing");
        const reader=res.body.getReader();
        const bytes=new Uint8Array(maxBytes);let used=0;
        // Cancel the body on abort even when the transport does not tie the
        // stream to its signal, so a stalled read cannot outlive the deadline.
        const stop=()=>{reader.cancel().catch(()=>{})};
        controller.signal.addEventListener?.("abort",stop,{once:true});
        try{
          for(;;){
            const {done,value}=await reader.read();
            if(done)break;
            if(!(value instanceof Uint8Array)||value.length>maxBytes-used)throw Error("storage body exceeds limit");
            bytes.set(value,used);used+=value.length;
          }
          if(used===0||(length!==null&&used!==Number(length))||controller.signal.aborted)throw Error("storage body length mismatch");
          return {mime,bytes:bytes.slice(0,used)};
        }finally{
          controller.signal.removeEventListener?.("abort",stop);
          try{await reader.cancel()}catch{}
          reader.releaseLock();
        }
      },signal);
    }
  });
}

// R7: a tenant-bound bridge from the REST reader to the gateway's
// (tenant,key,options,{signal}) port. The bound tenant is trusted server
// configuration, never request input; a multi-tenant server selects the bridge
// for a request only from its authoritative scope. A different tenant, or any
// key outside "<tenant>/", is refused before any I/O.
export function createPrivateStorageReadPort(config,transport,makeAbort) {
  const adapter=createPrivateStorageAdapter(config,transport,makeAbort);
  const tenant=config.tenant,prefix=tenant+"/";
  return Object.freeze(Object.assign(async function readPrivate(requestedTenant,key,options,{signal}={}) {
    if(requestedTenant!==tenant)throw Error("private storage tenant mismatch");
    if(typeof key!=="string"||!key.startsWith(prefix)||key.indexOf("/",prefix.length)!==-1)throw Error("private storage key outside tenant");
    return adapter.readPrivate(key,options,{signal});
  },{tenant}));
}
