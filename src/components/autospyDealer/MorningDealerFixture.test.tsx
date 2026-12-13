import {render,screen,fireEvent} from "@testing-library/react";
import {describe,it,expect} from "vitest";
import {MorningDealerFixture} from "./MorningDealerFixture";
describe("MorningDealerFixture",()=>{it("filters illustrative inventory from KPI",()=>{render(<MorningDealerFixture/>);fireEvent.click(screen.getByRole("button",{name:"4 Vehicles to review"}));expect(screen.getByText("4 sample vehicles")).toBeTruthy();expect(screen.queryByRole("button",{name:/Tahoe LT/})).toBeNull();});it("does not imply live coverage",()=>{render(<MorningDealerFixture/>);expect(screen.getAllByText("Not connected")).toHaveLength(2);});});
