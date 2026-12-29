// A complete synthetic render record for template certification. Every value
// is invented and chosen to be unique on the page, so a field's presence can
// be read back from what the renderer drew without colliding with template
// boilerplate. Nothing here is a real vehicle, price or rating.

import type { FactoryStickerRenderData } from "../../render/contract";
import type { CatalogFuelClass } from "../../oem/templateCatalog";

export const CERT_VIN = "5XYCERT07TC000017";

export const CERT_COLORS = {
  exterior: { name: "Sentinel Lagoon Blue", code: "SLB" },
  interior: { name: "Sentinel Graphite", code: "SG2" },
} as const;

export const CERT_PACKAGE = {
  name: "Sentinel Technology Package", code: "STP", msrp: 2350,
  contents: ["Sentinel Head-Up Display", "Sentinel Surround View Monitor"],
};

export const CERT_OPTIONS = [
  { name: "Sentinel 20-Inch Wheels", code: "SW2", msrp: 1175 },
  { name: "Sentinel Roof Rail Crossbars", code: "SRC", msrp: 345 },
  { name: "Sentinel Premium Paint", code: "SPP", msrp: 495 },
];

export const CERT_PRICING = {
  baseMsrp: 45610,
  destinationCharge: 1395,
  optionsTotal: CERT_PACKAGE.msrp + CERT_OPTIONS.reduce((n, o) => n + o.msrp, 0),
  totalMsrp: 45610 + 1395 + CERT_PACKAGE.msrp + CERT_OPTIONS.reduce((n, o) => n + o.msrp, 0),
};

/** Gasoline-label figures. */
export const CERT_EPA_GAS = {
  city: 23, highway: 31, combined: 26, annualFuelCost: 1850, ghgScore: 6, smogScore: 7,
  co2TailpipeGpm: 341, gallonsPer100Miles: 3.8, fiveYearCostDifference: -1250,
};

/** Electric and plug-in figures. Electric: combined MPGe is the combined figure; plug-in: combinedMpge plus gasoline-only MPG. */
export const CERT_EPA_EV = {
  ev: { city: 109, highway: 87, combined: 98, kwhPer100Miles: 34, totalRangeMiles: 287, rangeMiles: 287, chargeTimeHours: 9.5 },
  phev: { city: 27, highway: 33, combined: 29, combinedMpge: 63, gasCombinedMpg: 29, kwhPer100Miles: 47, electricRangeMiles: 37, rangeMiles: 37, totalRangeMiles: 457, chargeTimeHours: 2.5 },
};

export const CERT_SAFETY = { overall: 4, frontalDriver: 5, frontalPassenger: 4, sideFront: 5, sideRear: 5, rollover: 4 };

const FUEL_TYPE: Record<CatalogFuelClass, string> = {
  gasoline: "Premium Gasoline",
  hybrid: "Regular Gasoline Hybrid",
  phev: "Premium Gasoline and Electricity",
  ev: "Electricity",
  diesel: "Diesel",
};

const STANDARD_EQUIPMENT: Record<string, string[]> = {
  exterior: [
    "LED Headlights with Auto High Beam", "Power Folding Heated Outside Mirrors", "Hands-Free Power Liftgate",
    "Rain-Sensing Front Wipers", "Roof Rails", "Privacy Glass",
  ],
  interior: [
    "Heated and Ventilated Front Seats", "Tri-Zone Automatic Climate Control", "Heated Leather-Wrapped Steering Wheel",
    "Panoramic Moonroof", "Ambient Interior Lighting", "Wireless Charging Pad",
  ],
  functional: [
    "Adaptive Cruise Control with Stop and Go", "Drive Mode Selector", "Hill Start Assist", "Electronic Parking Brake",
  ],
  safety_security: [
    "Forward Collision Warning with Automatic Emergency Braking", "Blind Spot Warning", "Rear Cross Traffic Alert",
    "Lane Departure Warning and Prevention", "Tire Pressure Monitoring System",
  ],
};

export const CERT_STANDARD_COUNT = Object.values(STANDARD_EQUIPMENT).reduce((n, l) => n + l.length, 0);

