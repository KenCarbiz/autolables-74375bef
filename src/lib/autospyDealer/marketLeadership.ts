import {ageMembership,validAge} from "./inventoryAge";
// Pure strategy math. Caller must supply unique, active inventory from exactly
// one authorized rooftop/OEM and a rank state admitted by its evidence gate.
// This module cannot verify the evidence or authorize any price change.
export type LeadershipEvidence="win"|"tie"|"other"|"unknown";
export type LeadershipVehicle={id:string;model:string;trim:string;packages?:readonly string[];daysInInventory?:number;evidence:LeadershipEvidence;rank?:{position:number;total:number;tiedCount:number}};
export type LeadershipScope={kind:"inventory"}|{kind:"model";model:string}|{kind:"trim";model:string;trim:string}|{kind:"package";model:string;trim:string;packageCode:string};
export type RankGoal={percent:number|null;minimum:number|null;rankLimit?:number;includeTies?:boolean;minimumAgeDays?:number};
export type LeadershipTarget=RankGoal&{scope:LeadershipScope};
export type CoverageScope={kind:"each-model"|"each-trim"|"each-package"};
export type GoalScope=LeadershipScope|CoverageScope;
export type LeadershipPolicy=RankGoal&{scope:GoalScope};
export const rankLimit=(goal?:RankGoal)=>goal?.rankLimit??1;
export const minimumAgeDays=(goal?:RankGoal)=>goal?.minimumAgeDays??0;
export function validRankLimit(n:number){return Number.isSafeInteger(n)&&n>=1&&n<=1000;}
export function isCoverageScope(s:GoalScope):s is CoverageScope{return s.kind==="each-model"||s.kind==="each-trim"||s.kind==="each-package";}
export function goalScopeKey(s:GoalScope){return isCoverageScope(s)?JSON.stringify([s.kind]):scopeKey(s);}
export function goalScopeLabel(s:GoalScope){return s.kind==="each-model"?"Every stocked model":s.kind==="each-trim"?"Every stocked model / trim":s.kind==="each-package"?"Every stocked factory package":scopeLabel(s as LeadershipScope);}
export function goalKey(t:LeadershipPolicy){return JSON.stringify([goalScopeKey(t.scope),rankLimit(t),minimumAgeDays(t)]);}
export const positionLabel=(n:number)=>n===1?"#1":"Top "+n;
const nonempty=(s:unknown):s is string=>typeof s==="string"&&s.trim().length>0;
const valid=(v:number|null,max:number)=>v===null||(Number.isSafeInteger(v)&&v>=0&&v<=max);
export function scopeKey(scope:LeadershipScope):string{
 switch(scope.kind){case "inventory":return JSON.stringify(["inventory"]);case "model":return JSON.stringify(["model",scope.model]);case "trim":return JSON.stringify(["trim",scope.model,scope.trim]);case "package":return JSON.stringify(["package",scope.model,scope.trim,scope.packageCode]);}
}
export function scopeLabel(scope:LeadershipScope):string{
 switch(scope.kind){case "inventory":return "All inventory";case "model":return scope.model;case "trim":return scope.model+" "+scope.trim;case "package":return scope.model+" "+scope.trim+" / "+scope.packageCode;}
}
function scopeMembership(v:LeadershipVehicle,s:LeadershipScope):"yes"|"no"|"unknown"{
 if(s.kind==="inventory")return "yes";
 if(!nonempty(v.model))return "unknown";
 if(v.model!==s.model)return "no";
 if(s.kind==="model")return "yes";
 if(!nonempty(v.trim))return "unknown";
 if(v.trim!==s.trim)return "no";
 if(s.kind==="trim")return "yes";
 return v.packages===undefined?"unknown":v.packages.includes(s.packageCode)?"yes":"no";
}
export function matchesScope(v:LeadershipVehicle,s:LeadershipScope):boolean{return scopeMembership(v,s)==="yes";}
export function validLeadershipTarget(t:LeadershipTarget):boolean{
 const s=t.scope;
 return validRankLimit(rankLimit(t))&&validAge(minimumAgeDays(t))&&(t.includeTies===undefined||typeof t.includeTies==="boolean")&&valid(t.percent,100)&&valid(t.minimum,100000)&&(["inventory","model","trim","package"].includes(s.kind))&&(s.kind==="inventory"||nonempty(s.model))&&((s.kind==="inventory"||s.kind==="model")||nonempty(s.trim))&&(s.kind!=="package"||nonempty(s.packageCode));
}
export function validLeadershipPolicy(t:LeadershipPolicy):boolean{
 return isCoverageScope(t.scope)?validRankLimit(rankLimit(t))&&validAge(minimumAgeDays(t))&&(t.includeTies===undefined||typeof t.includeTies==="boolean")&&valid(t.percent,100)&&valid(t.minimum,100000):validLeadershipTarget(t as LeadershipTarget);
}
export function setLeadershipPolicy(targets:readonly LeadershipPolicy[],t:LeadershipPolicy):LeadershipPolicy[]{
 if(!validLeadershipPolicy(t))return [...targets];
 const next=targets.filter(x=>goalKey(x)!==goalKey(t));
 return t.percent===null&&t.minimum===null?next:[...next,{...t,scope:{...t.scope}}];
}
export function setLeadershipTarget(targets:readonly LeadershipTarget[],t:LeadershipTarget):LeadershipTarget[]{
 return setLeadershipPolicy(targets,t) as LeadershipTarget[];
}
// Standard competition rank; tiedCount includes the subject itself. A tie at
// the cutoff is excluded by default unless the dealer explicitly allows ties.
function qualify(v:LeadershipVehicle,limit:number,includeTies:boolean):LeadershipEvidence{
 if(v.evidence==="unknown")return "unknown";
 const r=v.rank;
 if(r){
  if(!Number.isSafeInteger(r.position)||!Number.isSafeInteger(r.total)||!Number.isSafeInteger(r.tiedCount)||r.total<2||r.position<1||r.tiedCount<1||r.position+r.tiedCount-1>r.total)return "unknown";
  const expected=r.position===1?(r.tiedCount>1?"tie":"win"):"other";
  if(v.evidence!==expected)return "unknown";
  if(r.position>limit)return "other";
  return includeTies||r.position+r.tiedCount-1<=limit?"win":"tie";
 }
 // Legacy first-place evidence cannot establish a general top-N rank.
 if(v.evidence==="win")return "win";
 if(limit===1)return v.evidence==="tie"&&includeTies?"win":v.evidence;
 if(v.evidence==="tie"&&includeTies)return "win";
 return "unknown";
}
export function summarizeLeadership(inventory:readonly LeadershipVehicle[],scope:LeadershipScope,target?:LeadershipTarget){
 if(target&&(!validLeadershipTarget(target)||scopeKey(target.scope)!==scopeKey(scope)))throw Error("invalid_leadership_target");
 const ids=new Set<string>();
 for(const v of inventory){
  if(!nonempty(v.id)||ids.has(v.id)||!["win","tie","other","unknown"].includes(v.evidence))throw Error("invalid_or_duplicate_inventory");
  ids.add(v.id);
 }
 const minAge=minimumAgeDays(target);
 const rows=inventory.filter(v=>matchesScope(v,scope)&&ageMembership(v.daysInInventory,minAge)==="yes");
 const limit=rankLimit(target),includeTies=target?.includeTies===true;
 const qualified=rows.map(v=>qualify(v,limit,includeTies));
 const total=rows.length,wins=qualified.filter(v=>v==="win").length,ties=qualified.filter(v=>v==="tie").length,unknown=qualified.filter(v=>v==="unknown").length;
 // Unknown trim or package membership is not assumed to be absent. Counts
 // for these groups are lower bounds until classification is complete.
 const unknownAge=inventory.filter(v=>scopeMembership(v,scope)!=="no"&&ageMembership(v.daysInInventory,minAge)==="unknown").length;
 const unclassified=inventory.filter(v=>{
  const group=scopeMembership(v,scope),age=ageMembership(v.daysInInventory,minAge);
  return group!=="no"&&age!=="no"&&(group==="unknown"||age==="unknown");
 }).length;
 const configured=target!==undefined&&(target.percent!==null||target.minimum!==null);
 const required=configured?Math.max(Math.ceil(total*(target!.percent??0)/100),target!.minimum??0):null;
 const gap=required===null?null:Math.max(0,required-wins);
 const status=required===null?"not-set":unclassified>0?"classification-incomplete":total===0?"no-stock":required>total?"insufficient-stock":gap===0?"met":gap!<=unknown?"needs-evidence":"below-target";
 return {scope,rankLimit:limit,minimumAgeDays:minAge,includeTies,total,wins,ties,unknownAge,assessed:total-unknown,unknown,unclassified,required,gap,status,winPercent:total?wins/total*100:null,coveragePercent:total?(total-unknown)/total*100:null} as const;
}
export function leadershipScopes(inventory:readonly LeadershipVehicle[]):LeadershipScope[]{
 const scopes:LeadershipScope[]=[{kind:"inventory"}];
 const seen=new Set(scopes.map(scopeKey));
 const add=(s:LeadershipScope)=>{const k=scopeKey(s);if(!seen.has(k)){seen.add(k);scopes.push(s);}};
 for(const v of [...inventory].sort((a,b)=>a.model.localeCompare(b.model)||a.trim.localeCompare(b.trim))){
  if(!nonempty(v.model))continue;add({kind:"model",model:v.model});
  if(!nonempty(v.trim))continue;add({kind:"trim",model:v.model,trim:v.trim});
  for(const packageCode of [...(v.packages??[])].sort())if(nonempty(packageCode))add({kind:"package",model:v.model,trim:v.trim,packageCode});
 }
 return scopes;
}

