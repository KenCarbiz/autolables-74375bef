// GENERATED — do not edit.
// Mirror of src/lib/autospy/persistenceV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type {DealerRun} from "./collect.ts";
import {sanitizeSourceUrl} from "./provider.ts";

export type PersistenceLicense = {contractRef:string; sharedStorageAllowed:boolean; validUntil:string; retentionSeconds:number};
// Pure candidate write plan. Server must recheck license and scope inside a
// transactional database writer; this function never writes or publishes.
export function planObservationPersistence(dealerId:string,run:DealerRun,license:PersistenceLicense,now:Date){
 const t=now.getTime(),until=Date.parse(license.validUntil);
 if(!dealerId.trim()||!license.contractRef.trim()||license.sharedStorageAllowed!==true||!Number.isFinite(t)||!Number.isFinite(until)||until<=t||!Number.isSafeInteger(license.retentionSeconds)||license.retentionSeconds<=0)throw new Error("storage_not_authorized");
 if(!["fresh","baseline_pending","no_new_observation"].includes(run.status)||run.reason!==null)throw new Error("collection_not_persistable");
 const ids=new Set<string>(),listings=new Set<string>();
 const observations=run.rows.map(r=>{
   const o=r.observation, observed=Date.parse(o.observedAt??""), fetched=Date.parse(o.fetchedAt);
   if(o.provider!=="marketcheck"||o.competitorRooftopId!==dealerId||r.condition!=="new"||!o.id.trim()||!o.listingInstanceId.trim()||!/^[A-HJ-NPR-Z0-9]{17}$/.test(o.vin)||ids.has(o.id)||listings.has(o.listingInstanceId)||!Number.isFinite(observed)||!Number.isFinite(fetched)||observed>fetched||fetched>t)throw new Error("invalid_observation_scope_or_time");
   const expiry=Math.min(until,observed+license.retentionSeconds*1000);
   if(expiry<=t||!Number.isFinite(expiry))throw new Error("expired_observation");
   ids.add(o.id);listings.add(o.listingInstanceId);
   return {id:o.id,dealer_id:dealerId,provider:o.provider,listing_instance_id:o.listingInstanceId,vin:o.vin,observed_at:o.observedAt,fetched_at:o.fetchedAt,price:o.price,build:r.build,stock:r.stock,source_url:sanitizeSourceUrl(r.sourceUrl),expires_at:new Date(expiry).toISOString(),msrp_cents:r.msrpCents};
 });
 const byId=new Map(observations.map(o=>[o.id,o]));
 const eventIds=new Set<string>();
 const events=run.events.map(e=>{
   const next=byId.get(e.newObservationId);
   if(run.status!=="fresh"||!next||e.competitorRooftopId!==dealerId||e.competitorListingId!==next.listing_instance_id||e.vin!==next.vin||e.observedWindow.to!==next.observed_at||!Number.isFinite(Date.parse(e.observedWindow.from))||Date.parse(e.observedWindow.from)>=Date.parse(e.observedWindow.to)||eventIds.has(e.id)||!e.oldObservationId.trim()||e.oldObservationId===e.newObservationId)throw new Error("invalid_event_scope");
   eventIds.add(e.id);
   return {id:e.id,dealer_id:dealerId,listing_instance_id:e.competitorListingId,vin:e.vin,metric:e.metric,classification:e.classification,old_cents:e.oldCents,new_cents:e.newCents,window_from:e.observedWindow.from,window_to:e.observedWindow.to,basis_version:e.basisVersion,old_observation_id:e.oldObservationId,new_observation_id:e.newObservationId};
 });
 return {dealerId,contractRef:license.contractRef,observations,events,status:run.status};
}
