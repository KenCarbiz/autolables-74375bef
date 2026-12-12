import {describe,it,expect} from "vitest";
import {computeFactoryPosition,type FactoryInput} from "./factoryPositionV2";
import type {ObservationPrice} from "./contracts";
const vin="5N1AL0MM0FC123456", other="5N1AL0MM0FC123457";
const build={year:2027,make:"INFINITI",model:"QX60",trim:"LUXE",drivetrain:"AWD",powertrain:"gas",body:"SUV",options:["P1"]};
const price=(n:number):ObservationPrice=>({currency:"USD",advertisedCents:n,comparableTotalCents:n,scenario:"cash",mandatoryChargesOutsideHeadlineCents:0,conditionalDiscountsEmbeddedCents:0,basis:"verified",basisVersion:"fixture",reasons:[],governmentFeesIncluded:false});
const factory=(v:string)=>({vin:v,version:"v",buildCode:"b",optionCodes:["P1"],optionsComplete:true,verified:true});
function fixture():FactoryInput{return {
 position:{subject:{tenantId:"t",rooftopId:"own",oem:"INFINITI",listingInstanceId:"own1",vin,build,price:price(5600000)},competitors:[{evidenceId:"e1",rooftopId:"a",listingInstanceId:"l1",vin:other,build,price:price(5450000),observedAt:"2026-12-11T11:00:00Z"}],selectedDealerIds:["a"],freshDealerIds:["a"],calculatedAt:"2026-12-11T12:00:00Z"},
 subjectFactory:factory(vin),subjectMsrpCents:6000000,competitorFactory:new Map([[other,factory(other)]]),competitorMsrpCents:new Map([[other,5800000]]),maxObservationAgeMs:86400000
};}
describe("factory-certified comparison V2",()=>{
 it("ranks only verified identical builds and cash offers",()=>{
  const result=computeFactoryPosition(fixture());
  expect(result.exactPosition.gapCents).toBe(150000);
  expect(result.exactPosition.rank?.position).toBe(2);
  expect(result.exactPosition.matchTier).toBe("exact_build");
  expect(result.adjustedContext).toHaveLength(0);
 });
 it("separates adjusted context from the exact ranking",()=>{
  const f=fixture();f.competitorFactory=new Map([[other,{...factory(other),buildCode:"different"}]]);
  const result=computeFactoryPosition(f);
  expect(result.exactPosition.rank).toBeNull();
  expect(result.adjustedContext[0]?.adjustedHeadlineCents).toBe(5650000);
 });
 it("excludes ambiguous offers, stale observations and duplicate VINs",()=>{
  const a=fixture();a.position.competitors[0].price={...price(5450000),conditionalDiscountsEmbeddedCents:null,basis:"ambiguous"};
  expect(computeFactoryPosition(a).exactPosition.rank).toBeNull();
  const b=fixture();b.position.competitors[0].observedAt="2026-12-09T12:00:00Z";
  expect(computeFactoryPosition(b).exclusions[0].reason).toBe("stale_observation");
  const c=fixture();c.position.competitors.push({...c.position.competitors[0],evidenceId:"e2"});
  expect(computeFactoryPosition(c).exactPosition.rank).toBeNull();
 });
 it("never ranks foreign dealers",()=>{
  const f=fixture();f.position.competitors[0].rooftopId="foreign";
  expect(computeFactoryPosition(f).exactPosition.rank).toBeNull();
 });
});
