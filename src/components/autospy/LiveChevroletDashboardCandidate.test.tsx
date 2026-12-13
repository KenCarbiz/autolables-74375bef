import {describe,it,expect,vi,beforeEach,afterEach} from "vitest";
import {render,screen,fireEvent,act,cleanup} from "@testing-library/react";
import {LiveChevroletDashboardCandidate} from "./LiveChevroletDashboardCandidate";
import type {LiveDashboardData} from "@/lib/autospy/liveChevroletDashboardCandidate";
const scope={tenantId:"tenant-a",rooftopId:"store-a",oem:"CHEVROLET"};
const userId="manager-a";
function report(s=scope):LiveDashboardData{
 const at=Date.now(),observed=new Date(at-1000).toISOString();
 const offer={evidenceId:"e1",rooftopId:"dealer-a",vin:"1GCZZZZ00T0000002",observedAt:observed,advertisedCents:4899500,offerTermsVerified:false};
 return {schema:"autospy-live-dashboard-candidate/1",scope:s,asOf:new Date(at).toISOString(),validUntil:new Date(at+15000).toISOString(),strategicRecommendations:"not_authorized",unclassifiedOwnInventory:1,
 totals:{inventory:1,ranked:1,aboveLowest:1,atLowest:0,belowLowest:0,insufficientEvidence:0,rankedPercent:100,fullSelectedCoverageRanked:0},
 coverage:{state:"partial",freshDealers:4,selectedDealers:5,selectedDealerIds:["dealer-a","dealer-b","dealer-c","dealer-d","dealer-e"],freshDealerIds:["dealer-a","dealer-b","dealer-c","dealer-d"],excludedDuplicateOrAmbiguousVins:0,excludedStaleUnavailableOrUnadmitted:0},dealerNames:{"dealer-a":"Authorized competitor"},
 rows:[{listingInstanceId:"listing-a",stockNumber:"CHEVY-01",vin:"1GCZZZZ00T0000001",year:2026,model:"Silverado 1500",trim:"LT",ownAdvertisedCents:4999500,priceObservedAt:observed,subjectPriceCurrent:true,position:"above_lowest",
 headline:{basis:"advertised_headline",coverage:"partial",ownCents:4999500,lowestCompetitor:offer,highestCompetitorCents:4899500,medianCompetitorCents:4899500,vinRank:{position:2,denominatorIncludesSubject:2,tiedCount:0},dealerRank:{position:2,denominatorIncludesSubjectDealer:2,tiedCount:0},gapToLowestCents:100000,comparableVinCount:1,contributingDealerCount:1,rankScope:"observed_subset",
 offers:[offer]},reasons:["partial"]}]};
}
beforeEach(()=>{vi.spyOn(document,"visibilityState","get").mockReturnValue("visible");vi.spyOn(navigator,"onLine","get").mockReturnValue(true);});
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks();});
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
 it("expires very short leases without a polling loop and allows manual retry",async()=>{
  vi.useFakeTimers();
  const load=vi.fn(async()=>{const value=report();value.validUntil=new Date(Date.parse(value.asOf)+1000).toISOString();return value;});render(<LiveChevroletDashboardCandidate scope={scope} userId={userId} load={load}/>);
  await act(async()=>{await Promise.resolve();await Promise.resolve();});
  expect(screen.getByText("CHEVY-01")).toBeTruthy();
  await act(async()=>{await vi.advanceTimersByTimeAsync(15001);});
  expect(screen.queryByText("CHEVY-01")).toBeNull();
  expect(screen.getByText(/Report expired/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Refresh authorized report"}));
  await act(async()=>{await Promise.resolve();await Promise.resolve();});
  expect(screen.getByText("CHEVY-01")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(2);
 });
 it("renews a visible report before expiry while preserving filters and expanded dealers",async()=>{
  vi.useFakeTimers();
  const load=vi.fn(async()=>report());
  render(<LiveChevroletDashboardCandidate scope={scope} userId={userId} load={load}/>);
  await act(async()=>{await Promise.resolve();});
  fireEvent.change(screen.getByLabelText("Find vehicle"),{target:{value:"CHEVY"}});
  fireEvent.change(screen.getByLabelText("Position filter"),{target:{value:"above_lowest"}});
  fireEvent.click(screen.getByRole("button",{name:"Compare dealers — CHEVY-01"}));
  await act(async()=>{await vi.advanceTimersByTimeAsync(13000);});
  expect(load).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("button",{name:"Compare dealers — CHEVY-01"}).getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText(/Authorized competitor/)).toBeTruthy();
  expect((screen.getByLabelText("Find vehicle") as HTMLInputElement).value).toBe("CHEVY");
  expect((screen.getByLabelText("Position filter") as HTMLSelectElement).value).toBe("above_lowest");
  await act(async()=>{await vi.advanceTimersByTimeAsync(2001);});
  expect(screen.getByText("CHEVY-01")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(2);
 });
 it("clears current prices immediately on renewal refusal and stops automatic retries",async()=>{
  vi.useFakeTimers();
  const load=vi.fn<(_signal:AbortSignal)=>Promise<unknown>>()
   .mockImplementationOnce(async()=>report()).mockRejectedValueOnce(Error("revoked"))
   .mockImplementation(async()=>report());
  render(<LiveChevroletDashboardCandidate scope={scope} userId={userId} load={load}/>);
  await act(async()=>{await Promise.resolve();});
  expect(screen.getByText("CHEVY-01")).toBeTruthy();
  await act(async()=>{await vi.advanceTimersByTimeAsync(13000);});
  expect(screen.queryByText("CHEVY-01")).toBeNull();
  expect(screen.getByText(/Current Chevrolet pricing evidence is unavailable/)).toBeTruthy();
  await act(async()=>{await vi.advanceTimersByTimeAsync(30000);});
  expect(load).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button",{name:"Refresh authorized report"}));
  await act(async()=>{await Promise.resolve();});
  expect(screen.getByText("CHEVY-01")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(3);
 });
 it("expires old prices during a hanging renewal without overlapping reads",async()=>{
  vi.useFakeTimers();
  const signals:AbortSignal[]=[];
  const load=vi.fn((signal:AbortSignal):Promise<unknown>=>{
   signals.push(signal);return signals.length===1?Promise.resolve(report()):new Promise(()=>{});
  });
  render(<LiveChevroletDashboardCandidate scope={scope} userId={userId} load={load}/>);
  await act(async()=>{await Promise.resolve();});
  await act(async()=>{await vi.advanceTimersByTimeAsync(13000);});
  expect(load).toHaveBeenCalledTimes(2);
  expect(screen.getByText("CHEVY-01")).toBeTruthy();
  const refresh=screen.getByRole("button",{name:"Refresh authorized report"}) as HTMLButtonElement;
  expect(refresh.disabled).toBe(true);
  fireEvent.click(refresh);
  expect(load).toHaveBeenCalledTimes(2);
  await act(async()=>{await vi.advanceTimersByTimeAsync(2001);});
  expect(screen.queryByText("CHEVY-01")).toBeNull();
  expect(screen.getByText(/Report expired/)).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(2);
  await act(async()=>{await vi.advanceTimersByTimeAsync(15000);});
  expect(signals[1].aborted).toBe(true);
  expect(load).toHaveBeenCalledTimes(2);
  expect((screen.getByRole("button",{name:"Refresh authorized report"}) as HTMLButtonElement).disabled).toBe(false);
 });
 it.each(["hidden","offline"] as const)("stops renewal while %s and requires a fresh read to resume",async(mode)=>{
  vi.useFakeTimers();
  const visibility=vi.spyOn(document,"visibilityState","get"),online=vi.spyOn(navigator,"onLine","get");
  const load=vi.fn(async()=>report());
  render(<LiveChevroletDashboardCandidate scope={scope} userId={userId} load={load}/>);
  await act(async()=>{await Promise.resolve();});
  expect(screen.getByText("CHEVY-01")).toBeTruthy();
  if(mode==="hidden"){visibility.mockReturnValue("hidden");fireEvent(document,new Event("visibilitychange"));}
  else{online.mockReturnValue(false);fireEvent(window,new Event("offline"));}
  expect(screen.queryByText("CHEVY-01")).toBeNull();
  await act(async()=>{await vi.advanceTimersByTimeAsync(60000);});
  expect(load).toHaveBeenCalledTimes(1);
  visibility.mockReturnValue("visible");online.mockReturnValue(true);
  fireEvent(document,new Event("visibilitychange"));fireEvent(window,new Event("online"));
  await act(async()=>{await vi.advanceTimersByTimeAsync(15000);});
  expect(load).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("CHEVY-01")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Refresh authorized report"}));
  await act(async()=>{await Promise.resolve();});
  expect(screen.getByText("CHEVY-01")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(2);
 });
 it("aborts a renewal and clears timers on unmount",async()=>{
  vi.useFakeTimers();
  const signals:AbortSignal[]=[];
  const load=vi.fn((signal:AbortSignal):Promise<unknown>=>{signals.push(signal);return signals.length===1?Promise.resolve(report()):new Promise(()=>{});});
  const view=render(<LiveChevroletDashboardCandidate scope={scope} userId={userId} load={load}/>);
  await act(async()=>{await Promise.resolve();});
  await act(async()=>{await vi.advanceTimersByTimeAsync(13000);});
  expect(signals[1].aborted).toBe(false);
  view.unmount();
  expect(signals[1].aborted).toBe(true);
  await act(async()=>{await vi.advanceTimersByTimeAsync(60000);});
  expect(load).toHaveBeenCalledTimes(2);
 });
 const malformed: [string,(value:LiveDashboardData)=>unknown][]=[
  ["null row",v=>({...v,rows:[null]})],
  ["missing headline",v=>({...v,rows:[{...v.rows[0],headline:undefined}]})],
  ["missing offers",v=>({...v,rows:[{...v.rows[0],headline:{...v.rows[0].headline,offers:undefined}}]})],
  ["null offer",v=>({...v,rows:[{...v.rows[0],headline:{...v.rows[0].headline,offers:[null]}}]})],
  ["string price",v=>({...v,rows:[{...v.rows[0],ownAdvertisedCents:"4999500"}]})],
  ["nonfinite rank",v=>({...v,rows:[{...v.rows[0],headline:{...v.rows[0].headline,dealerRank:{...v.rows[0].headline.dealerRank,position:Infinity}}}]})],
  ["invalid totals",v=>({...v,totals:{...v.totals,inventory:-1}})],
  ["unknown coverage",v=>({...v,coverage:{...v.coverage,state:"assumed_complete"}})],
  ["object dealer name",v=>({...v,dealerNames:{"dealer-a":{name:"unexpected"}}})],
  ["too-long validity",v=>({...v,validUntil:new Date(Date.parse(v.asOf)+15001).toISOString()})],
 ];
 it.each(malformed)("withholds a malformed response: %s",async(_name,alter)=>{
  const load=vi.fn(async()=>alter(report()));
  render(<LiveChevroletDashboardCandidate scope={scope} userId={userId} load={load}/>);
  expect(await screen.findByText(/Current Chevrolet pricing evidence is unavailable/)).toBeTruthy();
  expect(screen.queryByText("CHEVY-01")).toBeNull();
 });
 it("does not request or retain a report while initially hidden",async()=>{
  const visibility=vi.spyOn(document,"visibilityState","get").mockReturnValue("hidden");
  const load=vi.fn(async()=>report());
  render(<LiveChevroletDashboardCandidate scope={scope} userId={userId} load={load}/>);
  await act(async()=>{await Promise.resolve();});
  expect(load).not.toHaveBeenCalled();
  expect(screen.getByText(/Report expired/)).toBeTruthy();
  visibility.mockReturnValue("visible");
  fireEvent(document,new Event("visibilitychange"));
  expect(load).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Refresh authorized report"}));
  expect(await screen.findByText("CHEVY-01")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);
 });
 it("discards an in-flight report after the page is hidden, even if it returns visible",async()=>{
  const visibility=vi.spyOn(document,"visibilityState","get");
  let resolve!:(value:unknown)=>void;
  const load=vi.fn(()=>new Promise<unknown>(done=>{resolve=done;}));
  render(<LiveChevroletDashboardCandidate scope={scope} userId={userId} load={load}/>);
  await act(async()=>{await Promise.resolve();});
  expect(load).toHaveBeenCalledTimes(1);
  visibility.mockReturnValue("hidden");
  fireEvent(document,new Event("visibilitychange"));
  visibility.mockReturnValue("visible");
  fireEvent(document,new Event("visibilitychange"));
  await act(async()=>{resolve(report());await Promise.resolve();});
  expect(screen.queryByText("CHEVY-01")).toBeNull();
  expect(screen.getByText(/Report expired/)).toBeTruthy();
 });
});
