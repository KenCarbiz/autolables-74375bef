import {DailyDecisionsPanel} from "./DailyDecisionsPanel";
import {planSampleDailyDecisions,type DailyProposal} from "@/lib/autospyDealer/dailyDecisions";
import {DEFAULT_SAMPLE_RECOVERY_POLICY} from "@/lib/autospyDealer/grossRecovery";
import {SILVERADO_SAMPLE_LADDER,SILVERADO_SAMPLE_GUARDRAILS} from "@/lib/autospyDealer/sampleRankMoves";
import {parseSamplePrice} from "@/lib/autospyDealer/samplePricing";
import {SalesObjectivesPanel,SalesObjectivesSettings} from "./SalesObjectivesPanel";
import type {SalesObjective} from "@/lib/autospyDealer/salesObjectives";
import {defaultHistoryPreferences,sampleHistoricalSellThrough} from "@/lib/autospyDealer/historicalSellThrough";
import {cameraProfile} from "@/lib/autospyDealer/cameraProfiles";
import {resolveDealerArtwork,type ArtworkAsset} from "@/lib/autospyDealer/artwork";
import {useState} from "react";
import {MorningOverview} from "./MorningOverview";
import {ChevroletDailyPositionPanel} from "./ChevroletDailyPositionPanel";
import {buildChevroletDemoDailyPosition,CHEVROLET_DEMO_DEALERS} from "@/lib/autospyDealer/chevroletDailyPositionDemo";
import {MarketLeadershipPanel} from "./MarketLeadershipPanel";
import {sampleLeadershipInventory,defaultSampleLeadershipTargets} from "@/lib/autospyDealer/sampleLeadership";
import {summarizeLeadership,evaluateLeadershipPolicies,rankLimit,minimumAgeDays,type LeadershipScope} from "@/lib/autospyDealer/marketLeadership";
import type {FrontEquivalence} from "@/lib/autospyDealer/frontEquivalence";
import {DealerVinFixture,type DemoVehicle,type VinFocusSection} from "./DealerVinFixture";
import {DealerCommandShell,type DealerSection} from "./DealerCommandShell";
import {DealerInventoryFixture,inventoryRows,type InventoryFilter as Filter,type InventorySort,type InventoryLayout,emptyInventorySelection} from "./DealerInventoryFixture";
import {DealerPricingFixture} from "./DealerPricingFixture";
import {defaultSmartPricePreferences} from "@/lib/autospyDealer/smartPricePreferences";
import {DealerAssignmentsFixture} from "./DealerAssignmentsFixture";
import {DealerPresentationFixture} from "./DealerPresentationFixture";
import {DealerCompetitiveFixture} from "./DealerCompetitiveFixture";
import {DealerReportsFixture} from "./DealerReportsFixture";
import {defaultMonitoring,defaultReportPlan,setSampleRadius,toggleSampleCompetitor,toggleWatchedStock,setSampleReportHour,toggleSampleReportRole,captureSampleReport,type SampleReport} from "@/lib/autospyDealer/sampleMonitoring";
import {createSampleAssignment,applySampleAssignmentCommand,isOpenAssignment,type SampleAssignment,type AssignmentDraft} from "@/lib/autospyDealer/sampleAssignments";
const vehicles:readonly DemoVehicle[]=[
 {stock:"SN7412",name:"2026 Silverado 1500 LT",year:2026,model:"Silverado 1500",trim:"LT",color:"Silver",price:49995,low:48900,daysInInventory:87},
 {stock:"SN7389",name:"2026 Traverse LT",year:2026,model:"Traverse",trim:"LT",price:45265,low:44490,daysInInventory:34},
 {stock:"SN2043",name:"2026 Colorado Z71",year:2026,model:"Colorado",trim:"Z71",price:41390,low:40995,daysInInventory:121},
 {stock:"SN9104",name:"2026 Equinox RS",year:2026,model:"Equinox",trim:"RS",price:33845,low:33345,daysInInventory:18},
 {stock:"SN5221",name:"2026 Blazer RS",year:2026,model:"Blazer",trim:"RS",price:44995,low:44995,daysInInventory:63},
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
 const [selection,setSelection]=useState(emptyInventorySelection);
 const [vinFocus,setVinFocus]=useState<VinFocusSection>("overview");
 const [actionStock,setActionStock]=useState<string|null>(null);
 const [dailyProposal,setDailyProposal]=useState<DailyProposal|undefined>(undefined);
 const [deferredStocks,setDeferredStocks]=useState<string[]>([]);
 const [recoveryEnabled,setRecoveryEnabled]=useState(false);
 const [pricePreferences,setPricePreferences]=useState(defaultSmartPricePreferences);
 const [leadershipTargets,setLeadershipTargets]=useState(defaultSampleLeadershipTargets);
 const [leadershipOpen,setLeadershipOpen]=useState(false);
 const [marketAgeEnabled,setMarketAgeEnabled]=useState(false);
 const [historyPreferences,setHistoryPreferences]=useState(defaultHistoryPreferences);
 const [salesObjectives,setSalesObjectives]=useState<SalesObjective[]>([]);
 const slowMovers=vehicles.flatMap(vehicle=>{const h=sampleHistoricalSellThrough(vehicle,historyPreferences);return h.state==="available"&&h.aboveP75?[{vehicle,h}]:[];});
 const leadershipInventory=sampleLeadershipInventory(vehicles);
 const strategy=evaluateLeadershipPolicies(leadershipInventory,leadershipTargets);
 const leadership=strategy.goals.filter(g=>g.target.scope.kind==="inventory"&&minimumAgeDays(g.target)===0).sort((a,b)=>rankLimit(a.target)-rankLimit(b.target))[0]?.summary??summarizeLeadership(leadershipInventory,{kind:"inventory"});
 const [assignments,setAssignments]=useState<SampleAssignment[]>([]);
 const dailyRows=planSampleDailyDecisions({stocks:leadershipInventory.map(v=>{
  const vehicle=vehicles.find(x=>x.stock===v.id)!;
  const history=sampleHistoricalSellThrough(vehicle,historyPreferences);
  const admitted=v.id==="SN7412"&&v.rank!==undefined;
  return {...v,name:vehicle.name,currentCents:Math.round(vehicle.price*100),ladder:admitted?SILVERADO_SAMPLE_LADDER:undefined,guardrails:admitted?SILVERADO_SAMPLE_GUARDRAILS:undefined,history:history.state==="available"?{count:history.count,medianDays:history.median,p75Days:history.p75,exactEquipment:true,complete:true}:undefined,openAssignment:assignments.some(a=>a.stock===v.id&&isOpenAssignment(a)),deferred:deferredStocks.includes(v.id)};
 }),goals:leadershipTargets,undercutCents:Math.round((parseSamplePrice(pricePreferences.margin)??0)*100),minimumMoveAgeDays:60,recoveryPolicy:{...DEFAULT_SAMPLE_RECOVERY_POLICY,enabled:recoveryEnabled}});
 const [monitoring,setMonitoring]=useState(()=>({...defaultMonitoring(),competitors:[...CHEVROLET_DEMO_DEALERS]}));
 const [reportPlan,setReportPlan]=useState(defaultReportPlan);
 const [reports,setReports]=useState<SampleReport[]>([]);
 const demoPosition=active==="morning"?buildChevroletDemoDailyPosition(vehicles,monitoring.competitors,{recoveryEnabled,openStocks:assignments.filter(isOpenAssignment).map(a=>a.stock)}):null;
 const assign=(draft:AssignmentDraft)=>{const at=new Date().toISOString();setAssignments(old=>createSampleAssignment(old,draft,at));setActive("assignments");};
 const rows=inventoryRows(vehicles,filter,search,sort,selection);
 const selectedIndex=rows.findIndex(v=>v.stock===selected);
 const open=(f:Filter)=>{setFilter(f);setSearch("");setSort("default");setSelection(emptyInventorySelection());setVinFocus("overview");setSelected(null);setActive("inventory")};
 const navigate=(s:DealerSection)=>{setActive(s);setSelected(null);setActionStock(null);setDailyProposal(undefined);setVinFocus("overview");if(s==="inventory"){setFilter("all");setSearch("");setSort("default");setSelection(emptyInventorySelection());}};
 const openStock=(s:"pricing"|"presentations",stock:string)=>{navigate(s);setActionStock(stock);};
 const openLeadershipScope=(scope:LeadershipScope,minAge=0)=>{open("all");setSelection({...emptyInventorySelection(),model:scope.kind==="inventory"?"":scope.model,trim:scope.kind==="trim"||scope.kind==="package"?scope.trim:"",minimumAgeDays:minAge});};
 const decisionsPanel=<DailyDecisionsPanel rows={dailyRows} onPrice={proposal=>{openStock("pricing",proposal.stock);setDailyProposal(proposal);}} onEvidence={stock=>{open("all");setSelected(stock);}} onAssignments={()=>navigate("assignments")} onHold={stock=>setDeferredStocks(old=>old.includes(stock)?old:[...old,stock])} onUndo={stock=>setDeferredStocks(old=>old.filter(s=>s!==stock))}/>;
 const leadershipPanel=<MarketLeadershipPanel inventory={leadershipInventory} targets={leadershipTargets} onTargets={setLeadershipTargets} onReview={openLeadershipScope}/>;
 return <DealerCommandShell dealerName="Scranton Chevrolet of Norwich" oem="Chevrolet" active={active} onNavigate={navigate} rooftop={rooftop} artwork={artwork} sample>
 {active==="morning"?<MorningOverview vehicles={vehicles} rooftop={rooftop} oem="Chevrolet" hero={hero} artwork={artwork} selectedCompetitorCount={monitoring.competitors.length} watchedStockCount={monitoring.watchedStocks.length} leadership={leadership} strategySummary={strategy} leadershipOpen={leadershipOpen} onLeadership={()=>setLeadershipOpen(v=>!v)} leadershipPanel={leadershipPanel} primaryPricingPanel={demoPosition?<ChevroletDailyPositionPanel data={demoPosition} onCompetitors={()=>navigate("competitive")} onRecovery={setRecoveryEnabled} recoveryEnabled={recoveryEnabled}/>:undefined} decisionsPanel={decisionsPanel} objectivesPanel={<SalesObjectivesPanel objectives={salesObjectives} onReview={()=>navigate("reports")}/>} historyPanel={historyPreferences.enabled?<section className="rounded-xl border border-[#DCE1E6] bg-white p-3"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-serif text-lg font-bold">Slow-mover review</h2><span className="text-xs text-slate-600">Illustrative historical cohort</span></div>{slowMovers.length?slowMovers.map(({vehicle,h})=><div key={vehicle.stock} className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-[#F7F6F2] p-2 text-sm"><div><strong>{vehicle.name}</strong><p className="text-xs text-slate-600">{vehicle.daysInInventory} sample days in stock · historical median {h.median.toFixed(1)} days · {h.count} synthetic sales</p></div><button type="button" onClick={()=>openStock("pricing",vehicle.stock)} className="rounded bg-[#102438] px-3 py-2 text-xs font-semibold text-white">Review slow mover {vehicle.stock}</button></div>):<p className="mt-2 text-xs text-slate-600">No sufficiently supported sample slow-mover candidates.</p>}<p className="mt-2 text-xs text-slate-600">Missing cohorts are not classified as fast or slow. Review only; no automatic discount.</p></section>:undefined} onFilter={open} onVehicle={(f,stock)=>{open(f);setSelected(stock)}} onNavigate={navigate}/>:active==="inventory"?(selectedIndex>=0?<DealerVinFixture vehicle={rows[selectedIndex]} rooftop={rooftop} oem="Chevrolet" artwork={artwork} frontEquivalence={frontEquivalence} onBack={()=>setSelected(null)} onPrevious={selectedIndex>0?()=>setSelected(rows[selectedIndex-1].stock):undefined} onNext={selectedIndex<rows.length-1?()=>setSelected(rows[selectedIndex+1].stock):undefined} index={selectedIndex} total={rows.length} focusSection={vinFocus} watched={monitoring.watchedStocks.includes(rows[selectedIndex].stock)} onWatch={()=>setMonitoring(s=>toggleWatchedStock(s,rows[selectedIndex].stock,vehicles.map(v=>v.stock)))} onPricing={()=>openStock("pricing",rows[selectedIndex].stock)} onPresentation={()=>openStock("presentations",rows[selectedIndex].stock)}/>:<DealerInventoryFixture vehicles={vehicles} rows={rows} oem="Chevrolet" rooftop={rooftop} artwork={artwork} filter={filter} onFilter={f=>{setFilter(f);setSelected(null)}} search={search} onSearch={setSearch} sort={sort} onSort={setSort} layout={layout} onLayout={setLayout} selection={selection} onSelection={s=>{setSelection(s);setSelected(null)}} onOpen={(stock,section="overview")=>{setVinFocus(section);setSelected(stock)}}/>):active==="pricing"?<DealerPricingFixture vehicles={vehicles} oem="Chevrolet" rooftop={rooftop} artwork={artwork} onAssign={assign} initialStock={actionStock??undefined} initialProposal={dailyProposal} preferences={pricePreferences} onPreferences={setPricePreferences} marketAgeEnabled={marketAgeEnabled} historyPreferences={historyPreferences}/>:active==="assignments"?<DealerAssignmentsFixture assignments={assignments} onCommand={command=>setAssignments(old=>applySampleAssignmentCommand(old,command))} onPricing={()=>navigate("pricing")}/>:active==="presentations"?<DealerPresentationFixture vehicles={vehicles} dealerName="Scranton Chevrolet of Norwich" oem="Chevrolet" rooftop={rooftop} artwork={artwork} initialStock={actionStock??undefined}/>:active==="competitive"?<DealerCompetitiveFixture vehicles={vehicles} monitoring={monitoring} oem="Chevrolet" onRadius={r=>setMonitoring(s=>setSampleRadius(s,r))} onCompetitor={id=>setMonitoring(s=>toggleSampleCompetitor(s,id))} onWatch={stock=>setMonitoring(s=>toggleWatchedStock(s,stock,vehicles.map(v=>v.stock)))} onOpen={stock=>{open("all");setSelected(stock)}}/>:<DealerReportsFixture recoveryEnabled={recoveryEnabled} onRecoveryEnabled={setRecoveryEnabled} marketAgeEnabled={marketAgeEnabled} onMarketAgeEnabled={setMarketAgeEnabled} historyPreferences={historyPreferences} onHistoryPreferences={setHistoryPreferences} leadershipPanel={leadershipPanel} objectivesSettings={<SalesObjectivesSettings objectives={salesObjectives} vehicles={vehicles} onChange={setSalesObjectives}/>} plan={reportPlan} monitoring={monitoring} reports={reports} onHour={hour=>setReportPlan(s=>setSampleReportHour(s,hour))} onRole={role=>setReportPlan(s=>toggleSampleReportRole(s,role))} onWeekdays={weekdaysOnly=>setReportPlan(s=>({...s,weekdaysOnly}))} onCapture={()=>setReports(old=>captureSampleReport(old,vehicles,monitoring,reportPlan,assignments.filter(isOpenAssignment).length))} onCompetitive={()=>navigate("competitive")}/>}
 </DealerCommandShell>;
}
