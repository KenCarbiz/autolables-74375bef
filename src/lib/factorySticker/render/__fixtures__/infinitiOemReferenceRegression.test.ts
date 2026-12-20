// OEM informational-copy reference regression (issue #176).
// Manually transcribed printed pricing, not a provider response, factory certification,
// or production default. No original PDFs or live VINs/URLs are embedded here.
// The layout inputs below intentionally use a synthetic test identity and a subset
// of printed equipment. Full visual/OEM source and decoder certification are separate.
import { describe, expect, it } from "vitest";
import { adaptRenderData, buildRenderLayout, masterFor, type FactoryStickerRenderData } from "../contract";
import { themeFor } from "../__fixtures__/renderData";
import { DEFAULT_MARKETPASS_QR_PROFILE } from "../marketpassBranding/paint";

type Option = [name: string, msrp: number];
interface Reference {
  ref: string;
  year: string;
  model: "QX60" | "QX65" | "QX80";
  trim: string;
  base: number;
  destination: number;
  total: number;
  options: Option[];
  unpricedPackage?: string;
  unrated?: boolean;
}
const refs: Reference[] = [
  { ref: "613899", year: "2027", model: "QX65", trim: "AUTOGRAPH", base: 62590, destination: 1575, total: 70635, options: [["Technology Package",3700],["Black Roof Rail Crossbars",490],["Cargo Package",365],["Splash Guards",220],["Premium Paint",1695]] },
  { ref: "613601", year: "2027", model: "QX65", trim: "SPORT", base: 55690, destination: 1575, total: 60835, options: [["Premium Package",1800],["Black Roof Rail Crossbars",490],["Cargo Package",365],["Splash Guards",220],["Premium Paint",695]] },
  { ref: "331178", year: "2027", model: "QX60", trim: "LUXE", base: 59390, destination: 1545, total: 62335, unrated: true, options: [["Cargo Package",455],["Splash Guards",250],["Premium Paint",695]] },
  { ref: "346379", year: "2027", model: "QX60", trim: "AUTOGRAPH", base: 66890, destination: 1575, total: 75195, options: [["Technology Package",3150],["Black Roof Rail Crossbars",505],["Dark Illuminated Cargo Scuff Plates",470],["Cargo Package - Dark",455],["Splash Guards",250],["Premium Paint",1900]] },
  { ref: "350574", year: "2027", model: "QX60", trim: "SPORT", base: 62390, destination: 1575, total: 65805, options: [["Illuminated Kick Plates with Pass-Thru Lighting",630],["Black Roof Rail Crossbars",505],["Cargo Package - Dark",455],["Splash Guards",250]] },
  { ref: "350739", year: "2027", model: "QX60", trim: "AUTOGRAPH", base: 66890, destination: 1575, total: 72045, options: [["Black Roof Rail Crossbars",505],["Dark Illuminated Cargo Scuff Plates",470],["Cargo Package - Dark",455],["Splash Guards",250],["Premium Paint",1900]] },
  { ref: "624253", year: "2026", model: "QX80", trim: "AUTOGRAPH", base: 111500, destination: 2190, total: 116860, unrated: true, options: [["Premium Cargo Package",845],["Splash Guards",425],["Premium Two-Tone Paint",1900]] },
  { ref: "730002", year: "2027", model: "QX80", trim: "LUXE", base: 94590, destination: 2245, total: 101710, unrated: true, unpricedPackage: "Split Bench Seat Package", options: [["ProPILOT Assist 2.1 with 3-Year Trial",3300],["Silver Illuminated Kick Plates",580],["USB Charging Cable Set",95],["Premium Paint",900]] },
  { ref: "470496", year: "2027.5", model: "QX80", trim: "SPORT", base: 102590, destination: 2275, total: 108945, unrated: true, options: [["Dark Exterior Package",1085],["Premium Cargo Package",870],["Splash Guards",430],["Premium Two-Tone Paint",1695]] },
  { ref: "610764", year: "2027", model: "QX65", trim: "LUXE", base: 53990, destination: 1575, total: 56150, options: [["Cargo Package",365],["Splash Guards",220]] },
];
const sum = (r: Reference) => r.options.reduce((n, [, amount]) => n + amount, 0);
const testUrl = "https://autolabels.io/v/reference-test";
function renderData(r: Reference): FactoryStickerRenderData {
  const q80 = r.model === "QX80";
  const q65 = r.model === "QX65";
  const old = r.year === "2026";
  const vin = "5N1DL1HT0TC000001";
  return {
    vin, barcodePayload: vin, passportUrl: testUrl, condition: "new",
    title: "OEM informational reference regression only",
    identity: { year: r.year, make: "INFINITI", model: r.model, trim: r.trim },
    pricing: { baseMsrp: r.base, optionsTotal: sum(r), destinationCharge: r.destination, totalMsrp: r.total },
    packages: r.unpricedPackage ? [{ name: r.unpricedPackage, code: null, msrp: null, contents: [], unpriced: true }] : [],
    options: r.options.map(([name, msrp]) => ({name, msrp, code: null})),
    standardEquipment: {}, keyFeatures: {},
    colors: { exterior: { name: null, code: null }, interior: { name: null, code: null } },
    assembly: { plant: null, city: q80 ? "Elizabeth" : "Smyrna, TN", country: q80 ? null : "USA" },
    mechanical: { engine: null, transmission: null, drivetrain: q80 ? "4WD" : "AWD" },
    partsContent: q80 ? null : [
      {label:"U.S./Canadian parts content",value:q65?"45%":"40%"},
      {label:"Mexico",value:q65?"15%":"20%"},
      {label:"Engine",value:"Japan"}, {label:"Transmission",value:"US"},
    ],
    epa: { fuelType:"Gasoline", city:q80?16:q65?20:21, highway:q80?19:q65?26:27, combined:q80?17:q65?22:24,
      annualFuelCost:q80?(old?3650:3500):q65?2700:2450, ghgScore:q80?3:q65?4:5, smogScore:5,
      gallonsPer100Miles:q80?5.9:q65?4.5:4.2, rangeMiles:null,
      fiveYearCostDifference:-(q80?(old?9750:9500):q65?5500:4250) },
    safety: { overall:null, frontalDriver:r.unrated?null:4, frontalPassenger:r.unrated?null:4, sideFront:null, sideRear:null, rollover:r.unrated?null:4 },
    dealer: {name:null,address:null,city:null,state:null,zip:null,phone:null},
    generic: false, disclaimers: [], marketpassBranding: {variantId:"w-oem-board"},
  };
}
describe("INFINITI informational-copy pricing and Factory Split regression", () => {
  it("contains ten distinct reference records", () => {
    expect(new Set(refs.map(r => r.ref)).size).toBe(10);
  });
  for (const r of refs) {
    it(`${r.model} ${r.year} ${r.trim} ${r.ref}: preserves the source total and per-line amounts`, () => {
      expect(r.base + sum(r) + r.destination).toBe(r.total);
      const data = renderData(r);
      const adapted = adaptRenderData(data).data;
      expect(adapted.pricing).toMatchObject({baseMsrp:r.base, destinationCharge:r.destination,
        factoryInstalledTotal:sum(r), calculatedTotalMsrp:r.total, sourceReportedTotalMsrp:r.total, reconciliationStatus:"MATCHED"});
      expect(adapted.equipment.options.map(o => [o.name, o.price])).toEqual(r.options);
      if (r.unpricedPackage) {
        expect(adapted.equipment.packages[0]).toMatchObject({name:r.unpricedPackage,priceStatus:"UNAVAILABLE"});
        expect(adapted.equipment.packages[0].price).toBeUndefined();
      }
      expect(masterFor(data)?.makeWide).toBe(true);
    });
    it(`${r.model} ${r.year} ${r.trim} ${r.ref}: Factory Split fits without removing priced facts`, () => {
      const data = renderData(r);
      const theme = themeFor("infiniti");
      const unbranded = buildRenderLayout({...data,marketpassBranding:null},theme);
      const branded = buildRenderLayout(data,theme);
      expect(unbranded.fit.ok).toBe(true);
      expect(branded.fit.ok).toBe(true);
      expect(branded.pages).toHaveLength(1);
      expect(branded.marketpassBranding).toMatchObject({requested:"w-oem-board",applied:true});
      const qr = branded.pages[0].primitives.filter(p => p.kind === "qr" && p.payload.startsWith("https://autolabels.io/"));
      expect(qr).toHaveLength(1);
      for (const p of qr) if(p.kind==="qr") {
        expect(p.payload).toBe(testUrl);
        expect(p.size).toBeGreaterThanOrEqual(DEFAULT_MARKETPASS_QR_PROFILE.minTilePt);
      }
      const strings = (m: typeof branded) => m.pages[0].primitives.flatMap(p => p.kind==="text"?[p.str]:[]);
      const amounts = (m: typeof branded) => strings(m).filter(s => /^(?:\$)?\d[\d,]*(?:\.\d{2})?$/.test(s)).sort();
      expect(amounts(branded)).toEqual(amounts(unbranded));
      expect(strings(branded).join(" ")).toContain(r.total.toLocaleString("en-US"));
    });
  }
  it("keeps the same-trim QX60 technology-package difference as a negative match reference", () => {
    const withTech = refs.find(r => r.ref==="346379")!;
    const withoutTech = refs.find(r => r.ref==="350739")!;
    expect([withTech.year,withTech.model,withTech.trim]).toEqual([withoutTech.year,withoutTech.model,withoutTech.trim]);
    expect(withTech.total-withoutTech.total).toBe(3150);
    expect(withTech.options.filter(([name]) => !withoutTech.options.some(([other]) => other===name))).toEqual([["Technology Package",3150]]);
  });
});
