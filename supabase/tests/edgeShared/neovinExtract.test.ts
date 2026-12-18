import { describe, it, expect } from "vitest";
import { amount, extractNeovin, NEOVIN_PARSER_VERSION } from "../../functions/_shared/neovinExtract.ts";
import { structuredSheet } from "../../functions/_shared/neovinSheet.ts";
import { isUsableBuildSheet } from "../../functions/_shared/factorySticker/lib/autoGeneration.ts";
import {
  AVAILABLE_ONLY, FACTS_ONLY, OVERLAPPING_COLLECTIONS, PACKAGES_AND_EDGE_PRICES, QX80_PARTIAL_BUILD_SPECS,
} from "./__fixtures__/neovinResponses.ts";

const byCode = (items: { code: string | null }[], code: string) => items.find((i) => i.code === code)!;

describe("amount", () => {
  it("keeps unknown, zero and credits distinct", () => {
    expect(amount("")).toBeNull();
    expect(amount(undefined)).toBeNull();
    expect(amount("0")).toBe(0);
    expect(amount("-500")).toBe(-500);
    expect(amount("1,370")).toBe(1370);
    expect(amount("n/a")).toBeNull();
  });
});

describe("extractNeovin: installed items", () => {
  it("routes type P to packages even without nested contents, and files their features as contents", () => {
    const c = extractNeovin(PACKAGES_AND_EDGE_PRICES);
    const p02 = byCode(c.installed, "P02");
    expect(p02.kind).toBe("package");
    expect(p02.provider_type).toBe("P");
    expect(p02.contents.map((f) => f.description)).toEqual(["16 Speakers", "Driver Seat Memory"]);
    expect(p02.contents.every((f) => f.group === "P02")).toBe(true);
    // Package features are not standard equipment.
    expect(c.standard_features.map((f) => f.description)).toEqual(["Front Seat Reclining"]);
  });

  it("keeps verification true / false / unknown, confidence, rule, MSRP and a separate sale price", () => {
    const c = extractNeovin(PACKAGES_AND_EDGE_PRICES);
    expect(byCode(c.installed, "P02").verified).toBe(true);
    expect(byCode(c.installed, "X99").verified).toBe(false);
    expect(byCode(c.installed, "U99").verified).toBeNull();
    const h01 = byCode(c.installed, "H01");
    expect(h01).toMatchObject({ msrp: 7000, sale_price: 6500, rule: "Discount", confidence: "High" });
  });

  it("keeps an explicit $0, a credit and an unknown price apart", () => {
    const c = extractNeovin(PACKAGES_AND_EDGE_PRICES);
    expect(byCode(c.installed, "44H")).toMatchObject({ msrp: 0, msrp_state: "zero" });
    expect(byCode(c.installed, "U99")).toMatchObject({ msrp: -1900, msrp_state: "credit", kind: "credit" });
    expect(byCode(c.installed, "ALLL")).toMatchObject({ msrp: null, msrp_state: "unknown", kind: "interior" });
    expect(c.completeness.unpriced_items).toContain("ALLL");
  });

  it("reads every installed collection and records the dealer-installed flag", () => {
    const c = extractNeovin(PACKAGES_AND_EDGE_PRICES);
    expect(byCode(c.installed, "CPA").flags.dealer_installed).toBe(true);
    expect(byCode(c.installed, "CPA").sources).toEqual(["installed_options[0]"]);
  });

  it("parses options_packages as a code list and reports codes with no detail without inventing them", () => {
    const c = extractNeovin(PACKAGES_AND_EDGE_PRICES);
    expect(c.options_packages_codes).toEqual(["P02", "H01", "X99", "U99", "44H", "ALLL", "CPA", "ZZ9"]);
    expect(c.completeness.codes_without_detail).toEqual(["ZZ9"]);
    expect(c.installed.some((i) => i.code === "ZZ9")).toBe(false);
    expect(c.completeness.gaps).toContain("installed_code_without_detail");
    expect(byCode(c.installed, "P02").in_options_packages).toBe(true);
  });

  it("merges overlapping collections by code, surfaces the price conflict and never double-counts", () => {
    const c = extractNeovin(OVERLAPPING_COLLECTIONS);
    const a1 = c.installed.filter((i) => i.code === "A1");
    expect(a1).toHaveLength(1);
    expect(a1[0].msrp).toBe(400);
    expect(a1[0].conflicts).toEqual([{ field: "msrp", values: [400, 450], sources: ["installed_options_details[0]", "installed_options[0]"] }]);
    // The code-less "Roof Rails" row is the same item, matched by name.
    expect(a1[0].sources).toContain("installed_options[2]");
    expect(c.installed.map((i) => i.code)).toEqual(["A1", "B2"]);
    expect(c.completeness.gaps).toContain("installed_item_conflict");
  });

  it("keeps available options apart from installed equipment", () => {
    const c = extractNeovin(AVAILABLE_ONLY);
    expect(c.installed).toEqual([]);
    expect(c.available.map((i) => i.code)).toEqual(["SR1"]);
    const sheet = structuredSheet(AVAILABLE_ONLY)!;
    expect(sheet.options).toEqual([]);
    expect(sheet.packages).toEqual([]);
  });
});

