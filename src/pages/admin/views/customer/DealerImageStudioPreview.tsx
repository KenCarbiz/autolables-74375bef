import { useState } from "react";
import { CarFront, CloudSun, Monitor, ShieldCheck, Images, Globe2 } from "lucide-react";
import { V3Surface } from "@/components/admin/v3/AdminV3";
import { Switch } from "@/components/ui/switch";

// Unmounted planning component. No live API, scope inference, or write capability.
// Local draft only. Future container must verify rooftop grants server-side.
type Mode = "original" | "actual-enhanced" | "representative" | "intelligent";
type PreviewGrants = { factory: boolean; actualEnhancement: boolean; representative: boolean; cpo: boolean; seasonal: boolean; channels: readonly string[] };
const NONE: PreviewGrants = { factory:false, actualEnhancement:false, representative:false, cpo:false, seasonal:false, channels:[] };
const CHANNELS = [
 ["marketpass","MarketPASS"],["customer-room","Customer Room"],["website-vdp","Website vehicle detail"],["website-srp","Website inventory search"],["inventory-feed","Inventory feed"],["my-domain-inventory","My Domain inventory"],["website-marketing","Website marketing"],["my-domain-marketing","My Domain marketing"],["social","Social media"],
] as const;
const OPTIONS: {id:Mode;label:string;detail:string}[] = [
 {id:"original",label:"Original vehicle photography",detail:"Preserve the dealership's actual vehicle photographs."},
 {id:"actual-enhanced",label:"Actual VIN enhancement",detail:"Approved actual VIN image; never alter vehicle condition."},
 {id:"representative",label:"Representative imagery",detail:"Verified visible configuration and conspicuous representative disclosure."},
 {id:"intelligent",label:"Intelligent selection",detail:"Choose only between approved and individually permitted sources."},
];
export function DealerImageStudioPreview({grants=NONE}:{grants?:PreviewGrants}) {
 const [newMode,setNewMode]=useState<"original"|"factory">("original");
 const [used,setUsed]=useState<Mode>("original");
 const [cpo,setCpo]=useState<Mode>("original");
 const [auto,setAuto]=useState(false);
 const [channels,setChannels]=useState<string[]>([]);
 const allowed=(m:Mode)=>m==="original"||(m==="actual-enhanced"&&grants.actualEnhancement)||(m==="representative"&&grants.representative)||(m==="intelligent"&&(grants.actualEnhancement||grants.representative));
 const picker=(label:string,value:Mode,set:(x:Mode)=>void,enabled:boolean)=><fieldset className="space-y-2"><legend className="mb-2 font-semibold">{label}</legend>{OPTIONS.map(o=><label key={o.id} className="flex gap-3 rounded-lg border border-adm-divider p-3"><input type="radio" name={label} value={o.id} checked={value===o.id} disabled={!enabled||!allowed(o.id)} onChange={()=>set(o.id)}/><span className="min-w-0"><span className="block font-semibold text-sm">{o.label}</span><span className="block text-xs text-adm-muted">{o.detail}</span>{(!enabled||!allowed(o.id))&&<span className="text-xs text-adm-muted">Not granted</span>}</span></label>)}</fieldset>;
 return <div className="space-y-4">
  <p role="status" className="rounded-lg border border-adm-divider bg-adm-surface p-4 text-sm"><strong>Local planning preview.</strong> No dealer settings, approvals, generation or publishing are connected.</p>
  <V3Surface className="p-4 sm:p-5"><h2 className="flex items-center gap-2 font-bold"><CarFront className="text-adm-primary" size={22}/> Vehicle imagery</h2><div className="mt-4 grid gap-4 lg:grid-cols-3">
   <fieldset className="space-y-2"><legend className="mb-2 font-semibold">New vehicles</legend>{(["original","factory"] as const).map(m=><label className="flex gap-3 rounded-lg border border-adm-divider p-3" key={m}><input type="radio" name="new vehicles" checked={newMode===m} disabled={m==="factory"&&!grants.factory} onChange={()=>setNewMode(m)}/><span className="text-sm font-semibold">{m==="original"?"Original photos":"Approved factory imagery"}{m==="factory"&&!grants.factory&&<span className="block text-xs font-normal text-adm-muted">Not granted</span>}</span></label>)}</fieldset>
   {picker("Used vehicles",used,setUsed,true)}{picker("Certified pre-owned",cpo,setCpo,grants.cpo)}
  </div></V3Surface>
  <V3Surface className="p-4 sm:p-5"><h2 className="flex items-center gap-2 font-bold"><Globe2 size={22} className="text-adm-primary"/> Geographic artwork</h2><p className="mt-2 text-sm text-adm-muted">Physical rooftop climate is determined by verified location and regional policy. Unknown geography uses neutral scenery. No manual snow or regional override in this preview.</p><div className="mt-4 flex items-center justify-between gap-3"><label htmlFor="studio-season" className="text-sm font-semibold"><CloudSun className="mr-2 inline" size={18}/>Automatic seasonal backgrounds</label><Switch id="studio-season" checked={auto&&grants.seasonal} disabled={!grants.seasonal} onCheckedChange={setAuto}/></div>{!grants.seasonal&&<p className="mt-1 text-xs text-adm-muted">Not granted</p>}</V3Surface>
  <V3Surface className="p-4 sm:p-5"><h2 className="flex items-center gap-2 font-bold"><Monitor size={22} className="text-adm-primary"/> Distribution preferences</h2><div className="mt-3 grid gap-2 sm:grid-cols-2">{CHANNELS.map(([id,label])=><div key={id} className="flex min-h-14 items-center justify-between gap-3 rounded-lg border border-adm-divider px-3"><label htmlFor={"studio-"+id} className="text-sm font-semibold">{label}{!grants.channels.includes(id)&&<span className="block text-xs font-normal text-adm-muted">Not granted</span>}</label><Switch id={"studio-"+id} checked={grants.channels.includes(id)&&channels.includes(id)} disabled={!grants.channels.includes(id)} onCheckedChange={on=>setChannels(prev=>on?[...prev.filter(v=>v!==id),id]:prev.filter(v=>v!==id))}/></div>)}</div></V3Surface>
  <V3Surface className="p-4 sm:p-5"><h2 className="flex items-center gap-2 font-bold"><Images size={22} className="text-adm-primary"/> VIN preview and overrides</h2><p className="mt-2 text-sm text-adm-muted">Pending verified inventory, actual photo lineage, native artwork, approval records and channel rights. No fake imagery or VIN lookup.</p><p className="mt-3 flex gap-2 text-sm"><ShieldCheck size={18}/> Live save and publish unavailable pending authorization integration.</p></V3Surface>
 </div>;
}
