export type ArtworkIdentity = {oem:string;year:number;model:string;trim:string;color:string;angle:string};
export type ArtworkRequest = {oem:string;rooftop:string;kind:"logo"|"building"|"hero"|"vehicle";vehicle?:ArtworkIdentity};
export type ArtworkAsset = ArtworkRequest & {id:string;version:number;approved:boolean;rightsCleared:boolean;scope:"shared"|"rooftop";url:string};
const norm=(s:string)=>s.trim().toLowerCase();
const same=(a:ArtworkIdentity,b:ArtworkIdentity)=>a.year===b.year&&(["oem","model","trim","color","angle"] as const).every(k=>!!norm(a[k])&&norm(a[k])===norm(b[k]));
export function resolveDealerArtwork(request:ArtworkRequest,assets:readonly ArtworkAsset[]):ArtworkAsset|null {
 if(!request.rooftop.trim()||!request.oem.trim())return null;
 if((request.kind==="vehicle"||request.kind==="hero")&&!request.vehicle)return null;
 if(request.vehicle&&norm(request.vehicle.oem)!==norm(request.oem))return null;
 const candidates=assets.filter(a=>a.approved&&a.rightsCleared&&Number.isSafeInteger(a.version)&&a.version>0&&/^\/autospy\/dealer\/artwork\/[a-zA-Z0-9_/-]+\.(png|webp|jpg|jpeg|svg)$/.test(a.url)&&a.kind===request.kind&&norm(a.oem)===norm(request.oem)&&(a.scope==="shared"||(a.scope==="rooftop"&&a.rooftop===request.rooftop))&&(!request.vehicle?!a.vehicle:!!a.vehicle&&same(request.vehicle,a.vehicle)));
 candidates.sort((a,b)=>Number(b.scope==="rooftop")-Number(a.scope==="rooftop")||b.version-a.version);
 if(candidates.length>1&&candidates[0].scope===candidates[1].scope&&candidates[0].version===candidates[1].version)return null;
 return candidates[0]??null;
}
