import { costNoteOf } from "./shared.ts";
// Dedicated reproduction layouts for the US Letter reference variants
// (INFINITI 2026 QX60 SPORT AWD, Nissan 2026 Pathfinder Platinum 4WD).
//
// Geometry is translated from the owner's Figma masters (file
// bNby4OyBUWhkHvVTbldgy4, masters 2:12 and 24:167). Those masters are
// drawn at 2x on a 1584 x 1224 canvas, so every coordinate below is
// written in Figma units and halved into PDF points by u(). Figma is the
// design source only; nothing here is fetched at render time.
//
// Rules carried from the handoff:
//   * every value comes from the render data; reference sample text is
//     never a default, and an absent fact omits its line or prints an
//     explicit "not available" state, never a zero
//   * the logo slot carries the owner-authorized artwork from the master
//   * EPA agency seals and the source QR are not reproduced; the Vehicle
//     Passport QR prints at 0.90in (quiet zone included) in the free foot of
//     the pricing column, and drops to the EPA footer slot only when the
//     price list leaves no room; it prints only when a Passport URL exists
//   * the OEM publication/phone footer is omitted until verified per OEM
//   * equipment is compacted down to the 5.5pt floor on the single page;
//     content that still does not fit returns null so the generic one-page
//     layout (or a review hold) decides, never a second page

import type { FactoryStickerData, StandardEquipmentGroup } from "../../types.ts";
import {
  marketpassBrandingVariant,
  outcomeOf,
  paintMarketpassBranding,
  planMarketpassBranding,
  type MarketpassBrandingPlan,
} from "../marketpassBranding/paint.ts";
import {
  PAGE_HEIGHT,
  PAGE_WIDTH,
  Painter,
  formatMoney,
  formatPlain,
  measureText,
  fitOk,
  fuelCategoryLabel,
  runInLines,
  validateModel,
  wrapText,
  type LayoutFont,
  type LayoutModel,
} from "../layout.ts";
import {
  EPA_BLUE,
  INK,
  PAPER,
  box,
  pt,
  pump,
  roundedRectPath,
  paintVariantLogo,
  scale,
  stars,
  txt,
  u,
  wrapFigma,
  type VariantRenderInput,
} from "./shared.ts";
import {
  PASSPORT_QR_CAPTION,
  REPRODUCTION_BANNER,
  reproductionDisclosureLines,
  QR_PANEL_HEADING,
  QR_PANEL_POWERED_MARK,
  QR_PANEL_POWERED_PREFIX,
} from "../../reproduction.ts";

export const LETTER_VARIANT_LAYOUT_VERSION = "1.0.0";



interface SectionSpec {
  id: string;
  heading: string;
  column: 1 | 2;
  /** Matched against the source's equipment-group name, lower-cased. */
  match: RegExp;
}

export interface LetterVariantConfig {
  variantKey: string;
  logo: "infiniti" | "nissan";
  sections: SectionSpec[];
  /** Section that receives groups no other section claims. */
  fallbackSection: string;
  ownershipHeading: string;
  /** Option and package names print in capitals, as the brand's label does. */
  upperOptionNames?: boolean;
}

const MECHANICAL = /mechanical|performance|engine|powertrain|drivetrain|chassis|suspension|functional|towing|capacit/;
const AUDIO = /audio|infotainment|entertainment|technolog|connect|multimedia|navigation/;

export const INFINITI_QX60_CONFIG: LetterVariantConfig = {
  variantKey: "infiniti-2026-qx60-sport-awd",
  logo: "infiniti",
  sections: [
    { id: "mechanical", heading: "MECHANICAL AND PERFORMANCE:", column: 1, match: MECHANICAL },
    { id: "driver", heading: "DRIVER ASSISTANCE:", column: 1, match: /driver|assist|adas|propilot/ },
    { id: "comfort", heading: "COMFORT & CONVENIENCE:", column: 1, match: /comfort|convenience|interior|exterior|seat|climate/ },
    { id: "audio", heading: "AUDIO & INFOTAINMENT:", column: 2, match: AUDIO },
    { id: "safety", heading: "SAFETY:", column: 2, match: /safety|security|airbag/ },
  ],
  fallbackSection: "comfort",
  ownershipHeading: "TOTAL OWNERSHIP EXPERIENCE",
  upperOptionNames: true,
};

// Nissan's master inherits INFINITI's slot names positionally: its
// "comfort" slot prints Safety & Security, "driver" prints Comfort &
// Convenience and "safety" prints Exterior (see the binding crosswalk).
export const NISSAN_PATHFINDER_CONFIG: LetterVariantConfig = {
  variantKey: "nissan-2026-pathfinder-platinum-4wd",
  logo: "nissan",
  sections: [
    { id: "mechanical", heading: "MECHANICAL AND PERFORMANCE:", column: 1, match: MECHANICAL },
    { id: "safetySecurity", heading: "SAFETY & SECURITY:", column: 1, match: /safety|security|airbag|driver|assist|adas|propilot/ },
    { id: "exterior", heading: "EXTERIOR:", column: 2, match: /exterior|wheel|body|light|roof|glass|mirror/ },
    { id: "comfortConvenience", heading: "COMFORT & CONVENIENCE:", column: 1, match: /comfort|convenience|interior|seat|climate/ },
    { id: "audio", heading: "AUDIO & INFOTAINMENT:", column: 2, match: AUDIO },
  ],
  fallbackSection: "comfortConvenience",
  ownershipHeading: "NISSAN OWNERSHIP INFORMATION",
};

// Print order inside each column, matching the masters.
const COLUMN_ORDER: Record<string, string[]> = {
  "infiniti-2026-qx60-sport-awd": ["mechanical", "comfort", "driver", "audio", "safety"],
  "nissan-2026-pathfinder-platinum-4wd": ["mechanical", "safetySecurity", "comfortConvenience", "audio", "exterior"],
};

