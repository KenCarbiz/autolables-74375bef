// Candidate UI projection only. Never use this view model to authorize delivery.
import { effectiveMediaControls } from "./effective-controls.mjs";
const channels=["marketpass","customer-room","website-vdp","website-srp","inventory-feed","my-domain-inventory","website-marketing","my-domain-marketing","social"];
const conditions=["new","used","cpo"];
export function projectDealerImageStudio({scope,platform,rooftop,entitlement,budget,preferences}={}){
 const hold=reason=>({state:"unavailable",reason,editable:false,saveEnabled:false,sections:[]});
 if(!scope||scope.verified!==true||scope.dealerAdmin!==true||!rooftop||typeof scope.tenant!=="string"||typeof scope.store!=="string"||scope.tenant!==rooftop.tenant||scope.store!==rooftop.store)return hold("scope-required");
 if(!entitlement||entitlement.current!==true||entitlement.subscribed!==true||entitlement.tenant!==scope.tenant||entitlement.store!==scope.store)return hold("subscription-required");
 if(!preferences||preferences.tenant!==scope.tenant||preferences.store!==scope.store||preferences.current!==true||typeof preferences.revision!=="string"||!/^(0|[1-9][0-9]{0,18})$/.test(preferences.revision)||preferences.platformRevision!==platform?.revision||preferences.rooftopRevision!==rooftop.revision)return hold("preferences-unverified");
 const decisions=conditions.flatMap(condition=>channels.map(channel=>({condition,channel,...effectiveMediaControls({platform,rooftop,entitlement,condition,channel,budget})})));
 const valid=decisions.every(d=>!["unverified-controls","invalid-controls"].includes(d.reason));
 if(!valid)return hold("controls-unverified");
 const allowed=(condition,key)=>decisions.some(d=>d.condition===condition&&d[key]===true);
 const sections=[
 {id:"new",available:allowed("new","prepare")},
 {id:"used",available:allowed("used","actualEnhancement")&&allowed("used","prepare")},
 {id:"cpo",available:allowed("cpo","actualEnhancement")&&allowed("cpo","prepare")},
 {id:"geographic",available:decisions.some(d=>d.geographic)},
 {id:"seasonal",available:decisions.some(d=>d.seasonal)},
 {id:"branding",available:false,reason:"branding-policy-pending"},
 {id:"distribution",available:decisions.some(d=>d.deliver)},
 {id:"vin-overrides",available:false,reason:"vin-policy-pending"}];
 // No browser grants, write endpoints, paid dispatch or live UI routing in this increment.
 return {state:"preview",editable:false,saveEnabled:false,sections,channels:channels.map(channel=>({channel,conditions:conditions.map(condition=>({condition,available:decisions.some(d=>d.channel===channel&&d.condition===condition&&d.deliver)}))})),revisions:{platform:platform.revision,rooftop:rooftop.revision,preferences:preferences.revision}};
}
