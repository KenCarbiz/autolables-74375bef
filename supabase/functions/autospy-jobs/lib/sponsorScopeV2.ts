// GENERATED — do not edit.
// Mirror of src/lib/autospy/sponsorScopeV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
// Candidate server-side planning contract. The caller must load current,
// authorized watchlists from authoritative storage, not request-body input.
export type SponsorWatch = {tenantId:string; rooftopId:string; providerDealerIds:readonly string[]; authorized:boolean};
export type SponsorScope = {tenantId:string; rooftopId:string};
export function resolveRequestSponsors(providerIds:readonly string[], watches:readonly SponsorWatch[]): SponsorScope[] {
  if (!providerIds.length || new Set(providerIds).size!==providerIds.length || providerIds.some(id=>!id.trim())) throw new Error("invalid_provider_scope");
  const requested=new Set(providerIds), covered=new Set<string>(), sponsors=new Map<string,SponsorScope>();
  for(const w of watches){
    if(w.authorized!==true) continue;
    if(!w.tenantId.trim()||!w.rooftopId.trim()) throw new Error("invalid_watch_scope");
    const overlap=w.providerDealerIds.filter(id=>requested.has(id));
    if(!overlap.length) continue;
    for(const id of overlap) covered.add(id);
    const scope={tenantId:w.tenantId,rooftopId:w.rooftopId};
    sponsors.set(JSON.stringify([scope.tenantId,scope.rooftopId]),scope);
  }
  if(covered.size!==requested.size) throw new Error("unfunded_provider_scope");
  return [...sponsors.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([,s])=>s);
}
