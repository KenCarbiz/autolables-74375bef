import {describe,it,expect} from "vitest";
import {planInventoryPriceScenarios,type VehiclePricePolicy} from "./strategicPriceOptimizerV2";
import {fixture,vin,price,factory} from "./inventoryPositionReportV2.fixture";
const policy=(i:number,overrides:Partial<VehiclePricePolicy>={}):VehiclePricePolicy=>({
 tenantId:"t1",rooftopId:"own",oem:"INFINITI",listingInstanceId:"own-"+i,vin:vin(i),version:"p1",enabled:true,
 targetRank:2,rankBasis:"vin",ties:"strict_cutoff",minimumAdvantageCents:100,incrementCents:1000,
 minimumAdvertisedCents:4500000,maximumAdvertisedCents:6000000,maximumReductionCents:300000,maximumIncreaseCents:50000,
 verifiedCostCents:4400000,minimumGrossCents:100000,protectedStock:false,openAssignment:false,
 recoveryEnabled:false,ownRecoveryEvidenceRef:null,...overrides
});
describe("independent rooftop strategic advertised pricing",()=>{
 it.each([5,10])("models lower, hold and raise for every inventory VIN against %s selected dealers",n=>{
  const r=planInventoryPriceScenarios(fixture(n),[policy(1),policy(2,{ties:"allow"}),policy(3,{recoveryEnabled:true,ownRecoveryEvidenceRef:"own-retail-history-1",targetRank:1})]);
  expect(r.inventory).toBe(3);
  expect(r.totals).toEqual({lower:1,hold:1,raise:1,protected:0,review:0});
  expect(r.decisions[0]).toMatchObject({state:"lower",scenario:{basis:"advertised_headline",proposedAdvertisedCents:5099000,adjustmentCents:-101000,rankBefore:{position:3},rankAfter:{position:2},approvalRequired:true}});
  expect(r.decisions[1]).toMatchObject({state:"hold",scenario:null});
  expect(r.decisions[2]).toMatchObject({state:"raise",scenario:{proposedAdvertisedCents:4950000,adjustmentCents:50000,rankBefore:{position:1},rankAfter:{position:1},verifiedCashRankAfter:{position:1},modeledVehicleGrossCents:550000}});
 });
 it("honors the requested rank rather than always aiming at first place",()=>{
  const r=planInventoryPriceScenarios(fixture(),[policy(1,{targetRank:3,ties:"allow"})]);
  expect(r.decisions[0].state).toBe("hold");
  expect(r.totals.review).toBe(2);
 });
 it("distinguishes allowed ties from strict cutoffs",()=>{
  const f=fixture();
  const r=planInventoryPriceScenarios(f,[policy(2,{targetRank:1,ties:"allow"})]);
  expect(r.decisions[1].state).toBe("hold");
  const s=planInventoryPriceScenarios(f,[policy(2,{targetRank:1,ties:"strict_cutoff"})]);
  expect(s.decisions[1]).toMatchObject({state:"lower",scenario:{proposedAdvertisedCents:4999000,rankAfter:{position:1,tiedCompetitorCount:0}}});
 });
 it("does not confuse VIN rank with distinct dealership rank",()=>{
  const f=fixture();const first=f.competitors[0];
  f.competitors=[...f.competitors,{...first,evidence:{...first.evidence,vin:vin(300),listingInstanceId:"r-extra",evidenceId:"e-extra",price:price(5050000)},factory:factory(vin(300))}];
  const a=planInventoryPriceScenarios(f,[policy(1,{rankBasis:"vin"})]).decisions[0];
  const b=planInventoryPriceScenarios(f,[policy(1,{rankBasis:"dealer"})]).decisions[0];
  expect(a.scenario).toMatchObject({proposedAdvertisedCents:5049000,rankBefore:{position:4,denominatorIncludesSubject:7},rankAfter:{position:2}});
  expect(b.scenario).toMatchObject({proposedAdvertisedCents:5099000,rankBefore:{position:3,denominatorIncludesSubject:6},rankAfter:{position:2}});
 });
 it("keeps advertised rank primary and shows a distinct cash total rank",()=>{
  const f=fixture();f.subjects=f.subjects.map((s,i)=>i===0?{...s,subject:{...s.subject,price:{...price(5200000),mandatoryChargesOutsideHeadlineCents:30000,comparableTotalCents:5230000}}}:s);
  const d=planInventoryPriceScenarios(f,[policy(1,{ties:"allow"})]).decisions[0];
  expect(d).toMatchObject({state:"lower",scenario:{proposedAdvertisedCents:5100000,projectedComparableTotalCents:5130000,rankAfter:{position:2},verifiedCashRankAfter:{position:3}}});
 });
 it("caps recovery to preserve both advertised and verified cash rank",()=>{
  const f=fixture();f.subjects=f.subjects.map((s,i)=>i===2?{...s,subject:{...s.subject,price:{...price(4900000),mandatoryChargesOutsideHeadlineCents:80000,comparableTotalCents:4980000}}}:s);
  const d=planInventoryPriceScenarios(f,[policy(3,{targetRank:1,maximumIncreaseCents:300000,recoveryEnabled:true,ownRecoveryEvidenceRef:"own-history"})]).decisions[2];
  expect(d).toMatchObject({state:"raise",scenario:{proposedAdvertisedCents:4919000,projectedComparableTotalCents:4999000,rankAfter:{position:1},verifiedCashRankAfter:{position:1}}});
 });
 it("does not raise without recovery authorization and private evidence reference",()=>{
  for(const p of [policy(3,{recoveryEnabled:false,ownRecoveryEvidenceRef:"history"}),policy(3,{recoveryEnabled:true}),policy(3,{recoveryEnabled:true,ownRecoveryEvidenceRef:"   "})]){
   expect(planInventoryPriceScenarios(fixture(),[p]).decisions[2].state).toBe("hold");
  }
 });
 it("protects floor, maximum adjustment, protected stock and open work",()=>{
  for(const p of [policy(1,{verifiedCostCents:5050000}),policy(1,{maximumReductionCents:50000}),policy(1,{protectedStock:true}),policy(1,{openAssignment:true}),policy(1,{enabled:false})]){
   expect(planInventoryPriceScenarios(fixture(),[p]).decisions[0]).toMatchObject({state:"protected",scenario:null});
  }
 });
 it("requires actual cost and qualified current comparison evidence",()=>{
  expect(planInventoryPriceScenarios(fixture(),[policy(1,{verifiedCostCents:null})]).decisions[0].state).toBe("review");
  const f=fixture();f.selectedDealers=f.selectedDealers.map((d,i)=>i===0?{...d,status:"failed" as const}:d);
  expect(planInventoryPriceScenarios(f,[policy(1)]).decisions[0].state).toBe("review");
  const g=fixture();g.competitors=g.competitors.map((x,i)=>i===0?{...x,evidence:{...x.evidence,price:{...x.evidence.price,basis:"ambiguous" as const,conditionalDiscountsEmbeddedCents:null,comparableTotalCents:null}}}:x);
  expect(planInventoryPriceScenarios(g,[policy(1)]).decisions[0].state).toBe("review");
  const h=fixture();h.competitors=h.competitors.map((x,i)=>i===0?{...x,evidence:{...x.evidence,price:{...x.evidence.price,comparableTotalCents:1}}}:x);
  expect(planInventoryPriceScenarios(h,[policy(1)]).decisions[0].state).toBe("review");
 });
 it("rejects foreign or duplicate vehicle policies and unsupported rank targets",()=>{
  expect(()=>planInventoryPriceScenarios(fixture(),[policy(1,{rooftopId:"foreign"})])).toThrow("invalid_or_duplicate_price_policy_scope");
  expect(()=>planInventoryPriceScenarios(fixture(),[policy(1),policy(1)])).toThrow("invalid_or_duplicate_price_policy_scope");
  expect(planInventoryPriceScenarios(fixture(),[policy(1,{targetRank:100})]).decisions[0].state).toBe("review");
 });
 it("does not alter the underlying inventory or competitor evidence",()=>{
  const f=fixture();const original=JSON.stringify(f);
  planInventoryPriceScenarios(f,[policy(1)]);
  expect(JSON.stringify(f)).toBe(original);
 });
});