describe("extractNeovin: features, warranty and facts", () => {
  it("never turns an option code into a display category", () => {
    const sheet = structuredSheet(QX80_PARTIAL_BUILD_SPECS)!;
    expect(Object.keys(sheet.standard as object)).toEqual(["Exterior", "Infotainment", "Comfort & Convenience"]);
    expect(Object.keys(sheet.standard as object)).not.toContain("N10");
    expect(Object.keys(sheet.standard as object)).not.toContain("STANDARD");
    // N10's feature becomes its contents, on the option row's canonical record.
    const n10 = byCode((sheet.canonical as ReturnType<typeof extractNeovin>).installed, "N10");
    expect(n10.contents.map((f) => f.description)).toEqual(["Door Sill Protector"]);
  });

  it("maps documented warranty duration to months and distance to miles, keeping the unlimited sentinel", () => {
    const c = extractNeovin(QX80_PARTIAL_BUILD_SPECS);
    expect(c.warranty!.basis).toBe("original_factory");
    expect(c.warranty!.terms).toEqual([
      { type: "total", months: 48, miles: 60000, source_path: "warranty.total" },
      { type: "powertrain", months: 72, miles: 70000, source_path: "warranty.powertrain" },
      { type: "anti_corrosion", months: 84, unlimited_miles: true, source_path: "warranty.anti_corrosion" },
      { type: "roadside_assistance", months: 48, unlimited_miles: true, source_path: "warranty.roadside_assistance" },
    ]);
    expect(JSON.stringify(c.warranty)).not.toMatch(/remaining/i);
  });

  it("keeps ratings as provider-reported, never as an NHTSA claim", () => {
    const c = extractNeovin(QX80_PARTIAL_BUILD_SPECS);
    expect(c.ratings).toEqual({ source: "neovin", system: "provider_reported", raw: QX80_PARTIAL_BUILD_SPECS.rating });
    expect(JSON.stringify(c.ratings)).not.toMatch(/nhtsa/i);
  });

  it("keeps the record market apart from the assembly country", () => {
    const c = extractNeovin(QX80_PARTIAL_BUILD_SPECS);
    expect(c.record_country).toBe("USA");
    expect(c.assembly.country).toBeNull();
  });

  it("keeps a response with useful facts but no equipment, and says it cannot print a sticker", () => {
    const c = extractNeovin(FACTS_ONLY);
    expect(c.useful_facts).toBe(true);
    expect(c.sticker_sufficient).toBe(false);
    expect(c.coverage).toEqual({ record_source: "used_mc_listing", basis: "listing", partial: false });
    const sheet = structuredSheet(FACTS_ONLY)!;
    expect(sheet.sticker_sufficient).toBe(false);
    expect(isUsableBuildSheet(sheet)).toBe(false);
    expect((sheet.colors as { exterior: { msrp: number } }).exterior.msrp).toBe(0);
  });

  it("records the pricing figures, labelled MSRP variants and partial coverage without choosing between them", () => {
    const c = extractNeovin(QX80_PARTIAL_BUILD_SPECS);
    expect(c.pricing).toMatchObject({
      base_msrp: 94590, destination_charge: 2245, combined_msrp: 98205, installed_options_msrp: 1370,
      variants: { mc_msrp: 101505, build_specs_msrp: 101505, original_msrp: 102360 },
      msrp_label: "build_specs_msrp",
    });
    expect(c.coverage).toEqual({ record_source: "partial_build_specs", basis: "build_specs", partial: true });
    expect(c.completeness.gaps).toContain("provider_record_partial");
  });

  it("stamps the parser version on the saved sheet", () => {
    const sheet = structuredSheet(QX80_PARTIAL_BUILD_SPECS)!;
    expect(sheet.parser_version).toBe(NEOVIN_PARSER_VERSION);
    expect(sheet.parser).toBe("neovin-sheet");
    expect(typeof sheet.extracted_at).toBe("string");
  });
});

describe("structuredSheet legacy keys from the canonical record", () => {
  it("lists packages and options once each, keeping $0 and credit prices", () => {
    const sheet = structuredSheet(PACKAGES_AND_EDGE_PRICES)!;
    const packages = sheet.packages as Array<Record<string, unknown>>;
    const options = sheet.options as Array<Record<string, unknown>>;
    expect(packages.map((p) => p.code)).toEqual(["P02", "H01"]);
    expect(packages[0]).toMatchObject({ name: "Sensory Package", msrp: 2650, contents: ["16 Speakers", "Driver Seat Memory"], verified: true });
    expect(packages[1]).toMatchObject({ msrp: 7000, sale_price: 6500, rule: "Discount" });
    expect(options.find((o) => o.code === "44H")).toMatchObject({ msrp: 0 });
    expect(options.find((o) => o.code === "U99")).toMatchObject({ msrp: -1900, oem_credit: true, kind: "credit" });
    expect(options.find((o) => o.code === "ALLL")).not.toHaveProperty("msrp");
    expect(options.find((o) => o.code === "X99")).toMatchObject({ verified: false });
  });
});
