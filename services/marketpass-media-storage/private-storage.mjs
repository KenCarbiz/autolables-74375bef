// Draft, private worker storage boundary. Not connected to production.
export function mediaStorageKey(tenant,sha,mime) {
  if(typeof tenant!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(tenant)) throw Error("tenant");
  if(typeof sha!=="string"||!/^[0-9a-f]{64}$/.test(sha)) throw Error("digest");
  const ext=({"image/png":"png","image/webp":"webp","image/jpeg":"jpg"})[mime];
  if(!["image/png","image/webp","image/jpeg"].includes(mime)) throw Error("mime");
  return tenant+"/"+sha+"."+ext;
}
export async function preparePrivateMediaObject({tenant,bytes,mime,expectedSha,expectedWidth,expectedHeight},ports) {
  // Trusted worker only. No remote URL inputs, browser credentials, public URLs,
  // catalog approval, paid generation, or customer-read path.
  const maxBytes=52428800,maxPixels=40000000;
  if(!(bytes instanceof Uint8Array)||bytes.length<1||bytes.length>maxBytes) throw Error("size");
  if(!Number.isInteger(expectedWidth)||!Number.isInteger(expectedHeight)||expectedWidth<1||expectedHeight<1||expectedWidth>16384||expectedHeight>16384||expectedWidth*expectedHeight>maxPixels) throw Error("dimensions");
  const key=mediaStorageKey(tenant,expectedSha,mime);
  const stable=Uint8Array.from(bytes);
  if(await ports.sha256(stable.slice())!==expectedSha) throw Error("digest mismatch");
  // Adapter MUST fully decode with bounded resource use, reject malformed,
  // multi-frame, trailing payload and unsafe metadata. Not header sniffing.
  const info=await ports.decode(stable.slice(),{maxBytes,maxPixels,maxDimension:16384});
  if(!info||info.mime!==mime||info.width!==expectedWidth||info.height!==expectedHeight||info.frames!==1||info.orientation!==1||info.metadataSafe!==true||info.complete!==true) throw Error("decode mismatch");
  // The adapter MUST use atomic create-only semantics (no upsert/overwrite).
  // A collision is acceptable only if readback is byte-for-byte identical.
  const status=await ports.putIfAbsent(key,stable.slice(),{contentType:mime,cacheControl:"private, no-store"});
  if(status!=="created"&&status!=="exists") throw Error("write uncertain");
  // Adapter must bound reads before buffering, and use the private origin,
  // never an eventually stale public CDN URL.
  const stored=await ports.readPrivate(key,{maxBytes:stable.length});
  if(!stored||stored.mime!==mime||!(stored.bytes instanceof Uint8Array)||stored.bytes.length!==stable.length) throw Error("readback metadata");
  for(let i=0;i<stable.length;i++) if(stored.bytes[i]!==stable[i]) throw Error("readback bytes");
  if(await ports.sha256(stored.bytes.slice())!==expectedSha) throw Error("readback digest");
  return Object.freeze({tenant_id:tenant,sha256:expectedSha,storage_key:key,mime_type:mime,byte_count:stable.length,width:info.width,height:info.height});
}
