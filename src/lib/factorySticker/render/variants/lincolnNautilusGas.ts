// 17x11 reproduction layout for the 2026 Lincoln Nautilus (gasoline), translated
// from the geometry of "Lincoln_2026_Nautilus_Premiere" (Figma file
// e0549oHeHY7hoityL1ljd7, master 1:394). The reference follows the Ford label
// family of the F-250 module (white equipment panel in a coloured frame with an
// options-and-price block and a total strip), but carries the EPA
// fuel-economy panel and the NHTSA panel at the right where the F-250 carries
// the California Air Resources Board panel, so the layout is its own, built on
// the shared EPA and safety panels. Geometry is written in the reference's 100
// dpi pixels (1700 x 1100) and mapped by X() and m().
//
// The frame fills the sheet as it does on the reference, which leaves no room
// for the page-wide disclosure footer: the reproduction notice is printed in a
// box inside the equipment panel instead, and the template declines (the
// caller falls back) when the notice is too long for that box.
//
// Every printed value comes from render data. The Lincoln star is an
// alpha-masked raster extracted from the reference PDF. The Lincoln app,
// Lincoln Protect and Lincoln Automotive Financial Services advertisements,
// the ramp, rail, order and production codes, the residency-restrictions box,
// the source QR and the federal-law statement are not reproduced. The boxes
// that take the advertisements' place carry reproduction provenance, saved
// vehicle facts and the 0.90in Vehicle Passport QR, never OEM advertising.
// The reference prints no parts-content box, so none is drawn.

import type { FactoryStickerData } from "../../types.ts";
import { Painter, formatMoney, fuelCategoryLabel, type LayoutModel } from "../layout.ts";
import { PASSPORT_QR_CAPTION, QR_PANEL_HEADING, REPRODUCTION_BANNER } from "../../reproduction.ts";
import { VARIANT_LOGOS } from "./logoArtwork.ts";
import { INK, PAPER, type VariantLayoutBuilder } from "./shared.ts";
import { PASSPORT_QR_PT, R, T, wrap } from "./hyundaiTucsonGas.ts";
import {
  TABLOID_HEIGHT, TABLOID_WIDTH, assembleTabloid, buildSections, colorText, dealerLines, disclosureLines, flow, paintPlaced, paintSafetyPanel,
  placedResult, priceRowsWithoutColors, toEntries, totalMsrp, warrantySection,
  type FirstPageContext, type FirstPageResult, type FlowStyle, type SafetyOpts, type TabloidSpec,
} from "./tabloidCommon.ts";
import {
  PRICE_FOOTNOTE, PX, Q, isNhtsaRated, makeGrid, msrpWithOptions, optionsTotalOf, paintCatalogEpa, paintCatalogSafety, paintFuelPump,
} from "./catalogBlocks.ts";
import { fitSize } from "./fcaCommon.ts";
import { placeRows } from "./priceColumns.ts";

export const LINCOLN_NAUTILUS_GAS_ID = "lincoln_2026_nautilus_premiere";

const BROWN = "#463738";
const PASS_NAVY = "#0C2251";
const PASS_SAPPHIRE = "#1C53C7";
const EQ_STYLE: FlowStyle = { size: 12.6, lh: 14.0, hang: 5, inset: 9 };
const FRAME_TOP = 45;
const FRAME_BOTTOM = 1053;
// Row tops, star column and rule weight are measured on the reference in points; Q() puts them in the panel's units.
const SAFETY: SafetyOpts = {
  headerH: 36, footerH: 73, subFrac: 0.276, valFrac: 0.57, titleSize: 19, labelSize: 14.5, noteSize: 10.2, footSize: 11.6, stretch: 1.16,
  rows: { 67: Q(50.5), 71: Q(57), 95: Q(70.5), 145: Q(104.5), 149: Q(111.5), 173: Q(124.5), 206: Q(151), 210: Q(159), 232: Q(172) },
  star: { x: Q(188), size: Q(10.8), pitch: Q(18) },
  rule: Q(2.3),
};

const X = (px: number): number => px * PX;
// Below the equipment panel (860) the bottom row is stretched by 203/193, so the frame's 1053 lands where 1063 would unscaled.
const m = (px: number): number => X(px <= 860 ? px : 860 + ((px - 860) * 203) / 193);

const plain = (n: number | undefined): string => (n === undefined ? "NOT AVAILABLE" : formatMoney(n));

