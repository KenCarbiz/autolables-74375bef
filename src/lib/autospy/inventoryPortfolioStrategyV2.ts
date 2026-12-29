import type {AutospyScope} from "./contracts.ts";
import {buildInventoryPositionReport,type InventoryPositionInput} from "./inventoryPositionReportV2.ts";
import {planInventoryPriceScenarios,type VehiclePricePolicy} from "./strategicPriceOptimizerV2.ts";
import {evaluateLeadershipPolicies,goalKey,type LeadershipPolicy,type LeadershipVehicle} from "../autospyDealer/marketLeadership";
import {validAge} from "../autospyDealer/inventoryAge";

// Offline proposal batch for ONE independent rooftop/OEM. The trusted
// server must supply the entire active inventory and admitted private
// policy, age and cost evidence. No competitor private information, pricing
// publication, automatic implementation or shared cross-dealer strategy.
export type PortfolioPolicy=AutospyScope&{
 version:string;enabled:boolean;rankBasis:"vin"|"dealer";
 goals:readonly LeadershipPolicy[];
 maximumAggregateReductionCents:number;maximumAggregateIncreaseCents:number;
 maximumChangedVehicles:number;
};
export type PortfolioInventoryAge=AutospyScope&{
 listingInstanceId:string;vin:string;daysInInventory:number;admissionEvidenceRef:string;
};
type GoalReport=ReturnType<typeof evaluateLeadershipPolicies>;
type Decision=ReturnType<typeof planInventoryPriceScenarios>["decisions"][number];
type Rank={position:number;total:number;tiedCount:number};
const integer=(v:unknown,min=0,max=1_000_000_000):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const text=(v:unknown):v is string=>typeof v==="string"&&v.trim().length>0;
const sameScope=(a:AutospyScope,b:AutospyScope)=>a.tenantId===b.tenantId&&a.rooftopId===b.rooftopId&&a.oem===b.oem;
function withRank(v:LeadershipVehicle,r:Rank):LeadershipVehicle{
 return {...v,rank:r,evidence:r.position===1?(r.tiedCount===1?"win":"tie"):"other"};
}
function goalMap(r:GoalReport){return new Map(r.goals.map(x=>[goalKey(x.target),x.summary]));}
// Do not spend a different objective's confirmed wins to improve another.
// This also preserves the original denominator and classification coverage.
function preserves(before:GoalReport,after:GoalReport){
 const next=goalMap(after),coverage=new Map(after.coverage.map(x=>[goalKey(x.rule),x]));
 return before.goals.length===after.goals.length&&before.coverage.length===after.coverage.length&&
 before.goals.every(g=>{
  const n=next.get(goalKey(g.target)),s=g.summary;
  return !!n&&n.total===s.total&&n.required===s.required&&n.wins>=s.wins&&n.unknown<=s.unknown&&n.unclassified<=s.unclassified;
 })&&before.coverage.every(c=>{
  const n=coverage.get(goalKey(c.rule));
  return !!n&&n.groups===c.groups&&n.met>=c.met&&n.unclassified<=c.unclassified;
 });
}
function deficitImprovement(before:GoalReport,after:GoalReport){
 const next=goalMap(after);
 // A priority heuristic only. Do not represent overlapping goal gaps as
 // distinct vehicles or dollars in any financial or inventory summary.
 return before.goals.reduce((sum,g)=>sum+Math.max(0,(g.summary.gap??0)-(next.get(goalKey(g.target))?.gap??0)),0);
}