export const LETTER_VARIANT_CONFIGS: Record<string, LetterVariantConfig> = {
  [INFINITI_QX60_CONFIG.variantKey]: INFINITI_QX60_CONFIG,
  [NISSAN_PATHFINDER_CONFIG.variantKey]: NISSAN_PATHFINDER_CONFIG,
};

// ── Geometry (Figma units, absolute on the 1584 x 1224 master) ─────────

const BODY_X = 44;
const BODY_Y = 158;
const BODY_W = 1488;
const COLS_TOP = BODY_Y + 111;
const COL1_X = BODY_X + 10;
const COL1_W = 248;
const COL2_X = BODY_X + 268.5 + 5;
const COL2_W = 246;
const COL_BOTTOM = COLS_TOP + 775 - 8;
const PRICE_X = BODY_X + 526 + 4;
const PRICE_W = 298;
const PRICE_BOTTOM = COLS_TOP + 750;
const RIGHT_X = BODY_X + 836;
const ITEM_PX = 11.4;
// 0.90in printed, four-module quiet zone included (2 Figma units per point).
export const PASSPORT_QR_TARGET = 129.6;
const PASSPORT_QR_FOOTER = 64;
const QR_HEAD = 16;
const QR_CAPTION = 16;
const QR_GAP = 16;
const ITEM_LH = 12.2;

interface LetterStyle { px: number; lh: number }

// Master type first, then leading tightens to the tightest approved ratio,
// then the size steps down to the 5.5pt equipment floor (11px at 2x).
const LETTER_STYLES: LetterStyle[] = [
  { px: ITEM_PX, lh: ITEM_LH },
  { px: ITEM_PX, lh: 11.95 },
  { px: ITEM_PX, lh: 11.7 },
  { px: 11.2, lh: 11.9 },
  { px: 11.2, lh: 11.7 },
  { px: 11, lh: 11.66 },
];
const DISCLOSURE_Y = 1100;

interface Section {
  spec: SectionSpec;
  items: string[];
}

function assignSections(
  config: LetterVariantConfig,
  groups: Array<{ hint: string; items: string[] }>,
): Section[] {
  const byId = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const g of groups) {
    const hint = g.hint.toLowerCase();
    const spec = config.sections.find((s) => s.match.test(hint))
      ?? config.sections.find((s) => s.id === config.fallbackSection)!;
    for (const raw of g.items) {
      const item = raw.trim();
      const key = item.toUpperCase();
      if (!item || seen.has(key)) continue;
      seen.add(key);
      const list = byId.get(spec.id) ?? [];
      list.push(item);
      byId.set(spec.id, list);
    }
  }
  return COLUMN_ORDER[config.variantKey]
    .map((id) => config.sections.find((s) => s.id === id)!)
    .filter((spec) => (byId.get(spec.id) ?? []).length > 0)
    .map((spec) => ({ spec, items: byId.get(spec.id)! }));
}

const CATEGORY_HINT: Record<StandardEquipmentGroup["category"], string> = {
  EXTERIOR: "exterior",
  INTERIOR: "interior",
  COMFORT_CONVENIENCE: "comfort convenience",
  FUNCTIONAL: "functional",
  POWERTRAIN: "mechanical",
  SAFETY_SECURITY: "safety",
  TECHNOLOGY: "technology",
  OTHER: "other",
};

/** Lines a flowed equipment entry occupies: heading or wrapped item. */
interface FlowLine {
  /** Source item this line belongs to; every line must place for it to count. */
  itemId?: number;
  item?: string;
  text: string;
  font: LayoutFont;
  indent: number;
  gapBefore: number;
  heading: boolean;
  /** Run-in line: each drawn piece with its offset in Figma units. */
  tokens?: Array<{ text: string; font: LayoutFont; x: number; comma: boolean }>;
  /** Items whose last piece is on this run-in line. */
  done?: Array<{ itemId: number; item: string }>;
}

function flowRunInLines(sections: Section[], width: number, px: number): Array<{ column: 1 | 2; lines: FlowLine[] }> {
  const size = pt(px);
  let nextId = 0;
  return sections.map((s, si) => {
    const ids = new Map(s.items.map((item) => [item, nextId++]));
    const lines: FlowLine[] = runInLines(s.spec.heading, s.items, size, u(width - 8)).map((l, li) => ({
      text: l.tokens.map((t) => t.text).join(" "),
      font: "body",
      indent: 0,
      gapBefore: li === 0 && si > 0 ? 12 : 0,
      heading: li === 0,
      tokens: l.tokens.map((t) => ({ text: t.text, font: t.bold ? "bold" : "body", x: t.x * 2, comma: t.comma })),
      done: l.tokens.flatMap((t) => (t.item ? [{ itemId: ids.get(t.item)!, item: t.item }] : [])),
    }));
    return { column: s.spec.column, lines };
  });
}

function flowLines(sections: Section[], width: number, px: number): Array<{ column: 1 | 2; lines: FlowLine[] }> {
  const size = pt(px);
  let nextId = 0;
  return sections.map((s, si) => {
    const lines: FlowLine[] = [{
      text: s.spec.heading, font: "bold", indent: 0, gapBefore: si === 0 ? 0 : 12, heading: true,
    }];
    for (const item of s.items) {
      const wrapped = wrapText(item, "body", size, u(width - 8));
      const itemId = nextId++;
      wrapped.forEach((text, i) => lines.push({ itemId, item, text, font: "body", indent: i === 0 ? 0 : 8, gapBefore: 0, heading: false }));
    }
    return { column: s.spec.column, lines };
  });
}

interface PlacedLine extends FlowLine {
  x: number;
  top: number;
}

/**
 * Places section lines into the two equipment columns. Column 2 sections
 * start at their master position; if column 1 overflows, its remainder
 * runs into column 2 ahead of them. Anything left continues on later pages.
 */
