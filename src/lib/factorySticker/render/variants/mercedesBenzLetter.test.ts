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
