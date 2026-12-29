import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { canonicalPassportUrl, PASSPORT_QR_CAPTION, QR_PANEL_HEADING } from "../../reproduction";
import { renderFactorySticker } from "../index";
import { buildRenderLayout, productionLayoutKey } from "../contract";
import type { LayoutModel, TextPrimitive } from "../layout";
import { themeFor } from "../__fixtures__/renderData";
import { expectNoTextOverlap } from "../__fixtures__/layoutAsserts";
import { describeCatalogTemplate } from "../__fixtures__/catalogTemplateSuite";
import { LINCOLN_REFERENCE_VIN, lincolnListing, lincolnReferenceMatchData, lincolnRenderData } from "../__fixtures__/lincoln";
import { LINCOLN_NAUTILUS_GAS_ID } from "./lincolnNautilusGas";

describeCatalogTemplate({
  title: "Lincoln Nautilus gasoline",
  templateId: LINCOLN_NAUTILUS_GAS_ID,
  make: "Lincoln",
  model: "Nautilus",
  stressLabel: "2008 MKZ Base record",
  listing: lincolnListing,
  renderData: lincolnRenderData,
  referenceMatch: lincolnReferenceMatchData,
  qrCaption: QR_PANEL_HEADING,
  referenceVin: LINCOLN_REFERENCE_VIN,
  referenceStrings: ["RED CARPET", "HANGZHOU", "53,995", "56,990", "2,295", "54,695", "369 GRAMS", "$1,750", "SMILE STATE", "BLUECRUISE", "101A", "TJ081447", "RAMP ONE", "CONVOY", "J.C. LEWIS", "ABERCORN"],
  referenceExpect: ["24", "21", "29", "4.2", "$1,750", "$2,050", "$53,995.00", "$56,990.00", "$2,295.00", "$750.00", "$450.00", "RED CARPET MET CC", "4-YEAR OR 50,000-MILE WARRANTY."],
  ownExpect: ["TEST 9.9L ENGINE", "TEST GEARBOX"],
  supported: [
    { label: "other trim", patch: (d) => ({ ...d, identity: { ...d.identity, trim: "Reserve" } }) },
    { label: "no drivetrain", patch: (d) => ({ ...d, mechanical: { engine: null, transmission: null, drivetrain: null } }) },
  ],
  unsupported: [
    { label: "hybrid powertrain", patch: (d) => ({ ...d, identity: { ...d.identity, trim: "Hybrid" }, epa: { ...d.epa!, fuelType: "Electricity/Gas" } }) },
    { label: "plug-in powertrain", patch: (d) => ({ ...d, epa: { ...d.epa!, fuelType: "Plug-in Hybrid" } }) },
    { label: "2025 model year", patch: (d) => ({ ...d, identity: { ...d.identity, year: "2025" } }) },
    { label: "other model", patch: (d) => ({ ...d, identity: { ...d.identity, model: "Aviator" } }) },
    { label: "sedan body", patch: (d) => ({ ...d, bodyClass: "Sedan" }) },
  ],
});

const theme = themeFor("Lincoln");
const reference = () => lincolnReferenceMatchData(lincolnRenderData());
const dealerDisclosures = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => `Additional dealer disclosure ${i + 1}: Tax, title and registration are not included.`);
const texts = (model: LayoutModel): TextPrimitive[] => model.pages[0].primitives.filter((p): p is TextPrimitive => p.kind === "text");
const banners = (strings: string[]): number => strings.filter((s) => s.startsWith("REPRODUCTION WINDOW STICKER")).length;

it("exports the saved-data Lincoln layout with its own provenance and no OEM advertisements", async () => {
  const data = reference();
  expect(productionLayoutKey(data, theme)).toBe(LINCOLN_NAUTILUS_GAS_ID);
  const result = await renderFactorySticker(data, theme);
  expect(result.layout).toMatchObject({ pages: 1, widthPt: 1224, heightPt: 792, fit: { ok: true } });
  expect(result.layout.drawnStrings).toEqual(expect.arrayContaining([
    LINCOLN_REFERENCE_VIN, "VEHICLE RECORD", "REPRODUCTION INFORMATION", "$56,990.00",
    "REPRODUCTION WINDOW STICKER - NOT AN ORIGINAL MANUFACTURER LABEL",
  ]));
  expect(result.layout.drawnStrings.join(" ")).not.toMatch(/Download the Lincoln app|Lincoln Protect|RAMP ONE/);
});

