import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { listingHistoryProxyDates, verifiedInServiceDate } from "./inServiceEvidence";
import { derivePassport } from "@/lib/passportV2Data";
import type { VehicleListing } from "@/hooks/useVehicleListing";

const history = {
  available: true,
  firstSeen: "2023-02-10T08:00:00Z",
  firstNewListingSeen: "2023-02-10T08:00:00Z",
  inServiceDate: "2023-02-10T08:00:00Z",
  entries: [{ first_seen: "2023-02-10T08:00:00Z" }, { first_seen: "2025-06-01" }],
};

describe("in-service evidence", () => {
  it("collects every listing-history date that could stand in for delivery", () => {
    expect([...listingHistoryProxyDates(history)].sort()).toEqual(["2023-02-10", "2025-06-01"]);
  });

  it("a first-advertised or first-seen date never starts the warranty", () => {
    expect(verifiedInServiceDate("2023-02-10", history)).toBeNull();
    expect(verifiedInServiceDate("2025-06-01T00:00:00Z", history)).toBeNull();
  });

  it("a recorded date that is not a listing date is kept", () => {
    expect(verifiedInServiceDate("2023-03-04", history)).toBe("2023-03-04");
    expect(verifiedInServiceDate("2023-03-04", null)).toBe("2023-03-04");
  });

  it("nothing stored is nothing verified", () => {
    expect(verifiedInServiceDate(null, history)).toBeNull();
    expect(verifiedInServiceDate("  ", history)).toBeNull();
  });
});

describe("live coverage is claimed only with a start date", () => {
  const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
  const terms = { factory_months: 48, factory_miles: 50000 };
  const car = (over: Record<string, unknown>) =>
    derivePassport({ ymm: "2024 INFINITI QX50", condition: "used", mileage: 12000, warranty_info: terms, ...over } as unknown as VehicleListing);

  it("a new car's coverage is known", () => {
    expect(car({ condition: "new", mileage: 12 }).warrantyCoverageKnown).toBe(true);
  });

  it("a used car with a recorded in-service date inside its term is known", () => {
    const d = car({ warranty_info: { ...terms, in_service_date: iso(400) } });
    expect(d.warrantyExpired).toBe(false);
    expect(d.warrantyCoverageKnown).toBe(true);
  });

  it("a used car with terms and no in-service date is not known, and not expired either", () => {
    const d = car({});
    expect(d.warrantyStr).toBe("4 yr / 50,000 mi");
    expect(d.warrantyExpired).toBe(false);
    expect(d.warrantyCoverageKnown).toBe(false);
  });

  it("a date that is only the first day the car was advertised does not make it known", () => {
    const seen = iso(400);
    const d = car({ warranty_info: { ...terms, in_service_date: seen }, history_payload: { available: true, firstSeen: `${seen}T08:00:00Z` } });
    expect(d.warrantyCoverageKnown).toBe(false);
  });

  it("expired coverage is not known coverage", () => {
    expect(car({ warranty_info: { ...terms, in_service_date: iso(365 * 6) } }).warrantyCoverageKnown).toBe(false);
    expect(car({ mileage: 61000, warranty_info: { ...terms, in_service_date: iso(400) } }).warrantyCoverageKnown).toBe(false);
  });

  it("the served Passport names original terms and draws no mileage bar without that date", () => {
    const page = readFileSync("src/pages/VehiclePassportGoverned.tsx", "utf8");
    expect(page).toContain("d.warrantyCoverageKnown ? `Factory Warranty · ${d.warrantyStr}` : `Original factory terms · ${d.warrantyStr}`");
    expect(page).toContain("const milesKnown = isNew || !!w.in_service_date;");
    expect(page).toMatch(/const milesLeft = milesKnown && /);
    expect(page).toMatch(/const milesPct = milesKnown && /);
  });
});
