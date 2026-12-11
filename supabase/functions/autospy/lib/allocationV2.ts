// GENERATED — do not edit.
// Mirror of src/lib/autospy/allocationV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
// Deterministic cost allocation for an explicitly authorized shared request.
// Integer micro-USD; total allocated equals the reservation exactly.
// Pure planning only: atomic admission of ALL allocations is still required.
export type Sponsor = {tenantId:string;rooftopId:string};
export function allocateSharedCost(costMicrousd:number,sponsors:readonly Sponsor[]){
 if(!Number.isSafeInteger(costMicrousd)||costMicrousd<=0||!sponsors.length)throw new Error("invalid_cost_or_sponsors");
 const sorted=sponsors.map(s=>({...s})).sort((a,b)=>{const x=JSON.stringify([a.tenantId,a.rooftopId]),y=JSON.stringify([b.tenantId,b.rooftopId]);return x<y?-1:x>y?1:0;});
 const keys=sorted.map(s=>JSON.stringify([s.tenantId,s.rooftopId]));
 if(sorted.some(s=>!s.tenantId.trim()||!s.rooftopId.trim())||new Set(keys).size!==keys.length)throw new Error("invalid_sponsor_scope");
 if(costMicrousd<sorted.length)throw new Error("cost_below_allocation_precision");
 const base=Math.floor(costMicrousd/sorted.length),remainder=costMicrousd%sorted.length;
 return sorted.map((s,i)=>({...s,reservedMicrousd:base+(i<remainder?1:0)}));
}