export interface CertVehicle {
  year: number;
  make: string;
  model: string;
  trim: string;
  bodyClass: string;
  fuelClass: CatalogFuelClass;
  drivetrain: string;
  /** Heavy-duty gasoline truck: no EPA row, the decode states the fuel. */
  decodeGasolineFuel?: boolean;
  /** Flexible-fuel configuration (the Transit master). */
  flexFuel?: boolean;
}

function epaFor(v: CertVehicle): NonNullable<FactoryStickerRenderData["epa"]> {
  const fuelType = v.flexFuel ? "Regular Gasoline or E85" : FUEL_TYPE[v.fuelClass];
  if (v.fuelClass === "ev") {
    const e = CERT_EPA_EV.ev;
    return {
      city: e.city, highway: e.highway, combined: e.combined, annualFuelCost: 650, ghgScore: 10, smogScore: 10,
      rangeMiles: e.rangeMiles, totalRangeMiles: e.totalRangeMiles, kwhPer100Miles: e.kwhPer100Miles, chargeTimeHours: e.chargeTimeHours,
      fuelType, co2TailpipeGpm: 0, fiveYearCostDifference: 4750,
    };
  }
  if (v.fuelClass === "phev") {
    const e = CERT_EPA_EV.phev;
    return {
      city: e.city, highway: e.highway, combined: e.combined, annualFuelCost: 1450, ghgScore: 8, smogScore: CERT_EPA_GAS.smogScore,
      rangeMiles: e.rangeMiles, electricRangeMiles: e.electricRangeMiles, totalRangeMiles: e.totalRangeMiles,
      combinedMpge: e.combinedMpge, gasCombinedMpg: e.gasCombinedMpg, kwhPer100Miles: e.kwhPer100Miles, chargeTimeHours: e.chargeTimeHours,
      fuelType, co2TailpipeGpm: 151, fiveYearCostDifference: 1500,
    };
  }
  return { ...CERT_EPA_GAS, rangeMiles: null, fuelType };
}

/** Every field a factory label can carry, populated, for the vehicle a template serves. */
export function completeRecord(v: CertVehicle): FactoryStickerRenderData {
  const epa = v.decodeGasolineFuel ? null : epaFor(v);
  return {
    vin: CERT_VIN,
    condition: "new",
    title: "Reconstructed Factory Build Report",
    identity: { year: String(v.year), make: v.make, model: v.model, trim: v.trim },
    pricing: { ...CERT_PRICING },
    packages: [{ ...CERT_PACKAGE, contents: [...CERT_PACKAGE.contents] }],
    options: CERT_OPTIONS.map((o) => ({ ...o })),
    standardEquipment: Object.fromEntries(Object.entries(STANDARD_EQUIPMENT).map(([k, l]) => [k, [...l]])),
    keyFeatures: {},
    colors: { exterior: { ...CERT_COLORS.exterior }, interior: { ...CERT_COLORS.interior } },
    assembly: { plant: "Sentinel Assembly", city: "Sentinel City", country: "USA" },
    mechanical: { engine: "2.4L I4 Turbo", transmission: "8-Speed Automatic", drivetrain: v.drivetrain },
    stockNumber: null,
    bodyClass: v.bodyClass,
    transportMethod: null,
    epa,
    safety: { ...CERT_SAFETY },
    nhtsaNotRated: false,
    dealerRole: null,
    dealer: { name: null, address: null, city: null, state: null, zip: null, phone: null },
    warranty: {
      basic: "4 years / 50,000 miles", powertrain: "6 years / 70,000 miles", corrosion: "7 years / unlimited miles",
      roadside: "4 years / unlimited miles", emissions: null,
    },
    partsContent: [
      { label: "U.S./CANADIAN PARTS CONTENT", value: "41%" },
      { label: "MAJOR SOURCES OF FOREIGN PARTS CONTENT", value: "MEXICO: 19%" },
    ],
    passportUrl: "https://autolabels.io/v/cert-template",
    barcodePayload: CERT_VIN,
    generic: false,
    disclaimers: [],
    neovin: {
      ratingMetadata: [], madeIn: null,
      ...(v.fuelClass === "hybrid" ? { hybridDecode: true as const } : {}),
      ...(v.decodeGasolineFuel ? { fuelType: "Gasoline" } : v.fuelClass === "diesel" ? { fuelType: "Diesel" } : {}),
    },
  };
}