function placeEquipment(blocks: Array<{ column: 1 | 2; lines: FlowLine[] }>, itemLh: number): { placed: PlacedLine[]; rest: FlowLine[] } {
  const placed: PlacedLine[] = [];
  const cols = [
    { x: COL1_X, top: COLS_TOP + 109, w: COL1_W },
    { x: COL2_X, top: COLS_TOP + 98, w: COL2_W },
  ];
  let col = 0;
  let y = cols[0].top;
  const queue: FlowLine[] = [];
  let firstCol2 = blocks.findIndex((b) => b.column === 2);
  if (firstCol2 < 0) firstCol2 = blocks.length;
  blocks.forEach((b, i) => {
    if (i === firstCol2) queue.push({ text: "", font: "body", indent: 0, gapBefore: 0, heading: false });
    queue.push(...b.lines);
  });
  let i = 0;
  while (i < queue.length) {
    const line = queue[i];
    if (line.text === "") {
      if (col === 0) { col = 1; y = cols[1].top; }
      i++;
      continue;
    }
    const gap = y === cols[col].top ? 0 : line.gapBefore;
    // Keep a heading with its first item.
    const need = gap + itemLh * (line.heading ? 2 : 1);
    if (y + need > COL_BOTTOM) {
      if (col === 0) { col = 1; y = cols[1].top; continue; }
      break;
    }
    y += gap;
    placed.push({ ...line, x: cols[col].x + line.indent, top: y });
    y += itemLh;
    i++;
  }
  const rest = queue.slice(i).filter((l) => l.text !== "");
  return { placed, rest };
}

// ── Painting helpers ──────────────────────────────────────────────────






// ── Sections ──────────────────────────────────────────────────────────

function paintBanner(p: Painter, pageLabel: string): void {
  box(p, BODY_X, 111, BODY_W, 31, null, 2);
  txt(p, REPRODUCTION_BANNER, BODY_X + 11, 115, 23, "bold");
  txt(p, pageLabel, BODY_X + BODY_W - 11, 119, 13, "bold", { align: "right" });
}

function disclosureHeight(lines: string[]): number {
  let n = 0;
  for (const para of lines) n += wrapFigma(para, "body", 15, BODY_W).length;
  return 28 + n * 17;
}

function titleLines(d: FactoryStickerData, displayMake: string): [string, string] {
  const v = d.vehicle;
  const first = [v.titleYear ?? (v.year > 0 ? String(v.year) : ""), displayMake, v.model].filter(Boolean).join(" ");
  const second = [v.trim ?? "", v.drivetrain ?? ""].filter(Boolean).join(" ").toUpperCase();
  return [first, second];
}

function paintHeader(p: Painter, d: FactoryStickerData, config: LetterVariantConfig, displayMake: string): void {
  paintVariantLogo(p, config.logo);
  const [l1, l2] = titleLines(d, displayMake);
  txt(p, l1, BODY_X + 182 + 275, BODY_Y + 18.5, 30, "bold", { align: "center", lh: 35 });
  if (l2) txt(p, l2, BODY_X + 182 + 275, BODY_Y + 18.5 + 35, 30, "bold", { align: "center", lh: 35 });
  box(p, BODY_X, BODY_Y + 108, 834, 3, INK);
}

function paintEquipment(p: Painter, placed: PlacedLine[], style: LetterStyle): void {
  box(p, BODY_X + 267, COLS_TOP, 1.5, 775, INK);
  box(p, BODY_X + 524.5, COLS_TOP, 1.5, 805, INK);
  txt(p, "Standard Equipment Included at No Extra Charge", COL1_X, COLS_TOP + 76, 11, "body", { lh: style.lh });
  for (const line of placed) {
    if (!line.tokens) {
      txt(p, line.text, line.x, line.top, style.px, line.font, { lh: style.lh });
      continue;
    }
    for (const t of line.tokens) {
      txt(p, t.text, line.x + t.x, line.top, style.px, t.font, { lh: style.lh });
      if (t.comma) txt(p, ",", line.x + t.x + measureFigma(t.text, style.px), line.top, style.px, "body", { lh: style.lh });
    }
  }
}

interface PriceRow {
  label: string[];
  amount: string | null;
  bold: boolean;
  contents: string[];
}

function priceAmount(price: number | undefined, status: string): string | null {
  if (status === "INCLUDED") return "INCLUDED";
  if (status === "NO_CHARGE") return "NO CHARGE";
  if (price === undefined) return "N/A";
  return formatPlain(price);
}

