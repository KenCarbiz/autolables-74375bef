import type {InventoryPositionInput} from "../autospy/inventoryPositionReportV2";
import {buildInventoryPositionReport} from "../autospy/inventoryPositionReportV2";
import {planInventoryPortfolio,type PortfolioInventoryAge,type PortfolioPolicy} from "../autospy/inventoryPortfolioStrategyV2";
import type {VehiclePricePolicy} from "../autospy/strategicPriceOptimizerV2";
import type {ObservationPrice} from "../autospy/contracts";
import type {BuildEvidence} from "../autospy/intelligenceV2";
import {SAMPLE_COMPETITORS} from "./sampleMonitoring";
import {validAge} from "./inventoryAge";

// Chevrolet is the first presentation OEM. Everything in this adapter,
// including VIN-shaped identifiers, equipment, costs and observed prices,
// is invented for the OFFLINE demo. Never admit these rows to a live API.
const scope={tenantId:"fictional-chevrolet-demo",rooftopId:"scranton-chevrolet-demo",oem:"Chevrolet"};
const asOf="2026-12-13T12:00:00Z",observedAt="2026-12-13T10:00:00Z",expiresAt="2026-12-14T12:00:00Z";
export const CHEVROLET_DEMO_DEALERS=SAMPLE_COMPETITORS.slice(0,5).map(d=>d.id);
type Vehicle={stock:string;year:number;model:string;trim:string;price:number;low:number;daysInInventory?:number};
const vin=(n:number)=>"1GCZZZZ00T"+String(n).padStart(7,"0");
const cash=(n:number):ObservationPrice=>({currency:"USD",advertisedCents:n,comparableTotalCents:n,scenario:"cash",mandatoryChargesOutsideHeadlineCents:0,conditionalDiscountsEmbeddedCents:0,basis:"verified",basisVersion:"fictional-demo",reasons:[],governmentFeesIncluded:false});
const profiles:Record<string,{body:string;drivetrain:string;powertrain:string}>={
 "Silverado 1500":{body:"crew cab short bed",drivetrain:"4WD",powertrain:"gas V8"},
 "Colorado":{body:"crew cab short bed",drivetrain:"4WD",powertrain:"gas turbo"},
 "Equinox":{body:"SUV",drivetrain:"AWD",powertrain:"gas turbo"},
 "Traverse":{body:"SUV",drivetrain:"AWD",powertrain:"gas turbo"},
 "Blazer":{body:"SUV",drivetrain:"AWD",powertrain:"gas V6"},
 "Tahoe":{body:"SUV",drivetrain:"4WD",powertrain:"gas V8"}
};
const offsets=[0,350,700,1400,1900,250,1050,1600,2200,2700];

export function buildChevroletDemoDailyPosition(vehicles:readonly Vehicle[],selectedIds:readonly string[],options:{recoveryEnabled:boolean;openStocks:readonly string[]}){
 const allowed=new Set(SAMPLE_COMPETITORS.map(d=>d.id));
 if(new Set(selectedIds).size!==selectedIds.length||selectedIds.some(id=>!allowed.has(id)))throw Error("invalid_demo_competitor_selection");
 const selected=new Set(selectedIds);
 const subjects:InventoryPositionInput["subjects"][number][]=[];
 const competitors:InventoryPositionInput["competitors"][number][]=[];
 const policies:VehiclePricePolicy[]=[];
 const ages:PortfolioInventoryAge[]=[];
 for(const [i,v] of vehicles.entries()){
  const id="sample-"+v.stock,ownVin=vin(i+1),p=profiles[v.model];
  if(!p||!Number.isSafeInteger(v.price*100)||!Number.isSafeInteger(v.low*100))throw Error("invalid_chevrolet_demo_vehicle");
  const build={year:v.year,make:scope.oem,model:v.model,trim:v.trim,...p,options:["SAMPLE-EQUIPMENT"]};
  const factory=(id:string):BuildEvidence=>({vin:id,version:"fictional-demo-1",buildCode:JSON.stringify(build),optionCodes:build.options,verified:true,optionsComplete:true});
  subjects.push({subject:{...scope,listingInstanceId:id,vin:ownVin,build,price:cash(v.price*100)},stockNumber:v.stock,priceObservedAt:observedAt,factory:factory(ownVin),msrpCents:(v.price+5000)*100});
  for(const [j,dealer] of SAMPLE_COMPETITORS.entries()){
   if(!selected.has(dealer.id))continue;
   const otherVin=vin(1000+i*20+j);
   competitors.push({evidence:{evidenceId:"fictional-"+id+"-"+dealer.id,listingInstanceId:"fictional-listing-"+i+"-"+j,rooftopId:dealer.id,vin:otherVin,build:{...build},price:cash((v.low+offsets[j])*100),observedAt},factory:factory(otherVin),msrpCents:(v.price+5000)*100,availability:"active",expiresAt});
  }
  policies.push({...scope,listingInstanceId:id,vin:ownVin,version:"fictional-demo-policy-1",enabled:true,targetRank:v.model==="Tahoe"?1:3,rankBasis:"dealer",ties:"allow",minimumAdvantageCents:100,incrementCents:1000,minimumAdvertisedCents:(v.price-3000)*100,maximumAdvertisedCents:(v.price+1500)*100,maximumReductionCents:200000,maximumIncreaseCents:50000,verifiedCostCents:(v.price-4000)*100,minimumGrossCents:100000,protectedStock:false,openAssignment:options.openStocks.includes(v.stock),recoveryEnabled:options.recoveryEnabled&&v.model==="Tahoe",ownRecoveryEvidenceRef:v.model==="Tahoe"?"fictional-own-history":null});
  if(validAge(v.daysInInventory))ages.push({...scope,listingInstanceId:id,vin:ownVin,daysInInventory:v.daysInInventory,admissionEvidenceRef:"fictional-admission-"+id});
 }
 const input:InventoryPositionInput={...scope,asOf,maxObservationAgeMs:86400000,subjects,competitors,selectedDealers:SAMPLE_COMPETITORS.filter(d=>selected.has(d.id)).map(d=>({rooftopId:d.id,oem:scope.oem,status:"fresh"}))};
 const portfolioPolicy:PortfolioPolicy={...scope,version:"fictional-demo-objectives-1",enabled:true,rankBasis:"dealer",goals:[{scope:{kind:"inventory"},percent:80,minimum:null,rankLimit:3,includeTies:true}],maximumAggregateReductionCents:300000,maximumAggregateIncreaseCents:100000,maximumChangedVehicles:6};
 return {position:buildInventoryPositionReport(input),portfolio:planInventoryPortfolio(input,policies,ages,portfolioPolicy),dealers:SAMPLE_COMPETITORS.filter(d=>selected.has(d.id))};
}
export type ChevroletDailyPosition=ReturnType<typeof buildChevroletDemoDailyPosition>;
