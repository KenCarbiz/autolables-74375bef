// Candidate server-only gateway; not connected to any HTTP handler.
export function createPrivateMediaGateway(config,ports){
  // Candidate only. All ports are server-owned. No HTTP route or CDN is provisioned.
  const limit=16777216;
  const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
  const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
  const token=v=>typeof v==="string"&&v.length>=1&&v.length<=256&&!/[\x00-\x1f\x7f]/.test(v);
  const rev=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(v);
  const channels=["marketpass","customer-room","website-vdp","website-srp","inventory-feed","my-domain-inventory","website-marketing","my-domain-marketing","social"];
  const profiles={"wide-16x9":[16,9],"compact-4x3":[4,3],"landscape-4x3":[4,3],"landscape-3x2":[3,2],"square-1x1":[1,1],"ultrawide-3440x1440":[43,18]};
  const ext={"image/png":"png","image/webp":"webp","image/jpeg":"jpg"};
  const headers={"cache-control":"private, no-store, max-age=0","cdn-cache-control":"no-store","surrogate-control":"no-store","pragma":"no-cache","x-content-type-options":"nosniff","cross-origin-resource-policy":"same-origin","referrer-policy":"no-referrer"};
  const deny=()=>({status:404,headers:{...headers,"content-length":"0"},body:null});
  const enabled=config?.enabled===true;
  const clock=ports?.now??Date.now;
  const authKeys=["tenant","store","stay","channel","profile","policyRevision","settingsRevision","sourceKind","configurationSha","masterSourceSha","backgroundSha","scopeRevision","sourceRevision","publicationRevision","mediaRevision","custodySeq","snapshotRevision","snapshotSha","authorityExpiresAt"];
  const rowScopeKeys=["tenant","store","stay","channel","profile","policyRevision"];
  const rowKeys=[...rowScopeKeys,"snapshotRevision","snapshotSha","versionId","headRevision","renditionId","objectSha","mime","byteCount","width","height","eligibleUntil","settingsRevision","sourceRevision","publicationRevision","mediaRevision","custodySeq"];
  function checkAuth(a){
    return a&&["current","entitled","channelAuthorized","placementApproved","appearanceVerified","regionVerified"].every(k=>a[k]===true)
    &&uuid(a.tenant)&&uuid(a.store)&&uuid(a.stay)&&channels.includes(a.channel)&&Object.prototype.hasOwnProperty.call(profiles,a.profile)
    &&token(a.policyRevision)&&/^mpc1:[0-9]+:[0-9]+:[0-9]+$/.test(a.settingsRevision)&&token(a.settingsRevision)
    &&["factory","actual-enhanced","representative"].includes(a.sourceKind)
    &&(sha(a.configurationSha)||(a.sourceKind==="actual-enhanced"&&a.configurationSha===null))
    &&sha(a.masterSourceSha)&&sha(a.backgroundSha)&&token(a.scopeRevision);
  }
  function checkRow(r,a,id){
    const expiry=typeof r?.eligibleUntil==="string"?Date.parse(r.eligibleUntil):NaN;
    const now=clock();
    const [rw,rh]=profiles[a.profile];
    return r&&equal(r,a,rowScopeKeys)&&rev(r.snapshotRevision)&&r.snapshotRevision!=="0"&&sha(r.snapshotSha)&&r.versionId===id&&uuid(r.renditionId)&&rev(r.headRevision)&&r.headRevision!=="0"&&rev(r.custodySeq)
      &&sha(r.objectSha)&&Object.prototype.hasOwnProperty.call(ext,r.mime)
      &&Number.isInteger(r.byteCount)&&r.byteCount>=1&&r.byteCount<=limit
      &&Number.isInteger(r.width)&&Number.isInteger(r.height)&&r.width>=1&&r.height>=1&&r.width<=16384&&r.height<=16384&&r.width*r.height<=40000000&&Math.abs(r.height-r.width*rh/rw)<=2
      &&Number.isFinite(expiry)&&Number.isFinite(now)&&expiry>now
      &&r.settingsRevision===a.settingsRevision&&[r.sourceRevision,r.publicationRevision,r.mediaRevision].every(token);
  }
  const snapshot=(o,keys)=>Object.freeze(Object.fromEntries(keys.map(k=>[k,o[k]])));
  const equal=(x,y,keys)=>keys.every(k=>x[k]===y[k]);
  async function authorize(request,id){
    const a=await ports.authorizeRequest(request,id);
    if(!checkAuth(a))return null;
    const scope=snapshot(a,authKeys);
    const r=await ports.lookupCurrent(scope,id);
    if(!checkRow(r,scope,id))return null;
    return {scope,row:snapshot(r,rowKeys)};
  }
  async function readVerified(scope,row){
    // Byte cache must be private, tenant partitioned, and bounded by its adapter.
    // Cache cannot grant access and cannot return a URL or a redirect.
    const key=scope.tenant+"/"+row.objectSha+"."+ext[row.mime];
    const maxBytes=row.byteCount;
    const cached=ports.cache?await ports.cache.read(key,{maxBytes}):null;
    const hit=cached!==null;
    const found=hit?cached:await ports.readPrivate(scope.tenant,key,{maxBytes});
    if(!found||found.mime!==row.mime||!(found.bytes instanceof Uint8Array)||found.bytes.length!==maxBytes)throw Error("invalid bytes");
    const bytes=Uint8Array.from(found.bytes);
    if(await ports.sha256(bytes.slice())!==row.objectSha)throw Error("digest mismatch");
    if(!hit&&ports.cache?.write)await ports.cache.write(key,{mime:row.mime,bytes:bytes.slice()});
    return bytes;
  }
  return async function serve(request,deliveryVersionId){
    try{
      if(!enabled||!uuid(deliveryVersionId)||!["GET","HEAD"].includes(request?.method))return deny();
      // request is a trusted transport Request/context; no request-supplied
      // tenant, store, policy, storage key, dimensions or evidence is honored.
      const method=request.method;
      const first=await authorize(request,deliveryVersionId);
      if(!first)return deny();
      const bytes=await readVerified(first.scope,first.row);
      // Second fresh authoritative lookup even on cache HIT, HEAD, If-None-Match
      // and Range. Never return 304/206 or bypass the check.
      const last=await authorize(request,deliveryVersionId);
      if(!last||!equal(first.scope,last.scope,authKeys)||!equal(first.row,last.row,rowKeys)
        ||!(Date.parse(last.row.eligibleUntil)>clock()))return deny();
      return {status:200,headers:{...headers,"content-type":last.row.mime,"content-length":String(bytes.length),"accept-ranges":"none"},body:method==="HEAD"?null:bytes};
    }catch{return deny();}
  };
}
