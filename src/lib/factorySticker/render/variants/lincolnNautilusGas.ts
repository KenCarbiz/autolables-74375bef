// 17x11 reproduction layout for the 2026 Lincoln Nautilus (gasoline), translated
// from the geometry of "Lincoln_2026_Nautilus_Premiere" (Figma file
// e0549oHeHY7hoityL1ljd7, master 1:394). The reference follows the Ford label
// family of the F-250 module (white equipment panel in a coloured frame with an
// options-and-price block and a total strip), but carries the EPA
// fuel-economy panel and the NHTSA panel at the right where the F-250 carries
// the California Air Resources Board panel, so the layout is its own, built on
// the shared EPA and safety panels. Geometry is written in the reference's 100
// dpi pixels (1700 x 1100) and mapped by X() and Ym(), which keeps horizontals
// and reserves space for the mandatory banner and disclosure.
//
// Every printed value comes from render data. The Lincoln star is an
// alpha-masked raster extracted from the reference PDF. The Lincoln app,
// Lincoln Protect and Lincoln Automotive Financial Services advertisements,
// the ramp, rail, order and production codes, the residency-restrictions box,
// the source QR and the federal-law statement are not reproduced; the 0.90in
// Vehicle Passport QR takes the Smartphone QR slot of the EPA panel. The
// reference prints no parts-content box, so none is drawn. The two right-side
// boxes carry reproduction provenance and saved vehicle facts, not OEM advertising.

import type { FactoryStickerData } from "../../types.ts";
import { Painter, formatMoney, type LayoutModel } from "../layout.ts";
import { PASSPORT_QR_CAPTION, REPRODUCTION_BANNER } from "../../reproduction.ts";
import { VARIANT_LOGOS } from "./logoArtwork.ts";
import { INK, PAPER, type VariantLayoutBuilder } from "./shared.ts";
import { PASSPORT_QR_PT, R, T, wrap } from "./hyundaiTucsonGas.ts";
import {
  TABLOID_HEIGHT, TABLOID_WIDTH, assembleTabloid, buildSections, colorText, dealerLines, disclosureLines, flow, paintPlaced, placedResult,
  priceRowsWithoutColors, toEntries, totalMsrp, warrantySection,
  type FirstPageContext, type FirstPageResult, type FlowStyle, type TabloidSpec,
} from "./tabloidCommon.ts";
import { PRICE_FOOTNOTE, PX, Q, makeGrid, msrpWithOptions, optionsTotalOf, paintCatalogEpa, paintCatalogSafety, paintFuelPump } from "./catalogBlocks.ts";
import { fitSize } from "./fcaCommon.ts";
import { placeRows } from "./priceColumns.ts";

export const LINCOLN_NAUTILUS_GAS_ID = "lincoln_2026_nautilus_premiere";

const BROWN = "#463738";
const PASS_NAVY = "#0C2251";
const PASS_SAPPHIRE = "#1C53C7";
const PASS_PALE = "#EAF0FF";

function paintMarketPassBadge(p: Painter, url: string, x: number, y: number): void {
  const w = 156, h = 80;
  p.rect(x, y, w, h, PASS_PALE, PASS_SAPPHIRE, 0.8);
  R(p, x, y, w, 4, PASS_SAPPHIRE);
  const qrX = x + w - 6 - PASSPORT_QR_PT, qrY = y + 9;
  // The entire vector square, including its four-module margin, is untouched.
  R(p, qrX, qrY, PASSPORT_QR_PT, PASSPORT_QR_PT, PAPER);
  p.qr(qrX, qrY, PASSPORT_QR_PT, url, INK);
  T(p, "AUTOLABELS", x + 8, y + 12, 6.8, "bold", { color: PASS_SAPPHIRE });
  T(p, "MarketPASS", x + 8, y + 24, 11, "bold", { color: PASS_NAVY });
  wrap(PASSPORT_QR_CAPTION, "body", 7.4, 65).forEach((line, i) =>
    T(p, line, x + 8, y + 44 + i * 9, 7.4, "body", { color: PASS_NAVY }));
}

const EQ_STYLE: FlowStyle = { size: 12.6, lh: 14.0, hang: 5, inset: 9 };
const FRAME_TOP = 45;
const FRAME_BOTTOM = 1053;

