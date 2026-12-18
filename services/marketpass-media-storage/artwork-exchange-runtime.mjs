// Producer runtime for the signed artwork reference exchange. Plain ES module for
// Node 22 and Deno. Not registered in any deployed function entry point: it is
// unreachable until separately authorized. It never touches storage, never builds
// a URL and never logs key material.
import {ARTWORK_CONTRACT,artworkFamilyForProfile} from "./cross-platform-artwork.mjs";

const TOKEN=/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const HEX=/^(?:[0-9a-fA-F]{2}){32,128}$/;
const fromHex=s=>Uint8Array.from(s.match(/../g),b=>parseInt(b,16));
const sameBytes=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);

// MARKETPASS_ARTWORK_EXCHANGE_KEYS: JSON array of 1 to 4 {id, requestKey, responseKey}.
// Anything else, including a key pair that reuses one key for both directions, is null.
export function parseArtworkExchangeKeys(text){
 try{
  if(typeof text!=="string"||text.length>8192)return null;
  const list=JSON.parse(text);
  if(!Array.isArray(list)||list.length<1||list.length>4)return null;
  const seen=new Set(),keys=[];
  for(const k of list){
   if(!k||typeof k!=="object"||Array.isArray(k)||Object.keys(k).length!==3)return null;
   const {id,requestKey,responseKey}=k;
   if(typeof id!=="string"||!TOKEN.test(id)||seen.has(id)||typeof requestKey!=="string"||typeof responseKey!=="string"||!HEX.test(requestKey)||!HEX.test(responseKey))return null;
   const request=fromHex(requestKey),response=fromHex(responseKey);
   if(sameBytes(request,response))return null;
   seen.add(id);keys.push({id,requestKey:request,responseKey:response});
  }
  return {enabled:true,keys};
 }catch{return null;}
}

// The wording the contract validator demands for each source kind. The validator
// does not export it, so the runtime test proves each entry is accepted by the
// validator and that an altered one is not.
export const ARTWORK_DISCLOSURE=Object.freeze({
 factory:"Vehicle illustration — not actual VIN photography.",
 "actual-enhanced":"Actual vehicle — background digitally enhanced.",
 representative:"Representative vehicle illustration — not a photo of this vehicle. Actual condition and equipment may differ."
});

const iso=ms=>new Date(ms).toISOString();
const ms=v=>{const n=Date.parse(v);if(!Number.isSafeInteger(n))throw Error("time");return n;};
const one=rows=>{if(!Array.isArray(rows)||rows.length!==1||!rows[0]||typeof rows[0]!=="object")throw Error("rows");return rows[0];};