/** Returns the bottom of the pricing content; above PRICE_BOTTOM means it fits. */
function paintPricing(p: Painter | null, d: FactoryStickerData, upper = false): number {
  const eq = d.equipment;
  const pr = d.pricing;
  const rows: PriceRow[] = [
    ...eq.packages.map((k) => ({
      label: [k.code ? `${k.name}` : k.name], amount: priceAmount(k.price, k.priceStatus), bold: true, contents: k.features,
    })),
    ...eq.options.map((o) => ({
      label: [o.name], amount: priceAmount(o.price, o.priceStatus), bold: true, contents: o.features ?? [],
    })),
    ...(eq.portInstalled ?? []).map((o) => ({
      label: [o.name], amount: priceAmount(o.price, o.priceStatus), bold: true, contents: [],
    })),
  ];
  let top = COLS_TOP + 11;
  const amountX = PRICE_X + PRICE_W;
  const labelW = 236;
  const size = ITEM_PX;
  const draw = (s: string, x: number, t: number, font: LayoutFont, align?: "right"): void => {
    if (p) txt(p, s, x, t, size, font, { lh: ITEM_LH, ...(align ? { align } : {}) });
  };

  draw("Manufacturer's Suggested", PRICE_X, top, "bold");
  draw(pr.baseMsrp !== undefined ? formatMoney(pr.baseMsrp) : "NOT AVAILABLE", amountX, top, "bold", "right");
  top += ITEM_LH;
  draw("Retail Base Price:", PRICE_X, top, "bold");
  top += ITEM_LH + 16;

  if (rows.length) {
    draw("Options Included by Manufacturer", PRICE_X, top, "bold");
    top += ITEM_LH;
    for (const r of rows) {
      const label = r.label.join(" ");
      const wrapped = wrapFigma(upper ? label.toUpperCase() : label, "bold", size, labelW);
      const rowTop = top;
      wrapped.forEach((line) => {
        draw(line, PRICE_X, top, "bold");
        top += ITEM_LH;
      });
      if (r.amount) draw(r.amount, amountX, rowTop, "bold", "right");
      for (const c of r.contents) {
        for (const line of wrapFigma(c, "body", 11, labelW - 10)) {
          if (p) txt(p, line, PRICE_X + 10, top, 11, "body", { lh: 11.8 });
          top += 11.8;
        }
      }
    }
  }
  top += 8;
  if (p) box(p, PRICE_X, top, PRICE_W, 1, INK);
  top += 13;
  draw("DESTINATION CHARGES", PRICE_X, top, "body");
  draw(pr.destinationCharge !== undefined ? formatPlain(pr.destinationCharge) : "NOT AVAILABLE", amountX, top, "body", "right");
  top += ITEM_LH + 11;
  if (p) box(p, PRICE_X, top, PRICE_W, 1, INK);
  top += 20;
  const total = pr.sourceReportedTotalMsrp ?? pr.calculatedTotalMsrp;
  draw("Total*", PRICE_X, top, "bold");
  draw(total !== undefined ? formatMoney(total) : "NOT AVAILABLE", amountX, top, "bold", "right");
  top += ITEM_LH + 6;
  for (const line of wrapFigma("*Total of the original manufacturer's suggested retail prices shown. Excludes taxes, title, license, dealer-installed items and current selling price.", "body", 10, PRICE_W)) {
    if (p) txt(p, line, PRICE_X, top, 10, "body", { lh: 11.5 });
    top += 11.5;
  }
  return top;
}

interface QrPlacement { x: number; y: number; size: number }

/** The largest Passport QR, up to 0.90in, that fits below the price list; null when it fits only the footer slot. */
function pricingColumnQr(pricingBottom: number): QrPlacement | null {
  const room = PRICE_BOTTOM - pricingBottom - QR_GAP - QR_HEAD - QR_CAPTION;
  const size = Math.min(PASSPORT_QR_TARGET, room);
  if (size <= PASSPORT_QR_FOOTER) return null;
  return { x: PRICE_X + (PRICE_W - size) / 2, y: PRICE_BOTTOM - QR_CAPTION - size, size };
}

function paintPassportQr(p: Painter, passportUrl: string, q: QrPlacement): void {
  const cx = PRICE_X + PRICE_W / 2;
  txt(p, QR_PANEL_HEADING, cx, q.y - QR_HEAD, 10.4, "bold", { align: "center" });
  p.qr(u(q.x), u(q.y), u(q.size), passportUrl, INK);
  txt(p, PASSPORT_QR_CAPTION, cx, q.y + q.size + 3, 10.4, "body", { align: "center" });
}

function paintEpa(p: Painter, d: FactoryStickerData, footerQrUrl: string): void {
  const r = d.regulatory;
  const X = RIGHT_X;
  const Y = BODY_Y;
  box(p, X, Y, 650, 418, PAPER, 4);
  box(p, X + 4, Y + 4, 642, 40, INK);
  txt(p, "EPA", X + 4, Y + 8, 16, "bold", { color: PAPER, lh: 16 });
  txt(p, "DOT", X + 4, Y + 24, 16, "bold", { color: PAPER, lh: 16 });
  txt(p, "Fuel Economy and Environment", X + 47, Y + 12, 21, "bold", { color: PAPER });
  box(p, X + 435, Y + 8, 211, 32, EPA_BLUE);
  pump(p, X + 440, Y + 9, 30, INK);
  txt(p, fuelCategoryLabel(d.vehicle.fuelType), X + 435 + 208, Y + 17, 13, "bold", { align: "right" });

  if (r.epaStatus !== "VERIFIED" || r.combinedMpg === undefined) {
    for (const [i, line] of wrapFigma(
      "Fuel economy and environment information is not available from verified EPA records for this exact configuration.",
      "bold", 16, 560,
    ).entries()) {
      txt(p, line, X + 44, Y + 80 + i * 20, 16, "bold", { lh: 20 });
    }
    paintEpaFooter(p, footerQrUrl, costNoteOf(d));
    return;
  }

  pump(p, X + 7, Y + 77, 38, INK);
  txt(p, "Fuel Economy", X + 42, Y + 52, 14, "bold");
  txt(p, String(Math.round(r.combinedMpg)), X + 42, Y + 76, 86, "bold");
  txt(p, "MPG", X + 157, Y + 68, 28, "bold");
  if (r.cityMpg !== undefined) {
    txt(p, String(Math.round(r.cityMpg)), X + 157, Y + 118, 23, "bold");
    txt(p, "city", X + 160, Y + 160, 11, "body");
  }
  if (r.highwayMpg !== undefined) {
    txt(p, String(Math.round(r.highwayMpg)), X + 205, Y + 118, 23, "bold");
    txt(p, "highway", X + 202, Y + 160, 11, "body");
  }
  txt(p, "combined city/hwy", X + 42, Y + 169, 11, "body");
  const gallons = r.gallonsPer100Miles ?? (r.combinedMpg > 0 ? 100 / r.combinedMpg : undefined);
  if (gallons !== undefined) txt(p, `${gallons.toFixed(1)} gallons per 100 miles`, X + 42, Y + 182, 22, "bold", { lh: 24 });

  const delta = r.fiveYearCostDifference;
  if (delta !== undefined && delta !== 0) {
    const saves = delta > 0;
    txt(p, saves ? "You save" : "You spend", X + 434, Y + 52, 25, "bold");
    txt(p, formatMoney(Math.abs(delta)).replace(/\.00$/, ""), X + 434, Y + 84, 44, "bold");
    const tail = saves
      ? ["in fuel costs", "over 5 years", "compared to the", "average new vehicle."]
      : ["more in fuel costs", "over 5 years", "compared to the", "average new vehicle."];
    tail.forEach((line, i) => txt(p, line, X + 434, Y + 131 + i * 17, 16, "bold", { lh: 17 }));
  }

  box(p, X + 4, Y + 211, 636, 4, INK);
  if (r.annualFuelCost !== undefined) {
    const b = { x: X + 10, y: Y + 219 };
    p.path(roundedRectPath(u(178), u(96), u(10)), u(b.x), u(b.y), u(178), u(96), null, INK, u(4));
    txt(p, "Annual fuel cost", b.x + 10, b.y + 8, 20, "bold");
    txt(p, formatMoney(r.annualFuelCost).replace(/\.00$/, ""), b.x + 10, b.y + 32, 45, "bold");
  }
  const rx = X + 198;
  const ry = Y + 219;
  const hasGhg = r.greenhouseGasRating !== undefined && r.greenhouseGasRating > 0;
  const hasSmog = r.smogRating !== undefined && r.smogRating > 0;
  // A missing score prints words, never a bare track or a zero.
  txt(p, "Fuel Economy & Greenhouse Gas Rating", rx, ry, 12, "bold");
  if (hasGhg) scale(p, rx, ry + 52, 282, r.greenhouseGasRating);
  else txt(p, "Not Available", rx, ry + 22, 15, "bold");
  txt(p, "Smog Rating", rx + 294, ry, 12, "bold");
  if (hasSmog) scale(p, rx + 294, ry + 52, 146, r.smogRating);
  else txt(p, "Not Available", rx + 294, ry + 22, 15, "bold");
  if (r.co2TailpipeGpm !== undefined) {
    txt(p, `CO2 emissions: ${Math.round(r.co2TailpipeGpm)} g/mile`, rx, ry + 76, 11, "body");
  }
  paintEpaFooter(p, footerQrUrl, costNoteOf(d));
}



