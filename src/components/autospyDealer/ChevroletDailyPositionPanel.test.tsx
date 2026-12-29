import {describe,it,expect} from "vitest";
import {render,screen,fireEvent,within} from "@testing-library/react";
import {MorningDealerFixture} from "./MorningDealerFixture";
import {buildChevroletDemoDailyPosition,CHEVROLET_DEMO_DEALERS} from "@/lib/autospyDealer/chevroletDailyPositionDemo";
import {SAMPLE_COMPETITORS} from "@/lib/autospyDealer/sampleMonitoring";

const stock=[
 {stock:"SN7412",year:2026,model:"Silverado 1500",trim:"LT",price:49995,low:48900,daysInInventory:87},
 {stock:"SN5221",year:2026,model:"Blazer",trim:"RS",price:44995,low:44995,daysInInventory:63},
 {stock:"DEMO06",year:2026,model:"Tahoe",trim:"LT",price:59900,low:60900}
];
const options={recoveryEnabled:false,openStocks:[] as string[]};
describe("Chevrolet first-demo competitive snapshot",()=>{
 it("evaluates all inventory, including unchanged prices, with five or ten same-OEM demo competitors",()=>{
  const first=buildChevroletDemoDailyPosition(stock,CHEVROLET_DEMO_DEALERS,options);
  const second=buildChevroletDemoDailyPosition(stock,SAMPLE_COMPETITORS.map(d=>d.id),options);
  expect(first.position.scope.oem).toBe("Chevrolet");
  expect(first.position.totals).toMatchObject({inventory:3,aboveLowest:1,atLowest:1,belowLowest:1,ranked:3});
  expect(first.position.coverage).toMatchObject({state:"complete",selectedDealers:5,freshDealers:5});
  expect(first.position.rows[0].headline.dealerRank).toMatchObject({position:4,denominatorIncludesSubjectDealer:6});
  expect(second.position.rows[0].headline.dealerRank).toMatchObject({position:6,denominatorIncludesSubjectDealer:11});
  expect(second.position.rows[0].headline.offers).toHaveLength(10);
  expect(first.portfolio.decisions[0]).toMatchObject({state:"lower",portfolioDisposition:"included_in_review_batch"});
  expect(first.portfolio.decisions[2].state).toBe("hold");
 });
 it("keeps zero-selection inventory visible and suppresses unsupported scenarios",()=>{
  const r=buildChevroletDemoDailyPosition(stock,[],options);
  expect(r.position.totals).toMatchObject({inventory:3,ranked:0,insufficientEvidence:3});
  expect(r.portfolio.summary.selectedVehicles).toBe(0);
  expect(r.position.coverage.state).toBe("setup_incomplete");
 });
 it("models optional rank-preserving recovery, not automatic pricing; protects open work",()=>{
  const r=buildChevroletDemoDailyPosition(stock,CHEVROLET_DEMO_DEALERS,{recoveryEnabled:true,openStocks:[]});
  expect(r.portfolio.decisions[2]).toMatchObject({state:"raise",portfolioDisposition:"included_in_review_batch",scenario:{proposedAdvertisedCents:6040000,approvalRequired:true}});
  const p=buildChevroletDemoDailyPosition(stock,CHEVROLET_DEMO_DEALERS,{recoveryEnabled:true,openStocks:["DEMO06"]});
  expect(p.portfolio.decisions[2].state).toBe("protected");
 });
 it("renders the computed Chevy report, search, comparison ladder and selection changes",()=>{
  render(<MorningDealerFixture/>);
  const panel=()=>screen.getByRole("region",{name:"Daily Competitive Pricing"});
  expect(within(panel()).getByText("Chevrolet · First demo")).toBeTruthy();
  expect(within(panel()).getByText(/All prices, VIN-shaped identifiers/)).toBeTruthy();
  expect(within(panel()).getByText("6 of 6 demo vehicles shown")).toBeTruthy();
  fireEvent.change(within(panel()).getByLabelText("Find a demo vehicle"),{target:{value:"SN7412"}});
  expect(within(panel()).getByText("1 of 6 demo vehicles shown")).toBeTruthy();
  expect(within(panel()).getByText("#4 of 6")).toBeTruthy();
  fireEvent.click(within(panel()).getByRole("button",{name:"Compare dealers — SN7412"}));
  expect(within(panel()).getByText(/Sample competitor 01/)).toBeTruthy();
  expect(within(panel()).getByText(/Our vehicle/)).toBeTruthy();
  fireEvent.click(within(panel()).getByRole("button",{name:"Manage demo competitors"}));
  for(let i=6;i<=10;i++)fireEvent.click(screen.getByRole("checkbox",{name:"Sample competitor "+String(i).padStart(2,"0")}));
  fireEvent.click(screen.getByRole("button",{name:"Morning AutoSpy"}));
  fireEvent.change(within(panel()).getByLabelText("Find a demo vehicle"),{target:{value:"SN7412"}});
  expect(within(panel()).getByText("#6 of 11")).toBeTruthy();
 });
});