const X = (px: number): number => px * PX;
type Ym = (px: number) => number;

const plain = (n: number | undefined): string => (n === undefined ? "NOT AVAILABLE" : formatMoney(n));

function paintHeader(p: Painter, d: FactoryStickerData, m: Ym): void {
  const v = d.vehicle;
  R(p, X(42), m(55), X(188), m(175) - m(55), PAPER);
  const logo = VARIANT_LOGOS.lincoln;
  const h = m(160) - m(75);
  const w = (h * logo.slot.w) / logo.slot.h;
  p.image(logo.png, logo.assetId, X(135) - w / 2, m(75), w, h);
  T(p, "VEHICLE DESCRIPTION", X(233), m(61), 7.4, "bold", { color: PAPER });
  const name = [v.make, v.model].filter(Boolean).join(" ").toUpperCase();
  if (name) T(p, name, X(231), m(79), fitSize(name, "bold", 26.7, X(490), 14), "bold", { color: PAPER });
  if (/^[A-HJ-NPR-Z0-9]{17}$/.test(v.vin)) {
    T(p, v.vin.slice(-8), X(915), m(63), 23, "bold", { align: "right", color: PAPER });
  }
  const lines = [
    [v.year > 0 ? String(v.year) : "", v.drivetrain ?? "", v.trim ?? ""].filter(Boolean).join(" ").toUpperCase(),
    v.engine?.toUpperCase() ?? "",
    v.transmission?.toUpperCase() ?? "",
  ].filter(Boolean);
  lines.forEach((l, i) => T(p, l, X(297), m(119) + i * 9.2, 7.6, "bold", { color: PAPER }));
  let y = 119;
  for (const [label, value] of [["EXTERIOR", colorText(v.exteriorColor, v.exteriorColorCode)], ["INTERIOR", colorText(v.interiorColor, v.interiorColorCode)]] as const) {
    if (!value) continue;
    T(p, label, X(597), m(y), 7.6, "bold", { color: PAPER });
    T(p, value.toUpperCase(), X(609), m(y) + 9, fitSize(value.toUpperCase(), "bold", 7.6, X(320), 5.8), "bold", { color: PAPER });
    y += 27;
  }
}

/** Returns false when the option rows cannot fit. */
function paintPricing(p: Painter, d: FactoryStickerData, m: Ym): boolean {
  const rows = priceRowsWithoutColors(d).map((r) => ({
    label: r.label.toUpperCase(), amount: r.amount, features: r.features.map((f) => `• ${f.toUpperCase()}`),
  }));
  // The OEM places the included equipment group above the optional items.
  // Only explicitly included groups go there. Keep all other rows in pricing.
  const first = rows[0];
  const shownIncluded = first?.amount === "INCLUDED" && first.features.length > 0
    && first.features.length <= 2 && wrap(first.label, "bold", 7.4, X(270)).length === 1
    && first.features.every((f) => wrap(f, "body", 7.4, X(260)).length === 1);
  if (shownIncluded) {
    T(p, first.label, X(50), m(469), 7.4, "bold");
    first.features.forEach((f, i) => T(p, f, X(50), m(483) + i * 7, 7.4, "body"));
    rows.shift();
  }
  const top = m(520);
  const limit = m(602);
  const placed = placeRows(rows, [
    { x: X(50), right: X(335), top, limit },
    { x: X(350), right: X(625), top, limit },
  ], 7.4, 0.6);
  if (!placed) return false;
  T(p, "INCLUDED ON THIS VEHICLE", X(50), m(447), 8, "bold");
  T(p, "(MSRP)", X(335), m(447), 8, "bold", { align: "right" });
  T(p, "(MSRP)", X(925), m(447), 8, "bold", { align: "right" });
  T(p, "OPTIONAL EQUIPMENT/OTHER", X(50), m(504), 8, "bold");
  R(p, X(50), m(504) + 9, X(193), 0.8, INK);
  for (const t of placed.placed) T(p, t.text, t.right ?? t.x, t.y, t.size, "body", t.right !== undefined ? { align: "right" } : {});

  const pr = d.pricing;
  const L = X(640);
  const Rt = X(925);
  T(p, "PRICE INFORMATION", L, m(456), 8, "bold");
  R(p, L, m(456) + 9, X(125), 0.8, INK);
  const row = (label: string, value: string, i: number): void => {
    const y = m(474) + i * 10 + (i >= 2 ? 7 : 0);
    T(p, label, L, y, 7.6, "body");
    T(p, value, Rt, y, value === "NOT AVAILABLE" ? 6 : 7.6, "body", { align: "right" });
  };
  row("BASE PRICE", plain(pr.baseMsrp), 0);
  row("TOTAL OPTIONS/OTHER", plain(optionsTotalOf(d)), 1);
  R(p, X(830), m(474) + 2 * 10 + 2, X(95), 0.8, INK);
  row("TOTAL VEHICLE & OPTIONS/OTHER", plain(msrpWithOptions(d)), 2);
  row("DESTINATION & DELIVERY", plain(pr.destinationCharge), 3);
  if (pr.gasGuzzlerTax !== undefined) row("GAS GUZZLER TAX", plain(pr.gasGuzzlerTax), 4);
  return true;
}

