import { describe, it, expect } from "vitest";
import type { VehicleListing } from "@/hooks/useVehicleListing";
import { derivePassport } from "@/lib/passportV2Data";
import { resolveFuelEconomy } from "@/lib/passport/fuelEconomy";
import { normalizeForSticker } from "../../functions/factory-sticker-orchestrate/normalize.ts";
import { buildEpaSnapshot, mergeEpaSnapshot } from "../../functions/_shared/epaSnapshot.ts";
import { VERIFIED_MATCHERS } from "../../functions/_shared/epaMatch.ts";
import { originalLabelCost } from "../../functions/_shared/factorySticker/lib/labelCostBasis.ts";

const VIN = "5NMJBCDEXTH775352";
const NOV5 = {
  annualFuelCost: 2450, atvType: null, checkedAt: "2026-11-05T14:22:47.944Z", city: 24, co2TailpipeGpm: 337,
  combined: 26, fuelType: "Regular", ghgScore: 5, highway: 30, matchBasis: { candidates: 1 },
  matchedOption: "2026 Hyundai Tucson AWD — Auto (S8), 4 cyl, 2.5 L", matcherVersion: "epa-match-v3",
  rangeMiles: null, source: "fueleconomy.gov", vehicleId: 49500,
};
const nov7 = buildEpaSnapshot(
  { id: "49500", year: "2026", make: "Hyundai", model: "Tucson AWD", city08: "24", highway08: "30", comb08: "26", fuelCost08: "2400", youSaveSpend: "-1000", fuelType: "Regular", ghgScore: "5", co2TailpipeGpm: "337" },
  { listingVin: VIN, matchedOption: NOV5.matchedOption, matchBasis: null, matcherVersion: "epa-match-v4", retrievedAt: "2026-11-07T17:40:00.000Z" },
)!;

const listing = (epa: unknown, vin = VIN) => ({
  id: "l1", vin, ymm: "2026 Hyundai Tucson", trim: "SE AWD", condition: "new", mc_attributes: {}, epa_economy: epa,
}) as unknown as VehicleListing;

// The sticker prints the original label's cost where the model year's EPA
// letter is on file; otherwise it prints the Passport's own current figure.
const stickerCost = (l: VehicleListing, passportCost: number | null) => {
  const d = sticker(l)!;
  const basis = (d as { costBasis?: { kind: string } }).costBasis;
  if (basis?.kind === "current_estimate") return expect(d.annualFuelCost).toBe(passportCost);
  const saved = (l as unknown as { epa_economy: { fuelType1?: string | null } }).epa_economy;
  const label = originalLabelCost(2026, d.combined ?? null, saved?.fuelType1 ?? d.fuelType ?? null);
  expect(basis?.kind).toBe("original_label");
  expect(d.annualFuelCost).toBe(label!.annualFuelCost);
};

const sticker = (l: VehicleListing) => normalizeForSticker(l as unknown as Record<string, unknown>, {}, "https://autolabels.io/v/x", "t").data.epa;

describe("Passport V2 and the window sticker read one EPA snapshot", () => {
  it("both show the same annual cost and retrieval date for the stored production shape", () => {
    const l = listing(NOV5);
    const fuel = resolveFuelEconomy(derivePassport(l).epa);
    expect(fuel.annualFuelCost).toBe(2450);
    stickerCost(l, fuel.annualFuelCost);
    expect(fuel.retrievedAt).toBe(NOV5.checkedAt);
    expect(fuel.retrievedLabel).toBe("Retrieved Nov 5, 2026");
    expect(fuel.note).toContain("retrieved from fueleconomy.gov on Nov 5, 2026");
    expect(fuel.fiveYear).toBeNull();
  });

  it("after a refresh both move to the new snapshot together, with the provider's spend wording", () => {
    const l = listing(mergeEpaSnapshot(NOV5, nov7, VERIFIED_MATCHERS).record);
    const fuel = resolveFuelEconomy(derivePassport(l).epa);
    expect(fuel.annualFuelCost).toBe(2400);
    stickerCost(l, fuel.annualFuelCost);
    expect(fuel.fiveYear).toEqual({ difference: -1000, amount: 1000, direction: "spend" });
    expect(fuel.fiveYearSentence).toBe("You spend $1,000 more in fuel costs over 5 years compared to the average new vehicle.");
    expect(fuel.retrievedLabel).toBe("Retrieved Nov 7, 2026");
  });

  it("the approved masters get exactly the fields they had before, so their fingerprint only moves when a printed value does", () => {
    const before = sticker(listing(NOV5));
    expect(before).toMatchObject({ city: 24, highway: 30, combined: 26, ghgScore: 5, rangeMiles: null, fuelType: "Regular", gallonsPer100Miles: 3.8, co2TailpipeGpm: 337, checkedAt: NOV5.checkedAt });
    const confirmed = mergeEpaSnapshot(NOV5, { ...nov7, annualFuelCost: 2450, fiveYearCostDifference: null }, VERIFIED_MATCHERS).record;
    const reconfirmed = mergeEpaSnapshot(confirmed, { ...nov7, annualFuelCost: 2450, fiveYearCostDifference: null, checkedAt: "2026-12-07T04:45:00.000Z" }, VERIFIED_MATCHERS);
    expect(reconfirmed.outcome).toBe("confirmed");
    // A confirmation changes no printed value, so the sticker data stays the same.
    expect(sticker(listing(reconfirmed.record))).toEqual(sticker(listing(confirmed)));
  });

  it("a snapshot taken for another VIN is shown on neither surface", () => {
    const l = listing(nov7, "5NMJBCDE0TH000000");
    expect(derivePassport(l).epa).toBeNull();
    expect(sticker(l)).toBeNull();
  });

  it("a plug-in hybrid shows the same annual figure on both, named as gasoline-only on the Passport, with no 5-year claim", () => {
    const phev = buildEpaSnapshot(
      { id: "47000", year: "2026", make: "Hyundai", model: "Tucson Plug-in Hybrid AWD", city08: "35", highway08: "38", comb08: "35",
        fuelType: "Regular Gas or Electricity", fuelType1: "Regular Gasoline", fuelType2: "Electricity", atvType: "Plug-in Hybrid",
        fuelCost08: "1500", fuelCostA08: "700", youSaveSpend: "2000", ghgScore: "8", co2TailpipeGpm: "250", co2TailpipeAGpm: "0" },
      { listingVin: VIN, matchedOption: "2026 Hyundai Tucson Plug-in Hybrid AWD", matchBasis: null, matcherVersion: "epa-match-v4", retrievedAt: "2026-11-07T17:40:00.000Z" },
    )!;
    const l = { ...listing(phev), ymm: "2026 Hyundai Tucson Plug-in Hybrid", trim: "SEL AWD" } as VehicleListing;
    const fuel = resolveFuelEconomy(derivePassport(l).epa);
    expect(fuel.annualFuelCost).toBe(1500);
    stickerCost(l, fuel.annualFuelCost);
    expect(fuel.annualFuelCostLabel).toBe("EPA estimated annual fuel cost on regular gasoline only");
    expect(fuel.fiveYear).toBeNull();
    expect(fuel.fiveYearSentence).toBeNull();
  });
});
