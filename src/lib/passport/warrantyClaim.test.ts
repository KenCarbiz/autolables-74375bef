import { describe, expect, it } from "vitest";
import { factoryWarrantyRunning } from "./warrantyClaim";

const terms = { warrantyStr: "4 yr / 60,000 mi", warrantyExpired: false, warranty: { factory_months: 48, factory_miles: 60000 } };

describe("factoryWarrantyRunning", () => {
  it("holds for a new car with known terms", () => {
    expect(factoryWarrantyRunning({ condition: "new" }, terms)).toBe(true);
  });

  it("holds for a used car whose in-service date is known and whose coverage has not lapsed", () => {
    expect(factoryWarrantyRunning({ condition: "used" }, { ...terms, warranty: { ...terms.warranty, in_service_date: "2025-03-01" } })).toBe(true);
    expect(factoryWarrantyRunning({ condition: "cpo" }, { ...terms, warranty: { ...terms.warranty, in_service_date: "2025-03-01" } })).toBe(true);
  });

  it("does not hold for a used car with terms but no in-service date", () => {
    expect(factoryWarrantyRunning({ condition: "used" }, terms)).toBe(false);
    expect(factoryWarrantyRunning({ condition: null }, terms)).toBe(false);
  });

  it("does not hold once coverage has lapsed or when no terms are known", () => {
    expect(factoryWarrantyRunning({ condition: "used" }, { ...terms, warrantyExpired: true, warranty: { ...terms.warranty, in_service_date: "2019-03-01" } })).toBe(false);
    expect(factoryWarrantyRunning({ condition: "new" }, { ...terms, warrantyStr: null })).toBe(false);
  });
});
