import {describe,it,expect} from "vitest";
import {planInventoryPortfolio,type PortfolioPolicy,type PortfolioInventoryAge} from "./inventoryPortfolioStrategyV2";
import {fixture,vin,price} from "./inventoryPositionReportV2.fixture";
import type {VehiclePricePolicy} from "./strategicPriceOptimizerV2";
const scope={tenantId:"t1",rooftopId:"own",oem:"INFINITI"};
const policy=(i:number,overrides:Partial<VehiclePricePolicy>={}):VehiclePricePolicy=>({
 ...scope,listingInstanceId:"own-"+i,vin:vin(i),version:"p1",enabled:true,
 targetRank:2,rankBasis:"vin",ties:"strict_cutoff",minimumAdvantageCents:100,incrementCents:1000,
 minimumAdvertisedCents:4500000,maximumAdvertisedCents:6000000,maximumReductionCents:300000,maximumIncreaseCents:50000,
 verifiedCostCents:4400000,minimumGrossCents:100000,protectedStock:false,openAssignment:false,
 recoveryEnabled:false,ownRecoveryEvidenceRef:null,...overrides
});
const ages=(values=[80,50,10]):PortfolioInventoryAge[]=>values.map((daysInInventory,i)=>({...scope,listingInstanceId:"own-"+(i+1),vin:vin(i+1),daysInInventory,admissionEvidenceRef:"scratch-admission-"+i}));
const portfolio=(overrides:Partial<PortfolioPolicy>={}):PortfolioPolicy=>({
 ...scope,version:"portfolio-1",enabled:true,rankBasis:"vin",maximumAggregateReductionCents:300000,
 maximumAggregateIncreaseCents:50000,maximumChangedVehicles:3,
 goals:[
  {scope:{kind:"inventory"},percent:100,minimum:null,rankLimit:2},
  {scope:{kind:"model",model:"QX60"},percent:100,minimum:null,rankLimit:2},
  {scope:{kind:"each-trim"},percent:null,minimum:3,rankLimit:2},
  {scope:{kind:"package",model:"QX60",trim:"LUXE",packageCode:"P1"},percent:100,minimum:null,rankLimit:2},
  {scope:{kind:"inventory"},percent:100,minimum:null,rankLimit:2,minimumAgeDays:60}
 ],...overrides
});
const policies=()=>[policy(1),policy(2,{ties:"allow"}),policy(3,{targetRank:1,recoveryEnabled:true,ownRecoveryEvidenceRef:"own-history"})];
describe("independent rooftop portfolio safeguards",()=>{
 it.each([5,10])("evaluates overlapping goals against %s selected dealers without double-counting VINs or dollars",n=>{
  const f=fixture(n);const original=JSON.stringify(f);
  const r=planInventoryPortfolio(f,policies(),ages(),portfolio());
  expect(r.gate).toBeNull();
  expect(r.inventory).toBe(3);
  expect(r.assessedForObjectives).toBe(3);
  expect(r.before.goals).toHaveLength(5);
  expect(r.before.met).toBe(0);
  expect(r.projected.met).toBe(5);
  expect(r.summary).toEqual({selectedVehicles:2,withheldVehicles:0,lower:1,raise:1,modeledAdvertisedReductionCents:101000,modeledAdvertisedIncreaseCents:50000,netModeledAdvertisedChangeCents:-51000,approvalRequired:true});
  expect(r.decisions.map(d=>d.portfolioDisposition)).toEqual(["included_in_review_batch","no_price_change_scenario","included_in_review_batch"]);
  expect(JSON.stringify(f)).toBe(original);
 });
 it("preserves unknown inventory in the denominator instead of claiming a completed objective",()=>{
  const f=fixture();f.subjects=f.subjects.map((s,i)=>i===1?{...s,priceObservedAt:null}:s);
  const r=planInventoryPortfolio(f,policies(),ages(),portfolio({goals:[{scope:{kind:"inventory"},percent:100,minimum:null,rankLimit:2}]}));
  expect(r.inventory).toBe(3);expect(r.unknownForObjectives).toBe(1);
  expect(r.before.goals[0].summary).toMatchObject({total:3,required:3,unknown:1});
  expect(r.projected.goals[0].summary).toMatchObject({total:3,required:3,wins:2,unknown:1,status:"needs-evidence"});
 });
 it("keeps reduction and recovery budgets independent, even if the net change would fit",()=>{
  const r=planInventoryPortfolio(fixture(),policies(),ages(),portfolio({maximumAggregateReductionCents:100000}));
  expect(r.summary).toMatchObject({lower:0,raise:1,modeledAdvertisedReductionCents:0,modeledAdvertisedIncreaseCents:50000});
  expect(r.decisions[0].portfolioReason).toBe("aggregate_reduction_limit");
  const s=planInventoryPortfolio(fixture(),policies(),ages(),portfolio({maximumAggregateIncreaseCents:10000}));
  expect(s.summary).toMatchObject({lower:1,raise:0,modeledAdvertisedReductionCents:101000});
  expect(s.decisions[2].portfolioReason).toBe("aggregate_increase_limit");
 });
 it("prioritizes older inventory for otherwise equivalent objective improvements within the batch cap",()=>{
  const p=[policy(1,{targetRank:1}),policy(2,{targetRank:1}),policy(3,{targetRank:1})];
  const cfg=portfolio({maximumChangedVehicles:1,goals:[{scope:{kind:"inventory"},percent:100,minimum:null,rankLimit:1}]});
  const a=planInventoryPortfolio(fixture(),p,ages(),cfg);
  expect(a.decisions[0].portfolioDisposition).toBe("included_in_review_batch");
  expect(a.decisions[1].portfolioReason).toBe("vehicle_change_limit");
  const b=planInventoryPortfolio(fixture(),p,ages([10,90,5]),cfg);
  expect(b.decisions[1].portfolioDisposition).toBe("included_in_review_batch");
 });
 it("withholds scenarios if an aging objective cannot classify the inventory",()=>{
  const r=planInventoryPortfolio(fixture(),policies(),ages().slice(0,2),portfolio());
  expect(r.gate).toBe("objective_classification_incomplete");
  expect(r.summary.selectedVehicles).toBe(0);
  expect(r.before.goals.some(g=>g.summary.unclassified>0)).toBe(true);
 });
 it("withholds scenarios when package scope is incomplete",()=>{
  const f=fixture();f.subjects=f.subjects.map((s,i)=>i===1?{...s,factory:null}:s);
  const r=planInventoryPortfolio(f,policies(),ages(),portfolio({goals:[{scope:{kind:"each-package"},percent:100,minimum:null,rankLimit:2}]}));
  expect(r.gate).toBe("objective_classification_incomplete");
  expect(r.summary.selectedVehicles).toBe(0);
 });
 it("withholds proposals for an incomplete dealer collection",()=>{
  const f=fixture();f.selectedDealers=f.selectedDealers.map((d,i)=>i===0?{...d,status:"failed" as const}:d);
  const r=planInventoryPortfolio(f,policies(),ages(),portfolio());
  expect(r.gate).toBe("incomplete_market_evidence");
  expect(r.summary.selectedVehicles).toBe(0);
  expect(r.unknownForObjectives).toBe(3);
 });
 it("requires an enabled policy and explicit objective before selecting any pricing scenario",()=>{
  for(const [cfg,reason] of [[portfolio({enabled:false}),"portfolio_disabled"],[portfolio({goals:[]}),"no_authorized_objectives"]] as const){
   const r=planInventoryPortfolio(fixture(),policies(),ages(),cfg);
   expect(r.gate).toBe(reason);expect(r.summary.selectedVehicles).toBe(0);
  }
 });
 it("keeps the same rank basis across objectives and scenarios",()=>{
  expect(()=>planInventoryPortfolio(fixture(),policies(),ages(),portfolio({rankBasis:"dealer"}))).toThrow("mixed_portfolio_rank_basis");
  const p=policies().map(x=>({...x,rankBasis:"dealer" as const}));
  const r=planInventoryPortfolio(fixture(),p,ages(),portfolio({rankBasis:"dealer"}));
  expect(r.rankBasis).toBe("dealer");expect(r.summary.selectedVehicles).toBe(2);
 });
 it("rejects duplicate and cross-rooftop policies or inventory age evidence",()=>{
  expect(()=>planInventoryPortfolio(fixture(),policies(),ages(),portfolio({tenantId:"foreign"}))).toThrow("invalid_portfolio_policy");
  expect(()=>planInventoryPortfolio(fixture(),policies(),[...ages(),ages()[0]],portfolio())).toThrow("invalid_or_duplicate_inventory_age_scope");
  expect(()=>planInventoryPortfolio(fixture(),policies(),[{...ages()[0],rooftopId:"sibling"}],portfolio())).toThrow("invalid_or_duplicate_inventory_age_scope");
  expect(()=>planInventoryPortfolio(fixture(),policies(),ages(),portfolio({goals:[portfolio().goals[0],portfolio().goals[0]]}))).toThrow("invalid_or_duplicate_leadership_policy");
 });
 it("counts no price change for protected stock or a blocked gross floor",()=>{
  const p=[policy(1,{verifiedCostCents:5050000}),policy(2,{protectedStock:true}),policy(3,{openAssignment:true})];
  const r=planInventoryPortfolio(fixture(),p,ages(),portfolio());
  expect(r.summary.selectedVehicles).toBe(0);
  expect(r.decisions.every(d=>d.state==="protected")).toBe(true);
  expect(r.summary.netModeledAdvertisedChangeCents).toBe(0);
 });
});
