import { describe, expect, it } from "vitest";
import type { VehicleListing } from "@/hooks/useVehicleListing";
import { listingEconomyUnit } from "./fuelUnit";

const listing = (mc_attributes: Record<string, unknown>, key_specs: Record<string, unknown> = {}) =>
  ({ mc_attributes, key_specs } as unknown as VehicleListing);

describe("listingEconomyUnit", () => {
  it("is MPGe for an all-electric decode", () => {
    expect(listingEconomyUnit(listing({ powertrain_type: "BEV", fuel_type: "Electric", city_mpg: 128, highway_mpg: 93 }))).toBe("MPGe");
    expect(listingEconomyUnit(listing({}, { fuel: "Electric" }))).toBe("MPGe");
  });

  it("stays MPG for gasoline, hybrid and plug-in hybrid decodes", () => {
    expect(listingEconomyUnit(listing({ powertrain_type: "Combustion", fuel_type: "Unleaded" }))).toBe("MPG");
    expect(listingEconomyUnit(listing({ powertrain_type: "HEV", fuel_type: "Hybrid" }))).toBe("MPG");
    expect(listingEconomyUnit(listing({ powertrain_type: "PHEV", fuel_type: "Electric / Unleaded" }))).toBe("MPG");
  });

  it("stays MPG when the decode says nothing", () => {
    expect(listingEconomyUnit(listing({}))).toBe("MPG");
    expect(listingEconomyUnit({ mc_attributes: null, key_specs: null } as unknown as VehicleListing)).toBe("MPG");
  });

  it("lets the matched EPA record decide", () => {
    expect(listingEconomyUnit(listing({}), "MPGe")).toBe("MPGe");
    expect(listingEconomyUnit(listing({ powertrain_type: "BEV" }), "MPG")).toBe("MPG");
  });
});
