import {render,screen,fireEvent,within} from "@testing-library/react";
import {describe,it,expect,vi} from "vitest";
import {MorningDealerFixture} from "./MorningDealerFixture";
import {ManagementPerformancePanel} from "./ManagementPerformancePanel";
describe("GM performance center",()=>{
 it("shows empty metrics honestly and drills into intervention queues",()=>{
  const review=vi.fn();
  render(<ManagementPerformancePanel assignments={[]} asOf="2026-12-13T00:00:00.000Z" onReview={review}/>);
  expect(screen.getByText(/No sample assignments in this cohort/)).toBeTruthy();
  expect(screen.getAllByText("Not available")).toHaveLength(4);
  fireEvent.change(screen.getByLabelText("Submitted during"),{target:{value:"7"}});
  const pending=screen.getByText("Pending approval",{selector:"p"}).parentElement!;
  fireEvent.click(within(pending).getByRole("button",{name:"Review queue"}));
  expect(review).toHaveBeenCalledWith("approval");
 });
 it("opens from Manager Assignments and returns to an actionable queue",()=>{
  render(<MorningDealerFixture/>);
  fireEvent.click(screen.getByRole("button",{name:"Manager Assignments"}));
  fireEvent.click(screen.getByRole("button",{name:"GM Performance Center"}));
  expect(screen.getByRole("heading",{name:"Management Performance Intelligence"})).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Review overdue assignments"}));
  expect(screen.getByRole("heading",{name:"Pricing review queue"})).toBeTruthy();
  expect(screen.getByRole("button",{name:"Overdue (0)"}).getAttribute("aria-pressed")).toBe("true");
 });
});
