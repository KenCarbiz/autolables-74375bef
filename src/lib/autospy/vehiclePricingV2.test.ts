import {describe,it,expect} from "vitest";
import type {FactoryInput} from "./factoryPositionV2";
import {buildVehiclePricing} from "./vehiclePricingV2";
import type {ObservationPrice} from "./contracts";
const vin="5N1AL0MM0FC123456", other="5N1AL0MM0FC123457";
const build={year:2027,make:"INFINITI",model:"QX60",trim:"LUXE",drivetrain:"AWD",powertrain:"gas",body:"SUV",options:["P1"]};
const price=(n:number):ObservationPrice=>({currency:"USD",advertisedCents:n,comparableTotalCents:n,scenario:"cash",mandatoryChargesOutsideHeadlineCents:0,conditionalDiscountsEmbeddedCents:0,basis:"verified",basisVersion:"fixture",reasons:[],governmentFeesIncluded:false});
const factory=(v:string)=>({vin:v,version:"v",buildCode:"b",optionCodes:["P1"],optionsComplete:true,verified:true});
function fixture():FactoryInput{return {
 position:{subject:{tenantId:"t",rooftopId:"own",oem:"INFINITI",listingInstanceId:"own1",vin,build,price:price(5600000)},competitors:[{evidenceId:"e1",rooftopId:"a",listingInstanceId:"l1",vin:other,build,price:price(5450000),observedAt:"2026-12-11T11:00:00Z"}],selectedDealerIds:["a"],freshDealerIds:["a"],calculatedAt:"2026-12-11T12:00:00Z"},
 subjectFactory:factory(vin),subjectMsrpCents:6000000,competitorFactory:new Map([[other,factory(other)]]),competitorMsrpCents:new Map([[other,5800000]]),maxObservationAgeMs:86400000
};}
describe("vehicle pricing evidence projection",()=>{
 it("separates headline price gap from verified factory rank",()=>{
  const r=buildVehiclePricing(fixture());
  expect(r.advertised.lowestCompetitor?.gapCents).toBe(150000);
  expect(r.advertised.rank).toBeNull();
  expect(r.verifiedFactory.rank?.position).toBe(2);
 });
 it("retains unverified advertised prices but never assigns a verified rank",()=>{
  const f=fixture();f.position.competitors[0].price={...price(5450000),basis:"ambiguous",conditionalDiscountsEmbeddedCents:null};
  const r=buildVehiclePricing(f);
  expect(r.advertised.lowestCompetitor?.offerTermsVerified).toBe(false);
  expect(r.verifiedFactory.rank).toBeNull();
 });
 it("excludes stale observations, foreign dealers, and conflicting VINs",()=>{
  const f=fixture();f.position.competitors[0].observedAt="2026-12-09T12:00:00Z";
  expect(buildVehiclePricing(f).advertised.rows).toHaveLength(0);
  const g=fixture();g.position.competitors[0].rooftopId="foreign";
  expect(buildVehiclePricing(g).advertised.rows).toHaveLength(0);
  const h=fixture();h.position.selectedDealerIds.push("b");h.position.freshDealerIds.push("b");h.position.competitors.push({...h.position.competitors[0],rooftopId:"b",evidenceId:"e2"});
  expect(buildVehiclePricing(h).coverage.conflictedVins).toBe(1);
  expect(buildVehiclePricing(h).advertised.rows).toHaveLength(0);
 });
 it("rejects excessive competitor count and mismatched subject OEM",()=>{
  const f=fixture();f.position.selectedDealerIds=Array.from({length:11},(_,i)=>"dealer"+i);
  expect(()=>buildVehiclePricing(f)).toThrow("competitor_limit_exceeded");
  const g=fixture();g.position.subject.oem="HYUNDAI";
  expect(()=>buildVehiclePricing(g)).toThrow("invalid_subject_scope");
 });
 it("keeps MSRP context separate",()=>{
  const f=fixture();f.competitorFactory=new Map([[other,{...factory(other),buildCode:"different"}]]);
  const r=buildVehiclePricing(f);
  expect(r.verifiedFactory.rank).toBeNull();
  expect(r.adjustedContext[0]?.adjustedHeadlineCents).toBe(5650000);
 });
});
