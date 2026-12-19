import {render,screen,fireEvent,within} from "@testing-library/react";
import {it,expect} from "vitest";
import {MorningDealerFixture} from "./MorningDealerFixture";
const click=(name:string)=>fireEvent.click(screen.getByRole("button",{name}));
it("routes only a demonstrated sample objective gap into the exact-stock proposal worksheet",()=>{
 render(<MorningDealerFixture/>);const panel=screen.getByLabelText("Daily Decisions");expect(within(panel).queryByRole("button",{name:"Review price proposal SN7412"})).toBeNull();
 click("0 / 2 Leadership vs. Goal");click("Configure goals");fireEvent.change(screen.getByLabelText("Goal scope"),{target:{value:JSON.stringify(["model","Silverado 1500"])}});click("Top 2");fireEvent.change(screen.getByLabelText("Minimum winning units"),{target:{value:"1"}});click("Save sample goal");
 click("Daily move decisions");expect(screen.getByText("Move position · $49,449")).toBeTruthy();click("Hold for session SN7412");click("Daily hold decisions");click("Undo hold SN7412");click("Daily move decisions");click("Review price proposal SN7412");
 expect(screen.getByLabelText("Select sample vehicle")).toHaveProperty("value","SN7412");expect(screen.getByLabelText("Proposed price (USD)")).toHaveProperty("value","49449");expect(screen.getByText(/Daily Decisions proposal loaded for SN7412/)).toBeTruthy();
 click("Create local assignment");expect(screen.getByText("1 local assignments")).toBeTruthy();click("Morning AutoSpy");click("Daily review decisions");click("View all 6 review decisions");expect(screen.getByText(/Pricing assignment already open/)).toBeTruthy();click("Inventory Intelligence");expect(screen.getByRole("button",{name:"View 2026 Silverado 1500 LT details"}).textContent).toContain("$49,995");
});
