import {describe,it,expect} from "vitest";
import {render,screen,fireEvent,within} from "@testing-library/react";
import {GenerationOperations} from "./GenerationOperations";
import {commandCenterSeed} from "../../fixtures/marketpassCommandCenter";
describe("Generation operations",()=>{
 it("keeps observed zero separate from unknown and exposes no mutations",()=>{
  const data=commandCenterSeed();data.diagnostics.totals.failedAssignments=0;
  render(<GenerationOperations data={data}/>);
  const observed=within(screen.getByRole("region",{name:"Reported operations metrics"}));
  expect(observed.getByText("0")).toBeTruthy();
  expect(observed.getAllByText("Unknown")).toHaveLength(5);
  expect(within(screen.getByRole("region",{name:"Unconnected queue metrics"})).getAllByText("Unknown")).toHaveLength(6);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getAllByText(/Locked by server/)).toHaveLength(2);
 });
 it("filters by rooftop name and measured issues",()=>{
  const data=commandCenterSeed();render(<GenerationOperations data={data}/>);
  const table=within(screen.getByRole("table",{name:"Rooftop operations"}));
  expect(table.getAllByRole("row")).toHaveLength(4);
  fireEvent.change(screen.getByLabelText("Triage filter"),{target:{value:"issues"}});
  expect(table.getAllByRole("row")).toHaveLength(3);
  fireEvent.change(screen.getByLabelText("Search rooftop"),{target:{value:"Rooftop C"}});
  expect(screen.getByText("No diagnostic records match this filter.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Triage filter"),{target:{value:"unknown"}});
  expect(table.getAllByRole("row")).toHaveLength(2);
  expect(table.getAllByText("Unknown")).toHaveLength(6);
 });
});
