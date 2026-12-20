// GENERATED — do not edit.
// Mirror of src/lib/autospy/runtimeCollectionV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import {resolveRequestSponsors,type SponsorWatch,type SponsorScope} from "./sponsorScopeV2.ts";
import {collectWatchlistV2,type V2CollectDeps} from "./collectV2.ts";
import type {WatchMember} from "./collect.ts";

export interface SharedReservation {
 requestId:string;
 operation:"inventory_page";
 totalMicrousd:number;
 sponsors:readonly SponsorScope[];
}
export type RuntimeCollectionDeps=Omit<V2CollectDeps,"reservePage"> & {
 // Must query current entitlements and selected competitors on the server.
 loadAuthorizedWatches:()=>Promise<readonly SponsorWatch[]>;
 reserveShared:(reservation:SharedReservation)=>Promise<boolean>;
 newRequestId:()=>string;
 inventoryPageMicrousd:number;
};
export async function executeCollectionV2(members:readonly WatchMember[],deps:RuntimeCollectionDeps){
 if(!Number.isSafeInteger(deps.inventoryPageMicrousd)||deps.inventoryPageMicrousd<=0)throw new Error("invalid_certified_rate");
 const requestIds=new Set<string>();
 return collectWatchlistV2(members,{...deps,reservePage:async(providerIds)=>{
  try{
   const watches=await deps.loadAuthorizedWatches();
   const sponsors=resolveRequestSponsors(providerIds,watches);
   const requestId=deps.newRequestId();
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)||requestIds.has(requestId.toLowerCase()))return false;
   requestIds.add(requestId.toLowerCase());
   return await deps.reserveShared({requestId,operation:"inventory_page",totalMicrousd:deps.inventoryPageMicrousd,sponsors})===true;
  }catch{return false;}
 }});
}
