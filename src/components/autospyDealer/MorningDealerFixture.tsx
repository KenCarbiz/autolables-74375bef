import {cameraProfile} from "@/lib/autospyDealer/cameraProfiles";
import {resolveDealerArtwork,type ArtworkAsset} from "@/lib/autospyDealer/artwork";
import {useState} from "react";
import type {FrontEquivalence} from "@/lib/autospyDealer/frontEquivalence";
import {DealerVinFixture,type DemoVehicle} from "./DealerVinFixture";
import {DealerCommandShell,type DealerSection} from "./DealerCommandShell";
import {DealerInventoryFixture,inventoryRows,type InventoryFilter as Filter,type InventorySort,type InventoryLayout} from "./DealerInventoryFixture";
import {DealerPricingFixture} from "./DealerPricingFixture";
import {DealerAssignmentsFixture} from "./DealerAssignmentsFixture";
import {DealerPresentationFixture} from "./DealerPresentationFixture";
import {createSampleAssignment,changeSampleAssignee,transitionSampleAssignment,type SampleAssignment,type AssignmentDraft} from "@/lib/autospyDealer/sampleAssignments";
const vehicles:readonly DemoVehicle[]=[
 {stock:"SN7412",name:"2026 Silverado 1500 LT",year:2026,model:"Silverado 1500",trim:"LT",color:"Silver",price:49995,low:48900},
 {stock:"SN7389",name:"2026 Traverse LT",year:2026,model:"Traverse",trim:"LT",price:45265,low:44490},
 {stock:"SN2043",name:"2026 Colorado Z71",year:2026,model:"Colorado",trim:"Z71",price:41390,low:40995},
 {stock:"SN9104",name:"2026 Equinox RS",year:2026,model:"Equinox",trim:"RS",price:33845,low:33345},
 {stock:"SN5221",name:"2026 Blazer RS",year:2026,model:"Blazer",trim:"RS",price:44995,low:44995},
 {stock:"DEMO06",name:"2026 Tahoe LT",year:2026,model:"Tahoe",trim:"LT",price:59900,low:60900},
];
const money=(n:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(n);
const filters:Record<Filter,string>={all:"All sample vehicles",review:"Vehicles to review",best:"Best priced vehicles",tie:"Tied vehicles"};
export function MorningDealerFixture({artwork=[],frontEquivalence=[]}:{artwork?:readonly ArtworkAsset[];frontEquivalence?:readonly FrontEquivalence[]}={}){
 const rooftop="scranton-chevrolet-demo";
 const hero=resolveDealerArtwork({oem:"Chevrolet",rooftop,kind:"hero",cameraProfileId:cameraProfile("morning").id,vehicle:{oem:"Chevrolet",year:2026,model:"Silverado 1500",trim:"LT",color:"Silver",angle:cameraProfile("morning").angle}},artwork);
 const [active,setActive]=useState<DealerSection>("morning");
 const [filter,setFilter]=useState<Filter>("all");
 const [selected,setSelected]=useState<string|null>(null);
 const [search,setSearch]=useState("");
 const [sort,setSort]=useState<InventorySort>("default");
 const [layout,setLayout]=useState<InventoryLayout>("grid");
 const [assignments,setAssignments]=useState<SampleAssignment[]>([]);
 const assign=(draft:AssignmentDraft)=>{setAssignments(old=>createSampleAssignment(old,draft));setActive("assignments");};
 const rows=inventoryRows(vehicles,filter,search,sort);
 const selectedIndex=rows.findIndex(v=>v.stock===selected);
 const open=(f:Filter)=>{setFilter(f);setSearch("");setSort("default");setSelected(null);setActive("inventory")};
 const navigate=(s:DealerSection)=>{setActive(s);setSelected(null);if(s==="inventory"){setFilter("all");setSearch("");setSort("default");}};
 const cards=[{label:"New vehicles",value:vehicles.length,filter:"all",icon:"inventory"},{label:"Vehicles to review",value:vehicles.filter(v=>v.price>v.low).length,filter:"review",icon:"pricing"},{label:"Best priced",value:vehicles.filter(v=>v.price<v.low).length,filter:"best",icon:"rank"},{label:"Tied vehicles",value:vehicles.filter(v=>v.price===v.low).length,filter:"tie",icon:"competitors"}] as const;
 return <DealerCommandShell dealerName="Scranton Chevrolet of Norwich" oem="Chevrolet" active={active} onNavigate={navigate} rooftop={rooftop} artwork={artwork} sample>
 {active==="morning"?<>
 <section className="mb-6 rounded-xl border border-[#DCE1E6] bg-[#F7F6F2] p-6 md:flex md:items-center md:justify-between md:gap-6"><div>
 <p className="text-xs font-semibold uppercase tracking-widest text-[#925400]">Chevrolet reference workspace</p>
 <h1 className="mt-2 font-serif text-4xl font-bold md:text-5xl">Morning AutoSpy</h1>
 <p className="mt-2 text-slate-600">Your Daily Inventory &amp; Competitive Market Report</p>
 <p className="mt-4 text-sm text-slate-600">Illustrative inventory · No live market feed connected</p></div>{hero&&<img src={hero.url} alt="Illustrative silver Chevrolet Silverado 1500 LT" className="mt-4 max-h-48 w-full object-contain md:mt-0 md:w-2/5"/>}
 </section>
 <div className="grid grid-cols-2 gap-3 xl:grid-cols-6">
 {cards.map(c=><button key={c.filter} onClick={()=>open(c.filter)} className="rounded-xl border border-[#DCE1E6] bg-white p-4 text-left hover:border-[#C6A252] focus-visible:outline focus-visible:outline-2"><img src={`/autospy/dealer/icons/${c.icon}.svg`} alt="" className="mb-2 h-6 w-6"/><strong className="block text-3xl tabular-nums">{c.value}</strong><span className="text-sm">{c.label}</span></button>)}
 {["Competitor price changes","Market coverage"].map(label=><div key={label} className="rounded-xl border border-[#DCE1E6] p-4"><strong className="block text-3xl">—</strong><span className="text-sm">{label}</span><p className="text-xs text-slate-500">Not connected</p></div>)}
 </div>
 <div className="mt-6 grid gap-4 xl:grid-cols-2">
 {(["review","best"] as const).map(f=><section key={f} className="rounded-xl border border-[#DCE1E6] p-4"><div className="mb-3 flex items-center justify-between gap-2"><h2 className="font-serif text-xl font-bold">{filters[f]}</h2><button className="rounded border px-3 py-1 text-sm" onClick={()=>open(f)}>View all</button></div>{vehicles.filter(v=>f==="review"?v.price>v.low:v.price<v.low).map(v=><div key={v.stock} className="flex flex-wrap items-center justify-between gap-2 border-t py-3"><div><p className="font-medium">{v.name}</p><p className="text-xs text-slate-500">{v.stock} · {money(v.price)}</p></div><span className={f==="review"?"text-red-700":"text-green-800"}>{money(Math.abs(v.price-v.low))} {f==="review"?"above":"below"}</span><button onClick={()=>{open(f);setSelected(v.stock)}} className="rounded border px-3 py-1">{f==="review"?"Review":"Feature"}</button></div>)}</section>)}
 </div></>:active==="inventory"?(selectedIndex>=0?<DealerVinFixture vehicle={rows[selectedIndex]} rooftop={rooftop} oem="Chevrolet" artwork={artwork} frontEquivalence={frontEquivalence} onBack={()=>setSelected(null)} onPrevious={selectedIndex>0?()=>setSelected(rows[selectedIndex-1].stock):undefined} onNext={selectedIndex<rows.length-1?()=>setSelected(rows[selectedIndex+1].stock):undefined} index={selectedIndex} total={rows.length}/>:<DealerInventoryFixture vehicles={vehicles} rows={rows} oem="Chevrolet" rooftop={rooftop} artwork={artwork} filter={filter} onFilter={f=>{setFilter(f);setSelected(null)}} search={search} onSearch={setSearch} sort={sort} onSort={setSort} layout={layout} onLayout={setLayout} onOpen={setSelected}/>):active==="pricing"?<DealerPricingFixture vehicles={vehicles} oem="Chevrolet" rooftop={rooftop} artwork={artwork} onAssign={assign}/>:active==="assignments"?<DealerAssignmentsFixture assignments={assignments} onAssignee={(id,role)=>setAssignments(old=>changeSampleAssignee(old,id,role))} onStatus={(id,status)=>setAssignments(old=>transitionSampleAssignment(old,id,status))} onPricing={()=>navigate("pricing")}/>:active==="presentations"?<DealerPresentationFixture vehicles={vehicles} dealerName="Scranton Chevrolet of Norwich" oem="Chevrolet" rooftop={rooftop} artwork={artwork}/>:<section><h1 className="font-serif text-3xl font-bold">Workspace under development</h1><p>This section is not connected to live data or actions.</p><button onClick={()=>navigate("morning")} className="mt-4 rounded border px-4 py-2">Back to Morning AutoSpy</button></section>}
 </DealerCommandShell>;
}