it("prints the Passport scan card only when a canonical link is available, and leaves the EPA footer without a QR", async () => {
  const data = reference();
  const withoutUrl = await renderFactorySticker(data, theme);
  expect(withoutUrl.layout.drawnStrings).not.toContain(QR_PANEL_HEADING);
  const linked = { ...data, passportUrl: canonicalPassportUrl("qa-lincoln-nautilus-reference") };
  const withUrl = await renderFactorySticker(linked, theme);
  expect(withUrl.layout).toMatchObject({ pages: 1, widthPt: 1224, heightPt: 792, fit: { ok: true } });
  expect(withUrl.layout.drawnStrings).toEqual(expect.arrayContaining([QR_PANEL_HEADING, "fueleconomy.gov", "GOVERNMENT 5-STAR SAFETY RATINGS"]));
  expect(withUrl.layout.drawnStrings.join(" ")).toContain(PASSPORT_QR_CAPTION);
  expect(withUrl.layout.drawnStrings.join(" ")).not.toMatch(/MarketPASS (?:certified|official)|official MarketPASS/i);
  expect(buildRenderLayout(linked, theme).pages[0].primitives.filter((p) => p.kind === "qr")).toHaveLength(1);
  if (process.env.WRITE_VARIANT_SAMPLES) {
    writeFileSync(`${process.env.WRITE_VARIANT_SAMPLES}/lincoln-no-qr.pdf`, withoutUrl.pdfBytes);
    writeFileSync(`${process.env.WRITE_VARIANT_SAMPLES}/lincoln-marketpass.pdf`, withUrl.pdfBytes);
  }
});

it("lifts only a one-line included group above the options and keeps a longer one in the option columns", () => {
  const group = (contents: string[]) => buildRenderLayout(
    { ...reference(), packages: [{ name: "Equipment Group 101A", code: "101A", msrp: null, contents }] }, theme, undefined, { sampleTemplateId: LINCOLN_NAUTILUS_GAS_ID },
  );
  const top = (model: LayoutModel, str: string): number => texts(model).find((t) => t.str === str)!.y;
  const one = group(["Conn Pkg: 4 Yr Incl w/Lncn-AP"]);
  expect(top(one, "EQUIPMENT GROUP 101A")).toBeLessThan(top(one, "OPTIONAL EQUIPMENT/OTHER"));
  const two = group(["Conn Pkg: 4 Yr Incl w/Lncn-AP", "Second Included Item"]);
  expect(two.fit.ok).toBe(true);
  expect(top(two, "EQUIPMENT GROUP 101A")).toBeGreaterThan(top(two, "OPTIONAL EQUIPMENT/OTHER"));
  expect(two.drawnStrings.join(" ")).toContain("SECOND INCLUDED ITEM");
  expectNoTextOverlap(two, 0);
});

it("keeps a long model name clear of the VIN tail and a long assembly point inside its cell", () => {
  const data = reference();
  const model = buildRenderLayout({
    ...data, identity: { ...data.identity, model: "Navigator L Black Label Invitation Reserve" },
    assembly: { plant: null, city: "Louisville, Kentucky", country: "United States of America" },
  }, theme, undefined, { sampleTemplateId: LINCOLN_NAUTILUS_GAS_ID });
  expect([model.width, model.fit.ok]).toEqual([1224, true]);
  expect(model.drawnStrings).toEqual(expect.arrayContaining(["LINCOLN NAVIGATOR L BLACK LABEL INVITATION RESERVE", "TJ081447"]));
  expectNoTextOverlap(model, 0);
});

it("draws five stars in every rated row at one pitch, never on top of each other", () => {
  const stars = buildRenderLayout(reference(), theme).pages[0].primitives
    .flatMap((p) => (p.kind === "path" && p.w === p.h && p.w < 14 && p.stroke === "#000000" ? [p] : []));
  const rows = new Map<number, typeof stars>();
  for (const s of stars) rows.set(s.y, [...(rows.get(s.y) ?? []), s]);
  expect(rows.size).toBe(6);
  expect([...rows.values()].flat().filter((s) => s.fill === "#000000")).toHaveLength(5 + 5 + 4 + 5 + 5 + 4);
  for (const row of rows.values()) {
    expect(row).toHaveLength(5);
    const xs = row.map((s) => s.x).sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) {
      expect(xs[i] - xs[i - 1]).toBeCloseTo(18, 5);
      expect(xs[i] - xs[i - 1]).toBeGreaterThan(row[0].w);
    }
  }
});

it("prints the reproduction notice and every dealer disclosure inside the frame, with no page footer", async () => {
  const disclaimers = dealerDisclosures(6);
  const result = await renderFactorySticker({ ...reference(), disclaimers }, theme);
  expect(result.layout).toMatchObject({ pages: 1, widthPt: 1224, heightPt: 792, fit: { ok: true } });
  expect(banners(result.layout.drawnStrings)).toBe(2);
  expect(result.layout.drawnStrings).toEqual(expect.arrayContaining(disclaimers));
});

it("declines the template rather than cut a notice that outgrows its box", () => {
  const model = buildRenderLayout({ ...reference(), disclaimers: dealerDisclosures(10) }, theme, undefined, { sampleTemplateId: LINCOLN_NAUTILUS_GAS_ID });
  expect([model.width, model.height]).not.toEqual([1224, 792]);
  expect(model.drawnStrings).not.toContain("VEHICLE RECORD");
});