function paintEpaFooter(p: Painter, passportUrl: string, costNote: string): void {
  const X = RIGHT_X + 4;
  const Y = BODY_Y + 319;
  box(p, X, Y, 642, 95, INK);
  const note = `Actual results will vary for many reasons, including driving conditions and how you drive and maintain your vehicle. ${costNote}`;
  wrapFigma(note, "bold", 10.4, 500).forEach((line, i) => txt(p, line, X + 6, Y + 4 + i * 11, 10.4, "bold", { color: PAPER, lh: 11 }));
  txt(p, "fueleconomy.gov", X + 6, Y + 40, 27, "bold", { color: PAPER });
  txt(p, "Calculate personalized estimates and compare vehicles", X + 6, Y + 72, 10.4, "body", { color: PAPER });
  if (passportUrl) {
    const slotX = X + 512;
    box(p, slotX, Y, 130, 95, PAPER);
    txt(p, QR_PANEL_HEADING, slotX + 65, Y + 3, 10.4, "bold", { align: "center" });
    const qr = PASSPORT_QR_FOOTER;
    p.qr(u(slotX + 65 - qr / 2), u(Y + 16), u(qr), passportUrl, INK);
    txt(p, PASSPORT_QR_CAPTION, slotX + 65, Y + 82, 10.4, "body", { align: "center" });
  }
}

function paintSafety(p: Painter, d: FactoryStickerData): void {
  const r = d.regulatory;
  const X = RIGHT_X;
  const Y = BODY_Y + 421;
  box(p, X, Y, 423, 322, PAPER, 4);
  box(p, X + 8, Y + 4, 409, 21, INK);
  txt(p, "GOVERNMENT 5-STAR SAFETY RATINGS", X + 14, Y + 6, 16, "bold", { color: PAPER });
  const value = (n: number | undefined): number | string => {
    if (r.nhtsaStatus === "UNAVAILABLE") return "Not Available";
    if (r.nhtsaStatus === "NOT_RATED" || n === undefined || n <= 0) return "Not Rated";
    return Math.min(5, Math.round(n));
  };
  const cell = (v: number | string, top: number): void => {
    if (typeof v === "number") stars(p, X + 222, top + 1, v);
    else txt(p, v, X + 222, top, 15, "bold");
  };
  const S = X + 8;
  txt(p, "Overall Vehicle Score", S, Y + 30, 18, "bold");
  cell(value(r.overallRating), Y + 30);
  txt(p, "Based on the combined ratings of frontal, side and rollover.", S, Y + 52, 10.4, "body", { lh: 11 });
  txt(p, "Compare only to vehicles of similar size and weight.", S, Y + 63, 10.4, "body", { lh: 11 });
  box(p, S, Y + 78, 405, 3, INK);
  txt(p, "Frontal Crash", S, Y + 86, 17, "bold");
  txt(p, "Driver", X + 214 - 10, Y + 86, 17, "bold", { align: "right" });
  cell(value(r.frontalDriverRating), Y + 86);
  txt(p, "Passenger", X + 214 - 10, Y + 104, 17, "bold", { align: "right" });
  cell(value(r.frontalPassengerRating), Y + 104);
  txt(p, "Based on the risk of injury in a frontal impact.", S, Y + 125, 10.4, "body");
  box(p, S, Y + 140, 405, 3, INK);
  txt(p, "Side Crash", S, Y + 148, 17, "bold");
  txt(p, "Front seat", X + 214 - 10, Y + 148, 17, "bold", { align: "right" });
  cell(value(r.sideFrontRating), Y + 148);
  txt(p, "Rear seat", X + 214 - 10, Y + 166, 17, "bold", { align: "right" });
  cell(value(r.sideRearRating), Y + 166);
  txt(p, "Based on the risk of injury in a side impact.", S, Y + 187, 10.4, "body");
  box(p, S, Y + 202, 405, 3, INK);
  txt(p, "Rollover", S, Y + 210, 17, "bold");
  cell(value(r.rolloverRating), Y + 210);
  box(p, X + 8, Y + 246, 407, 62, INK);
  [
    "Star ratings range from 1 to 5; 5 is highest.",
    "Source: National Highway Traffic Safety Administration",
    "www.nhtsa.gov/ratings",
  ].forEach((line, i) => txt(p, line, X + 8 + 203, Y + 250 + i * 17, 13, "bold", { align: "center", color: PAPER, lh: 17 }));
}

