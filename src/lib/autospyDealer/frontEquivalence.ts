import {resolveDealerArtwork,eligibleDealerArtwork,type ArtworkRequest,type ArtworkAsset,type ArtworkIdentity} from "./artwork";
import {cameraProfile} from "./cameraProfiles";
export type FrontEquivalence={identity:ArtworkIdentity;profileVersion:string;group:string;approved:boolean};
const norm=(v:string)=>v.trim().toLowerCase();
const key=(v:ArtworkIdentity)=>JSON.stringify([v.oem,v.year,v.model,v.trim,v.color,v.angle].map(x=>typeof x==="string"?norm(x):x));
export function resolveFrontArtwork(request:ArtworkRequest,assets:readonly ArtworkAsset[],mapping:readonly FrontEquivalence[],profileVersion:string):ArtworkAsset|null{
 const profile=cameraProfile("vin");
 const v=request.vehicle;
 if(request.kind!=="vehicle"||!v||v.angle!==profile.angle||request.cameraProfileId!==profile.id||profileVersion!==profile.id)return null;
 // An ambiguous exact match must not be bypassed through cross-trim fallback.
 if(eligibleDealerArtwork(request,assets).length)return resolveDealerArtwork(request,assets);
 if(![v.oem,v.model,v.trim,v.color,request.oem,request.rooftop].every(x=>!!norm(x))||norm(v.oem)!==norm(request.oem)||!Number.isSafeInteger(v.year))return null;
 const rows=mapping.filter(m=>m.profileVersion===profileVersion&&key(m.identity)===key(v));
 if(rows.length!==1||rows[0].approved!==true||!rows[0].group.trim())return null;
 const matches=assets.filter(a=>{
  const x=a.vehicle;
  if(!x||x.angle!==v.angle||x.year!==v.year||norm(x.oem)!==norm(v.oem)||norm(x.model)!==norm(v.model)||norm(x.color)!==norm(v.color))return false;
  const entries=mapping.filter(m=>m.profileVersion===profileVersion&&key(m.identity)===key(x));
  return entries.length===1&&entries[0].approved===true&&entries[0].group===rows[0].group&&!!resolveDealerArtwork({...request,vehicle:x},[a]);
 });
 return matches.length===1?matches[0]:null;
}
