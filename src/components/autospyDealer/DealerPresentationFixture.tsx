import {useState} from "react";
import {cameraProfile} from "@/lib/autospyDealer/cameraProfiles";
import {resolveDealerArtwork,type ArtworkAsset} from "@/lib/autospyDealer/artwork";
import {resolveDealerTheme} from "@/lib/autospyDealer/theme";
import type {DemoVehicle} from "./DealerVinFixture";
import {money} from "./DealerInventoryFixture";
type Props={vehicles:readonly DemoVehicle[];dealerName:string;oem:string;rooftop:string;artwork:readonly ArtworkAsset[]};
export function DealerPresentationFixture({vehicles,dealerName,oem,rooftop,artwork}:Props){
 const [stock,setStock]=useState(vehicles[0]?.stock??"");
 const v=vehicles.find(x=>x.stock===stock);
 const theme=resolveDealerTheme(oem);
 const profile=cameraProfile("inventory");
 const image=v?.color?resolveDealerArtwork({oem,rooftop,kind:"vehicle",cameraProfileId:profile.id,vehicle:{oem,year:v.year,model:v.model,trim:v.trim,color:v.color,angle:profile.angle}},artwork):null;
 const logo=resolveDealerArtwork({oem,rooftop,kind:"logo"},artwork);
 return <section className="space-y-5">
 <style>{`@media print {@page {size:letter portrait;margin:12mm;} body{background:white!important;} #autospy-sample-presentation{break-inside:avoid;max-width:100%!important;box-shadow:none!important;print-color-adjust:exact;-webkit-print-color-adjust:exact;}}`}</style>
 <header className="print:hidden"><p className="text-xs font-semibold uppercase tracking-widest text-slate-600">Dealer Command Center / Presentations</p><h1 className="mt-2 font-serif text-3xl font-bold md:text-4xl">Customer Presentations</h1><p className="mt-1 text-sm text-slate-600">Internal sample preview. Customer-ready issuance is blocked until live evidence and offer terms are verified.</p></header>
 <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-[#DCE1E6] bg-white p-4 print:hidden"><label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">Select sample vehicle<select value={stock} onChange={e=>setStock(e.target.value)} className="max-w-full rounded border border-slate-300 bg-white px-3 py-2">{vehicles.map(v=><option key={v.stock} value={v.stock}>{v.name} · {v.stock}</option>)}</select></label><button type="button" disabled={!v} onClick={()=>window.print()} className="rounded border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-40">Print internal sample</button></div>
 {v&&<article id="autospy-sample-presentation" className="mx-auto max-w-3xl overflow-hidden rounded-xl border border-slate-300 bg-white shadow-sm">
 <div className="px-6 py-5 text-white sm:px-8" style={{background:theme.nav,borderBottom:"4px solid "+theme.accent}}><div className="flex flex-wrap items-center justify-between gap-3"><div><div className="flex items-center gap-2"><img src="/autospy/dealer/brand/autospy-mark.svg" alt="" className="h-7 w-9"/><strong className="text-2xl italic">AutoSpy</strong></div><p className="text-xs">Vehicle pricing presentation</p></div><div className="text-right text-sm">{logo&&<img src={logo.url} alt="" className="ml-auto h-8 max-w-24 object-contain"/>}<strong style={{color:theme.accent}}>{oem}</strong><p>{dealerName}</p></div></div></div>
 <div className="p-5 sm:p-8"><p className="rounded border-2 border-red-700 bg-red-50 px-3 py-2 text-center text-sm font-bold uppercase tracking-wide text-red-800">Sample only — not for customer use</p><h2 className="mt-5 font-serif text-2xl font-bold sm:text-3xl">{v.name}</h2><p className="mt-1 text-sm text-slate-600">Illustrative stock {v.stock} · VIN not connected</p>
 <div className="mt-4 grid gap-4 sm:grid-cols-2 sm:items-center"><div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg bg-[#F7F6F2]">{image?<img src={image.url} alt={`Illustrative three-quarter view of ${v.name}`} className="h-full w-full object-contain"/>:<p className="p-3 text-center text-sm text-slate-600">Approved vehicle artwork pending</p>}</div><div className="rounded-lg border border-slate-200 p-4"><p className="text-xs font-semibold uppercase text-slate-600">Current illustrative price</p><strong className="mt-1 block text-3xl tabular-nums">{money(v.price)}</strong><p className="mt-2 text-sm text-slate-600">Not a verified selling price or offer.</p></div></div>
 <section className="mt-5 border-t border-slate-200 pt-4"><h3 className="font-serif text-xl font-bold">Comparison evidence</h3><p className="mt-2 text-sm text-slate-700">Verified VIN, comparison listings, vehicle equipment, offer conditions and observation dates are not connected. No market ranking, savings claim or lowest-price certificate is available.</p></section>
 <div className="mt-5 border-t border-slate-200 pt-4 text-xs leading-relaxed text-slate-600">Internal design preview only. Not a sales offer, price guarantee, appraisal or market certification. Customer-ready delivery requires approved live evidence and sufficient qualified comparisons.</div></div></article>}
 <section className="rounded-xl border border-[#DCE1E6] bg-white p-4 print:hidden"><h2 className="font-serif text-lg font-bold">Customer issuance unavailable</h2><p className="mt-1 text-sm text-slate-600">A customer certificate requires a verified current subject price, VIN, observation date, complete offer conditions and at least three qualified comparisons. Email and customer-facing export are not enabled in this prototype.</p></section>
 </section>;
}
