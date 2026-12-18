import {buildInventoryPositionReport,type InventoryPositionInput} from "./inventoryPositionReportV2.ts";
import type {AutospyScope,ObservationPrice} from "./contracts.ts";

// Offline independent dealership scenarios only. The server must supply admitted
// public advertised offers, a complete scoped inventory and authorized private
// policy/cost evidence belonging to THIS rooftop. No publication or price writes.
export type VehiclePricePolicy=AutospyScope&{
 listingInstanceId:string;vin:string;version:string;enabled:boolean;
 targetRank:number;rankBasis:"vin"|"dealer";ties:"allow"|"strict_cutoff";
 minimumAdvantageCents:number;incrementCents:number;
 minimumAdvertisedCents:number;maximumAdvertisedCents:number;
 maximumReductionCents:number;maximumIncreaseCents:number;
 verifiedCostCents:number|null;minimumGrossCents:number;
 protectedStock:boolean;openAssignment:boolean;
 recoveryEnabled:boolean;ownRecoveryEvidenceRef:string|null;
};
const cap=1_000_000_000;
const whole=(x:unknown,min=0,max=cap):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const text=(x:unknown):x is string=>typeof x==="string"&&x.trim().length>0;
function cash(p:ObservationPrice):p is ObservationPrice&{advertisedCents:number;comparableTotalCents:number;mandatoryChargesOutsideHeadlineCents:number}{
 return p.currency==="USD"&&p.scenario==="cash"&&p.basis==="verified"&&p.governmentFeesIncluded===false&&p.conditionalDiscountsEmbeddedCents===0&&
 whole(p.advertisedCents,1)&&whole(p.comparableTotalCents,1)&&whole(p.mandatoryChargesOutsideHeadlineCents)&&
 p.comparableTotalCents===p.advertisedCents+p.mandatoryChargesOutsideHeadlineCents;
}
function rank(total:number,ladder:number[]){
 const lower=ladder.filter(x=>x<total).length,ties=ladder.filter(x=>x===total).length;
 return {position:1+lower,worstTiedPosition:1+lower+ties,denominatorIncludesSubject:ladder.length+1,tiedCompetitorCount:ties};
}
function validPolicy(p:VehiclePricePolicy){
 return text(p.version)&&whole(p.targetRank,1,1000)&&["vin","dealer"].includes(p.rankBasis)&&["allow","strict_cutoff"].includes(p.ties)&&
 whole(p.minimumAdvantageCents,1,100000)&&whole(p.incrementCents,1,100000)&&whole(p.minimumAdvertisedCents,1)&&whole(p.maximumAdvertisedCents,1)&&
 p.maximumAdvertisedCents>=p.minimumAdvertisedCents&&whole(p.maximumReductionCents)&&whole(p.maximumIncreaseCents)&&whole(p.verifiedCostCents,1)&&
 whole(p.minimumGrossCents)&&typeof p.enabled==="boolean"&&typeof p.protectedStock==="boolean"&&typeof p.openAssignment==="boolean"&&typeof p.recoveryEnabled==="boolean";
}
export function planInventoryPriceScenarios(input:InventoryPositionInput,policies:readonly VehiclePricePolicy[]){
 const report=buildInventoryPositionReport(input);
 const policyMap=new Map<string,VehiclePricePolicy>();
 const ownMap=new Map(input.subjects.map(x=>[x.subject.listingInstanceId,x.subject]));
 for(const p of policies){
  const own=ownMap.get(p.listingInstanceId);
  if(!own||p.tenantId!==input.tenantId||p.rooftopId!==input.rooftopId||p.oem!==input.oem||p.vin!==own.vin||policyMap.has(p.listingInstanceId))throw Error("invalid_or_duplicate_price_policy_scope");
  policyMap.set(p.listingInstanceId,p);
 }
 const decisions=report.rows.map(row=>{
  const p=policyMap.get(row.listingInstanceId);
  const base={listingInstanceId:row.listingInstanceId,vin:row.vin,stockNumber:row.stockNumber,currentAdvertisedCents:row.ownAdvertisedCents,policyVersion:p?.version??null};
  const stop=(state:"review"|"hold"|"protected",reason:string)=>({...base,state,reason,scenario:null});
  if(!p)return stop("review","No authorized vehicle pricing policy");
  if(!p.enabled||p.protectedStock||p.openAssignment)return stop("protected","Pricing disabled, protected stock or open assignment");
  if(!validPolicy(p))return stop("review","Missing or invalid cost or policy limits");
  if(report.coverage.state!=="complete"||report.coverage.excludedStaleUnavailableOrUnadmitted>0||report.coverage.excludedDuplicateOrAmbiguousVins>0)return stop("review","Incomplete or ambiguous selected-dealer evidence");
  const own=ownMap.get(row.listingInstanceId)!.price;
  if(!row.subjectPriceCurrent||!cash(own)||row.reasons.length>0||row.headline.offers.length===0||row.verifiedFactory?.basis!=="verified_comparable_total"||row.verifiedFactory.state!=="ready"||row.verifiedFactory.eligibleCompetitorVinCount!==row.headline.offers.length)return stop("review","Current exact-build verified cash evidence is insufficient");
  const offers=row.headline.offers.map(o=>{
   const matches=input.competitors.filter(c=>c.evidence.evidenceId===o.evidenceId&&c.evidence.vin===o.vin&&c.evidence.rooftopId===o.rooftopId);
   return matches.length===1&&cash(matches[0].evidence.price)&&matches[0].evidence.price.advertisedCents===o.advertisedCents?{rooftopId:o.rooftopId,headline:o.advertisedCents,total:matches[0].evidence.price.comparableTotalCents}:null;
  });
  if(offers.some(o=>o===null))return stop("review","Verified cash terms are inconsistent");
  const qualified=offers.filter((o):o is NonNullable<typeof o>=>o!==null);
  const ladderFor=(basis:"headline"|"total")=>{
   const dealerMin=new Map<string,number>();
   for(const o of qualified)dealerMin.set(o.rooftopId,Math.min(dealerMin.get(o.rooftopId)??Infinity,o[basis]));
   return (p.rankBasis==="vin"?qualified.map(o=>o[basis]):[...dealerMin.values()]).sort((a,b)=>a-b);
  };
  // The owner's primary objective is the current advertised rank; cash-total
  // position is a separate projection and an extra safeguard on recovery.
  const ladder=ladderFor("headline"),cashLadder=ladderFor("total");
  const current=own.advertisedCents,fee=own.mandatoryChargesOutsideHeadlineCents;
  const floor=Math.max(p.minimumAdvertisedCents,p.verifiedCostCents!+p.minimumGrossCents);
  if(floor>p.maximumAdvertisedCents||current<floor||current>p.maximumAdvertisedCents)return stop("review","Current advertised price is outside gross or price limits");
  if(p.targetRank>ladder.length)return stop("review","Target rank is not supported by this comparable set");
  const before=rank(current,ladder),cashBefore=rank(current+fee,cashLadder);
  const meets=(r:ReturnType<typeof rank>)=>(p.ties==="allow"?r.position:r.worstTiedPosition)<=p.targetRank;
  const threshold=ladder[p.targetRank-1]-(p.ties==="allow"?0:p.minimumAdvantageCents);
  let proposed=current,reason="Current position meets the independent rooftop objective";
  if(!meets(before)||current>threshold){
   const change=Math.ceil((current-threshold)/p.incrementCents)*p.incrementCents;
   if(change<=0)return stop("review","Target calculation inconsistent");
   proposed=current-change;
   if(proposed<floor||current-proposed>p.maximumReductionCents)return stop("protected","Target cannot be met within approved floor or reduction limit");
   reason="Smallest permitted increment meeting the target and price advantage";
  }else if(p.recoveryEnabled&&text(p.ownRecoveryEvidenceRef)&&p.maximumIncreaseCents>0&&before.tiedCompetitorCount===0&&cashBefore.tiedCompetitorCount===0){
   const next=ladder.find(n=>n>current),nextCash=cashLadder.find(n=>n>current+fee);
   if(next!==undefined&&nextCash!==undefined){
    const limit=Math.min(threshold,p.maximumAdvertisedCents,current+p.maximumIncreaseCents,next-p.minimumAdvantageCents,nextCash-p.minimumAdvantageCents-fee);
    proposed=current+Math.max(0,Math.floor((limit-current)/p.incrementCents))*p.incrementCents;
    if(proposed>current)reason="Potential revenue recovery without worsening the current competitive rank";
   }
  }
  const after=rank(proposed,ladder),cashAfter=rank(proposed+fee,cashLadder);
  if(!whole(proposed,1)||proposed<floor||proposed>p.maximumAdvertisedCents||!meets(after)||
   (proposed>current&&(after.position!==before.position||after.tiedCompetitorCount>0||cashAfter.position!==cashBefore.position||cashAfter.tiedCompetitorCount>0)))return stop("review","Projected rank or guardrail validation failed");
  if(proposed===current)return stop("hold",reason);
  return {...base,state:proposed<current?"lower" as const:"raise" as const,reason,scenario:{
   basis:"advertised_headline" as const,rankBasis:p.rankBasis,rankBefore:before,rankAfter:after,
   verifiedCashRankBefore:cashBefore,verifiedCashRankAfter:cashAfter,
   proposedAdvertisedCents:proposed,projectedComparableTotalCents:proposed+fee,assumedUnchangedOutsideFeesCents:fee,
   adjustmentCents:proposed-current,minimumAdvertisedCents:floor,modeledVehicleGrossCents:proposed-p.verifiedCostCents!,
   evidenceIds:row.headline.offers.map(o=>o.evidenceId),approvalRequired:true as const
  }};
 });
 const count=(s:string)=>decisions.filter(d=>d.state===s).length;
 return {schema:"autospy-independent-price-scenarios/1" as const,scope:report.scope,asOf:report.asOf,coverage:report.coverage,
  inventory:report.totals.inventory,totals:{lower:count("lower"),hold:count("hold"),raise:count("raise"),protected:count("protected"),review:count("review")},decisions};
}
