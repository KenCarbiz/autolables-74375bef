import {describe,it,expect,vi,afterEach} from "vitest";
import {render,screen,fireEvent,within,act,cleanup} from "@testing-library/react";
import {LiveChevroletDashboardCandidate} from "./LiveChevroletDashboardCandidate";
const scope={tenantId:"tenant-a",rooftopId:"store-a",oem:"CHEVROLET"};
const userId="manager-a";
function report(s=scope){
 const at=Date.now(),observed=new Date(at-1000).toISOString();
 return {schema:"autospy-live-dashboard-candidate/1",scope:s,asOf:new Date(at).toISOString(),validUntil:new Date(at+15000).toISOString(),strategicRecommendations:"not_authorized",unclassifiedOwnInventory:1,
 totals:{inventory:1,ranked:1,aboveLowest:1,atLowest:0,belowLowest:0,insufficientEvidence:0},
 coverage:{state:"partial",freshDealers:4,selectedDealers:5},dealerNames:{"dealer-a":"Authorized competitor"},
 rows:[{listingInstanceId:"listing-a",stockNumber:"CHEVY-01",vin:"1GCZZZZ00T0000001",year:2026,model:"Silverado 1500",trim:"LT",ownAdvertisedCents:4999500,priceObservedAt:observed,subjectPriceCurrent:true,position:"above_lowest",
 headline:{lowestCompetitor:{advertisedCents:4899500},dealerRank:{position:2,denominatorIncludesSubjectDealer:2},gapToLowestCents:100000,comparableVinCount:1,contributingDealerCount:1,rankScope:"observed_subset",
 offers:[{evidenceId:"e1",rooftopId:"dealer-a",vin:"1GCZZZZ00T0000002",advertisedCents:4899500,offerTermsVerified:false}]},reasons:["partial"]}]};
}
afterEach(()=>{cleanup();vi.useRealTimers();});
describe("live Chevrolet dashboard candidate",()=>{
 it("renders authorized prices and partial coverage, searches and expands competitors",async()=>{
  const load=vi.fn(async()=>report());render(<LiveChevroletDashboardCandidate scope={scope} userId={userId} load={load}/>);
  expect(await screen.findByText("CHEVY-01")).toBeTruthy();
  expect(screen.getByText("#2 of 2")).toBeTruthy();
  expect(screen.getByText(/Selected competitor coverage is partial/)).toBeTruthy();
  expect(screen.getByText(/additional new inventory records/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Compare dealers — CHEVY-01"}));
  expect(screen.getByText(/Authorized competitor/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Find vehicle"),{target:{value:"not-present"}});
  expect(screen.getByText("0 of 1 Chevrolet vehicles shown")).toBeTruthy();
 });
 it("does not substitute a sample or previous report on errors",async()=>{
  const load=vi.fn(async()=>{throw Error("unavailable")});render(<LiveChevroletDashboardCandidate scope={scope} userId={userId} load={load}/>);
  expect(await screen.findByText(/No sample data or previous report/)).toBeTruthy();
  expect(screen.queryByText("CHEVY-01")).toBeNull();
 });
 it("drops a previous rooftop report immediately on scope change",async()=>{
  const load=vi.fn(async()=>report());
  const r=render(<LiveChevroletDashboardCandidate scope={scope} userId={userId} load={load}/>);
  expect(await screen.findByText("CHEVY-01")).toBeTruthy();
  r.rerender(<LiveChevroletDashboardCandidate scope={{...scope,rooftopId:"store-b"}} userId={userId} load={load}/>);
  expect(screen.queryByText("CHEVY-01")).toBeNull();
  expect(await screen.findByText(/No sample data or previous report/)).toBeTruthy();
 });
 it("discards expired data and requires authorized refresh",async()=>{
  vi.useFakeTimers();
  const load=vi.fn(async()=>report());render(<LiveChevroletDashboardCandidate scope={scope} userId={userId} load={load}/>);
  await act(async()=>{await Promise.resolve();await Promise.resolve();});
  expect(screen.getByText("CHEVY-01")).toBeTruthy();
  act(()=>{vi.advanceTimersByTime(15001);});
  expect(screen.queryByText("CHEVY-01")).toBeNull();
  expect(screen.getByText(/Report expired/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Refresh authorized report"}));
  await act(async()=>{await Promise.resolve();await Promise.resolve();});
  expect(screen.getByText("CHEVY-01")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(2);
 });
});