function paintBottom(p: Painter, d: FactoryStickerData, input: FirstPageContext["input"], m: Ym): boolean {
  const f = d.factory;
  R(p, X(42), m(862), X(581), m(1045) - m(862), PAPER, 1.1);
  const originalDealer = dealerLines(d).slice(0, 4);
  const dealerNameTop = m(890);
  const dealerLineH = 10;
  if (dealerNameTop + dealerLineH * originalDealer.length + 4 < m(923)) R(p, X(42), m(923), X(406), 0.8, BROWN);
  R(p, X(42), m(981), X(406), 0.8, BROWN);
  R(p, X(347), m(862), 0.8, m(1045) - m(862), BROWN);
  R(p, X(448), m(921), X(175), 0.9, BROWN);
  R(p, X(448), m(980), X(175), 0.9, BROWN);
  R(p, X(448), m(862), 0.9, m(980) - m(862), BROWN);
  T(p, "SOLD TO", X(50), m(869), 7.4, "bold");
  if (f.dealerCode) T(p, f.dealerCode.toUpperCase(), X(56) + 44, m(872), 7.4, "bold");
  originalDealer.forEach((l, i) => T(p, l, X(55), dealerNameTop + i * dealerLineH, fitSize(l, "body", 7.6, X(283), 5.8), "body"));
  const origin = f.finalAssemblyPoint ?? f.assemblyPlant;
  if (origin) {
    T(p, "FINAL ASSEMBLY PLANT", X(459), m(872), 6, "body", { color: BROWN });
    T(p, origin.toUpperCase(), X(459), m(890), fitSize(origin.toUpperCase(), "body", 8, X(153), 5.8), "body");
  }
  if (f.transportMethod) {
    T(p, "METHOD OF TRANSP.", X(459), m(927), 6, "body", { color: BROWN });
    T(p, f.transportMethod.toUpperCase(), X(459), m(944), fitSize(f.transportMethod.toUpperCase(), "body", 8, X(153), 5.8), "body");
  }
  const total = totalMsrp(d);
  T(p, "TOTAL MSRP", X(633), m(881), 13, "bold", { color: PAPER });
  T(p, total !== undefined ? formatMoney(total) : "NOT AVAILABLE", X(925), m(881), total !== undefined ? 13 : 9, "bold", { align: "right", color: PAPER });
  R(p, X(623), m(980), X(312), m(1045) - m(980), PAPER, 1.1);
  wrap(PRICE_FOOTNOTE, "body", 6.4, X(272)).forEach((l, i) => T(p, l, X(643), m(994) + i * 7.4, 6.4, "body"));

  R(p, X(945), m(868), X(448), m(922) - m(868), PAPER, 1.3);
  T(p, d.vehicle.vin, X(1169), m(871), 8.4, "bold", { align: "center" });
  if (input.layout.barcodePayload) p.barcode(X(1027), m(888), X(292), m(918) - m(888), input.layout.barcodePayload, INK);

  const wTop = m(928);
  R(p, X(945), wTop, X(544), m(1045) - wTop, PAPER, 1.4);
  R(p, X(1496), wTop, X(149), m(1045) - wTop, PAPER, 1.3);
  T(p, "AUTOLABELS", X(1570), wTop + 14, 8, "bold", { align: "center" });
  wrap("VIN-specific reproduction", "body", 7, X(128)).forEach((line, i) =>
    T(p, line, X(1570), wTop + 27 + 8.5 * i, 7, "body", { align: "center" }));
  p.path("M10 0 L20 18 L0 18 Z", X(956), wTop + 8, 20, 18, "#FFDF55", INK, 1.2);
  T(p, "!", X(956) + 10, wTop + 14, 10, "bold", { align: "center" });
  const warning = "WARNING: Operating, servicing and maintaining a passenger vehicle, pickup truck, van, or off-road vehicle can expose you to chemicals including engine exhaust, carbon monoxide, phthalates, and lead, which are known to the State of California to cause cancer and birth defects or other reproductive harm. To minimize exposure, avoid breathing exhaust, do not idle the engine except as necessary, service your vehicle in a well-ventilated area and wear gloves or wash your hands frequently when servicing your vehicle. For more information go to www.P65Warnings.ca.gov/passenger-vehicle.";
  for (const size of [8.1, 7.5, 7, 6.5, 6, 5.8]) {
    const lines = wrap(warning, "body", size, X(478));
    const pitch = size + 1;
    if (lines.length * pitch + 9 > m(1045) - wTop) continue;
    lines.forEach((l, i) => T(p, l, X(1000), wTop + 6 + i * pitch, size, "body"));
    return true;
  }
  return false;
}

