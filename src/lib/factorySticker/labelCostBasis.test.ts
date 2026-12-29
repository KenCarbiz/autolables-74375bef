import { describe, it, expect } from "vitest";
import { fuelCostNote, labelFuelOf, originalLabelCost, round50, LABEL_COST_YEARS } from "./labelCostBasis";

describe("original-label fuel cost basis", () => {
  it("rounds to the nearest $50 with exact halves to the even multiple", () => {
    expect(round50(2045.45)).toBe(2050);
    expect(round50(1225)).toBe(1200);
    expect(round50(1275)).toBe(1300);
    expect(round50(-1019.2)).toBe(-1000);
  });

  it("prices each fuel grade from the model year's letter", () => {
    expect(originalLabelCost(2023, 22, "Premium")).toMatchObject({ annualFuelCost: round50((15000 / 22) * 3.65) });
    expect(originalLabelCost(2023, 22, "Regular")).toMatchObject({ annualFuelCost: round50((15000 / 22) * 2.95) });
    expect(originalLabelCost(2025, 30, "Diesel")?.basis.pricePerGallon).toBe(4.1);
  });

  it("keeps a spend negative and a saving positive", () => {
    expect(originalLabelCost(2026, 18, "Premium")!.fiveYearCostDifference).toBeLessThan(0);
    expect(originalLabelCost(2026, 45, "Regular")!.fiveYearCostDifference).toBeGreaterThan(0);
  });

  it("returns nothing for a model year whose letter is not on file, or a fuel not priced per gallon", () => {
    expect(LABEL_COST_YEARS[2019]).toBeUndefined();
    expect(originalLabelCost(2019, 22, "Premium")).toBeNull();
    expect(originalLabelCost(2026, 110, "Electricity")).toBeNull();
    expect(originalLabelCost(2026, 50, "Premium Gas or Electricity")).toBeNull();
    expect(originalLabelCost(2026, null, "Regular")).toBeNull();
    expect(labelFuelOf("Regular Gasoline")).toBe("regular");
    expect(labelFuelOf("Premium Gasoline")).toBe("premium");
  });

  it("names its basis in the printed sentence and never presents a current estimate as the original", () => {
    expect(fuelCostNote(originalLabelCost(2026, 26, "Regular")!.basis))
      .toBe("The average new vehicle gets 29 MPG and costs $8,500 to fuel over 5 years. Cost estimates are based on 15,000 miles per year at $3.30 per gallon.");
    expect(fuelCostNote({ kind: "current_estimate", asOf: "2026-12-07T21:00:00Z" }))
      .toBe("Cost estimates are current EPA estimates as of Dec 7, 2026, not the figures printed on the original label.");
    expect(fuelCostNote(null)).toMatch(/not the figures printed on the original label/);
  });

  it("would reproduce the 2019 Q50 label once MY2019's letter confirms $3.00 and 27 MPG / $7,000", () => {
    const annual = (15000 / 22) * 3.0;
    expect(round50(annual)).toBe(2050);
    expect(round50(7000 - 5 * annual)).toBe(-3250);
  });

  it("reproduces the MY2026/2027 INFINITI label copies: 5-year figure from the printed annual cost", () => {
    expect(originalLabelCost(2027, 24, "Premium")).toMatchObject({ annualFuelCost: 2450, fiveYearCostDifference: -4250 });
    expect(originalLabelCost(2027, 22, "Premium")).toMatchObject({ annualFuelCost: 2700, fiveYearCostDifference: -5500 });
    expect(originalLabelCost(2027, 17, "Premium")).toMatchObject({ annualFuelCost: 3500, fiveYearCostDifference: -9500 });
    expect(originalLabelCost(2026, 17, "Premium")).toMatchObject({ annualFuelCost: 3650, fiveYearCostDifference: -9750 });
  });

  it("prints no MY2027 label cost for a grade the copies do not state", () => {
    expect(originalLabelCost(2027, 30, "Regular")).toBeNull();
  });
});
