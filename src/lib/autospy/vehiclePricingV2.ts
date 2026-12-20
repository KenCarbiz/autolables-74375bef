import { computeFactoryPosition, type FactoryInput } from "./factoryPositionV2.ts";
import { dedupeCompetitorVins } from "./position.ts";
import { matchBuild } from "./match.ts";

const validMoney=(n:number|null):n is number=>n!==null&&Number.isSafeInteger(n)&&n>0;
const validVin=(v:string)=>/^[A-HJ-NPR-Z0-9]{17}$/.test(v);
export function buildVehiclePricing(input:FactoryInput){
 const p=input.position,s=p.subject,now=Date.parse(p.calculatedAt);
 if(!validVin(s.vin)||!s.tenantId.trim()||!s.rooftopId.trim()||!s.listingInstanceId.trim()||!s.oem.trim()||s.build.make?.toUpperCase()!==s.oem.toUpperCase())throw Error("invalid_subject_scope");
 if(!Number.isFinite(now)||!Number.isSafeInteger(input.maxObservationAgeMs)||input.maxObservationAgeMs<=0)throw Error("invalid_freshness");
 const selected=new Set(p.selectedDealerIds.filter(id=>id&&id!==s.rooftopId));
 if(selected.size>10)throw Error("competitor_limit_exceeded");
 const fresh=new Set(p.freshDealerIds.filter(id=>selected.has(id)));
 const scoped=p.competitors.filter(c=>selected.has(c.rooftopId)&&c.vin.toUpperCase()!==s.vin);
 const {kept,conflicted}=dedupeCompetitorVins(scoped);
 const current=kept.filter(c=>{
  const t=Date.parse(c.observedAt??"");
  return fresh.has(c.rooftopId)&&Number.isFinite(t)&&t<=now&&now-t<=input.maxObservationAgeMs&&c.build.make?.toUpperCase()===s.oem.toUpperCase();
 });
 const factory=computeFactoryPosition({...input,position:{...p,competitors:current,selectedDealerIds:[...selected],freshDealerIds:[...fresh]}});
 const own=s.price.currency==="USD"&&s.price.scenario==="cash"&&s.price.basis!=="invalid"&&validMoney(s.price.advertisedCents)?s.price.advertisedCents:null;
 const advertised=current.flatMap(c=>{
  const match=matchBuild(s.build,c.build);
  if(!match.comparable||!["exact_build","same_required_specs"].includes(match.tier)||c.price.currency!=="USD"||c.price.scenario!=="cash"||c.price.basis==="invalid"||!validMoney(c.price.advertisedCents))return [];
  return [{vin:c.vin,rooftopId:c.rooftopId,evidenceId:c.evidenceId,observedAt:c.observedAt,advertisedCents:c.price.advertisedCents,gapCents:own===null?null:own-c.price.advertisedCents,offerTermsVerified:c.price.basis==="verified"&&c.price.conditionalDiscountsEmbeddedCents===0}];
 }).sort((a,b)=>a.advertisedCents-b.advertisedCents||a.evidenceId.localeCompare(b.evidenceId));
 const lowest=advertised[0]??null;
 return {subject:{tenantId:s.tenantId,rooftopId:s.rooftopId,oem:s.oem,vin:s.vin,listingInstanceId:s.listingInstanceId},calculatedAt:p.calculatedAt,coverage:{selectedDealers:selected.size,freshDealers:fresh.size,conflictedVins:conflicted.length,excludedStaleOrWrongOem:kept.length-current.length},advertised:{basis:"headline_not_verified_total" as const,ownAdvertisedCents:own,lowestCompetitor:lowest,rows:advertised,rank:null},verifiedFactory:factory.exactPosition,adjustedContext:factory.adjustedContext,exclusions:factory.exclusions};
}