const spec: TabloidSpec = {
  eqStyle: EQ_STYLE,
  paintFirst(p: Painter, ctx: FirstPageContext): FirstPageResult | null {
    const { d, input } = ctx;
    const noticeLines = disclosureLines(input).flatMap((text) => wrap(text, "body", 8.1, X(825)));
    const embeddedDisclosure = noticeLines.length <= 12;
    const noticeTop = X(842) - (25 + 10 * noticeLines.length);
    const bottom = embeddedDisclosure ? X(1063) : ctx.footerTop * 0.612 - 6;
    // Long dealer notices still use the standard, chassis-wide disclosed footer.
    const pivot = 860;
    const m: Ym = (px) => px <= pivot ? X(px) : X(pivot) + (px - pivot) * (bottom - X(pivot)) / (FRAME_BOTTOM - pivot);
    R(p, X(35), m(FRAME_TOP), X(1630), m(FRAME_BOTTOM) - m(FRAME_TOP), BROWN);
    R(p, X(42), m(175), X(893), m(860) - m(175), PAPER);
    R(p, X(42), m(435), X(893), 1.1, BROWN);
    if (!paintPricing(p, d, m)) return null;
    paintHeader(p, d, m);
    T(p, "STANDARD EQUIPMENT", X(50), m(190), 8, "bold");
    T(p, "INCLUDED AT NO EXTRA CHARGE", X(50) + 99, m(190), 8, "bold");
    R(p, X(50) + 99, m(190) + 9, X(215), 0.8, INK);
    if (!paintBottom(p, d, input, m)) return null;

    const g = makeGrid(m(60), 60, m(60) + 0.715 * 450, 510);
    paintCatalogEpa(p, d, g, 945, 60, { externalPassportBadge: true });
    if (d.regulatory.epaStatus === "VERIFIED" && d.regulatory.combinedMpg !== undefined) {
      paintFuelPump(p, X(956), g.y(150), 24);
    }
    if (d.vehicle.fuelType) paintFuelPump(p, X(1436), g.y(68), 18);
    const safetyTop = m(514);
    paintCatalogSafety(p, d, X(945), safetyTop, X(448), m(862) - safetyTop, { rowStretch: 1.16, lincolnGeometry: true });
    // Do not reproduce Lincoln advertising or transfer its QR. Keep these
    // rectangles as distinct AutoLabels information, not fictitious terms.
    R(p, X(1400), safetyTop, X(245), m(819) - safetyTop, PAPER, 1.3);
    T(p, "VEHICLE RECORD", X(1414), safetyTop + 14, 10, "bold");
    wrap("Equipment and pricing shown are limited to the source data available for this vehicle.",
      "body", 8, X(217)).forEach((line, i) => T(p, line, X(1414), safetyTop + 32 + i * 11, 8, "body"));
    const passportUrl = d.document.passportUrl.trim();
    let recordY = safetyTop + 66;
    const recordRows: Array<[string, string | null | undefined]> = [
      ["VIN", d.vehicle.vin],
      ["MODEL", [d.vehicle.year, d.vehicle.make, d.vehicle.model].filter(Boolean).join(" ")],
    ];
    if (!passportUrl) recordRows.push(
      ["TRIM", d.vehicle.trim],
      ["DRIVETRAIN", d.vehicle.drivetrain],
      ["EXTERIOR", colorText(d.vehicle.exteriorColor, d.vehicle.exteriorColorCode)],
    );
    for (const [label, value] of recordRows) {
      if (!value) continue;
      R(p, X(1414), recordY - 5, X(217), 0.7, BROWN);
      T(p, label, X(1414), recordY, 7.5, "bold");
      const lines = wrap(value, "body", 7.8, X(216)).slice(0, 2);
      lines.forEach((line, i) => T(p, line, X(1414), recordY + 11 + i * 8.8, 7.8, "body"));
      recordY += 27 + Math.max(lines.length - 1, 0) * 8.8;
    }
    if (passportUrl) paintMarketPassBadge(p, passportUrl, X(1414), m(701));
    R(p, X(1400), m(827), X(245), m(922) - m(827), PAPER, 1.3);
    T(p, "REPRODUCTION INFORMATION", X(1414), m(837), 8, "bold");
    wrap("Verify details against the original manufacturer label.", "body", 7.5, X(216))
      .forEach((line, i) => T(p, line, X(1414), m(855) + i * 9.2, 7.5, "body"));

    const warranty = warrantySection(d, "Warranty");
    const category = (heading: string): number => {
      if (/exterior|lighting/i.test(heading)) return 0;
      if (/interior|comfort|seating/i.test(heading)) return 1;
      if (/safety|security|warranty/i.test(heading)) return 3;
      return 2;
    };
    const sections = [...buildSections(input), ...(warranty ? [warranty] : [])]
      .sort((a, b) => category(a.heading) - category(b.heading));
    const entries = toEntries(sections, (s) => /^safety/i.test(s) ? "SAFETY/SECURITY" : s.toUpperCase(), 6,
      (heading, i) => category(heading) !== category(sections[i - 1].heading), input.equipmentNote)
      .map((e) => (e.heading || e.note ? e : { ...e, text: e.text.toUpperCase() }));
    if (!sections.length) entries.unshift({ text: "Standard equipment not available for this vehicle.", heading: false, gapBefore: 0, note: true });
    if (!warranty) {
      const at = entries.length && entries[entries.length - 1].note ? entries.length - 1 : entries.length;
      entries.splice(at, 0, { text: "WARRANTY", heading: true, gapBefore: 6 }, { text: "Not available for this vehicle.", heading: false, gapBefore: 0, note: true });
    }
    const n = 4 + ctx.extraColumns;
    const gap = 10;
    const w = (880 - gap * (n - 1)) / n;
    const anchors = [[50, 219], [281.25, 218], [512.5, 208], [731.25, 202]];
    const region = (y0: number, y1: number) => Array.from({ length: n }, (_, i) => ({
      x: Q(X(n === 4 ? anchors[i][0] : 50 + i * (w + gap))),
      w: Q(X(n === 4 ? anchors[i][1] : w)), top: Q(m(y0)), bottom: Q(m(y1)),
    }));
    const equipmentBottom = embeddedDisclosure ? (noticeTop - 9) / PX : 856;
    const { placed, rest } = flow(entries, [...region(217, 432), ...region(630, equipmentBottom)], ctx.style);
    paintPlaced(p, placed, ctx.style, { bullet: "dot" });
    if (embeddedDisclosure) {
      p.rect(X(50), noticeTop, X(872), X(842) - noticeTop, "#F7F5F5", BROWN, 0.7);
      T(p, REPRODUCTION_BANNER, X(60), noticeTop + 6, 9.1, "bold");
      noticeLines.forEach((line, i) => T(p, line, X(60), noticeTop + 19 + 10 * i, 8.1, "body"));
    }
    return { ...placedResult(entries, rest), embeddedDisclosure };
  },
};

export const buildLincolnNautilusGasLayout: VariantLayoutBuilder = (input): LayoutModel | null => {
  const model = assembleTabloid(input, spec);
  if (model && (model.width !== TABLOID_WIDTH || model.height !== TABLOID_HEIGHT)) return null;
  return model;
};
