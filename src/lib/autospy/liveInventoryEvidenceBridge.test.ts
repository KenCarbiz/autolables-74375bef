import {describe,it,expect} from "vitest";
import {projectLiveChevroletEvidence} from "./liveInventoryEvidenceBridge";
import {price,factory} from "./inventoryPositionReportV2.fixture";
const scope={tenantId:"tenant",rooftopId:"own",oem:"CHEVROLET"};
const now=new Date("2026-12-13T12:00:00Z"),observed="2026-12-13T10:00:00Z",expires="2026-12-14T00:00:00Z";
const vin=(i:number)=>"1GCZZZZ00T"+String(i).padStart(7,"0");
const build={year:2026,make:"CHEVROLET",model:"Silverado 1500",trim:"LT",drivetrain:"4WD",powertrain:"gas V8",body:"crew cab short bed"};
function packet(n=5){
 const selectedDealers=Array.from({length:n},(_,i)=>({rooftopId:"r"+i,name:"Synthetic competitor "+i,oem:scope.oem,status:"fresh"}));
 return {state:"ready",schema:"autospy-live-evidence-candidate/1",scope:{...scope},asOf:now.toISOString(),licenseExpiresAt:expires,watchlistVersion:1,unclassifiedOwnInventory:0,
 selectedDealers,own:[5200000,5000000,4900000].map((advertisedCents,i)=>({listingId:"own"+i,vin:vin(i+1),stockNumber:"S"+i,ymm:"2026 Chevrolet Silverado 1500",trim:"LT",rawBuild:{...build},advertisedCents,priceBasis:"advertised_cash",priceObservedAt:observed,priceExpiresAt:expires,factory:factory(vin(i+1)),factoryExpiresAt:expires})),
 competitors:selectedDealers.map((d,i)=>({evidence:{evidenceId:"obs"+i,rooftopId:d.rooftopId,listingInstanceId:"list"+i,vin:vin(100+i),build:{...build},price:price(5000000+i*100000),observedAt:observed},factory:factory(vin(100+i)),factoryExpiresAt:expires,msrpCents:6000000,availability:"active",expiresAt:expires}))};
}
describe("live Chevrolet evidence bridge (synthetic input)",()=>{
 it.each([5,10])("ranks all inventory from %s selected competitors without relying on changes",n=>{
  const r=projectLiveChevroletEvidence(packet(n),scope,now);
  expect(r.report.totals).toMatchObject({inventory:3,aboveLowest:1,atLowest:1,belowLowest:1,ranked:3});
  expect(r.report.rows[0].headline.dealerRank).toMatchObject({position:3,denominatorIncludesSubjectDealer:n+1});
  expect(r.report.rows[0].reasons).toContain("headline_offer_terms_unverified");
  expect(r.strategicRecommendations).toBe("not_authorized");
 });
 it("retains unranked own VINs when source evidence expires, is conditional or build is missing",()=>{
  const p=packet();p.own[0].priceExpiresAt=now.toISOString();p.own[1].priceBasis="conditional";p.own[2].factoryExpiresAt=now.toISOString();
  expect(projectLiveChevroletEvidence(p,scope,now).report.totals).toMatchObject({inventory:3,ranked:0,insufficientEvidence:3});
 });
 it("rejects expired licensing, future or old snapshots, wrong scope and malformed data",()=>{
  for(const p of [{...packet(),licenseExpiresAt:now.toISOString()},{...packet(),asOf:"2026-12-13T12:01:00Z"},{...packet(),asOf:"2026-12-13T11:54:00Z"},{...packet(),scope:{...scope,rooftopId:"sibling"}},{...packet(),own:null}]){
   expect(()=>projectLiveChevroletEvidence(p,scope,now)).toThrow("invalid_live_evidence_packet");
  }
 });
 it("does not accept evidence for unselected, failed or wrong-OEM dealers",()=>{
  const p=packet();p.competitors[0].evidence.rooftopId="foreign";
  expect(()=>projectLiveChevroletEvidence(p,scope,now)).toThrow("invalid_live_evidence_packet");
  const q=packet();q.selectedDealers[0].status="failed";
  expect(()=>projectLiveChevroletEvidence(q,scope,now)).toThrow("invalid_live_evidence_packet");
  const r=packet();r.competitors[0].evidence.build.make="FORD";
  expect(()=>projectLiveChevroletEvidence(r,scope,now)).toThrow("invalid_live_evidence_packet");
 });
 it("shows partial selected coverage and unclassified inventory explicitly",()=>{
  const p=packet();p.selectedDealers[0].status="pending";p.competitors.shift();p.unclassifiedOwnInventory=2;
  const r=projectLiveChevroletEvidence(p,scope,now);
  expect(r.report.coverage.state).toBe("partial");
  expect(r.report.rows[0].headline.rankScope).toBe("observed_subset");
  expect(r.inventoryClassificationComplete).toBe(false);
  expect(r.unclassifiedOwnInventory).toBe(2);
 });
 it("rejects conditional competitor offers and expired factory evidence",()=>{
  const p=packet();p.competitors[0].evidence.price.conditionalDiscountsEmbeddedCents=100000;p.competitors[1].factoryExpiresAt=now.toISOString();
  const r=projectLiveChevroletEvidence(p,scope,now);
  expect(r.report.rows[0].headline.comparableVinCount).toBe(3);
 });
});

describe("INFINITI evidence: certified on trim and prices, not decoder option codes",()=>{
 it("never yields an exact build from INFINITI factory evidence",()=>{
  const inf={...scope,oem:"INFINITI"};
  const raw=JSON.parse(JSON.stringify(packet(5)).replace(/CHEVROLET/g,"INFINITI").replace(/Chevrolet Silverado 1500/g,"INFINITI QX60"));
  const chevy=projectLiveChevroletEvidence(packet(5),scope,now);
  const r=projectLiveChevroletEvidence(raw,inf,now);
  expect(chevy.report.totals.ranked).toBe(3);
  expect(r.report.totals.ranked).toBe(0);
  expect(r.report.rows.every(row=>row.headline.comparableVinCount===0)).toBe(true);
 });
});