export function evaluateLeadershipPolicies(inventory:readonly LeadershipVehicle[],policies:readonly LeadershipPolicy[]){
 const rules=policies.filter(p=>isCoverageScope(p.scope));
 const explicit=policies.filter(p=>!isCoverageScope(p.scope)) as LeadershipTarget[];
 const keys=new Set<string>();
 for(const p of policies){if(!validLeadershipPolicy(p)||keys.has(goalKey(p)))throw Error("invalid_or_duplicate_leadership_policy");keys.add(goalKey(p));}
 const actual=new Map<string,LeadershipTarget>();
 for(const p of rules){
  if(p.percent===null&&p.minimum===null)continue;
  const kind=p.scope.kind==="each-model"?"model":p.scope.kind==="each-trim"?"trim":"package";
  for(const s of leadershipScopes(inventory.filter(v=>ageMembership(v.daysInInventory,minimumAgeDays(p))==="yes")).filter(s=>s.kind===kind)){
   const t={...p,scope:s};actual.set(goalKey(t),t);
  }
 }
 // An explicit goal overrides an inherited rule at the same scope and rank.
 // A distinct rank remains an independent objective.
 for(const t of explicit)if(t.percent!==null||t.minimum!==null)actual.set(goalKey(t),t);
 const goals=[...actual.values()].map(t=>({target:t,summary:summarizeLeadership(inventory,t.scope,t)}));
 const coverage=rules.map(rule=>{
  const kind=rule.scope.kind==="each-model"?"model":rule.scope.kind==="each-trim"?"trim":"package";
  const known=leadershipScopes(inventory.filter(v=>ageMembership(v.daysInInventory,minimumAgeDays(rule))==="yes")).filter(s=>s.kind===kind);
  const rows=goals.filter(g=>g.target.scope.kind===kind&&rankLimit(g.target)===rankLimit(rule)&&minimumAgeDays(g.target)===minimumAgeDays(rule)&&known.some(s=>scopeKey(s)===scopeKey(g.target.scope)));
  const unclassified=inventory.filter(v=>{const age=ageMembership(v.daysInInventory,minimumAgeDays(rule));return age==="unknown"||(age==="yes"&&(!nonempty(v.model)||(kind!=="model"&&!nonempty(v.trim))||(kind==="package"&&v.packages===undefined)));}).length;
  return {rule,groups:known.length,met:rows.filter(g=>g.summary.status==="met").length,unclassified,status:unclassified?"classification-incomplete":!known.length?"no-stock":rows.every(g=>g.summary.status==="met")?"met":"needs-review"} as const;
 });
 return {goals,coverage,met:goals.filter(g=>g.summary.status==="met").length,total:goals.length};
}