/** True when the origin box has verified parts content or assembly/origin facts to print. */
function originHasContent(d: FactoryStickerData): boolean {
  const entries = (d.factory.partsContent ?? []).filter((e) => e.sourceVerified);
  return !!d.factory.finalAssemblyPoint || entries.some((e) => !/assembly/i.test(e.label) || /engine|transmission/i.test(e.label));
}

const MARKETPASS_ORANGE = "#C2410C";
/** 1.1in including the quiet zone, in Figma units (2 per point). */
const ORIGIN_PANEL_QR = 158.4;

/**
 * MarketPASS panel in the origin box when the car has no verified parts
 * content or origin facts to print there (the box is never left blank).
 * Dealer/AutoFilm content only: no government or OEM wording.
 */
function paintMarketPassPanel(p: Painter, passportUrl: string): void {
  const X = RIGHT_X + 426;
  const Y = BODY_Y + 421;
  box(p, X, Y, 224, 322, PAPER, 4);
  const cx = X + 112;
  const w1 = measureText("Market", "bold", pt(26)) * 2;
  const w2 = measureText("PASS", "bold", pt(26)) * 2;
  const left = cx - (w1 + w2) / 2;
  const top = Y + 18;
  txt(p, "Market", left, top, 26, "bold");
  txt(p, "PASS", left + w1, top, 26, "bold", { color: MARKETPASS_ORANGE });
  const qy = top + 38;
  p.qr(u(cx - ORIGIN_PANEL_QR / 2), u(qy), u(ORIGIN_PANEL_QR), passportUrl, INK);
  let ty = qy + ORIGIN_PANEL_QR + 8;
  for (const l of wrapFigma(PASSPORT_QR_CAPTION, "bold", 13, 206)) {
    txt(p, l, cx, ty, 13, "bold", { align: "center" });
    ty += 16;
  }
  const [a, b] = QR_PANEL_POWERED_MARK;
  const wp = measureText(QR_PANEL_POWERED_PREFIX, "body", pt(11)) * 2;
  const wa = measureText(a, "bold", pt(11)) * 2;
  const wb = measureText(b, "bold", pt(11)) * 2;
  let bx = cx - (wp + wa + wb) / 2;
  ty += 6;
  txt(p, QR_PANEL_POWERED_PREFIX, bx, ty, 11, "body");
  bx += wp;
  txt(p, a, bx, ty, 11, "bold");
  txt(p, b, bx + wa, ty, 11, "bold", { color: MARKETPASS_ORANGE });
}

// MarketPASS Branding boxes on this master, in points. Vertical and square
// designs take the origin box beside the safety ratings (only when it has no
// verified origin facts to print); wide designs take the open pricing column
// under the price list. Both are inset 1.5pt from the ruled edges.
const BRANDING_INSET = 1.5;

function planLetterBranding(
  input: VariantRenderInput,
  d: FactoryStickerData,
  pricingBottom: number,
  passportUrl: string,
): MarketpassBrandingPlan | null {
  const sel = input.layout.marketpassBranding;
  if (!sel?.variantId) return null;
  const variant = marketpassBrandingVariant(sel.variantId);
  if (variant && variant.shape !== "wide") {
    if (originHasContent(d)) {
      return {
        ok: false, variantId: sel.variantId, reason: "shape_not_supported",
        detail: "This vehicle prints verified origin facts in the box a vertical or square design uses; choose a wide design for it.",
      };
    }
    const X = RIGHT_X + 426;
    const Y = BODY_Y + 421;
    return planMarketpassBranding(sel.variantId,
      { x: u(X) + BRANDING_INSET, y: u(Y) + BRANDING_INSET, w: u(224) - 2 * BRANDING_INSET, h: u(322) - 2 * BRANDING_INSET },
      passportUrl, sel, ["vertical", "square"]);
  }
  const top = pricingBottom + QR_GAP;
  // Top-aligned under the price list: the box is no taller than the widest-aspect design needs.
  return planMarketpassBranding(sel.variantId,
    { x: u(PRICE_X), y: u(top), w: u(PRICE_W), h: Math.max(0, Math.min(u(PRICE_BOTTOM - top), u(PRICE_W) / 2)) },
    passportUrl, sel, ["wide"]);
}