function paintHeader(p: Painter, d: FactoryStickerData): void {
  const v = d.vehicle;
  R(p, X(42), m(55), X(188), m(175) - m(55), PAPER);
  const logo = VARIANT_LOGOS.lincoln;
  const h = m(160) - m(75);
  const w = (h * logo.slot.w) / logo.slot.h;
  p.image(logo.png, logo.assetId, X(135) - w / 2, m(75), w, h);
  T(p, "VEHICLE DESCRIPTION", X(233), m(61), 7.4, "bold", { color: PAPER });
  const name = [v.make, v.model].filter(Boolean).join(" ").toUpperCase();
  if (name) T(p, name, X(231), m(79), fitSize(name, "bold", 26.7, X(490), 9), "bold", { color: PAPER });
  if (/^[A-HJ-NPR-Z0-9]{17}$/.test(v.vin)) T(p, v.vin.slice(-8), X(915), m(63), 23, "bold", { align: "right", color: PAPER });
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
function paintPricing(p: Painter, d: FactoryStickerData): boolean {
  const rows = priceRowsWithoutColors(d).map((r) => ({
    label: r.label.toUpperCase(), amount: r.amount, features: r.features.map((f) => `• ${f.toUpperCase()}`),
  }));
  // The reference prints the included equipment group above the optional items. Only a leading group
  // whose name and single content line fit that slot goes there; every other row stays in the option columns.
  const first = rows[0];
  if (first?.amount === "INCLUDED" && first.features.length === 1
    && wrap(first.label, "bold", 7.4, X(270)).length === 1 && wrap(first.features[0], "body", 7.4, X(260)).length === 1) {
    T(p, first.label, X(50), m(469), 7.4, "bold");
    T(p, first.features[0], X(50), m(483), 7.4, "body");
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

function paintBottom(p: Painter, d: FactoryStickerData, input: FirstPageContext["input"]): void {
  const f = d.factory;
  const top = m(862);
  const foot = m(1045);
  R(p, X(42), top, X(581), foot - top, PAPER, 1.1);
  const dealer = dealerLines(d).slice(0, 4);
  if (dealer.length < 3) R(p, X(42), m(923), X(406), 0.8, BROWN);
  R(p, X(42), m(981), X(406), 0.8, BROWN);
  R(p, X(347), top, 0.8, foot - top, BROWN);
  R(p, X(448), m(921), X(175), 0.9, BROWN);
  R(p, X(448), m(980), X(175), 0.9, BROWN);
  R(p, X(448), top, 0.9, m(980) - top, BROWN);
  T(p, "SOLD TO", X(50), m(869), 7.4, "bold");
  if (f.dealerCode) T(p, f.dealerCode.toUpperCase(), X(56) + 44, m(869), 7.4, "bold");
  dealer.forEach((l, i) => T(p, l, X(55), m(890) + i * 10, fitSize(l, "body", 7.6, X(283), 5.8), "body"));
  const fact = (label: string, value: string | undefined, labelTop: number, valueTop: number): void => {
    if (!value) return;
    const size = fitSize(value.toUpperCase(), "body", 8, X(153), 5.8);
    T(p, label, X(459), m(labelTop), 6, "body", { color: BROWN });
    wrap(value.toUpperCase(), "body", size, X(153)).forEach((l, i) => T(p, l, X(459), m(valueTop) + i * (size + 1), size, "body"));
  };
  fact("FINAL ASSEMBLY PLANT", f.finalAssemblyPoint ?? f.assemblyPlant, 872, 890);
  fact("METHOD OF TRANSP.", f.transportMethod, 927, 944);
  const total = totalMsrp(d);
  T(p, "TOTAL MSRP", X(633), m(881), 13, "bold", { color: PAPER });
  T(p, total !== undefined ? formatMoney(total) : "NOT AVAILABLE", X(925), m(881), total !== undefined ? 13 : 9, "bold", { align: "right", color: PAPER });
  R(p, X(623), m(980), X(312), foot - m(980), PAPER, 1.1);
  wrap(PRICE_FOOTNOTE, "body", 6.4, X(272)).forEach((l, i) => T(p, l, X(643), m(994) + i * 7.4, 6.4, "body"));

  R(p, X(945), m(868), X(448), m(922) - m(868), PAPER, 1.3);
  T(p, d.vehicle.vin, X(1169), m(871), 8.4, "bold", { align: "center" });
  if (input.layout.barcodePayload) p.barcode(X(1027), m(888), X(292), m(918) - m(888), input.layout.barcodePayload, INK);

  const wTop = m(928);
  R(p, X(945), wTop, X(544), foot - wTop, PAPER, 1.4);
  R(p, X(1496), wTop, X(149), foot - wTop, PAPER, 1.3);
  T(p, "AUTOLABELS", X(1570), wTop + 14, 8, "bold", { align: "center" });
  T(p, "VIN-specific reproduction", X(1570), wTop + 27, 7, "body", { align: "center" });
  p.path("M10 0 L20 18 L0 18 Z", X(956), wTop + 8, 20, 18, "#FFDF55", INK, 1.2);
  T(p, "!", X(956) + 10, wTop + 14, 10, "bold", { align: "center" });
  const warning = "WARNING: Operating, servicing and maintaining a passenger vehicle, pickup truck, van, or off-road vehicle can expose you to chemicals including engine exhaust, carbon monoxide, phthalates, and lead, which are known to the State of California to cause cancer and birth defects or other reproductive harm. To minimize exposure, avoid breathing exhaust, do not idle the engine except as necessary, service your vehicle in a well-ventilated area and wear gloves or wash your hands frequently when servicing your vehicle. For more information go to www.P65Warnings.ca.gov/passenger-vehicle.";
  wrap(warning, "body", 8.1, X(478)).forEach((l, i) => T(p, l, X(1000), wTop + 6 + i * 9.1, 8.1, "body"));
}

/** The boxes in the place of the reference's advertising rail: saved vehicle facts, the Passport QR card and a provenance note. */
function paintRail(p: Painter, d: FactoryStickerData, top: number): void {
  const v = d.vehicle;
  const L = X(1414);
  R(p, X(1400), top, X(245), m(819) - top, PAPER, 1.3);
  T(p, "VEHICLE RECORD", L, top + 14, 10, "bold");
  wrap("Equipment and pricing shown are limited to the source data available for this vehicle.", "body", 8, X(217))
    .forEach((l, i) => T(p, l, L, top + 32 + i * 11, 8, "body"));
  let y = top + 66;
  const row = (label: string, value: string | null | undefined): void => {
    if (!value) return;
    R(p, L, y - 5, X(217), 0.7, BROWN);
    T(p, label, L, y, 7.5, "bold");
    const lines = wrap(value, "body", 7.8, X(216)).slice(0, 2);
    lines.forEach((l, i) => T(p, l, L, y + 11 + i * 8.8, 7.8, "body"));
    y += 27 + Math.max(lines.length - 1, 0) * 8.8;
  };
  row("VIN", v.vin);
  row("MODEL", [v.year, v.make, v.model].filter(Boolean).join(" "));
  const url = d.document.passportUrl.trim();
  if (!url) {
    row("TRIM", v.trim);
    row("DRIVETRAIN", v.drivetrain);
    row("EXTERIOR", colorText(v.exteriorColor, v.exteriorColorCode));
  } else {
    const by = m(701);
    const qx = L + 150 - PASSPORT_QR_PT;
    p.rect(L, by, 156, 80, "#EAF0FF", PASS_SAPPHIRE, 0.8);
    R(p, L, by, 156, 4, PASS_SAPPHIRE);
    R(p, qx, by + 9, PASSPORT_QR_PT, PASSPORT_QR_PT, PAPER);
    p.qr(qx, by + 9, PASSPORT_QR_PT, url, INK);
    T(p, "AUTOLABELS", L + 8, by + 12, 6.8, "bold", { color: PASS_SAPPHIRE });
    T(p, QR_PANEL_HEADING, L + 8, by + 24, 11, "bold", { color: PASS_NAVY });
    wrap(PASSPORT_QR_CAPTION, "body", 7.4, 65).forEach((l, i) => T(p, l, L + 8, by + 44 + i * 9, 7.4, "body", { color: PASS_NAVY }));
  }
  R(p, X(1400), m(827), X(245), m(922) - m(827), PAPER, 1.3);
  T(p, "REPRODUCTION INFORMATION", L, m(837), 8, "bold");
  wrap("Verify details against the original manufacturer label.", "body", 7.5, X(216)).forEach((l, i) => T(p, l, L, m(855) + i * 9.2, 7.5, "body"));
}

// Equipment columns in the reference's order: exterior, interior, functional, then safety and warranty.
const column = (heading: string): number => {
  if (/exterior|lighting/i.test(heading)) return 0;
  if (/interior|comfort|seating/i.test(heading)) return 1;
  return /safety|security|warranty/i.test(heading) ? 3 : 2;
};
const COLUMNS = [[50, 219], [281.25, 218], [512.5, 208], [731.25, 202]];

const spec: TabloidSpec = {
  eqStyle: EQ_STYLE,
  ownDisclosure: true,
  paintFirst(p: Painter, ctx: FirstPageContext): FirstPageResult | null {
    const { d, input } = ctx;
    const notice = disclosureLines(input).flatMap((s) => wrap(s, "body", 8.1, X(825)));
    // A thirteenth line would push the notice box into the price block above it.
    if (notice.length > 12) return null;
    const noticeTop = X(842) - (25 + 10 * notice.length);
    R(p, X(35), m(FRAME_TOP), X(1630), m(FRAME_BOTTOM) - m(FRAME_TOP), BROWN);
    R(p, X(42), m(175), X(893), m(860) - m(175), PAPER);
    R(p, X(42), m(435), X(893), 1.1, BROWN);
    if (!paintPricing(p, d)) return null;
    paintHeader(p, d);
    T(p, "STANDARD EQUIPMENT", X(50), m(190), 8, "bold");
    T(p, "INCLUDED AT NO EXTRA CHARGE", X(50) + 99, m(190), 8, "bold");
    R(p, X(50) + 99, m(190) + 9, X(215), 0.8, INK);
    paintBottom(p, d, input);

    const g = makeGrid(m(60), 60, m(60) + 0.715 * 450, 510);
    paintCatalogEpa(p, d, g, 945, 60, { qr: false });
    // The reference's fuel-pump glyphs; a battery-electric record drawn on this panel gets none.
    if (fuelCategoryLabel(d.vehicle.fuelType) !== "Electric Vehicle") {
      if (d.regulatory.epaStatus === "VERIFIED" && d.regulatory.combinedMpg !== undefined) paintFuelPump(p, X(956), g.y(150), 24);
      if (d.vehicle.fuelType) paintFuelPump(p, X(1436), g.y(68), 18);
    }
    const safetyTop = m(514);
    const safetyH = m(862) - safetyTop;
    if (isNhtsaRated(d)) paintSafetyPanel(p, d, Q(X(945)), Q(safetyTop), Q(X(448)), Q(safetyH), SAFETY);
    else paintCatalogSafety(p, d, X(945), safetyTop, X(448), safetyH);
    paintRail(p, d, safetyTop);

    const warranty = warrantySection(d, "Warranty");
    const sections = [...buildSections(input), ...(warranty ? [warranty] : [])].sort((a, b) => column(a.heading) - column(b.heading));
    const entries = toEntries(sections, (s) => (/^safety/i.test(s) ? "SAFETY/SECURITY" : s.toUpperCase()), 6,
      (heading, i) => column(heading) !== column(sections[i - 1].heading), input.equipmentNote)
      .map((e) => (e.heading || e.note ? e : { ...e, text: e.text.toUpperCase() }));
    if (!sections.length) entries.unshift({ text: "Standard equipment not available for this vehicle.", heading: false, gapBefore: 0, note: true });
    if (!warranty) {
      const at = entries.length && entries[entries.length - 1].note ? entries.length - 1 : entries.length;
      entries.splice(at, 0, { text: "WARRANTY", heading: true, gapBefore: 6 }, { text: "Not available for this vehicle.", heading: false, gapBefore: 0, note: true });
    }
    const n = 4 + ctx.extraColumns;
    const gap = 10;
    const w = (880 - gap * (n - 1)) / n;
    const region = (top: number, bottom: number) => Array.from({ length: n }, (_, i) => (
      { x: Q(X(n === 4 ? COLUMNS[i][0] : 50 + i * (w + gap))), w: Q(X(n === 4 ? COLUMNS[i][1] : w)), top: Q(top), bottom: Q(bottom) }
    ));
    const { placed, rest } = flow(entries, [...region(m(217), m(432)), ...region(m(630), noticeTop - 9)], ctx.style);
    paintPlaced(p, placed, ctx.style, { bullet: "dot" });
    p.rect(X(50), noticeTop, X(872), X(842) - noticeTop, "#F7F5F5", BROWN, 0.7);
    T(p, REPRODUCTION_BANNER, X(60), noticeTop + 6, 9.1, "bold");
    notice.forEach((l, i) => T(p, l, X(60), noticeTop + 19 + 10 * i, 8.1, "body"));
    return placedResult(entries, rest);
  },
};

export const buildLincolnNautilusGasLayout: VariantLayoutBuilder = (input): LayoutModel | null => {
  const model = assembleTabloid(input, spec);
  if (model && (model.width !== TABLOID_WIDTH || model.height !== TABLOID_HEIGHT)) return null;
  return model;
};
