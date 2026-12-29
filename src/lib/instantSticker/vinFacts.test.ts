import { describe, expect, it } from "vitest";
import { templateInventory } from "@/lib/factorySticker/certification/__fixtures__/inventory";
import { knownWmis, LETTER_LANDSCAPE, modelYearOf, pageByManufacturer, TABLOID_LANDSCAPE, vinFacts } from "./vinFacts";
import { DEFERRED_VIN, NO_BUILD_VIN, READY_VIN } from "./fixtures/backend";

const NOW = new Date("2026-12-23T12:00:00Z");

describe("vinFacts", () => {
  it("reads the model year, the manufacturer and the check digit from the VIN alone", () => {
    expect(vinFacts(READY_VIN, NOW)).toEqual({
      vin: READY_VIN, wmi: "5N1", manufacturer: "Nissan", modelYear: 2026, yearCandidates: [2026, 1996], checkDigit: "passed", page: LETTER_LANDSCAPE,
    });
    expect(vinFacts(DEFERRED_VIN, NOW).modelYear).toBe(2026);
    expect(vinFacts(NO_BUILD_VIN, NOW)).toMatchObject({ wmi: "JN1", manufacturer: "Nissan", modelYear: 2020, checkDigit: "not_applicable" });
    expect(vinFacts("1HGCM82633A004352", NOW)).toMatchObject({ manufacturer: "Honda", modelYear: 2003, checkDigit: "passed" });
  });

  it("names no manufacturer for a WMI it does not list", () => {
    expect(vinFacts("9BWZZZ377VT004251", NOW)).toMatchObject({ wmi: "9BW", manufacturer: null, page: TABLOID_LANDSCAPE });
  });

  it("chooses the 30-year cycle by position 7, never a year past next year", () => {
    expect(modelYearOf("1FTFW1ET5DFC10312", NOW).year).toBe(2013);
    expect(modelYearOf("1G1JC5244T7252367", NOW)).toEqual({ year: 1996, candidates: [2026, 1996] });
    expect(modelYearOf("5N1DL1FS7YC000017", NOW)).toEqual({ year: 2000, candidates: [2000] });
    expect(modelYearOf("5N1DL1FS7UC000017", NOW)).toEqual({ year: null, candidates: [] });
  });
});

describe("page hints", () => {
  // Every routable template's page size, by the manufacturer the WMI table names for its brand.
  const BRAND_OF: Record<string, string[]> = {
    Nissan: ["NISSAN", "INFINITI"], "Nissan (INFINITI)": ["INFINITI"], Honda: ["HONDA"], "Honda (Acura)": ["ACURA"],
    Toyota: ["TOYOTA"], "Toyota (Lexus)": ["LEXUS"], Ford: ["FORD"], "Ford (Lincoln)": ["LINCOLN"],
    "General Motors (Chevrolet)": ["CHEVROLET"], "General Motors (GMC)": ["GMC"], "General Motors (Cadillac)": ["CADILLAC"], "General Motors (Buick)": ["BUICK"],
    "Stellantis (FCA US)": ["CHRYSLER", "DODGE", "JEEP", "RAM", "FIAT"], "Alfa Romeo": ["ALFA ROMEO"], Maserati: ["MASERATI"], Lamborghini: ["LAMBORGHINI"],
    Ferrari: ["FERRARI"], Hyundai: ["HYUNDAI"], Kia: ["KIA"], Subaru: ["SUBARU"], Mitsubishi: ["MITSUBISHI"], Mazda: ["MAZDA"],
    "Mercedes-Benz": ["MERCEDES-BENZ"], BMW: ["BMW"], Volkswagen: ["VOLKSWAGEN"], Audi: ["AUDI"], Porsche: ["PORSCHE"], Volvo: ["VOLVO"],
    Tesla: ["TESLA"], Bentley: ["BENTLEY"], "Aston Martin": ["ASTON MARTIN"], "Rolls-Royce": ["ROLLS-ROYCE"], Jaguar: ["JAGUAR"], "Land Rover": ["LAND ROVER"],
  };

  it("size the frame for the page every approved template of the manufacturer prints on", () => {
    const routable = templateInventory().filter((t) => t.routable && t.page);
    const hints = pageByManufacturer();
    for (const manufacturer of new Set(Object.values(knownWmis()))) {
      const brands = BRAND_OF[manufacturer];
      expect(brands, `${manufacturer} needs a brand mapping in this test`).toBeDefined();
      const pages = new Set(routable.filter((t) => brands.includes(t.brand.toUpperCase())).map((t) => `${t.page!.widthPt}x${t.page!.heightPt}`));
      const hint = hints[manufacturer] ?? TABLOID_LANDSCAPE;
      if (pages.size === 0) continue;
      expect([...pages], manufacturer).toEqual([`${hint.width}x${hint.height}`]);
    }
  });
});