function paintOrigin(p: Painter, d: FactoryStickerData): void {
  // Nothing verified to print: no empty bordered box.
  if (!originHasContent(d)) return;
  const X = RIGHT_X + 426;
  const Y = BODY_Y + 421;
  box(p, X, Y, 224, 322, PAPER, 4);
  const cx = X + 112;
  const entries = (d.factory.partsContent ?? []).filter((e) => e.sourceVerified);
  const origin = (re: RegExp) => entries.find((e) => re.test(e.label.toLowerCase()));
  const usCan = origin(/u\.?s\.?.*canad|domestic|us\/canadian/);
  const engine = origin(/engine/);
  const trans = origin(/transmission/);
  const other = entries.filter((e) => e !== usCan && e !== engine && e !== trans && !/assembly/i.test(e.label));
  let top = Y + 12;
  const line = (s: string, sizePx: number, step: number): void => {
    for (const l of wrapFigma(s.toUpperCase(), "bold", sizePx, 206)) {
      txt(p, l, cx, top, sizePx, "bold", { align: "center" });
      top += step;
    }
  };
  if (usCan || other.length) {
    line("PARTS CONTENT INFORMATION", 12.6, 15.5);
    line("FOR VEHICLES IN THIS CARLINE:", 12.6, 15.5);
    if (usCan) line(`U.S./CANADIAN PARTS CONTENT: ${usCan.value}`, 12.6, 15.5);
    for (const e of other) line(`${e.label}: ${e.value}`, 12, 14);
    top += 8;
    for (const l of ["NOTE: PARTS CONTENT DOES NOT", "INCLUDE FINAL ASSEMBLY,", "DISTRIBUTION, OR OTHER", "NON-PARTS COSTS."]) {
      txt(p, l, cx, top, 11, "bold", { align: "center" });
      top += 12;
    }
    top += 14;
  }
  const assembly = d.factory.finalAssemblyPoint;
  if (!usCan && !other.length && !engine && !trans) {
    paintDelivery(p, d, X, Y);
    return;
  }
  if (assembly || engine || trans) {
    line("FOR THIS VEHICLE:", 12.6, 15.5);
    if (assembly) {
      line("FINAL ASSEMBLY POINT:", 12.6, 15.5);
      line(assembly, 12.6, 15.5);
    }
    if (engine || trans) {
      line("COUNTRY OF ORIGIN:", 12.6, 15.5);
      if (engine) line(`ENGINE: ${engine.value}`, 12.6, 15.5);
      if (trans) line(`TRANSMISSION: ${trans.value}`, 12.6, 15.5);
    }
  }
}

/**
 * The imported-vehicle form of the box (the QX80 label's DELIVERY panel):
 * no parts-content facts, only where and how this vehicle was delivered.
 */
function paintDelivery(p: Painter, d: FactoryStickerData, X: number, Y: number): void {
  box(p, X + 4, Y + 4, 216, 21, INK);
  txt(p, "DELIVERY", X + 112, Y + 6, 16, "bold", { align: "center", color: PAPER });
  let top = Y + 34;
  const head = (s: string): void => { txt(p, s, X + 10, top, 12.6, "bold"); top += 15.5; };
  const body = (s: string): void => {
    for (const l of wrapFigma(s.toUpperCase(), "body", 12.6, 200)) { txt(p, l, X + 18, top, 12.6, "body"); top += 15.5; }
  };
  const v = d.vehicle;
  if (v.exteriorColor || v.interiorColor) {
    head("VEHICLE COLORS:");
    if (v.exteriorColor) body(`EXT: ${v.exteriorColor}`);
    if (v.interiorColor) body(`INT: ${v.interiorColor}`);
    top += 8;
  }
  if (d.factory.finalAssemblyPoint) { head("FINAL ASSEMBLY POINT:"); body(d.factory.finalAssemblyPoint); top += 8; }
  if (d.factory.transportMethod) { head("TRANSPORT METHOD:"); body(d.factory.transportMethod); }
}

function paintOwnership(p: Painter, d: FactoryStickerData, config: LetterVariantConfig): void {
  const w = d.warranty;
  const lines = w && w.sourceVerified
    ? [w.basic, w.powertrain, w.corrosion, w.roadside, w.emissions].filter((s): s is string => !!s)
    : [];
  const X = RIGHT_X;
  const Y = BODY_Y + 746;
  if (!lines.length) return;
  box(p, X, Y, 332, 177, PAPER, 4);
  txt(p, config.ownershipHeading, X + 11, Y + 10, 17, "bold");
  let top = Y + 33;
  for (const s of lines) {
    for (const l of wrapFigma(s, "body", 10.4, 314)) {
      if (top > Y + 120) break;
      txt(p, l, X + 11, top, 10.4, "body", { lh: 11 });
      top += 11;
    }
  }
  top += 6;
  for (const l of wrapFigma("Original new-vehicle terms shown; this does not state coverage remaining. Eligibility, exclusions and in-service date must be verified.", "body", 10.4, 314)) {
    txt(p, l, X + 11, top, 10.4, "body", { lh: 11 });
    top += 11;
  }
}

function paintIdentity(p: Painter, d: FactoryStickerData, barcodePayload: string, footerTop: number): void {
  const X = RIGHT_X + 338;
  const Y = BODY_Y + 746;
  const dealer = d.dealer;
  let top = Y;
  if (dealer.name) {
    const parts = [dealer.name, dealer.address, [dealer.city, dealer.state, dealer.postalCode].filter(Boolean).join(" ")]
      .filter((s): s is string => !!s && !!s.trim());
    for (const s of parts) {
      txt(p, s.toUpperCase(), X, top, 11, "body");
      top += 12;
    }
  }
  top = Math.max(top + 4, Y + 43);
  txt(p, "VIN:", X, top, 15, "bold");
  txt(p, d.vehicle.vin, X + 42, top, 15, "bold");
  top += 22;
  for (const [label, value] of [["MDL", d.factory.modelLine], ["OPT", d.factory.optionCodes]] as const) {
    if (!value) continue;
    for (const l of wrapFigma(`${label}: ${value}`, "body", 10.4, 300)) {
      txt(p, l, X, top, 10.4, "body", { lh: 11 });
      top += 11;
    }
  }
  const v = d.vehicle;
  const color = (label: string, name?: string, code?: string): string | null =>
    name ? `${label}: ${name.toUpperCase()}${code ? ` (${code})` : ""}` : null;
  const config = [
    color("EXT", v.exteriorColor, v.exteriorColorCode),
    color("INT", v.interiorColor, v.interiorColorCode),
    d.factory.emissionsCode ? `EMS: ${d.factory.emissionsCode}` : null,
    d.factory.transportMethod ? `Transport Method: ${d.factory.transportMethod}` : null,
  ].filter((s): s is string => !!s);
  for (const s of config) {
    for (const l of wrapFigma(s, "body", 10.4, 300)) {
      txt(p, l, X, top, 10.4, "body", { lh: 11 });
      top += 11;
    }
  }
  top += 4;
  const barH = Math.min(34, footerTop - 6 - top);
  if (barcodePayload && barH >= 18) p.barcode(u(X), u(top), u(300), u(barH), barcodePayload, INK);
}

