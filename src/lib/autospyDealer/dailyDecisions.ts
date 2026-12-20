import {ageMembership,validAge} from "./inventoryAge";
import {evaluateLeadershipPolicies,goalKey,matchesScope,minimumAgeDays,positionLabel,scopeLabel,type LeadershipVehicle,type LeadershipPolicy,type LeadershipTarget} from "./marketLeadership";
import {sampleRank,sampleGuardrailAllows,type SampleRankGuardrails} from "./sampleRankMoves";
import {planSampleGrossRecovery,type RecoveryHistory,type RecoveryPolicy,type RecoverySupply} from "./grossRecovery";
// Offline sample decision queue only. Caller must use independently admitted,
// complete price evidence and authorized rooftop data for future live use.
export type DailyStock=LeadershipVehicle&{name:string;currentCents:number;ladder?:readonly number[];guardrails?:SampleRankGuardrails;history?:RecoveryHistory;supply?:RecoverySupply;protectedStock?:boolean;openAssignment?:boolean;deferred?:boolean};
export type DailyProposal={stock:string;currentCents:number;proposedCents:number;rankBefore:number;rankAfter:number;reason:string;goalLabels:readonly string[];direction:"reduce"|"recover"};
export type DailyDecision={stock:string;name:string;daysInInventory?:number;currentCents:number;category:"move"|"hold"|"review";reason:string;proposal?:DailyProposal;deferred?:boolean;assignment?:boolean};
const validMoney=(n:number)=>Number.isSafeInteger(n)&&n>0&&n<=1_000_000_000;
function ranked(v:DailyStock,price:number):LeadershipVehicle|null{
 if(!v.ladder)return null;
 const r=sampleRank(price,v.ladder);if(!r)return null;
 const tiedCount=1+v.ladder.filter(n=>n===price).length;
 return {...v,evidence:r.rank===1?(tiedCount>1?"tie":"win"):"other",rank:{position:r.rank,total:r.total,tiedCount}};
}
function admitted(v:DailyStock){
 const r=ranked(v,v.currentCents);
 return r&&r.rank&&v.rank&&r.evidence===v.evidence&&r.rank.position===v.rank.position&&r.rank.total===v.rank.total&&r.rank.tiedCount===v.rank.tiedCount;
}
const applies=(v:LeadershipVehicle,t:LeadershipTarget)=>matchesScope(v,t.scope)&&ageMembership(v.daysInInventory,minimumAgeDays(t))==="yes";
const label=(t:LeadershipTarget)=>scopeLabel(t.scope)+" · "+positionLabel(t.rankLimit??1)+(minimumAgeDays(t)>0?" · "+minimumAgeDays(t)+"+ days":"");
const fast=(v:DailyStock)=>Boolean(v.history&&v.history.complete&&v.history.exactEquipment&&Number.isSafeInteger(v.history.count)&&v.history.count>=5&&Number.isFinite(v.history.medianDays)&&v.history.medianDays>=0&&v.history.medianDays<=21&&Number.isFinite(v.history.p75Days)&&v.history.p75Days>=v.history.medianDays&&validAge(v.daysInInventory)&&v.daysInInventory<=v.history.medianDays);
const slow=(v:DailyStock)=>Boolean(v.history&&v.history.complete&&v.history.exactEquipment&&Number.isSafeInteger(v.history.count)&&v.history.count>=5&&Number.isFinite(v.history.p75Days)&&v.history.p75Days>=0&&validAge(v.daysInInventory)&&v.daysInInventory>v.history.p75Days);
export function planSampleDailyDecisions(input:{stocks:readonly DailyStock[];goals:readonly LeadershipPolicy[];undercutCents:number;minimumMoveAgeDays:number;recoveryPolicy:RecoveryPolicy}):DailyDecision[]{
 const {stocks,goals,undercutCents,minimumMoveAgeDays,recoveryPolicy}=input;
 if(!validAge(minimumMoveAgeDays))throw Error("invalid_daily_decision_policy");
 const validUndercut=validMoney(undercutCents);
 if(stocks.some(v=>!validMoney(v.currentCents)))throw Error("invalid_daily_price");
 if(new Set(stocks.map(v=>v.id)).size!==stocks.length||stocks.some(v=>!v.id.trim()))throw Error("invalid_daily_stock_identity");
 // Unknown/mismatched ranks cannot be converted into winning inventory.
 const inventory:LeadershipVehicle[]=stocks.map(v=>admitted(v)?v:{...v,evidence:"unknown",rank:undefined});
 const before=evaluateLeadershipPolicies(inventory,goals);
 const byKey=new Map(before.goals.map(g=>[goalKey(g.target),g.summary]));
 const review=(v:DailyStock,reason:string):DailyDecision=>({stock:v.id,name:v.name,daysInInventory:v.daysInInventory,currentCents:v.currentCents,category:"review",reason});
 const hold=(v:DailyStock,reason:string):DailyDecision=>({...review(v,reason),category:"hold"});
 const proposal=(v:DailyStock,p:DailyProposal):DailyDecision=>({...review(v,p.reason),category:"move",proposal:p});
 const downward:DailyProposal[]=[];
 const rows=stocks.map(v=>{
  if(v.openAssignment)return {...review(v,"Pricing assignment already open; await review and feed confirmation."),assignment:true};
  if(v.deferred)return {...hold(v,"Manager held this vehicle for this session. No price change."),deferred:true};
  if(v.protectedStock)return hold(v,"Protected inventory; maintain the current price.");
  if(!admitted(v))return review(v,"Complete comparable price evidence unavailable.");
  if(!validAge(v.daysInInventory))return review(v,"Inventory age unavailable.");
  if(v.ladder&&recoveryPolicy.enabled){
   const r=planSampleGrossRecovery({source:"fixture",stockId:v.id,currentCents:v.currentCents,daysInInventory:v.daysInInventory,competitorCents:v.ladder,completePriceEvidence:true,history:v.history,supply:v.supply,inventory,goals,policy:recoveryPolicy,protectedStock:false,openAssignment:false});
   if(r.state==="proposal")return proposal(v,{stock:v.id,currentCents:v.currentCents,proposedCents:r.proposedCents,rankBefore:r.rankBefore,rankAfter:r.rankAfter,direction:"recover",reason:r.reasons.join(" · ")+"; preserves current rank and leadership objectives.",goalLabels:[]});
  }
  if(fast(v))return hold(v,"Supported fast seller; protect gross rather than chase a lower price.");
  const relevant=before.goals.filter(g=>applies(v,g.target));
  const gaps=relevant.filter(g=>g.summary.status==="below-target");
  if(!gaps.length){
   if(slow(v))return review(v,"Past historical sale duration; investigate demand or merchandising before discounting.");
   if(relevant.some(g=>["needs-evidence","classification-incomplete","insufficient-stock"].includes(g.summary.status)))return review(v,"Resolve objective evidence or inventory shortfall before discounting.");
   return hold(v,relevant.length?"No demonstrated objective shortfall requiring this price change.":"No active market-position objective for this stock.");
  }
  if(v.daysInInventory<minimumMoveAgeDays)return hold(v,"Fresh stock; review aged inventory before sacrificing price.");
  if(!validUndercut)return review(v,"Set a valid positive minimum undercut before proposing a move.");
  if(!v.ladder||!v.guardrails||!v.rank)return review(v,"Pricing guardrails unavailable.");
  if(stocks.some(x=>x.openAssignment))return review(v,"Resolve existing open pricing review before another strategy-driven markdown.");
  const possible=[...new Set(v.ladder.map(n=>n-undercutCents))].filter(n=>validMoney(n)&&n<v.currentCents&&sampleGuardrailAllows(v.currentCents,n,v.guardrails!)).sort((a,b)=>b-a);
  for(const n of possible){
   const r=ranked(v,n);if(!r?.rank||r.rank.position>v.rank.position)continue;
   const after=evaluateLeadershipPolicies(inventory.map(x=>x.id===v.id?r:x),goals);
   if(after.goals.some(g=>{const b=byKey.get(goalKey(g.target));return !b||g.summary.wins<b.wins||g.summary.required!==b.required;}))continue;
   const helpful=after.goals.filter(g=>{const b=byKey.get(goalKey(g.target));return b?.status==="below-target"&&g.summary.wins>b.wins;});
   if(!helpful.length)continue;
   const goalLabels=helpful.map(g=>label(g.target));
   downward.push({stock:v.id,currentCents:v.currentCents,proposedCents:n,rankBefore:v.rank.position,rankAfter:r.rank.position,direction:"reduce",reason:"Aged inventory; least tested reduction for a demonstrable objective shortfall.",goalLabels});
   break; // Highest proposed price that improves at least one shortfall.
  }
  return review(v,"Review objective shortfall; no price proposal selected yet.");
 });
 // First release proposes at most one markdown per review cycle. Do not
 // claim an optimal portfolio or count projected reductions as actual wins.
 // Oldest wins a tie in dollar cost. Independent recovery preserves rank.
 downward.sort((a,b)=>(a.currentCents-a.proposedCents)-(b.currentCents-b.proposedCents)||(stocks.find(v=>v.id===b.stock)?.daysInInventory??0)-(stocks.find(v=>v.id===a.stock)?.daysInInventory??0)||a.stock.localeCompare(b.stock));
 const choice=downward[0];
 const result=rows.map(r=>r.stock===choice?.stock?proposal(stocks.find(v=>v.id===r.stock)!,choice):downward.some(p=>p.stock===r.stock)?{...r,reason:"Review the selected lower-reduction candidate first; reassess before another markdown."}:r.reason==="Review objective shortfall; no price proposal selected yet."?{...r,reason:"No qualifying move inside sample guardrails."}:r);
 const order={move:0,review:1,hold:2};
 return result.sort((a,b)=>order[a.category]-order[b.category]||(b.daysInInventory??-1)-(a.daysInInventory??-1)||a.stock.localeCompare(b.stock));
}
