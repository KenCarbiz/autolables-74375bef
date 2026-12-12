// GENERATED — do not edit.
// Mirror of src/lib/autospy/collectV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import { collectBatchedInventory, type SelectedDealer } from "./batchInventoryV2.ts";
import type { AutospyTransport } from "./provider.ts";
import type { DealerRun, WatchMember } from "./collect.ts";
import type { Observation } from "./diff.ts";
import { detectChange } from "./diff.ts";
import { planBatch } from "./intelligenceV2.ts";

export type V2CollectDeps = {
  transport: AutospyTransport;
  // Must atomically reserve the certified rate before each page, not each dealer.
  reservePage: (providerIds: readonly string[]) => Promise<boolean>;
  previous: (dealerId: string) => Promise<Map<string, Observation>>;
  now: Date;
  maxIds: number;
  pageSize: number;
  maxPagesPerBatch: number;
  releaseEnabled: boolean;
  licenseVerified: boolean;
  providerCertified: boolean;
};
const empty = (status: DealerRun["status"], reason: string | null): DealerRun =>
  ({status,reason,rows:[],events:[],baselines:0,unchanged:0});

// Candidate orchestration only: no persistence and no production call site.
// Shared requests require a separately approved sponsor/allocation policy.
export async function collectWatchlistV2(members: readonly WatchMember[], deps: V2CollectDeps): Promise<Record<string,DealerRun>> {
  const out: Record<string,DealerRun> = Object.create(null);
  if (new Set(members.map(m=>m.rooftopId)).size !== members.length ||
      members.some(m=>!m.rooftopId.trim())) throw new Error("invalid_members");
  const active = members.filter(m=>m.state!=="paused");
  for(const m of members) out[m.rooftopId]=empty(m.state==="paused"?"paused":"failed",m.state==="paused"?null:"not_collected");
  if (!deps.releaseEnabled || !deps.licenseVerified || !deps.providerCertified) {
    for(const m of active) out[m.rooftopId]=empty("failed","v2_not_authorized");
    return out;
  }
  const ids=active.map(m=>m.providerDealerId);
  if (new Set(ids).size !== ids.length) throw new Error("duplicate_provider_dealer");
  const batches=planBatch(ids,deps.maxIds);
  const byId=new Map(active.map(m=>[m.providerDealerId,m]));
  for(const ids of batches){
    const selected: SelectedDealer[]=ids.map(id=>({rooftopId:byId.get(id)!.rooftopId,providerDealerId:id}));
    let denied=false;
    const transport: AutospyTransport={get:async(path,params)=>{
      if(await deps.reservePage(ids)!==true){denied=true;return {status:403,body:null};}
      return deps.transport.get(path,params);
    }};
    const batch=await collectBatchedInventory(transport,selected,{maxIds:deps.maxIds,pageSize:deps.pageSize,maxPagesPerBatch:deps.maxPagesPerBatch},deps.now);
    if(!batch.complete){
      for(const id of ids) out[byId.get(id)!.rooftopId]=empty("failed",denied?"budget_refused":batch.issues.join(","));
      if (denied || batch.issues.includes("rate_limited")) break; // stop further paid requests
      continue; // no partial rows, events or baseline advancement
    }
    for(const id of ids){
      const m=byId.get(id)!;
      try {
        const run=empty("fresh",null);
        run.rows=batch.rows.filter(r=>r.observation.competitorRooftopId===m.rooftopId);
        // A combined total alone cannot prove that an individual dealer returned an empty lot.
        if (run.rows.length===0) {out[m.rooftopId]=empty("failed","dealer_coverage_unverified");continue;}
        const previous=await deps.previous(m.rooftopId);
        let advanced=0;
        for(const r of run.rows){
          const result=detectChange(previous.get(r.observation.listingInstanceId)??null,r.observation);
          if(result.kind==="baseline") run.baselines++;
          else if(result.kind==="change"){run.events.push(result.event);advanced++;}
          else if(result.kind==="unchanged"){run.unchanged++;advanced++;}
        }
        if(previous.size===0 || m.state==="pending"){run.status="baseline_pending";run.events=[];}
        else if(advanced===0 && run.baselines===0) run.status="no_new_observation";
        out[m.rooftopId]=run;
      } catch {out[m.rooftopId]=empty("failed","previous_observation_unavailable");}
    }
  }
  return out;
}