/**
 * Builds the dedicated reference layout, or returns null when the content
 * cannot be represented faithfully (for example a price list longer than
 * the pricing column), so the caller falls back to the generic layout.
 */
export function buildLetterVariantLayout(
  variantKey: string,
  input: VariantRenderInput,
): LayoutModel | null {
  const config = LETTER_VARIANT_CONFIGS[variantKey];
  if (!config) return null;
  const d = input.layout.data;
  const pricingBottom = paintPricing(null, d, config.upperOptionNames);
  if (pricingBottom > PRICE_BOTTOM) return null;
  const passportUrl = d.document.passportUrl.trim();
  const branding = passportUrl ? planLetterBranding(input, d, pricingBottom, passportUrl) : null;
  const brandingPlan = branding?.ok ? branding : null;
  // The vacant origin box is the preferred QR spot; otherwise the pricing
  // column, then the EPA footer slot. One QR per sticker: a printed
  // MarketPASS Branding design carries it instead.
  const originPanel = !!passportUrl && !brandingPlan && !originHasContent(d);
  const columnQr = passportUrl && !originPanel && !brandingPlan ? pricingColumnQr(pricingBottom) : null;

  const groups = input.equipmentGroups.length
    ? input.equipmentGroups
    : d.equipment.standard.map((g) => ({ hint: CATEGORY_HINT[g.category], items: g.items }));
  const sections = assignSections(config, groups);
  const disclosure = [...reproductionDisclosureLines(input.layout.factoryBuild), ...input.layout.disclaimers];
  const footerTop = Math.min(DISCLOSURE_Y, 1224 - 18 - disclosureHeight(disclosure));

  const attempts = [false, true].flatMap((runIn) => LETTER_STYLES.map((style) => ({ style, runIn })));
  for (const { style, runIn } of attempts) {
    const blocks = runIn ? flowRunInLines(sections, COL1_W, style.px) : flowLines(sections, COL1_W, style.px);
    if (d.vehicle.midYearChange && blocks.length) {
      blocks[0].lines.unshift({ text: "MID-YEAR CHANGE", font: "body", indent: 0, gapBefore: 0, heading: false });
    }
    if (input.equipmentNote && blocks.length) {
      wrapText(input.equipmentNote, "body", pt(style.px), u(COL1_W - 8)).forEach((text, i) =>
        blocks[blocks.length - 1].lines.push({ text, font: "body", indent: 0, gapBefore: i === 0 ? 12 : 0, heading: false }));
    }
    const { placed, rest } = placeEquipment(blocks, style.lh);
    if (rest.length) continue;

    const drawn: string[] = [];
    const p = new Painter(drawn);
    paintBanner(p, "PAGE 1 OF 1");
    paintHeader(p, d, config, input.displayMake);
    paintEquipment(p, placed, style);
    paintPricing(p, d, config.upperOptionNames);
    if (columnQr) paintPassportQr(p, passportUrl, columnQr);
    paintEpa(p, d, columnQr || originPanel || brandingPlan ? "" : passportUrl);
    paintSafety(p, d);
    if (originPanel) paintMarketPassPanel(p, passportUrl);
    else if (!(brandingPlan && brandingPlan.shape !== "wide")) paintOrigin(p, d);
    if (brandingPlan) paintMarketpassBranding(p, brandingPlan, passportUrl);
    paintOwnership(p, d, config);
    paintIdentity(p, d, input.layout.barcodePayload, footerTop);
    paintDisclosureAt(p, disclosure, footerTop);

    const model: LayoutModel = {
      width: PAGE_WIDTH,
      height: PAGE_HEIGHT,
      mode: style === LETTER_STYLES[0] && !runIn ? "STANDARD" : "DENSE",
      pages: [{ primitives: p.primitives }],
      drawnStrings: drawn,
      printedEquipment: printedItems(placed),
      fontFamilies: { heading: "Helvetica-Bold", body: "Helvetica", numeric: "Courier" },
      fit: fitOk(2, pt(style.px), runIn ? "run_in" : "list"),
      ...(branding ? { marketpassBranding: outcomeOf(branding) } : {}),
    };
    validateModel(model);
    return model;
  }
  return null;
}

const measureFigma = (text: string, px: number): number => measureText(text, "body", pt(px)) * 2;

function printedItems(placed: PlacedLine[]): string[] {
  const seen = new Map<number, string>();
  for (const l of placed) {
    if (l.itemId !== undefined && l.item) seen.set(l.itemId, l.item);
    for (const d of l.done ?? []) seen.set(d.itemId, d.item);
  }
  return [...seen.values()];
}

function paintDisclosureAt(p: Painter, lines: string[], top: number): void {
  txt(p, REPRODUCTION_BANNER, BODY_X, top, 23, "bold");
  let y = top + 28;
  for (const para of lines) {
    for (const line of wrapFigma(para, "body", 15, BODY_W)) {
      txt(p, line, BODY_X, y, 15, "body", { lh: 17 });
      y += 17;
    }
  }
}

