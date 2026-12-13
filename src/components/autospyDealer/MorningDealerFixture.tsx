import {cameraProfile} from "@/lib/autospyDealer/cameraProfiles";
import {resolveDealerArtwork,type ArtworkAsset} from "@/lib/autospyDealer/artwork";
import {useState} from "react";
import {MorningOverview} from "./MorningOverview";
import type {FrontEquivalence} from "@/lib/autospyDealer/frontEquivalence";
import {DealerVinFixture,type DemoVehicle} from "./DealerVinFixture";
import {DealerCommandShell,type DealerSection} from "./DealerCommandShell";
import {DealerInventoryFixture,inventoryRows,type InventoryFilter as Filter,type InventorySort,type InventoryLayout} from "./DealerInventoryFixture";
import {DealerPricingFixture} from "./DealerPricingFixture";
import {DealerAssignmentsFixture} from "./DealerAssignmentsFixture";
import {DealerPresentationFixture} from "./DealerPresentationFixture";
import {DealerCompetitiveFixture} from "./DealerCompetitiveFixture";
import {DealerReportsFixture} from "./DealerReportsFixture";
import {defaultMonitoring,defaultReportPlan,setSampleRadius,toggleSampleCompetitor,toggleWatchedStock,setSampleReportHour,toggleSampleReportRole,captureSampleReport,type SampleReport} from "@/lib/autospyDealer/sampleMonitoring";
import {createSampleAssignment,changeSampleAssignee,transitionSampleAssignment,isOpenAssignment,type SampleAssignment,type AssignmentDraft} from "@/lib/autospyDealer/sampleAssignments";
const vehicles:readonly DemoVehicle[]=[
 {stock:"SN7412",name:"2026 Silverado 1500 LT",year:2026,model:"Silverado 1500",trim:"LT",color:"Silver",price:49995,low:48900},
 {stock:"SN7389",name:"2026 Traverse LT",year:2026,model:"Traverse",trim:"LT",price:45265,low:44490},
 {stock:"SN2043",name:"2026 Colorado Z71",year:2026,model:"Colorado",trim:"Z71",price:41390,low:40995},
 {stock:"SN9104",name:"2026 Equinox RS",year:2026,model:"Equinox",trim:"RS",price:33845,low:33345},
 {stock:"SN5221",name:"2026 Blazer RS",year:2026,model:"Blazer",trim:"RS",price:44995,low:44995},
 {stock:"DEMO06",name:"2026 Tahoe LT",year:2026,model:"Tahoe",trim:"LT",price:59900,low:60900},
];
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
 const [monitoring,setMonitoring]=useState(defaultMonitoring);
 const [reportPlan,setReportPlan]=useState(defaultReportPlan);
 const [reports,setReports]=useState<SampleReport[]>([]);
 const assign=(draft:AssignmentDraft)=>{setAssignments(old=>createSampleAssignment(old,draft));setActive("assignments");};
 const rows=inventoryRows(vehicles,filter,search,sort);
 const selectedIndex=rows.findIndex(v=>v.stock===selected);
 const open=(f:Filter)=>{setFilter(f);setSearch("");setSort("default");setSelected(null);setActive("inventory")};
 const navigate=(s:DealerSection)=>{setActive(s);setSelected(null);if(s==="inventory"){setFilter("all");setSearch("");setSort("default");}};
 return <DealerCommandShell dealerName="Scranton Chevrolet of Norwich" oem="Chevrolet" active={active} onNavigate={navigate} rooftop={rooftop} artwork={artwork} sample>
 {active==="morning"?<MorningOverview vehicles={vehicles} rooftop={rooftop} oem="Chevrolet" hero={hero} artwork={artwork} selectedCompetitorCount={monitoring.competitors.length} watchedStockCount={monitoring.watchedStocks.length} onFilter={open} onVehicle={(f,stock)=>{open(f);setSelected(stock)}} onNavigate={navigate}/>:active==="inventory"?(selectedIndex>=0?<DealerVinFixture vehicle={rows[selectedIndex]} rooftop={rooftop} oem="Chevrolet" artwork={artwork} frontEquivalence={frontEquivalence} onBack={()=>setSelected(null)} onPrevious={selectedIndex>0?()=>setSelected(rows[selectedIndex-1].stock):undefined} onNext={selectedIndex<rows.length-1?()=>setSelected(rows[selectedIndex+1].stock):undefined} index={selectedIndex} total={rows.length}/>:<DealerInventoryFixture vehicles={vehicles} rows={rows} oem="Chevrolet" rooftop={rooftop} artwork={artwork} filter={filter} onFilter={f=>{setFilter(f);setSelected(null)}} search={search} onSearch={setSearch} sort={sort} onSort={setSort} layout={layout} onLayout={setLayout} onOpen={setSelected}/>):active==="pricing"?<DealerPricingFixture vehicles={vehicles} oem="Chevrolet" rooftop={rooftop} artwork={artwork} onAssign={assign}/>:active==="assignments"?<DealerAssignmentsFixture assignments={assignments} onAssignee={(id,role)=>setAssignments(old=>changeSampleAssignee(old,id,role))} onStatus={(id,status)=>setAssignments(old=>transitionSampleAssignment(old,id,status))} onPricing={()=>navigate("pricing")}/>:active==="presentations"?<DealerPresentationFixture vehicles={vehicles} dealerName="Scranton Chevrolet of Norwich" oem="Chevrolet" rooftop={rooftop} artwork={artwork}/>:active==="competitive"?<DealerCompetitiveFixture vehicles={vehicles} monitoring={monitoring} oem="Chevrolet" onRadius={r=>setMonitoring(s=>setSampleRadius(s,r))} onCompetitor={id=>setMonitoring(s=>toggleSampleCompetitor(s,id))} onWatch={stock=>setMonitoring(s=>toggleWatchedStock(s,stock,vehicles.map(v=>v.stock)))} onOpen={stock=>{open("all");setSelected(stock)}}/>:<DealerReportsFixture plan={reportPlan} monitoring={monitoring} reports={reports} onHour={hour=>setReportPlan(s=>setSampleReportHour(s,hour))} onRole={role=>setReportPlan(s=>toggleSampleReportRole(s,role))} onWeekdays={weekdaysOnly=>setReportPlan(s=>({...s,weekdaysOnly}))} onCapture={()=>setReports(old=>captureSampleReport(old,vehicles,monitoring,reportPlan,assignments.filter(isOpenAssignment).length))} onCompetitive={()=>navigate("competitive")}/>}
 </DealerCommandShell>;
}
