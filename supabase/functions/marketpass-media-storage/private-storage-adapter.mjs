// Non-production Supabase REST adapter candidate; requires integration certification.
export function createPrivateStorageAdapter(config,transport,makeAbort=()=>new AbortController()) {
  // Server-only candidate. No ambient env lookup, public route or browser client.
  // Explicitly enable only after auditing the selected project's private bucket.
  const {enabled,origin,tenant,apiKey,accessToken}=config;
  if(enabled!==true)throw Error("storage disabled");
  if(typeof origin!=="string"||!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.supabase\.co$/.test(origin))throw Error("storage origin");
  if(typeof tenant!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(tenant))throw Error("storage tenant");
  for(const credential of [apiKey,accessToken])if(typeof credential!=="string"||credential.length<1||credential.length>8192||/[\s\x00-\x1f\x7f]/.test(credential))throw Error("storage credentials");
  const prefix=origin+"/storage/v1/object/",bucket="marketpass-private-media",limit=52428800;
  const timeout=config.timeoutMs??15000;
  if(!Number.isInteger(timeout)||timeout<100||timeout>30000)throw Error("storage timeout");
  function validate(key) {
    if(typeof key!=="string"||!key.startsWith(tenant+"/")||!/^[0-9a-f-]{36}\/[a-f0-9]{64}\.(png|webp|jpg)$/.test(key))throw Error("storage key");
    return key.endsWith(".png")?"image/png":key.endsWith(".webp")?"image/webp":"image/jpeg";
  }
  async function request(path,method,headers,body,consume) {
    const controller=makeAbort();
    const timer=setTimeout(()=>controller.abort(),timeout);
    let response;
    try {
      response=await transport(prefix+path,{method,headers:{apikey:apiKey,authorization:"Bearer "+accessToken,...headers},body,signal:controller.signal,redirect:"error",cache:"no-store"});
      if(!response||response.redirected||controller.signal.aborted)throw Error("storage response");
      return await consume(response);
    }catch {
      // Do not leak credentials, response bodies, or signed locations to logs.
      throw Error("private storage request failed");
    }finally{
      clearTimeout(timer);
      try{await response?.body?.cancel()}catch{}
    }
  }
  return Object.freeze({
    async putIfAbsent(key,bytes,metadata) {
      const mime=validate(key);
      if(!(bytes instanceof Uint8Array)||bytes.length<1||bytes.length>limit||metadata?.contentType!==mime||metadata?.cacheControl!=="private, no-store")throw Error("storage upload input");
      return request(bucket+"/"+key,"POST",{"content-type":mime,"cache-control":"private, no-store","x-upsert":"false"},bytes.slice(),async res=>{
        if(res.status===200||res.status===201)return "created";
        if(res.status===409)return "exists"; // worker must verify exact private bytes
        // Do not assume a 400, timeout, or arbitrary provider error is duplicate.
        throw Error("storage write not confirmed");
      });
    },
    async readPrivate(key,{maxBytes}) {
      const mime=validate(key);
      if(!Number.isInteger(maxBytes)||maxBytes<1||maxBytes>limit)throw Error("storage read limit");
      return request("authenticated/"+bucket+"/"+key,"GET",{"accept":mime,"accept-encoding":"identity","cache-control":"no-cache, no-store"},undefined,async res=>{
        if(res.status!==200||res.headers.get("content-type")!==mime)throw Error("storage read metadata");
        const encoding=res.headers.get("content-encoding");
        if(encoding!==null&&encoding!=="identity")throw Error("storage encoding");
        const length=res.headers.get("content-length");
        if(length!==null&&(!/^[0-9]+$/.test(length)||!Number.isSafeInteger(Number(length))||Number(length)<1||Number(length)>maxBytes))throw Error("storage content length");
        if(!res.body)throw Error("storage body missing");
        const reader=res.body.getReader();
        const bytes=new Uint8Array(maxBytes);let used=0;
        try{
          for(;;){
            const {done,value}=await reader.read();
            if(done)break;
            if(!(value instanceof Uint8Array)||value.length>maxBytes-used)throw Error("storage body exceeds limit");
            bytes.set(value,used);used+=value.length;
          }
          if(used===0||(length!==null&&used!==Number(length)))throw Error("storage body length mismatch");
          return {mime,bytes:bytes.slice(0,used)};
        }finally{
          try{await reader.cancel()}catch{}
          reader.releaseLock();
        }
      });
    }
  });
}

// R7: adapt the tenant-bound REST reader to the gateway's three-argument port.
// The configured tenant is trusted server configuration, not request input.
// A multi-tenant server must choose this bound port via authoritative scope.
export function createPrivateStorageReadPort(config,transport,makeAbort) {
  const tenant=config.tenant;
  const adapter=createPrivateStorageAdapter(config,transport,makeAbort);
  return async function readPrivate(requestedTenant,key,options) {
    if(requestedTenant!==tenant)throw Error("private storage tenant mismatch");
    return adapter.readPrivate(key,options);
  };
}
