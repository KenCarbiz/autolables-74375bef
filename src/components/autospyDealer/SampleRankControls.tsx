import {useState,useId} from "react";
import {adjustSamplePrice,parseSamplePrice} from "@/lib/autospyDealer/samplePricing";
import {sampleRank,proposeSampleRankMove,sampleGuardrailAllows,type SampleRankGuardrails} from "@/lib/autospyDealer/sampleRankMoves";
import {PRICE_STEPS,PRICE_ACTIONS,isPriceStep,isPriceFavorite,type PriceAction,type SmartPricePreferences} from "@/lib/autospyDealer/smartPricePreferences";
const currency=(n:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",minimumFractionDigits:Number.isInteger(n)?0:2,maximumFractionDigits:2}).format(n);
const icon=(name:string)=><span aria-hidden="true" className="inline-block h-4 w-4 shrink-0" style={{backgroundColor:"currentColor",maskImage:`url(/autospy/dealer/icons/${name}.svg)`,maskRepeat:"no-repeat",maskPosition:"center",maskSize:"contain"}}/>;
type Props={original:number;comparison:number;raw:string;onRaw:(value:string)=>void;competitorCents:readonly number[];policy?:SampleRankGuardrails;preferences:SmartPricePreferences;onPreferences:(p:SmartPricePreferences)=>void;onReset:()=>void};
type Proposal={price:number|null;reason:string};
export function SampleRankControls({original,comparison,raw,onRaw,competitorCents,policy,preferences,onPreferences,onReset}:Props){
 const [open,setOpen]=useState<"actions"|"settings"|null>(null);
 const [custom,setCustom]=useState("100");
 const id=useId();
 const price=parseSamplePrice(raw);
 const advantage=parseSamplePrice(preferences.margin);
 const originalCents=Math.round(original*100);
 const current=price===null?null:sampleRank(Math.round(price*100),competitorCents);
 const permits=(n:number)=>parseSamplePrice(String(n))!==null&&(!policy||sampleGuardrailAllows(originalCents,Math.round(n*100),policy));
 const make=(n:number):Proposal=>permits(n)?{price:n,reason:""}:{price:null,reason:"Blocked by pricing guardrails or invalid price"};
 const action=(key:PriceAction):Proposal=>{
  if(key==="match"||key==="beat100"||key==="beat250")return make(comparison-(key==="match"?0:key==="beat100"?100:250));
  if(!policy||advantage===null||price===null||!competitorCents.length)return {price:null,reason:"Rank moves unavailable"};
  const r=proposeSampleRankMove({originalCents,proposedCents:Math.round(price*100),competitorCents,advantageCents:Math.round(advantage*100),policy,intent:key});
  return r.state==="ready"?{price:r.priceCents/100,reason:""}:{price:null,reason:r.state==="blocked"?"Blocked by sample pricing guardrails":r.state==="already-there"?"Already at the target position":"Rank move unavailable"};
 };
 const visible=PRICE_ACTIONS.filter(a=>competitorCents.length>0||(a.id!=="first"&&a.id!=="next"));
 const favorite=visible.find(a=>a.id===preferences.favorite);
 const favoriteProposal=favorite?action(favorite.id):null;
 const customValue=parseSamplePrice(custom);
 const customProposal=customValue===null?{price:null,reason:"Enter a positive advantage"}:make(Math.round((comparison-customValue)*100)/100);
 const stepProposal=(direction:number):Proposal=>{const next=adjustSamplePrice(raw,direction*preferences.step);return next===null?{price:null,reason:"Invalid price"}:make(Number(next));};
 const apply=(proposal:Proposal,collapse=false)=>{if(proposal.price!==null){onRaw(String(proposal.price));if(collapse)setOpen(null);}};
 const down=stepProposal(-1),up=stepProposal(1);
 const summary=(proposal:Proposal)=>{if(proposal.price===null)return proposal.reason;const rank=sampleRank(Math.round(proposal.price*100),competitorCents);const delta=original-proposal.price;return currency(proposal.price)+" · "+(delta>=0?currency(delta)+" reduction":currency(-delta)+" increase")+(rank?" · #"+rank.rank+" of "+rank.total+(rank.tied?" tied":""):"");};
 const button="min-h-11 rounded-md border border-slate-300 bg-white px-2 py-2 text-sm font-semibold disabled:opacity-50";
 return <section aria-label="Sample intelligent rank controls" className="space-y-2 rounded-xl border border-[#DCE1E6] bg-[#F7F6F2] p-3">
 <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold">Smart Price Control</h3><button type="button" aria-label="Pricing control settings" aria-expanded={open==="settings"} aria-controls={id+"-settings"} onClick={()=>setOpen(o=>o==="settings"?null:"settings")} className="flex min-h-9 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-xs font-semibold">{icon("reports")}Settings</button></div>
 <label htmlFor={id+"-price"} className="block text-xs font-semibold text-slate-700">Proposed price (USD)</label>
 <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)_minmax(0,1fr)] items-stretch gap-1.5">
 <button type="button" aria-label={`Decrease price by ${currency(preferences.step)}`} disabled={down.price===null} onClick={()=>apply(down)} className={button+" text-[#102438]"}>−{currency(preferences.step)}</button>
 <input id={id+"-price"} value={raw} onChange={e=>onRaw(e.target.value)} inputMode="decimal" aria-invalid={price===null} className="min-w-0 w-full rounded-md border border-[#C6A252] bg-white px-1 py-2 text-center text-xl font-extrabold tabular-nums text-[#102438] sm:text-2xl"/>
 <button type="button" aria-label={`Increase price by ${currency(preferences.step)}`} disabled={up.price===null} onClick={()=>apply(up)} className={button+" text-[#102438]"}>+{currency(preferences.step)}</button></div>
 <div className="flex flex-wrap items-center justify-between gap-2 text-xs"><span aria-live="polite">{current?<><strong className="text-base text-[#102438]">#{current.rank} of {current.total}{current.tied?" (tied)":""}</strong> <span className="text-slate-600">sample rank</span></>:<span className="text-slate-600">Verified market rank unavailable</span>}</span><button type="button" onClick={()=>{onReset();setOpen(null);}} className="min-h-9 rounded px-2 font-semibold text-[#102438] underline decoration-slate-400 underline-offset-2">Reset worksheet</button></div>
 <div className="flex items-stretch overflow-hidden rounded-lg border border-[#B48632] bg-gradient-to-br from-[#F8E3A2] via-[#D9B65F] to-[#C6A252] text-[#17212B]">
 {favorite&&favoriteProposal&&<button type="button" aria-label={favorite.label} disabled={favoriteProposal.price===null} onClick={()=>apply(favoriteProposal)} className="min-w-0 flex-1 px-3 py-2 text-left disabled:opacity-55"><strong className="block text-sm">{favorite.label}</strong><span className="block text-[11px] leading-tight">{summary(favoriteProposal)}</span></button>}
 <button type="button" aria-label="Market position" aria-expanded={open==="actions"} aria-controls={id+"-actions"} onClick={()=>setOpen(o=>o==="actions"?null:"actions")} className={`flex min-h-11 items-center justify-center gap-1 px-3 font-semibold ${favorite?"shrink-0 border-l border-[#B48632]":"flex-1 text-sm"}`}>{favorite?"Actions":"Market Position"}<span aria-hidden="true">{open==="actions"?"▴":"▾"}</span></button></div>
 {open==="actions"&&<div id={id+"-actions"} className="space-y-1 rounded-lg border border-slate-200 bg-white p-2">
 <p className="px-2 py-1 text-xs font-semibold text-slate-600">Market position actions</p>
 {visible.filter(a=>a.id!==favorite?.id).map(a=>{const result=action(a.id);return <button type="button" key={a.id} aria-label={a.label} disabled={result.price===null} onClick={()=>apply(result,true)} className="block w-full rounded-md border border-slate-200 px-3 py-2 text-left hover:border-[#C6A252] disabled:opacity-50"><strong className="block text-xs">{a.label}</strong><span className="block text-[11px] text-slate-600">{summary(result)}</span></button>;})}
 <div className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-2"><label className="min-w-0 flex-1 text-xs font-medium">Custom beat amount (USD)<input inputMode="decimal" value={custom} onChange={e=>setCustom(e.target.value)} className="mt-1 block w-full rounded border border-slate-300 px-2 py-2"/></label><button type="button" disabled={customProposal.price===null} onClick={()=>apply(customProposal,true)} className={button+" text-xs"}>Apply custom beat</button></div>
 {!competitorCents.length&&<p className="text-xs text-slate-600">Rank moves unavailable — a complete sample comparison ladder is not connected for this vehicle.</p>}
 </div>}
 {open==="settings"&&<div id={id+"-settings"} className="grid gap-3 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-2"><label className="min-w-0 text-xs font-semibold">Price increment<select value={preferences.step} onChange={e=>{const n=Number(e.target.value);if(isPriceStep(n))onPreferences({...preferences,step:n});}} className="mt-1 block w-full rounded border border-slate-300 bg-white px-2 py-2 text-sm">{PRICE_STEPS.map(n=><option key={n} value={n}>{currency(n)}</option>)}</select></label><label className="min-w-0 text-xs font-semibold">Pinned shortcut<select value={preferences.favorite} onChange={e=>{if(isPriceFavorite(e.target.value))onPreferences({...preferences,favorite:e.target.value});}} className="mt-1 block w-full rounded border border-slate-300 bg-white px-2 py-2 text-sm"><option value="none">None — menu only</option>{PRICE_ACTIONS.map(a=><option key={a.id} value={a.id}>{a.label}</option>)}</select></label><label className="min-w-0 text-xs font-semibold">Minimum undercut (USD)<input value={preferences.margin} inputMode="decimal" aria-invalid={advantage===null} onChange={e=>onPreferences({...preferences,margin:e.target.value})} className="mt-1 block w-full rounded border border-slate-300 px-2 py-2 text-sm"/></label><p className="self-end text-xs text-slate-600">Session preferences only. No dealer settings are saved to production.</p></div>}
 {policy&&<details className="rounded border border-slate-200 bg-white p-2 text-xs"><summary className="cursor-pointer font-semibold">Sample guardrails &amp; price ladder</summary><div className="mt-2 grid grid-cols-2 gap-2"><div>Minimum price <strong className="block">{currency(policy.minimumCents/100)}</strong></div><div>Maximum reduction <strong className="block">{currency(policy.maximumReductionCents/100)}</strong></div></div><p className="mt-2 text-slate-600">Ties may skip rank numbers. Reductions are measured from the original price. No live publication or verified gross calculation.</p><div className="mt-2 space-y-1">{[...competitorCents.map(n=>({n,own:false})),...(price===null?[]:[{n:Math.round(price*100),own:true}])].sort((a,b)=>a.n-b.n).map((r,i)=><div key={i} className={`flex justify-between gap-2 border-b border-slate-100 p-1 ${r.own?"bg-[#F0F8F0] font-bold":""}`}><span>{r.own?"Your proposed sample price":"Sample comparison"}</span><span className="tabular-nums">{currency(r.n/100)}</span></div>)}</div></details>}
 {!competitorCents.length&&open!=="actions"&&<p className="text-xs text-slate-600">Rank moves unavailable — a complete sample comparison ladder is not connected for this vehicle.</p>}
 </section>;
}