// rpc(name, args, {signal, statementTimeoutMs}) resolves to the function result:
// an array of row objects for a set-returning function, a scalar otherwise, and
// rejects on any database error. In production it wraps a service client's rpc()
// and must pass the signal to its transport (fetch) so the request, and with it
// the statement, is cancelled; tests use psql and cancel the backend. Every call
// is raced against the deadline; a call that loses the race throws and its
// signal is aborted, so a late answer cannot be used and its I/O is cut off.
export function createArtworkExchangePorts({rpc,now,deadlineMs=2000}){
 if(typeof rpc!=="function"||typeof now!=="function"||!Number.isSafeInteger(deadlineMs)||deadlineMs<1||deadlineMs>10000)throw new TypeError("ports");
 const bounded=call=>new Promise((resolve,reject)=>{
  const controller=new AbortController();
  const timer=setTimeout(()=>{controller.abort(Error("deadline"));reject(Error("deadline"));},deadlineMs);
  const options=Object.freeze({signal:controller.signal,statementTimeoutMs:deadlineMs});
  Promise.resolve().then(()=>call(options)).then(v=>{clearTimeout(timer);resolve(v);},e=>{clearTimeout(timer);reject(e);});
 });
 const sqlArgs=c=>({p_tenant:c.scope.tenantId,p_store:c.scope.storeId,p_instance:c.scope.instanceId,p_vin:c.scope.vin,
  p_app:"autofilm",p_channel:c.channel,p_profile:c.profile,p_grant:c.grantId});
 return Object.freeze({
  now,
  // One rpc is one statement and commits on its own; it is never wrapped in a
  // transaction with a later read, so a failure after it still leaves it consumed.
  claimNonce:({issuer,nonce,expiresMs})=>bounded(async o=>(await rpc("mp_claim_artwork_exchange_nonce",{p_issuer:issuer,p_nonce:nonce,p_expires_ms:expiresMs},o))===true),
  readAuthority:c=>bounded(async o=>{
   const a=one(await rpc("mp_artwork_exchange_authority",sqlArgs(c),o));
   return {scope:{tenantId:c.scope.tenantId,storeId:c.scope.storeId,instanceId:c.scope.instanceId,vin:c.scope.vin},
    channel:c.channel,profile:c.profile,grantId:c.grantId,grantRevision:a.grant_revision,mappingRevision:a.mapping_revision,
    verified:a.verified===true,current:a.current===true,entitled:a.entitled===true,placementAuthorized:a.placement_authorized===true,
    custodyVerified:a.custody_verified===true,inStock:a.in_stock===true,expiresMs:ms(a.expires_at)};
  }),
  readReference:c=>bounded(async o=>{
   const rows=await rpc("mp_artwork_exchange_reference",sqlArgs(c),o);
   if(Array.isArray(rows)&&rows.length===0)return null;
   const r=one(rows),issued=now(),authorityMs=ms(r.authority_expires_at);
   const disclosure=ARTWORK_DISCLOSURE[r.raw_source_kind];
   if(!disclosure)return null;
   // Native family authority must be supplied by the independently scoped registry.
   if(artworkFamilyForProfile(c.profile)==="customer-room-signature"&&
      (r.raw_family!=="customer-room-signature"||r.expected_family!=="customer-room-signature"))return null;
   // Native references additionally require a fresh, independent review lookup.
   // The reference RPC must supply both actual and authoritative expected slot
   // fields; never infer a CR code or scene from a generic MarketPASS record.
   if(artworkFamilyForProfile(c.profile)==="customer-room-signature"){
    const code=r.expected_composition_code,scene=r.expected_scene,sha=r.expected_composition_sha;
    if(c.channel!=="customer-room"||typeof code!=="string"||!/^CR-[0-9]{2}$/.test(code)||
       !["daylight","dusk"].includes(scene)||typeof sha!=="string"||!/^[a-f0-9]{64}$/.test(sha)||
       r.raw_composition_code!==code||r.raw_scene!==scene||r.raw_composition_sha!==sha||
       r.raw_profile!==c.profile||r.expected_profile!==c.profile)return null;
    const approval=await rpc("mp_cr_native_review_current",{p_tenant:c.scope.tenantId,p_store:c.scope.storeId,
     p_code:code,p_profile:c.profile,p_scene:scene,p_sha:sha},o);
    if(!approval||approval.family!=="customer-room-signature"||approval.compositionSha!==sha||
       approval.profile!==c.profile||approval.scene!==scene||
       approval.width!==r.raw_width||approval.height!==r.raw_height||
       approval.width!==r.expected_width||approval.height!==r.expected_height||
       approval.publicationAuthorized!==false||approval.bytesAuthorized!==false||
       typeof approval.reviewId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(approval.reviewId)||
       typeof approval.reviewEvidenceSha!=="string"||!/^[a-f0-9]{64}$/.test(approval.reviewEvidenceSha))return null;
    // Bind the reference's policy pin to this precise review, so a changed
    // review between reads or on the consumer side invalidates the exchange.
    const reviewPin=approval.reviewId;
    if(r.raw_policy!==reviewPin||r.expected_policy!==reviewPin)return null;
   }
   const group=p=>({
    scope:{tenantId:r[p+"tenant_id"],storeId:r[p+"store_id"],instanceId:r[p+"instance_id"],vin:r[p+"vin"]},
    condition:r[p+"condition"],
    placement:{app:"autofilm",channel:c.channel,family:artworkFamilyForProfile(c.profile)},
    revisions:{platform:r[p+"platform"],rooftop:r[p+"rooftop"],preferences:r[p+"preferences"],snapshot:r[p+"snapshot"],head:r[p+"head"],
     custodySeq:r[p+"custody_seq"],source:r[p+"source"],publication:r[p+"publication"],media:r[p+"media"],policy:r[p+"policy"],
     climate:r[p+"climate"],sign:r[p+"sign"]},
    identity:{artworkId:r[p+"artwork_id"],compositionSha:r[p+"composition_sha"],sourceKind:r[p+"source_kind"],appearanceSha:r[p+"appearance_sha"],
     configurationSha:r[p+"configuration_sha"],sourceSha:r[p+"source_sha"],backgroundSha:r[p+"background_sha"]},
    rendition:{versionId:r[p+"version_id"],objectSha:r[p+"object_sha"],mime:r[p+"mime"],byteCount:Number(r[p+"byte_count"]),
     width:r[p+"width"],height:r[p+"height"],profile:r[p+"profile"]}
   });
   const raw={contract:ARTWORK_CONTRACT,...group("raw_"),disclosure,issuedAt:iso(issued),
    expiresAt:iso(Math.min(ms(r.raw_expires_at),authorityMs,c.expiresMs))};
   const expected={...group("expected_"),expiresAt:iso(authorityMs),transportVerified:r.authority_verified===true,current:r.authority_current===true,
    entitled:r.authority_entitled===true,placementAuthorized:r.authority_placement_authorized===true,
    custodyVerified:r.authority_custody_verified===true,inStock:r.authority_in_stock===true};
   return {raw,expected};
  })
 });
}

const JSON_TYPE=/^application\/json(?:\s*;\s*charset=utf-8)?$/i;
const notFound=()=>new Response(null,{status:404,headers:{"cache-control":"no-store"}});

// Every outcome other than an accepted exchange is the same empty 404.
export function createArtworkExchangeHandler({enabled,produce,path="/artwork-exchange/v1",maxBytes=20000}){
 const live=enabled===true&&typeof produce==="function"&&typeof path==="string"&&path.startsWith("/")&&Number.isSafeInteger(maxBytes)&&maxBytes>0;
 return async function handle(request){
  try{
   if(!live||request.method!=="POST")return notFound();
   const url=new URL(request.url);
   if(url.pathname!==path||url.search!==""||!JSON_TYPE.test(request.headers.get("content-type")??""))return notFound();
   const declared=request.headers.get("content-length");
   if(declared!==null&&(!/^\d{1,9}$/.test(declared)||Number(declared)>maxBytes))return notFound();
   if(!request.body)return notFound();
   const reader=request.body.getReader(),chunks=[];
   let total=0;
   for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    total+=value.byteLength;
    if(total>maxBytes){await reader.cancel().catch(()=>{});return notFound();}
    chunks.push(value);
   }
   const bytes=new Uint8Array(total);
   let at=0;
   for(const c of chunks){bytes.set(c,at);at+=c.byteLength;}
   const reply=await produce(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)));
   if(!reply)return notFound();
   return new Response(JSON.stringify(reply),{status:200,headers:{"content-type":"application/json","cache-control":"no-store"}});
  }catch{return notFound();}
 };
}
