import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import LifecycleDesignFixture from "./LifecycleDesignFixture";

const renderScreen = (id: string) =>
  render(
    <MemoryRouter initialEntries={[`/lifecycle/design-fixture/${id}`]}>
      <Routes>
        <Route path="/lifecycle/design-fixture/:screen" element={<LifecycleDesignFixture />} />
      </Routes>
    </MemoryRouter>,
  );

describe("LifecycleDesignFixture", () => {
  it("renders the inventory desk with text-bearing status pills", () => {
    renderScreen("AutoLabels_Workspace_01_Inventory_Desk");
    expect(screen.getByRole("heading", { level: 1, name: "Inventory" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Review 5 addendums" })).toBeTruthy();
    const table = screen.getByRole("table", { name: "Selected vehicles" });
    expect(within(table).getAllByText("Ready to print")).toHaveLength(3);
    expect(within(table).getByText("Waiting on install proof")).toBeTruthy();
    expect(within(table).getByText("Needs price review")).toBeTruthy();
  });

  it("renders the get ready stage with the phase stepper and fact strip", () => {
    renderScreen("AutoLabels_Lifecycle_03_Get_Ready");
    expect(screen.getByRole("heading", { level: 1, name: "Get Ready work in progress" })).toBeTruthy();
    const steps = within(screen.getByRole("list", { name: "Vehicle journey" })).getAllByRole("listitem");
    expect(steps).toHaveLength(7);
    expect(steps[2].getAttribute("aria-current")).toBe("step");
    expect(screen.getByText("Current owner")).toBeTruthy();
    expect(screen.getByText("11:20 AM", { selector: "dd" })).toBeTruthy();
    expect(screen.getAllByText("Completed", { selector: "span:not(.sr-only)" })).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Open prep task" })).toBeTruthy();
  });

  it("renders installation proof actions as buttons", () => {
    renderScreen("AutoLabels_Workspace_04_Installation_Proof");
    expect(screen.getByRole("button", { name: "Submit for verification" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change" })).toBeTruthy();
    expect(screen.getByText("Attached")).toBeTruthy();
    expect(screen.getByText("Signed")).toBeTruthy();
  });

  it("names unknown screens instead of crashing", () => {
    renderScreen("nope");
    expect(screen.getByText("Unknown lifecycle fixture.")).toBeTruthy();
  });
});
