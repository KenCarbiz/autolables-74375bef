import {validAge} from "./inventoryAge";
import {evaluateLeadershipPolicies,goalKey,type LeadershipVehicle,type LeadershipPolicy} from "./marketLeadership";
import {sampleRank} from "./sampleRankMoves";
// Offline planning only: no price writes, no provider calls, no inferred
// demand from a missing competitor or from an incomplete sold-only cohort.
// Callers must admit scoped, fresh, authorized evidence before any live use.
export type RecoveryPolicy={
 enabled:boolean;maximumIncreaseCents:number;ceilingCents:number;incrementCents:number;minimumAdvantageCents:number;
 maximumFastMedianDays:number;maximumStockAgeDays:number;minimumHistorySales:number;
 maximumScarceUnits:number;minimumSupplySnapshots:number;
};
export type RecoveryHistory={count:number;medianDays:number;p75Days:number;exactEquipment:boolean;complete:boolean};
export type RecoverySupply={currentComparableUnits:number;baselineMedianUnits:number;baselineSnapshots:number;sameScope:boolean;complete:boolean};
export type RecoveryInput={
 source:"fixture";stockId:string;currentCents:number;daysInInventory:number|undefined;
 competitorCents:readonly number[];completePriceEvidence:boolean;
 history?:RecoveryHistory;supply?:RecoverySupply;
 inventory:readonly LeadershipVehicle[];goals:readonly LeadershipPolicy[];
 policy:RecoveryPolicy;protectedStock:boolean;openAssignment:boolean;
};
const money=(n:unknown):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>0&&n<=1_000_000_000;
const count=(n:unknown,min=0,max=100000):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=min&&n<=max;
const finite=(n:unknown,min=0,max=36500):n is number=>typeof n==="number"&&Number.isFinite(n)&&n>=min&&n<=max;
const hold=(reason:string)=>({state:"hold" as const,reason});
const review=(reason:string)=>({state:"review" as const,reason});
function validPolicy(p:RecoveryPolicy){
 return money(p.ceilingCents)&&count(p.maximumIncreaseCents,0,10_000_000)&&count(p.incrementCents,100,100_000)&&count(p.minimumAdvantageCents,1,100_000)&&validAge(p.maximumFastMedianDays)&&validAge(p.maximumStockAgeDays)&&count(p.minimumHistorySales,5,100)&&count(p.maximumScarceUnits,1,10)&&count(p.minimumSupplySnapshots,4,365);
}
function rankVehicle(v:LeadershipVehicle,price:number,ladder:readonly number[]):LeadershipVehicle{
 const r=sampleRank(price,ladder);if(!r)throw Error("invalid_rank");
 const tiedCount=1+ladder.filter(x=>x===price).length;
 return {...v,evidence:r.rank===1?(tiedCount>1?"tie":"win"):"other",rank:{position:r.rank,total:r.total,tiedCount}};
}
export function planSampleGrossRecovery(input:RecoveryInput){
 const {policy:p,history:h,supply:s,inventory,goals}=input;
 if(!p.enabled)return hold("Gross recovery disabled");
 if(input.source!=="fixture"||!validPolicy(p)||!money(input.currentCents)||!validAge(input.daysInInventory)||!input.completePriceEvidence)return review("Incomplete price, age or policy evidence");
 if(input.protectedStock)return hold("Protected stock");
 if(input.openAssignment)return hold("Pricing review already open");
 const rank=sampleRank(input.currentCents,input.competitorCents);
 if(!rank)return review("Incomplete comparable price ladder");
 const subject=inventory.filter(v=>v.id===input.stockId);
 if(subject.length!==1||subject[0].daysInInventory!==input.daysInInventory)return review("Inventory identity or age mismatch");
 const actual=rankVehicle(subject[0],input.currentCents,input.competitorCents);
 if(subject[0].evidence!==actual.evidence||!subject[0].rank||subject[0].rank.position!==actual.rank!.position||subject[0].rank.total!==actual.rank!.total||subject[0].rank.tiedCount!==actual.rank!.tiedCount)return review("Current ranking evidence mismatch");
 if(input.daysInInventory>p.maximumStockAgeDays)return hold("Outside gross-recovery age policy");
 const historyUsable=Boolean(h&&h.complete&&h.exactEquipment&&count(h.count,p.minimumHistorySales)&&finite(h.medianDays)&&finite(h.p75Days)&&h.p75Days>=h.medianDays);
 if(historyUsable&&input.daysInInventory>h!.p75Days)return hold("Past historical upper-quartile sale duration");
 const fast=historyUsable&&h!.medianDays<=p.maximumFastMedianDays&&input.daysInInventory<=h!.medianDays;
 // Scarcity is a measured decline versus the same admitted comparison scope,
 // never a synonym for missing search results. Zero comparables are not
 // sufficient price evidence. Current count must match the complete ladder.
 const scarce=Boolean(s&&s.complete&&s.sameScope&&count(s.currentComparableUnits,1,p.maximumScarceUnits)&&s.currentComparableUnits===input.competitorCents.length&&finite(s.baselineMedianUnits,1,100000)&&s.baselineMedianUnits>=2*s.currentComparableUnits&&count(s.baselineSnapshots,p.minimumSupplySnapshots,365));
 if(!fast&&!scarce)return review("No supported fast-turn or scarcity signal");
 // The first release is deliberately conservative: preserve current rank and
 // do not create a new tie. A separately authorized rank-tradeoff policy may
 // be added only after goal-level and evidence certification.
 const next=input.competitorCents.filter(n=>n>input.currentCents).sort((a,b)=>a-b)[0];
 if(next===undefined||rank.tied)return hold("No untied higher price rung to support recovery");
 const limit=Math.min(p.ceilingCents,input.currentCents+p.maximumIncreaseCents,next-p.minimumAdvantageCents);
 const increase=Math.floor((limit-input.currentCents)/p.incrementCents)*p.incrementCents;
 if(increase<=0)return hold("No increase inside price ceiling and increment");
 const proposedCents=input.currentCents+increase;
 if(!money(proposedCents))return review("Invalid recovery price");
 const afterRank=sampleRank(proposedCents,input.competitorCents);
 if(!afterRank||afterRank.rank!==rank.rank||afterRank.tied)return hold("Competitive position would deteriorate");
 // Check every active objective, including overlapping and age-based rules.
 // Preserve confirmed qualifying units, met status and the goal set itself.
 // Unknown evidence never turns into a claimed extra win.
 let before:ReturnType<typeof evaluateLeadershipPolicies>,after:typeof before;
 try{
  before=evaluateLeadershipPolicies(inventory,goals);
  after=evaluateLeadershipPolicies(inventory.map(v=>v.id===input.stockId?rankVehicle(v,proposedCents,input.competitorCents):v),goals);
 }catch{return review("Invalid leadership policy or inventory");}
 const afterByKey=new Map(after.goals.map(g=>[goalKey(g.target),g.summary]));
 if(before.goals.length!==after.goals.length||before.goals.some(g=>{const n=afterByKey.get(goalKey(g.target));return !n||n.wins<g.summary.wins||n.required!==g.summary.required||n.status!==g.summary.status;}))return hold("Leadership objective would deteriorate");
 return {state:"proposal" as const,currentCents:input.currentCents,proposedCents,potentialIncrementalRevenueCents:increase,rankBefore:rank.rank,rankAfter:afterRank.rank,comparisonCount:input.competitorCents.length,reasons:[...(fast?["Fast historical retail sell-through"]:[]),...(scarce?["Reduced qualified comparable supply"]:[])],goalsPreserved:before.goals.length,source:"fixture" as const};
}
export const DEFAULT_SAMPLE_RECOVERY_POLICY:RecoveryPolicy={enabled:false,maximumIncreaseCents:50_000,ceilingCents:5_000_000,incrementCents:10_000,minimumAdvantageCents:100,maximumFastMedianDays:21,maximumStockAgeDays:30,minimumHistorySales:5,maximumScarceUnits:3,minimumSupplySnapshots:4};
