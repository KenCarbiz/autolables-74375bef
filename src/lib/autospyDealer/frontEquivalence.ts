import {resolveDealerArtwork,type ArtworkRequest,type ArtworkAsset,type ArtworkIdentity} from "./artwork";
export type FrontEquivalence = {identity:ArtworkIdentity;profileVersion:string;group:string;approved:boolean};
const key=(v:ArtworkIdentity)=>JSON.stringify([v.oem,v.year,v.model,v.trim,v.color,v.angle].map(x=>typeof x==="string"?x.trim().toLowerCase():x));
export function resolveFrontArtwork(request:ArtworkRequest,assets:readonly ArtworkAsset[],mapping:readonly FrontEquivalence[],profileVersion:string):ArtworkAsset|null {
 const exact=resolveDealerArtwork(request,assets);
 if(exact)return exact;
 const v=request.vehicle;
 if(request.kind!=="vehicle"||!v||v.angle!=="head-on"||!profileVersion.trim())return null;
 const rows=mapping.filter(m=>m.profileVersion===profileVersion&&key(m.identity)===key(v));
 if(rows.length!==1||!rows[0].approved||!rows[0].group.trim())return null;
 const matches=assets.filter(a=>{
 const x=a.vehicle;
 if(!x||x.angle!==v.angle||x.year!==v.year||x.oem!==v.oem||x.model!==v.model||x.color!==v.color)return false;
 const entries=mapping.filter(m=>m.profileVersion===profileVersion&&key(m.identity)===key(x));
 return entries.length===1&&entries[0].approved&&entries[0].group===rows[0].group&&!!resolveDealerArtwork({...request,vehicle:x},[a]);
 });
 // Ambiguous equivalent assets require catalog reconciliation, not arbitrary selection.
 return matches.length===1?matches[0]:null;
}
