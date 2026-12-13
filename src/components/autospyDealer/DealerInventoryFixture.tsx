import {cameraProfile} from "@/lib/autospyDealer/cameraProfiles";
import {resolveDealerArtwork,type ArtworkAsset} from "@/lib/autospyDealer/artwork";
import type {DemoVehicle} from "./DealerVinFixture";
export type InventoryFilter="all"|"review"|"best"|"tie";
export type InventorySort="default"|"price-asc"|"price-desc"|"gap-desc";
export type InventoryLayout="grid"|"list";
export const inventoryFilters:Record<InventoryFilter,string>={all:"All sample vehicles",review:"Vehicles to review",best:"Best priced vehicles",tie:"Tied vehicles"};
export const money=(n:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(n);
export function inventoryRows(vehicles:readonly DemoVehicle[],filter:InventoryFilter,search:string,sort:InventorySort){
 const q=search.trim().toLowerCase();
 const rows=vehicles.filter(v=>(filter==="all"||(filter==="review"&&v.price>v.low)||(filter==="best"&&v.price<v.low)||(filter==="tie"&&v.price===v.low))&&(!q||[v.name,v.stock,v.color??""].some(s=>s.toLowerCase().includes(q))));
 if(sort==="price-asc")rows.sort((a,b)=>a.price-b.price);
 if(sort==="price-desc")rows.sort((a,b)=>b.price-a.price);
 if(sort==="gap-desc")rows.sort((a,b)=>(b.price-b.low)-(a.price-a.low));
 return rows;
}
type Props={vehicles:readonly DemoVehicle[];rows:readonly DemoVehicle[];oem:string;rooftop:string;artwork:readonly ArtworkAsset[];filter:InventoryFilter;onFilter:(f:InventoryFilter)=>void;search:string;onSearch:(s:string)=>void;sort:InventorySort;onSort:(s:InventorySort)=>void;layout:InventoryLayout;onLayout:(l:InventoryLayout)=>void;onOpen:(stock:string)=>void};
export function DealerInventoryFixture({vehicles,rows,oem,rooftop,artwork,filter,onFilter,search,onSearch,sort,onSort,layout,onLayout,onOpen}:Props){
 const profile=cameraProfile("inventory");
 const stats=([{key:"all",label:"New vehicles"},{key:"review",label:"Review needed"},{key:"best",label:"Below comparison"},{key:"tie",label:"At comparison"}] as const).map(s=>({...s,count:inventoryRows(vehicles,s.key,"","default").length}));
 return <section className="space-y-5">
 <header><p className="text-xs font-semibold uppercase tracking-widest text-slate-600">Dealer Command Center / Inventory</p><h1 className="mt-2 font-serif text-3xl font-bold md:text-4xl">Inventory Intelligence</h1><p className="mt-1 text-sm text-slate-600">Illustrative new-vehicle inventory · No live market feed connected</p></header>
 <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{stats.map(s=><button type="button" key={s.key} aria-pressed={filter===s.key} onClick={()=>onFilter(s.key)} className={`rounded-xl border bg-white p-4 text-left ${filter===s.key?"border-[#C6A252] ring-1 ring-[#C6A252]":"border-[#DCE1E6]"}`}><span className="block text-xs font-medium text-slate-600">{s.label}</span><strong className="mt-1 block text-2xl tabular-nums">{s.count}</strong></button>)}</div>
 <section className="rounded-xl border border-[#DCE1E6] bg-white p-4">
 <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
 <label className="flex min-w-0 flex-col gap-1 text-sm">Search inventory<input type="search" value={search} onChange={e=>onSearch(e.target.value)} placeholder="Model, stock or color" className="w-full rounded-md border border-slate-300 px-3 py-2"/></label>
 <label className="flex min-w-0 flex-col gap-1 text-sm">Filter<select value={filter} onChange={e=>onFilter(e.target.value as InventoryFilter)} className="rounded-md border border-slate-300 bg-white px-3 py-2">{Object.entries(inventoryFilters).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 <label className="flex min-w-0 flex-col gap-1 text-sm">Sort inventory<select value={sort} onChange={e=>onSort(e.target.value as InventorySort)} className="rounded-md border border-slate-300 bg-white px-3 py-2"><option value="default">Default order</option><option value="price-asc">Price: low to high</option><option value="price-desc">Price: high to low</option><option value="gap-desc">Largest price gap</option></select></label>
 <div className="flex flex-col gap-1 text-sm"><span>Layout</span><div className="flex rounded-md border border-slate-300 p-1">{(["grid","list"] as const).map(l=><button key={l} type="button" aria-pressed={layout===l} onClick={()=>onLayout(l)} className={`flex-1 rounded px-2 py-1 capitalize ${layout===l?"bg-[#102438] text-white":"text-slate-700"}`}>{l} view</button>)}</div></div>
 </div><p className="mt-4 text-sm text-slate-600" aria-live="polite">{rows.length} sample vehicles</p></section>
 {rows.length===0?<div className="rounded-lg border border-[#DCE1E6] bg-white p-8 text-center"><h2 className="font-serif text-xl">No matching sample vehicles</h2><button type="button" className="mt-3 rounded border px-3 py-2" onClick={()=>{onSearch("");onFilter("all")}}>Clear filters</button></div>:<div className={layout==="grid"?"grid gap-4 sm:grid-cols-2 xl:grid-cols-3":"grid gap-3"}>
 {rows.map(v=>{
 const image=v.color?resolveDealerArtwork({oem,rooftop,kind:"vehicle",cameraProfileId:profile.id,vehicle:{oem,year:v.year,model:v.model,trim:v.trim,color:v.color,angle:profile.angle}},artwork):null;
 const delta=v.price-v.low;
 return <button key={v.stock} type="button" aria-label={`View ${v.name} details`} onClick={()=>onOpen(v.stock)} className={`min-w-0 overflow-hidden rounded-xl border border-[#DCE1E6] bg-white text-left hover:border-[#C6A252] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${layout==="list"?"flex flex-col sm:flex-row sm:items-center":""}`}>
 <div className={`flex items-center justify-center overflow-hidden bg-[#F7F6F2] ${layout==="grid"?"aspect-[4/3] w-full":"aspect-[4/3] w-full shrink-0 sm:w-36"}`}>{image?<img src={image.url} alt={`Illustrative three-quarter view of ${v.name}`} className="h-full w-full object-contain"/>:<div className="flex flex-col items-center gap-1 p-3 text-center text-xs text-slate-600"><img src="/autospy/dealer/icons/inventory.svg" alt="" className="h-10 w-10 opacity-50"/>Artwork pending</div>}</div>
 <div className="min-w-0 flex-1 p-4"><p className="text-xs font-medium text-slate-600">{v.stock} · {v.color??"Color not provided"}</p><h2 className="mt-1 font-serif text-lg font-bold">{v.name}</h2><div className="mt-3 flex flex-wrap items-end justify-between gap-2"><div><p className="text-xs text-slate-600">Sample price</p><strong className="text-xl tabular-nums">{money(v.price)}</strong></div><span className={`rounded px-2 py-1 text-xs font-semibold ${delta>0?"bg-red-50 text-red-800":delta<0?"bg-green-50 text-green-800":"bg-slate-100 text-slate-700"}`}>{delta===0?"Tied":money(Math.abs(delta))+(delta>0?" above":" below")}</span></div><p className="mt-3 border-t pt-2 text-xs text-slate-600">View sample vehicle intelligence</p></div></button>;
 })}</div>}
 </section>;
}
