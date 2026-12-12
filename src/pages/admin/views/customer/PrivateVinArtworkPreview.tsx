import { useEffect, useRef, useState } from "react";
import { ImageOff } from "lucide-react";

// Candidate only: trusted, same-origin session transport must be supplied by
// an independently certified router. No default fetch or public URL.
export type PrivatePreviewTransport = (path:string, init:RequestInit)=>Promise<Response>;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LIMIT=16*1024*1024;
const MIME=["image/png","image/jpeg","image/webp"];
const RATIOS:Record<string,readonly [number,number]>={"wide-16x9":[16,9],"compact-4x3":[4,3],"landscape-4x3":[4,3],"landscape-3x2":[3,2],"square-1x1":[1,1],"ultrawide-3440x1440":[43,18]};

export async function readPrivatePreview(transport:PrivatePreviewTransport,versionId:string,signal:AbortSignal):Promise<Blob>{
 if(!UUID.test(versionId)||signal.aborted)throw Error("preview unavailable");
 const path="/api/marketpass/admin/artwork-preview/"+versionId;
 const response=await transport(path,{method:"GET",credentials:"same-origin",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",signal,headers:{Accept:MIME.join(", ")}});
 const type=response.headers.get("content-type")??"",length=response.headers.get("content-length")??"",bytes=Number(length),cache=response.headers.get("cache-control")??"";
 const cancel=async()=>{try{await response.body?.cancel();}catch{/* closed */}};
 if(signal.aborted||response.status!==200||response.redirected||!MIME.includes(type)||!/^([1-9][0-9]{0,7})$/.test(length)||!Number.isSafeInteger(bytes)||bytes>LIMIT||!/(?:^|,)\s*no-store\s*(?:,|$)/i.test(cache)||!response.body){await cancel();throw Error("preview unavailable");}
 if(response.url){
  const actual=new URL(response.url);
  if(actual.origin!==window.location.origin||actual.pathname!==path||actual.search||actual.hash){await cancel();throw Error("preview unavailable");}
 }
 const reader=response.body.getReader(),buffer=new Uint8Array(bytes);
 let offset=0;
 const abort=()=>{void reader.cancel().catch(()=>{});};
 signal.addEventListener("abort",abort,{once:true});
 try{
  if(signal.aborted)throw Error("preview unavailable");
  for(;;){
   const part=await reader.read();
   if(signal.aborted)throw Error("preview unavailable");
   if(part.done)break;
   // Realm-safe: a stream chunk may come from another global (worker, test DOM).
   if(Object.prototype.toString.call(part.value)!=="[object Uint8Array]"||part.value.length>bytes-offset)throw Error("preview unavailable");
   buffer.set(part.value,offset);offset+=part.value.length;
  }
  if(offset!==bytes)throw Error("preview unavailable");
  return new Blob([buffer.buffer],{type});
 }catch(error){try{await reader.cancel();}catch{/* closed */}throw error;}
 finally{signal.removeEventListener("abort",abort);reader.releaseLock();}
}

export function PrivateVinArtworkPreview({versionId,profile,transport,binding}:{versionId:string;profile:string;transport:PrivatePreviewTransport;binding:string}){
 if(!UUID.test(versionId)||!Object.prototype.hasOwnProperty.call(RATIOS,profile)||!binding)return <p role="status" className="text-sm text-adm-muted">Private image preview unavailable.</p>;
 return <PreviewBody key={JSON.stringify([versionId,profile,binding])} versionId={versionId} profile={profile} transport={transport}/>;
}
function PreviewBody({versionId,profile,transport}:{versionId:string;profile:string;transport:PrivatePreviewTransport}){
 const [state,setState]=useState<{status:"idle"|"loading"|"ready"|"unavailable";url?:string;owner:PrivatePreviewTransport}>({status:"idle",owner:transport});
 const request=useRef<AbortController|null>(null),objectUrl=useRef<string|null>(null);
 function clear(){
  request.current?.abort();request.current=null;
  if(objectUrl.current){URL.revokeObjectURL(objectUrl.current);objectUrl.current=null;}
 }
 useEffect(()=>{return ()=>{request.current?.abort();request.current=null;if(objectUrl.current){URL.revokeObjectURL(objectUrl.current);objectUrl.current=null;}};},[transport]);
 const status=state.owner===transport?state.status:"idle";
 async function load(){
  clear();setState({status:"loading",owner:transport});
  const controller=new AbortController();request.current=controller;
  try{
   const blob=await readPrivatePreview(transport,versionId,controller.signal);
   if(request.current!==controller||controller.signal.aborted)return;
   const url=URL.createObjectURL(blob);objectUrl.current=url;setState({status:"ready",url,owner:transport});
  }catch{if(request.current===controller&&!controller.signal.aborted){clear();setState({status:"unavailable",owner:transport});}}
 }
 const hide=()=>{clear();setState({status:"idle",owner:transport});};
 const invalid=()=>{clear();setState({status:"unavailable",owner:transport});};
 return <div className="w-full min-w-0 space-y-2">
  <div className="flex min-h-40 items-center justify-center rounded-lg border border-adm-divider bg-adm-surface">
   {status==="ready"&&state.url?<img src={state.url} alt="Current approved vehicle artwork" className="max-h-[420px] w-full object-contain" onError={invalid} onLoad={e=>{const {naturalWidth:w,naturalHeight:h}=e.currentTarget;const [rw,rh]=RATIOS[profile];if(!w||!h||w>16384||h>16384||w*h>40000000||Math.abs(h-w*rh/rw)>2)invalid();}}/>:
    <div className="p-4 text-center text-sm text-adm-muted"><ImageOff aria-hidden="true" className="mx-auto mb-2" size={26}/><p role="status">{status==="loading"?"Checking current artwork…":status==="unavailable"?"Private image preview unavailable.":"No artwork loaded."}</p></div>}
  </div>
  <div className="flex flex-wrap items-center gap-2">
   {status==="ready"||status==="loading"?<button type="button" className="rounded-md border border-adm-divider px-3 py-2 text-sm font-medium" onClick={hide}>Hide preview</button>:<button type="button" className="rounded-md border border-adm-divider px-3 py-2 text-sm font-medium" onClick={()=>void load()}>Load private preview</button>}
   <span className="text-xs text-adm-muted">Read-only. Images are not cropped.</span>
  </div>
 </div>;
}
