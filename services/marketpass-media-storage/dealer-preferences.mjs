// Non-production trusted-server candidate.
export function resolveDealerMediaPreferences(grants,draft){
 const reject=reason=>({valid:false,reason});
 const id=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
 const rev=v=>typeof v==="string"&&/^(0|[1-9][0-9]{0,18})$/.test(v);
 const channels=["marketpass","customer-room","website-vdp","website-srp","inventory-feed","my-domain-inventory","website-marketing","my-domain-marketing","social"];
 const modes=["original","actual-enhanced","representative","intelligent"];
 const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(v,k));
 const uniqueEnum=(v,values)=>Array.isArray(v)&&v.length<=values.length&&new Set(v).size===v.length&&v.every(x=>values.includes(x));
 if(!grants||grants.current!==true||grants.canManageSettings!==true||grants.subscribed!==true||!id(grants.tenant)||!id(grants.store)||!rev(grants.platformRevision)||!rev(grants.rooftopRevision)||!rev(grants.preferenceRevision)||!uniqueEnum(grants.channels,channels)||!["factory","actualEnhancement","representative","cpo","geographic","seasonal"].every(k=>typeof grants[k]==="boolean"))return reject("not-authorized");
 if(!exact(draft,["tenant","store","platformRevision","rooftopRevision","preferenceRevision","newMode","usedMode","cpoMode","seasonMode","channels"])||draft.tenant!==grants.tenant||draft.store!==grants.store||draft.platformRevision!==grants.platformRevision||draft.rooftopRevision!==grants.rooftopRevision||draft.preferenceRevision!==grants.preferenceRevision)return reject("stale-or-wrong-scope");
 if(!["original","factory"].includes(draft.newMode)||!modes.includes(draft.usedMode)||!modes.includes(draft.cpoMode)||!["year-round","automatic"].includes(draft.seasonMode)||!uniqueEnum(draft.channels,channels))return reject("invalid-preference");
 if(draft.newMode==="factory"&&!grants.factory)return reject("factory-not-granted");
 const allowed=m=>m==="original"||(m==="actual-enhanced"&&grants.actualEnhancement)||(m==="representative"&&grants.representative)||(m==="intelligent"&&(grants.actualEnhancement||grants.representative));
 if(!allowed(draft.usedMode)||!allowed(draft.cpoMode)||(draft.cpoMode!=="original"&&!grants.cpo))return reject("used-or-cpo-mode-not-granted");
 if(draft.seasonMode==="automatic"&&(!grants.geographic||!grants.seasonal))return reject("seasonal-not-granted");
 if(draft.channels.some(c=>!grants.channels.includes(c)))return reject("channel-not-granted");
 // No new entitlement, budget, climate override, VIN approval or dispatch authority.
 return {valid:true,preferences:{...draft,channels:[...draft.channels].sort()},usedAllowedSources:[...(grants.actualEnhancement?["actual-enhanced"]:[]),...(grants.representative?["representative"]:[])]};
}
