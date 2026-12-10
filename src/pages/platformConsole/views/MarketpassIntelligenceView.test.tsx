import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
const auth=vi.hoisted(()=>({user:{id:"test"} as {id:string}|null,isAdmin:true,loading:false}));
vi.mock("@/contexts/AuthContext",()=>({useAuth:()=>auth}));
import MarketpassIntelligenceView,{MediaPlanningBody} from "./MarketpassIntelligenceView";
import {MEDIA_PLAN} from "@/lib/platformConsole/mediaPlan";
describe("MarketPASS planning preview",()=>{
 it("derives regional counts and distinguishes unknown from measured zero",()=>{
  render(<MediaPlanningBody/>);
  expect(MEDIA_PLAN.regions.length).toBe(15);
  expect(MEDIA_PLAN.treatmentCount).toBe(54);
  expect(screen.getByText("Unknown")).toBeTruthy();
  expect(screen.getByText("716")).toBeTruthy();
  expect(screen.queryByRole("button",{name:/generate|publish|approve/i})).toBeNull();
 });
 it("filters by region and search",()=>{
  render(<MediaPlanningBody/>);
  fireEvent.change(screen.getByLabelText("Region"),{target:{value:"south-florida"}});
  expect(screen.getByRole("heading",{name:"South Florida tropical"})).toBeTruthy();
  expect(screen.getByText("1 regions displayed")).toBeTruthy();
  fireEvent.change(screen.getByPlaceholderText("Region, city or environment"),{target:{value:"not found"}});
  expect(screen.getByText("No regions match this filter.")).toBeTruthy();
 });
 it("rejects non-admin without rendering the planning body",()=>{
  auth.isAdmin=false;
  try{render(<MemoryRouter><MarketpassIntelligenceView/></MemoryRouter>);expect(screen.getByText("Platform administrator access required.")).toBeTruthy();expect(screen.queryByText("National geographic artwork library")).toBeNull();}
  finally{auth.isAdmin=true;}
 });
});