export function planInventoryPortfolio(input:InventoryPositionInput,vehiclePolicies:readonly VehiclePricePolicy[],ages:readonly PortfolioInventoryAge[],policy:PortfolioPolicy){
 if(!sameScope(input,policy)||!text(policy.version)||typeof policy.enabled!=="boolean"||
 !["vin","dealer"].includes(policy.rankBasis)||!integer(policy.maximumAggregateReductionCents)||
 !integer(policy.maximumAggregateIncreaseCents)||!integer(policy.maximumChangedVehicles,0,100000))throw Error("invalid_portfolio_policy");
 if(vehiclePolicies.some(p=>p.rankBasis!==policy.rankBasis))throw Error("mixed_portfolio_rank_basis");
 const position=buildInventoryPositionReport(input);
 const optimizer=planInventoryPriceScenarios(input,vehiclePolicies);
 const subjects=new Map(input.subjects.map(s=>[s.subject.listingInstanceId,s]));
 const ageMap=new Map<string,number>();
 for(const a of ages){
  const own=subjects.get(a.listingInstanceId);
  if(!sameScope(a,input)||!own||own.subject.vin!==a.vin||!validAge(a.daysInInventory)||!text(a.admissionEvidenceRef)||ageMap.has(a.listingInstanceId))throw Error("invalid_or_duplicate_inventory_age_scope");
  ageMap.set(a.listingInstanceId,a.daysInInventory);
 }
 const completeEvidence=position.coverage.state==="complete"&&position.coverage.excludedDuplicateOrAmbiguousVins===0&&position.coverage.excludedStaleUnavailableOrUnadmitted===0;
 const inventory:LeadershipVehicle[]=position.rows.map(row=>{
  const subject=subjects.get(row.listingInstanceId)!;
  const f=subject.factory;
  const packageKnown=!!f&&f.vin===row.vin&&f.verified&&f.optionsComplete&&Array.isArray(f.optionCodes)&&f.optionCodes.every(text);
  const base:LeadershipVehicle={id:row.listingInstanceId,model:row.model??"",trim:row.trim??"",
   packages:packageKnown?[...new Set(f!.optionCodes!)].sort():undefined,
   daysInInventory:ageMap.get(row.listingInstanceId),evidence:"unknown"};
  const r=policy.rankBasis==="vin"?row.headline.vinRank:row.headline.dealerRank;
  // Only admitted exact-build, current, complete, verified-offer ranks
  // qualify toward strategic targets. Every unknown VIN remains in inventory.
  if(!completeEvidence||!r||row.reasons.length!==0||!row.subjectPriceCurrent||row.verifiedFactory?.state!=="ready"||
   row.verifiedFactory.basis!=="verified_comparable_total"||row.verifiedFactory.eligibleCompetitorVinCount!==row.headline.comparableVinCount)return base;
  const total="denominatorIncludesSubject" in r?r.denominatorIncludesSubject:r.denominatorIncludesSubjectDealer;
  return withRank(base,{position:r.position,total,tiedCount:r.tiedCount+1});
 });
 const before=evaluateLeadershipPolicies(inventory,policy.goals);
 const active=policy.goals.some(g=>g.percent!==null||g.minimum!==null);
 const classificationIncomplete=before.goals.some(g=>g.summary.unclassified>0)||before.coverage.some(c=>c.unclassified>0);
 const gate=!policy.enabled?"portfolio_disabled":!active?"no_authorized_objectives":!completeEvidence?"incomplete_market_evidence":classificationIncomplete?"objective_classification_incomplete":null;
 const selected=new Set<string>(),held=new Map<string,string>();
 const scenarios=optimizer.decisions.filter(d=>d.scenario!==null);
 let current=[...inventory],projected=before;
 let reductions=0,increases=0;
 function candidateProjection(d:Decision,rows:readonly LeadershipVehicle[]){
  const s=d.scenario;
  if(!s)return null;
  const v=rows.find(x=>x.id===d.listingInstanceId);
  if(!v||v.evidence==="unknown"||!v.rank||s.rankBasis!==policy.rankBasis||
   v.rank.position!==s.rankBefore.position||v.rank.total!==s.rankBefore.denominatorIncludesSubject||
   v.rank.tiedCount!==s.rankBefore.tiedCompetitorCount+1||!integer(s.proposedAdvertisedCents,1)||
   s.proposedAdvertisedCents-d.currentAdvertisedCents! !== s.adjustmentCents||s.adjustmentCents===0)return null;
  const next=rows.map(x=>x.id===v.id?withRank(x,{position:s.rankAfter.position,total:s.rankAfter.denominatorIncludesSubject,tiedCount:s.rankAfter.tiedCompetitorCount+1}):x);
  return {inventory:next,goals:evaluateLeadershipPolicies(next,policy.goals)};
 }
 const pending=[...scenarios];
 if(gate){for(const d of pending)held.set(d.listingInstanceId,gate);}
 else{
  // Greedy, deterministic planning: first close known objective gaps;
  // then prefer older reductions and greater rank-preserving recovery.
  // This is not an assertion of a globally optimal or realized profit.
  while(pending.length){
   const candidates=pending.map(d=>{
    const p=candidateProjection(d,current);
    const improvement=p?deficitImprovement(projected,p.goals):0;
    return {d,p,improvement,age:ageMap.get(d.listingInstanceId)??-1};
   }).sort((a,b)=>{
    const ad=a.d.scenario!.adjustmentCents,bd=b.d.scenario!.adjustmentCents;
    return b.improvement-a.improvement||(ad<0?0:1)-(bd<0?0:1)||
     (ad<0&&bd<0?b.age-a.age||Math.abs(ad)-Math.abs(bd):bd-ad)||
     a.d.listingInstanceId.localeCompare(b.d.listingInstanceId);
   });
   const {d,p}=candidates[0];
   pending.splice(pending.findIndex(x=>x.listingInstanceId===d.listingInstanceId),1);
   const delta=d.scenario!.adjustmentCents;
   if(!p||!preserves(projected,p.goals)){held.set(d.listingInstanceId,"objective_or_rank_protection");continue;}
   if(selected.size>=policy.maximumChangedVehicles){held.set(d.listingInstanceId,"vehicle_change_limit");continue;}
   // Gross movement budgets are separate: proposed increases never fund
   // excessive reductions, and reductions never fund an increase budget.
   if(delta<0&&reductions-delta>policy.maximumAggregateReductionCents){held.set(d.listingInstanceId,"aggregate_reduction_limit");continue;}
   if(delta>0&&increases+delta>policy.maximumAggregateIncreaseCents){held.set(d.listingInstanceId,"aggregate_increase_limit");continue;}
   if(delta<0)reductions-=delta;else increases+=delta;
   selected.add(d.listingInstanceId);current=p.inventory;projected=p.goals;
  }
 }
 const decisions=optimizer.decisions.map(d=>({
  ...d,portfolioDisposition:selected.has(d.listingInstanceId)?"included_in_review_batch" as const:
   d.scenario?"withheld" as const:"no_price_change_scenario" as const,
  portfolioReason:held.get(d.listingInstanceId)??null
 }));
 return {schema:"autospy-inventory-portfolio-candidate/1" as const,scope:position.scope,asOf:position.asOf,policyVersion:policy.version,
  rankBasis:policy.rankBasis,marketCoverage:position.coverage,inventory:position.totals.inventory,
  assessedForObjectives:inventory.filter(v=>v.evidence!=="unknown").length,
  unknownForObjectives:inventory.filter(v=>v.evidence==="unknown").length,
  gate,before,projected,decisions,
  summary:{selectedVehicles:selected.size,withheldVehicles:held.size,
   lower:selected.size?decisions.filter(d=>selected.has(d.listingInstanceId)&&d.state==="lower").length:0,
   raise:selected.size?decisions.filter(d=>selected.has(d.listingInstanceId)&&d.state==="raise").length:0,
   modeledAdvertisedReductionCents:reductions,modeledAdvertisedIncreaseCents:increases,
   netModeledAdvertisedChangeCents:increases-reductions,approvalRequired:true as const}};
}
