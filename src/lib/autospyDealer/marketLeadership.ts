// Pure strategy math. Caller must supply unique, active inventory from exactly
// one authorized rooftop/OEM and a rank state admitted by its evidence gate.
// This module cannot verify the evidence or authorize any price change.
export type LeadershipEvidence="win"|"tie"|"other"|"unknown";
export type LeadershipVehicle={id:string;model:string;trim:string;packages?:readonly string[];evidence:LeadershipEvidence};
export type LeadershipScope={kind:"inventory"}|{kind:"model";model:string}|{kind:"trim";model:string;trim:string}|{kind:"package";model:string;trim:string;packageCode:string};
export type LeadershipTarget={scope:LeadershipScope;percent:number|null;minimum:number|null};
const nonempty=(s:unknown):s is string=>typeof s==="string"&&s.trim().length>0;
const valid=(v:number|null,max:number)=>v===null||(Number.isSafeInteger(v)&&v>=0&&v<=max);
export function scopeKey(scope:LeadershipScope):string{
 switch(scope.kind){case "inventory":return JSON.stringify(["inventory"]);case "model":return JSON.stringify(["model",scope.model]);case "trim":return JSON.stringify(["trim",scope.model,scope.trim]);case "package":return JSON.stringify(["package",scope.model,scope.trim,scope.packageCode]);}
}
export function scopeLabel(scope:LeadershipScope):string{
 switch(scope.kind){case "inventory":return "All inventory";case "model":return scope.model;case "trim":return scope.model+" "+scope.trim;case "package":return scope.model+" "+scope.trim+" / "+scope.packageCode;}
}
export function matchesScope(v:LeadershipVehicle,s:LeadershipScope):boolean{
 if(s.kind==="inventory")return true;
 if(v.model!==s.model)return false;
 if(s.kind==="model")return true;
 if(v.trim!==s.trim)return false;
 return s.kind==="trim"||Boolean(v.packages?.includes(s.packageCode));
}
export function validLeadershipTarget(t:LeadershipTarget):boolean{
 const s=t.scope;
 return valid(t.percent,100)&&valid(t.minimum,100000)&&(["inventory","model","trim","package"].includes(s.kind))&&(s.kind==="inventory"||nonempty(s.model))&&((s.kind==="inventory"||s.kind==="model")||nonempty(s.trim))&&(s.kind!=="package"||nonempty(s.packageCode));
}
export function setLeadershipTarget(targets:readonly LeadershipTarget[],t:LeadershipTarget):LeadershipTarget[]{
 if(!validLeadershipTarget(t))return [...targets];
 const next=targets.filter(x=>scopeKey(x.scope)!==scopeKey(t.scope));
 return t.percent===null&&t.minimum===null?next:[...next,{scope:{...t.scope},percent:t.percent,minimum:t.minimum}];
}
export function summarizeLeadership(inventory:readonly LeadershipVehicle[],scope:LeadershipScope,target?:LeadershipTarget){
 if(target&&(!validLeadershipTarget(target)||scopeKey(target.scope)!==scopeKey(scope)))throw Error("invalid_leadership_target");
 const ids=new Set<string>();
 for(const v of inventory){
  if(!nonempty(v.id)||ids.has(v.id)||!["win","tie","other","unknown"].includes(v.evidence))throw Error("invalid_or_duplicate_inventory");
  ids.add(v.id);
 }
 const rows=inventory.filter(v=>matchesScope(v,scope));
 const total=rows.length,wins=rows.filter(v=>v.evidence==="win").length,ties=rows.filter(v=>v.evidence==="tie").length,unknown=rows.filter(v=>v.evidence==="unknown").length;
 // Unknown trim or package membership is not assumed to be absent. Counts
 // for these groups are lower bounds until classification is complete.
 const unclassified=scope.kind==="inventory"?0:inventory.filter(v=>{
  if(!nonempty(v.model))return true;
  if(v.model!==scope.model||scope.kind==="model")return false;
  if(!nonempty(v.trim))return true;
  return scope.kind==="package"&&v.trim===scope.trim&&v.packages===undefined;
 }).length;
 const configured=target!==undefined&&(target.percent!==null||target.minimum!==null);
 const required=configured?Math.max(Math.ceil(total*(target!.percent??0)/100),target!.minimum??0):null;
 const gap=required===null?null:Math.max(0,required-wins);
 const status=required===null?"not-set":unclassified>0?"classification-incomplete":total===0?"no-stock":required>total?"insufficient-stock":gap===0?"met":gap!<=unknown?"needs-evidence":"below-target";
 return {scope,total,wins,ties,assessed:total-unknown,unknown,unclassified,required,gap,status,winPercent:total?wins/total*100:null,coveragePercent:total?(total-unknown)/total*100:null} as const;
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
