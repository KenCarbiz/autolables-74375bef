import { describe, expect, it } from "vitest";
import { lookupEpa } from "../../../../../supabase/functions/_shared/epaLookup.ts";
import { normalizeForSticker } from "../../../../../supabase/functions/factory-sticker-orchestrate/normalize.ts";
import { canonicalPassportUrl } from "../../reproduction";
import { renderFactorySticker } from "../index";
import { productionLayoutKey, resolveRenderProfile } from "../contract";
import { describeCatalogTemplate } from "../__fixtures__/catalogTemplateSuite";
import { EQS_REFERENCE_VIN, GLA_REFERENCE_VIN, eqsReferenceMatchData, glaReferenceMatchData, mercedesListing, mercedesRenderData } from "../__fixtures__/mercedes";
import { spectreListing, spectreRenderData } from "../__fixtures__/spectre";
import { MERCEDES_BENZ_EV_ID, MERCEDES_BENZ_GAS_ID } from "./mercedesBenzLetter";

type Data = Parameters<Parameters<typeof describeCatalogTemplate>[0]["referenceMatch"]>[0];
const withFuel = (fuelType: string) => (d: Data): Data =>
  ({ ...d, epa: { city: null, highway: null, combined: null, annualFuelCost: null, ghgScore: null, rangeMiles: null, ...(d.epa ?? {}), fuelType } });

describeCatalogTemplate({
  title: "Mercedes-Benz GLA gasoline (Letter)",
  templateId: MERCEDES_BENZ_GAS_ID,
  make: "Mercedes-Benz",
  model: "GLA",
  stressLabel: "2021 C 300 4MATIC record",
  pageSize: [792, 612],
  listing: mercedesListing,
  renderData: mercedesRenderData,
  referenceMatch: glaReferenceMatchData,
  referenceVin: GLA_REFERENCE_VIN,
  referenceStrings: ["33,950", "40,105", "DENIM BLUE", "SAHARA BEIGE", "PANORAMA SUNROOF", "POPLAR WOOD", "2,193", "1,465"],
  referenceExpect: ["$33,950.00", "$40,105.00", "$995.00", "$1,500.00", "$325.00", "29", "24", "33", "$2,193", "$1,465", "DENIM BLUE METALLIC"],
  ownExpect: [],
  supported: [
    { label: "other trim", patch: (d) => ({ ...d, identity: { ...d.identity, trim: "AMG GLA 35" } }) },
    { label: "GLA-Class model name", patch: (d) => ({ ...d, identity: { ...d.identity, model: "GLA-Class" } }) },
  ],
  unsupported: [
    { label: "electric powertrain", patch: withFuel("Electricity") },
    { label: "2020 model year", patch: (d) => ({ ...d, identity: { ...d.identity, year: "2020" } }) },
    { label: "other model", patch: (d) => ({ ...d, identity: { ...d.identity, model: "GLC" } }) },
    { label: "sedan body", patch: (d) => ({ ...d, bodyClass: "Sedan" }) },
  ],
});

describeCatalogTemplate({
  title: "Mercedes-Benz EQS electric (Letter)",
  templateId: MERCEDES_BENZ_EV_ID,
  make: "Mercedes-Benz",
  model: "EQS",
  stressLabel: "2023 Subaru Solterra record",
  ev: "ev",
  pageSize: [792, 612],
  listing: spectreListing,
  renderData: spectreRenderData,
  referenceMatch: eqsReferenceMatchData,
  referenceVin: EQS_REFERENCE_VIN,
  referenceStrings: ["104,400", "117,575", "EXCLUSIVE TRIM PACKAGE", "AIR-BALANCE", "BURMESTER", "6,000", "107.8 KWH"],
  referenceExpect: ["$104,400.00", "$117,575.00", "$1,050.00", "$3,475.00", "$2,200.00", "97", "35", "350", "$700", "$6,000"],
  ownExpect: [],
  supported: [
    { label: "other trim", patch: (d) => ({ ...d, identity: { ...d.identity, trim: "EQS 580 4MATIC" } }) },
    { label: "EQS Sedan model name", patch: (d) => ({ ...d, identity: { ...d.identity, model: "EQS Sedan" } }) },
  ],
  unsupported: [
    { label: "gasoline powertrain", patch: withFuel("Premium Gasoline") },
    { label: "plug-in hybrid", patch: withFuel("Premium Gas or Electricity") },
    { label: "2023 model year", patch: (d) => ({ ...d, identity: { ...d.identity, year: "2023" } }) },
    { label: "other model", patch: (d) => ({ ...d, identity: { ...d.identity, model: "EQE" } }) },
    { label: "SUV body", patch: (d) => ({ ...d, bodyClass: "SUV" }) },
  ],
});

describe("Mercedes saved EPA data through the production PDF renderer", () => {
  it("prints the EPA EQS consumption and charge time from the saved row, not the design fixture", async () => {
    const model = "EQS 450 Plus";
    const input = {
      ymm: "2022 Mercedes-Benz EQS 450 Plus",
      trim: "450 Plus",
      mc: { fuel_type: "Electricity", drivetrain: "RWD", transmission: "Automatic" },
    };
    // Relevant fields from FuelEconomy.gov vehicle 44785; the service returns strings.
    const epa = await lookupEpa(input, {
      models: async () => [{ text: model, value: model }],
      options: async () => [{ text: "Automatic (A1)", value: "44785" }],
      vehicle: async () => ({
        id: "44785", atvType: "EV", fuelType: "Electricity", fuelType1: "Electricity",
        city08: "97", highway08: "97", comb08: "97", combE: "35.0",
        charge240: "12.5", range: "350", rangeA: "",
      }),
    });
    expect(epa).toMatchObject({ vehicleId: 44785, combined: 97, rangeMiles: 350, kwhPer100Miles: 35, chargeTimeHours: 12.5 });
    const data = normalizeForSticker({
      vin: EQS_REFERENCE_VIN, condition: "new", ymm: input.ymm, trim: input.trim,
      mc_attributes: {
        ...input.mc, body_type: "Sedan",
        build_sheet: { pricing: { base_msrp: 104400, destination_charge: 1050, total_msrp: 105450 } },
      },
      epa_economy: JSON.parse(JSON.stringify(epa)),
    }, {}, canonicalPassportUrl("eqs-proof"), "Factory Window Sticker").data;
    const { profile } = resolveRenderProfile(data);
    const theme = {
      oemThemeId: "oem-mercedes-benz",
      oemThemeVersion: profile.themeVersion,
      canonicalOemId: "mercedes-benz",
      templateFamilyId: profile.layoutFamily,
      templateVersion: "1.0.0",
      logoAssetId: null,
      logoAssetVersion: null,
    };
    expect(productionLayoutKey(data, theme)).toBe(MERCEDES_BENZ_EV_ID);
    const result = await renderFactorySticker(data, theme);
    expect(result.layout.fit.ok).toBe(true);
    expect([result.layout.widthPt, result.layout.heightPt, result.layout.pages]).toEqual([792, 612, 1]);
    expect(result.layout.drawnStrings).toEqual(expect.arrayContaining([
      "97", "MPGe", "35", "kW-hrs per", "100 miles", "350", "Charge Time: 12.5 hours (240V)",
    ]));
    expect(new TextDecoder().decode(result.pdfBytes.subarray(0, 5))).toBe("%PDF-");
  });
});
