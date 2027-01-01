import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import NationalPreview from "./NationalPreview";

const at = (path: string) =>
  render(
    <MemoryRouter initialEntries={[`/autospy-national-demo${path}`]}>
      <Routes>
        <Route path="/autospy-national-demo/*" element={<NationalPreview source="demo" />} />
      </Routes>
    </MemoryRouter>,
  );

describe("national preview screens", () => {
  it("D01 headline comes from computed records", () => {
    at("/dashboard");
    expect(screen.getByText(/vehicles need pricing review\./).textContent).toBe("8 vehicles need pricing review. We've identified $8,750 in potential gross opportunity.");
    expect(screen.getByText(/^32 of 42/).textContent).toBe("32 of 42 (76%)");
    expect(screen.getByText("Worst group gap: -$1,150")).toBeTruthy();
  });

  it("D02 defaults to comparable selling price", () => {
    at("/inventory/market-position");
    expect(screen.getByRole("radio", { name: "Comparable selling price" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("32 of 42 competitive (76%)")).toBeTruthy();
  });

  it("D01 partial scan shows the denominator and failed dealers", () => {
    at("/dashboard?state=partial");
    expect(screen.getByText(/Not checked: Example Dealer D, Example Dealer E/)).toBeTruthy();
  });

  it("D14 simulator keeps the advertised price and computes the $500 case", () => {
    at("/decisions/N8142/simulator");
    expect(screen.getByLabelText(/Proposed price/).getAttribute("aria-valuetext")).toBe("$55,495");
    expect(screen.getAllByText("+$500").length).toBeGreaterThan(0);
    expect(screen.getByText("+$200")).toBeTruthy();
  });

  it("D17 refuses self-verification", () => {
    at("/decisions/assignments/DEMO-035");
    fireEvent.click(screen.getByRole("button", { name: "Mark verified" }));
    expect(screen.getByText(/cannot be self-verified/)).toBeTruthy();
  });

  it("C01 customer view shows the supported claim and no internal fields", () => {
    const { container } = at("/marketproof/demo-n8142");
    const text = container.textContent ?? "";
    expect(text).toContain("$700 lower among qualifying offers");
    expect(text).toContain("Compared with 5 similar vehicles");
    for (const word of ["gross", "Gross", "proposal", "Decisions", "Assignment", "policy"]) expect(text).not.toContain(word);
  });

  it("C08 offer arithmetic", () => {
    at("/marketproof/demo-n8142/offer/result");
    expect(screen.getAllByText("$55,894").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\$899 less/).length).toBeGreaterThan(0);
  });

  it("C14 unfavorable case is shown honestly", () => {
    at("/marketproof/demo-n8142/compare?case=unfavorable");
    expect(screen.getAllByText(/\$1,000 less/).length).toBeGreaterThan(0);
  });

  it("expired customer link shows no vehicle data", () => {
    const { container } = at("/marketproof/expired");
    expect(container.textContent).not.toContain("54,995");
  });
});
