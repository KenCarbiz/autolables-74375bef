import {describe,it,expect} from "vitest";
import {buildInventoryPositionReport,type InventoryPositionInput} from "./inventoryPositionReportV2";
import type {ObservationPrice} from "./contracts";
import type {BuildEvidence} from "./intelligenceV2";
const asOf="2026-12-13T12:00:00Z", observedAt="2026-12-13T09:00:00Z",expiresAt="2026-12-14T12:00:00Z";
export const vin=(i:number)=>"5N1AL0MM0FC"+String(i).padStart(6,"0");
const build={year:2027,make:"INFINITI",model:"QX60",trim:"LUXE",drivetrain:"AWD",powertrain:"gas",body:"SUV",options:["P1"]};
export const price=(cents:number):ObservationPrice=>({currency:"USD",advertisedCents:cents,comparableTotalCents:cents,scenario:"cash",mandatoryChargesOutsideHeadlineCents:0,conditionalDiscountsEmbeddedCents:0,basis:"verified",basisVersion:"fixture",reasons:[],governmentFeesIncluded:false});
export const factory=(v:string):BuildEvidence=>({vin:v,version:"v1",buildCode:"lux-awd",optionCodes:["P1"],optionsComplete:true,verified:true});
export function fixture(n=5):InventoryPositionInput{
 const subject=(i:number,cents:number)=>({subject:{tenantId:"t1",rooftopId:"own",oem:"INFINITI",listingInstanceId:"own-"+i,vin:vin(i),build:{...build},price:price(cents)},stockNumber:"S"+i,priceObservedAt:observedAt,factory:factory(vin(i)),msrpCents:6000000});
 const selectedDealers=Array.from({length:n},(_,i)=>({rooftopId:"dealer-"+i,oem:"INFINITI",status:"fresh" as const}));
 const competitors=selectedDealers.map((d,i)=>({evidence:{evidenceId:"e-"+i,rooftopId:d.rooftopId,listingInstanceId:"r-"+i,vin:vin(100+i),build:{...build},price:price(5000000+i*100000),observedAt},factory:factory(vin(100+i)),msrpCents:6000000,availability:"active" as const,expiresAt}));
 return {tenantId:"t1",rooftopId:"own",oem:"INFINITI",asOf,maxObservationAgeMs:86400000,selectedDealers,competitors,subjects:[subject(1,5200000),subject(2,5000000),subject(3,4900000)]};
}
describe("current full-inventory competitive positioning",()=>{
 it.each([5,10])("evaluates every inventory VIN against %s dealers without change events",n=>{
  const r=buildInventoryPositionReport(fixture(n));
  expect(r.coverage).toMatchObject({state:"complete",selectedDealers:n,freshDealers:n});
  expect(r.totals).toEqual({inventory:3,ranked:3,aboveLowest:1,atLowest:1,belowLowest:1,insufficientEvidence:0,rankedPercent:100,fullSelectedCoverageRanked:3});
  expect(r.rows[0].headline).toMatchObject({ownCents:5200000,gapToLowestCents:200000,comparableVinCount:n,contributingDealerCount:n,vinRank:{position:3,denominatorIncludesSubject:n+1,tiedCount:1},dealerRank:{position:3,denominatorIncludesSubjectDealer:n+1,tiedCount:1}});
  expect(r.rows[1].headline.vinRank).toEqual({position:1,denominatorIncludesSubject:n+1,tiedCount:1});
  expect(r.rows[2].headline.gapToLowestCents).toBe(-100000);
  expect(r.rows[2].headline.vinRank?.position).toBe(1);
  expect(r.rows[0].headline.medianCompetitorCents).toBe(n===5?5200000:5450000);
 });
 it("distinguishes dealer rank from VIN rank",()=>{
  const f=fixture();const first=f.competitors[0];
  f.competitors=[...f.competitors,{...first,evidence:{...first.evidence,evidenceId:"extra",listingInstanceId:"extra",vin:vin(200),price:price(5050000)},factory:factory(vin(200))}];
  const r=buildInventoryPositionReport(f).rows[0].headline;
  expect(r.vinRank).toMatchObject({position:4,denominatorIncludesSubject:7});
  expect(r.dealerRank).toMatchObject({position:3,denominatorIncludesSubjectDealer:6});
 });
 it("keeps every inventory row when subject price or exact build is unknown",()=>{
  const f=fixture();f.subjects=f.subjects.map((r,i)=>i===0?{...r,priceObservedAt:null}:i===1?{...r,factory:null}:{...r,subject:{...r.subject,build:{...build,trim:"UNKNOWN"}}});
  const r=buildInventoryPositionReport(f);
  expect(r.totals).toMatchObject({inventory:3,ranked:0,insufficientEvidence:3,rankedPercent:0});
  expect(r.rows.every(x=>x.headline.vinRank===null)).toBe(true);
  expect(r.rows[0].reasons).toContain("subject_price_not_current");
 });
 it("excludes stale, expired, unavailable, unselected, wrong-OEM, conditional, different-build and own inventory",()=>{
  const f=fixture(10);f.competitors=f.competitors.map((r,i)=>{
   switch(i){
    case 0:return {...r,evidence:{...r.evidence,observedAt:"2026-12-10T12:00:00Z"}};
    case 1:return {...r,expiresAt:asOf};
    case 2:return {...r,availability:"unknown" as const};
    case 3:return {...r,evidence:{...r.evidence,rooftopId:"not-selected"}};
    case 4:return {...r,evidence:{...r.evidence,build:{...build,make:"NISSAN"}}};
    case 5:return {...r,evidence:{...r.evidence,price:{...r.evidence.price,conditionalDiscountsEmbeddedCents:200000}}};
    case 6:return {...r,factory:{...r.factory!,optionCodes:["OTHER"]}};
    case 7:return {...r,evidence:{...r.evidence,vin:vin(1)},factory:factory(vin(1))};
    case 8:return {...r,evidence:{...r.evidence,build:{...build,drivetrain:"FWD"}}};
    default:return r;
   }
  });
  const r=buildInventoryPositionReport(f).rows[0];
  expect(r.headline.offers.map(o=>o.rooftopId)).toEqual(["dealer-9"]);
  expect(r.headline.vinRank?.denominatorIncludesSubject).toBe(2);
 });
 it("withholds conflicting duplicates",()=>{
  const f=fixture();const first=f.competitors[0];f.competitors=[...f.competitors,{...first,evidence:{...first.evidence,evidenceId:"conflict",rooftopId:"dealer-1",price:price(100000)}}];
  const r=buildInventoryPositionReport(f);
  expect(r.coverage.excludedDuplicateOrAmbiguousVins).toBe(1);
  expect(r.rows[0].headline.offers.some(x=>x.vin===first.evidence.vin)).toBe(false);
 });
 it("labels partial and insufficient dealer selections",()=>{
  const f=fixture();f.selectedDealers=f.selectedDealers.map((d,i)=>i===0?{...d,status:"failed" as const}:d);
  const r=buildInventoryPositionReport(f);
  expect(r.coverage.state).toBe("partial");
  expect(r.rows[0].headline.rankScope).toBe("observed_subset");
  expect(r.totals.fullSelectedCoverageRanked).toBe(0);
  expect(buildInventoryPositionReport(fixture(4)).coverage.state).toBe("setup_incomplete");
 });
 it("keeps advertised headline terms separate from verified cash price",()=>{
  const f=fixture();f.competitors=f.competitors.map((x,i)=>i===0?{...x,evidence:{...x.evidence,price:{...x.evidence.price,basis:"ambiguous" as const,conditionalDiscountsEmbeddedCents:null,comparableTotalCents:null}}}:x);
  const r=buildInventoryPositionReport(f).rows[0];
  expect(r.headline.lowestCompetitor).toMatchObject({advertisedCents:5000000,offerTermsVerified:false});
  expect(r.reasons).toContain("headline_offer_terms_unverified");
  expect(r.verifiedFactory?.lowestCompetitorComparableCents).toBe(5100000);
 });
 it("rejects duplicate or cross-rooftop subjects and wrong OEM selections",()=>{
  const f=fixture();expect(()=>buildInventoryPositionReport({...f,subjects:[...f.subjects,f.subjects[0]]})).toThrow("invalid_or_duplicate_subject_scope");
  expect(()=>buildInventoryPositionReport({...f,subjects:[{...f.subjects[0],subject:{...f.subjects[0].subject,rooftopId:"foreign"}}]})).toThrow("invalid_or_duplicate_subject_scope");
  expect(()=>buildInventoryPositionReport({...f,selectedDealers:[{rooftopId:"nissan",oem:"NISSAN",status:"fresh"}]})).toThrow("invalid_selected_dealer_scope");
  expect(()=>buildInventoryPositionReport(fixture(11))).toThrow("competitor_limit_exceeded");
 });
 it("reports empty inventory with no measured coverage",()=>{
  expect(buildInventoryPositionReport({...fixture(),subjects:[]}).totals.rankedPercent).toBeNull();
 });
});
