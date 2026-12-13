import {cameraProfileById,cameraProfile,type CameraProfileId} from "./cameraProfiles";
export type ArtworkIdentity={oem:string;year:number;model:string;trim:string;color:string;angle:string};
export type ArtworkRequest={oem:string;rooftop:string;kind:"logo"|"building"|"hero"|"vehicle";vehicle?:ArtworkIdentity;cameraProfileId?:CameraProfileId};
export type ArtworkAsset=ArtworkRequest&{id:string;version:number;approved:boolean;rightsCleared:boolean;scope:"shared"|"rooftop";url:string};
const norm=(s:string)=>s.trim().toLowerCase();
const same=(a:ArtworkIdentity,b:ArtworkIdentity)=>a.year===b.year&&(["oem","model","trim","color","angle"] as const).every(k=>!!norm(a[k])&&norm(a[k])===norm(b[k]));
function valid(request:ArtworkRequest){
 if(!request.rooftop.trim()||!request.oem.trim())return false;
 if(request.kind==="logo"||request.kind==="building")return !request.vehicle&&!request.cameraProfileId;
 const v=request.vehicle;
 const profile=cameraProfileById(request.cameraProfileId);
 if(!v||!profile||!Number.isSafeInteger(v.year)||v.year<1900||v.year>2999)return false;
 if(!same(v,v)||norm(v.oem)!==norm(request.oem)||v.angle!==profile.angle)return false;
 return request.kind==="hero"?profile.id===cameraProfile("morning").id:request.kind==="vehicle"&&profile.id!==cameraProfile("morning").id;
}
// This resolver is for offline fixture assets only, not a server authorization
// boundary. Production rooftop-private bytes require authorized delivery.
export function eligibleDealerArtwork(request:ArtworkRequest,assets:readonly ArtworkAsset[]):ArtworkAsset[]{
 if(!valid(request))return [];
 return assets.filter(a=>a.approved===true&&a.rightsCleared===true&&Number.isSafeInteger(a.version)&&a.version>0&&/^\/autospy\/dealer\/artwork\/[a-zA-Z0-9_/-]+\.(png|webp|jpg|jpeg|svg)$/.test(a.url)&&a.kind===request.kind&&norm(a.oem)===norm(request.oem)&&a.cameraProfileId===request.cameraProfileId&&(a.scope==="shared"||(a.scope==="rooftop"&&a.rooftop===request.rooftop))&&(!request.vehicle?!a.vehicle:!!a.vehicle&&same(request.vehicle,a.vehicle)));
}
export function resolveDealerArtwork(request:ArtworkRequest,assets:readonly ArtworkAsset[]):ArtworkAsset|null{
 const candidates=eligibleDealerArtwork(request,assets);
 candidates.sort((a,b)=>Number(b.scope==="rooftop")-Number(a.scope==="rooftop")||b.version-a.version);
 if(candidates.length>1&&candidates[0].scope===candidates[1].scope&&candidates[0].version===candidates[1].version)return null;
 return candidates[0]??null;
}
