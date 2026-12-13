import {useState} from "react";
import {SampleRankControls} from "./SampleRankControls";
import {SILVERADO_SAMPLE_LADDER,SILVERADO_SAMPLE_GUARDRAILS,sampleGuardrailAllows} from "@/lib/autospyDealer/sampleRankMoves";
import {cameraProfile} from "@/lib/autospyDealer/cameraProfiles";
import {resolveDealerArtwork,type ArtworkAsset} from "@/lib/autospyDealer/artwork";
import {parseSamplePrice,samplePricePosition} from "@/lib/autospyDealer/samplePricing";
import {money} from "./DealerInventoryFixture";
import type {AssignmentDraft} from "@/lib/autospyDealer/sampleAssignments";
import type {DemoVehicle} from "./DealerVinFixture";
import type {SmartPricePreferences} from "@/lib/autospyDealer/smartPricePreferences";
type Props={vehicles:readonly DemoVehicle[];oem:string;rooftop:string;artwork:readonly ArtworkAsset[];onAssign:(draft:AssignmentDraft)=>void;initialStock?:string;preferences:SmartPricePreferences;onPreferences:(p:SmartPricePreferences)=>void};
const display=(n:number)=>Number.isInteger(n)?money(n):new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(n);
export function DealerPricingFixture({vehicles,oem,rooftop,artwork,onAssign,initialStock,preferences,onPreferences}:Props){
 const [stock,setStock]=useState(()=>vehicles.some(v=>v.stock===initialStock)?initialStock!:vehicles[0]?.stock??"");
 const v=vehicles.find(x=>x.stock===stock);
 return <section className="space-y-5"><header><p className="text-xs font-semibold uppercase tracking-widest text-slate-600">Dealer Command Center / Pricing</p><h1 className="mt-2 font-serif text-3xl font-bold md:text-4xl">Pricing Desk</h1><p className="mt-1 text-sm text-slate-600">Local sample worksheet · no prices are published or saved to a dealership system.</p></header><label className="flex max-w-xl flex-col gap-1 text-sm">Select sample vehicle<select value={stock} onChange={e=>setStock(e.target.value)} className="rounded-md border border-slate-300 bg-white px-3 py-2">{vehicles.map(v=><option key={v.stock} value={v.stock}>{v.name} · {v.stock}</option>)}</select></label>{v?<Worksheet key={v.stock} vehicle={v} oem={oem} rooftop={rooftop} artwork={artwork} onAssign={onAssign} preferences={preferences} onPreferences={onPreferences}/>:<p>No sample vehicles available.</p>}</section>;
}
function Worksheet({vehicle:v,oem,rooftop,artwork,onAssign,preferences,onPreferences}:{vehicle:DemoVehicle;oem:string;rooftop:string;artwork:readonly ArtworkAsset[];onAssign:(draft:AssignmentDraft)=>void;preferences:SmartPricePreferences;onPreferences:(p:SmartPricePreferences)=>void}){
 const [raw,setRaw]=useState(String(v.price));
 const [note,setNote]=useState("");
 const price=parseSamplePrice(raw);
 const hasLadder=oem==="Chevrolet"&&rooftop==="scranton-chevrolet-demo"&&v.stock==="SN7412"&&v.price===49995&&v.low===48900;
 const guardrailBlocked=hasLadder&&price!==null&&!sampleGuardrailAllows(Math.round(v.price*100),Math.round(price*100),SILVERADO_SAMPLE_GUARDRAILS);
 const position=price===null?null:samplePricePosition(price,v.low);
 const profile=cameraProfile("inventory");
 const image=v.color?resolveDealerArtwork({oem,rooftop,kind:"vehicle",cameraProfileId:profile.id,vehicle:{oem,year:v.year,model:v.model,trim:v.trim,color:v.color,angle:profile.angle}},artwork):null;
 return <div className="grid gap-5 xl:grid-cols-2">
 <section className="rounded-xl border border-[#DCE1E6] bg-white p-5"><div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg bg-[#F7F6F2]">{image?<img className="h-full w-full object-contain" src={image.url} alt={`Illustrative three-quarter view of ${v.name}`}/>:<div className="text-center text-sm text-slate-600"><img className="mx-auto mb-2 h-12 w-12 opacity-50" src="/autospy/dealer/icons/inventory.svg" alt=""/>Approved artwork pending</div>}</div><h2 className="mt-4 font-serif text-2xl font-bold">{v.name}</h2><p className="text-sm text-slate-600">Sample stock {v.stock}</p><dl className="mt-4 grid grid-cols-2 gap-3"><div><dt className="text-xs text-slate-600">Current sample price</dt><dd className="text-xl font-semibold tabular-nums">{money(v.price)}</dd></div><div><dt className="text-xs text-slate-600">Sample comparison</dt><dd className="text-xl font-semibold tabular-nums">{money(v.low)}</dd></div></dl></section>
 <section className="space-y-4 rounded-xl border border-[#DCE1E6] bg-white p-5"><h2 className="font-serif text-xl font-bold">Price adjustment worksheet</h2><SampleRankControls original={v.price} comparison={v.low} raw={raw} onRaw={setRaw} competitorCents={hasLadder?SILVERADO_SAMPLE_LADDER:[]} policy={hasLadder?SILVERADO_SAMPLE_GUARDRAILS:undefined} preferences={preferences} onPreferences={onPreferences} onReset={()=>setRaw(String(v.price))}/>{price===null&&<p role="alert" className="text-sm text-red-700">Enter a positive price with no more than two decimal places.</p>}
 <div aria-live="polite" className="rounded-lg bg-[#102438] p-4 text-white"><p className="text-xs uppercase tracking-wide">Projected sample position</p><strong className="mt-1 block text-xl">{position?.label??"Price unavailable"}</strong>{position&&<p className="mt-1 text-sm">{position.delta===0?"Same as the sample comparison":display(Math.abs(position.delta))+(position.delta<0?" below":" above")}</p>}<p className="mt-2 text-xs">Illustrative comparison only; no verified market rank or gross-profit estimate.</p></div>
 <label className="block text-sm">Worksheet notes<textarea value={note} maxLength={1000} onChange={e=>setNote(e.target.value)} placeholder="Local review notes" className="mt-1 block w-full rounded-md border border-slate-300 p-2" rows={3}/></label>{guardrailBlocked&&<p role="alert" className="text-sm text-red-700">Proposed price falls outside the sample pricing guardrails.</p>}<button type="button" disabled={price===null||price===v.price||guardrailBlocked} onClick={()=>{if(price!==null&&price!==v.price&&!guardrailBlocked)onAssign({stock:v.stock,vehicleName:v.name,currentPrice:v.price,proposedPrice:price,notes:note});}} className="w-full rounded-md bg-[#102438] px-4 py-3 text-sm font-semibold text-white disabled:opacity-40">Create local assignment</button><p className="text-xs text-slate-600">Creates an internal sample review only. An existing open assignment for the vehicle is preserved. No live approval or inventory write occurs.</p></section></div>;
}
