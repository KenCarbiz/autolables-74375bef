// Helpers shared by the 17x11 (Tabloid landscape) reproduction layouts.
//
// The Figma masters are 2448 x 1584 (2x PDF points). Geometry in the variant
// files is written in "display" units: the 2000-wide render used to measure
// the masters. D() maps display units to Figma units, and u() (shared.ts)
// halves Figma units into PDF points.

import type { FactoryStickerData } from "../../types.ts";
import {
  Painter,
  formatMoney,
  formatPlain,
  measureText,
  starPath,
  validateModel,
  EQUIPMENT_MIN_FONT_PT,
  fitOk,
  type LayoutFont,
  type LayoutModel,
} from "../layout.ts";
import {
  INK,
  PAPER,
  box,
  pt,
  pump,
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
} from "../../reproduction.ts";

export const TABLOID_WIDTH = 1224;
export const TABLOID_HEIGHT = 792;

export const K = 1.224;
export const D = (n: number): number => n * K;
export const PAGE_BOTTOM = 1279;

interface TextOpts {
  align?: "left" | "right" | "center";
  color?: string;
  lh?: number;
  spacing?: number;
}

export function tx(
  p: Painter, s: string, x: number, y: number, size: number, font: LayoutFont = "body", o: TextOpts = {},
): void {
  txt(p, s, D(x), D(y), D(size), font, {
    ...(o.align ? { align: o.align } : {}),
    ...(o.color ? { color: o.color } : {}),
    ...(o.lh ? { lh: D(o.lh) } : {}),
    ...(o.spacing ? { spacing: o.spacing } : {}),
  });
}

export function bx(p: Painter, x: number, y: number, w: number, h: number, fill: string | null, stroke?: number): void {
  box(p, D(x), D(y), D(w), D(h), fill, stroke ? D(stroke) : undefined);
}

export function wrapD(s: string, font: LayoutFont, size: number, width: number): string[] {
  return wrapFigma(s, font, D(size), D(width));
}

/** Width of a string in display units. */
export function widthD(s: string, font: LayoutFont, size: number, spacing = 0): number {
  return (measureText(s, font, pt(D(size)), spacing) * 2) / K;
}

export function underlined(p: Painter, s: string, x: number, y: number, size: number, o: TextOpts = {}): void {
  tx(p, s, x, y, size, "bold", o);
  const w = widthD(s, "bold", size);
  const x0 = o.align === "center" ? x - w / 2 : o.align === "right" ? x - w : x;
  bx(p, x0, y + size * 0.98, w, Math.max(0.8, size / 15), INK);
}

export function starsAt(p: Painter, x: number, y: number, count: number, size: number): void {
  const s = u(D(size));
  for (let i = 0; i < 5; i++) {
    p.path(starPath(s), u(D(x)) + i * (s + u(D(3))), u(D(y)), s, s, i < count ? INK : null, INK, Math.max(0.4, s / 22));
  }
}

export function fuelPump(p: Painter, x: number, y: number, h: number, color: string): void {
  pump(p, D(x), D(y), D(h), color);
}

// ── Banner and disclosure ─────────────────────────────────────────────

export function paintBanner(p: Painter, pageLabel: string): void {
  bx(p, 30, 15, 1940, 24, null, 1.6);
  tx(p, REPRODUCTION_BANNER, 38, 18.5, 15.4, "bold");
  tx(p, pageLabel, 1960, 21, 11, "bold", { align: "right" });
}

export function disclosureLines(input: VariantRenderInput): string[] {
  return [...reproductionDisclosureLines(input.layout.factoryBuild), ...input.layout.disclaimers];
}

export function disclosureHeight(lines: string[]): number {
  let n = 0;
  for (const para of lines) n += wrapD(para, "body", 13.2, 1940).length;
  return 24 + n * 17;
}

export function footerTopFor(lines: string[]): number {
  return Math.min(1183, PAGE_BOTTOM - disclosureHeight(lines));
}

export function paintDisclosure(p: Painter, lines: string[], top: number): void {
  tx(p, REPRODUCTION_BANNER, 30, top, 15.4, "bold");
  let y = top + 24;
  for (const para of lines) {
    for (const line of wrapD(para, "body", 13.2, 1940)) {
      tx(p, line, 30, y, 13.2, "body", { lh: 17 });
      y += 17;
    }
  }
}

// ── Identity ──────────────────────────────────────────────────────────

export function yearModelTrim(d: FactoryStickerData, parts: Array<"year" | "make" | "model" | "trim" | "drivetrain">, displayMake: string): string {
  const v = d.vehicle;
  const map: Record<string, string> = {
    year: v.year > 0 ? String(v.year) : "",
    make: displayMake,
    model: v.model,
    trim: v.trim ?? "",
    drivetrain: v.drivetrain ?? "",
  };
  return parts.map((k) => map[k]).filter(Boolean).join(" ").toUpperCase();
}

export function colorText(name?: string, code?: string): string | null {
  return name ? `${name.toUpperCase()}${code ? ` (${code})` : ""}` : null;
}

export function dealerLines(d: FactoryStickerData): string[] {
  const dealer = d.dealer;
  if (!dealer.name) return [];
  return [dealer.name, dealer.address, [dealer.city, dealer.state, dealer.postalCode].filter(Boolean).join(" "), dealer.phone]
    .filter((s): s is string => !!s && !!s.trim())
    .map((s) => s.toUpperCase());
}

// ── Equipment ─────────────────────────────────────────────────────────

export interface Section {
  heading: string;
  items: string[];
}

export function prettyHint(hint: string): string {
  const h = hint.replace(/[_-]+/g, " ").trim();
  if (/^safety\s*security$/i.test(h)) return "Safety & Security";
  if (/^comfort\s*convenience$/i.test(h)) return "Comfort & Convenience";
  return h.replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

const CATEGORY_LABEL: Record<string, string> = {
  EXTERIOR: "Exterior",
  INTERIOR: "Interior",
  COMFORT_CONVENIENCE: "Comfort & Convenience",
  FUNCTIONAL: "Functional",
  POWERTRAIN: "Powertrain",
  SAFETY_SECURITY: "Safety & Security",
  TECHNOLOGY: "Technology",
  OTHER: "Other",
};

export function buildSections(input: VariantRenderInput): Section[] {
  const d = input.layout.data;
  const groups = input.equipmentGroups.length
    ? input.equipmentGroups.map((g) => ({ heading: prettyHint(g.hint), items: g.items }))
    : d.equipment.standard.map((g) => ({ heading: CATEGORY_LABEL[g.category] ?? "Other", items: g.items }));
  const seen = new Set<string>();
  const out: Section[] = [];
  for (const g of groups) {
    const items: string[] = [];
    for (const raw of g.items) {
      const item = raw.trim();
      const key = item.toUpperCase();
      if (!item || seen.has(key)) continue;
      seen.add(key);
      items.push(item);
    }
    if (items.length) out.push({ heading: g.heading, items });
  }
  return out;
}

export function warrantySection(d: FactoryStickerData, heading: string): Section | null {
  const w = d.warranty;
  if (!w || !w.sourceVerified) return null;
  const items = [w.basic, w.powertrain, w.corrosion, w.roadside, w.emissions].filter((s): s is string => !!s);
  if (!items.length) return null;
  items.push("Original new-vehicle terms; not coverage remaining.");
  return { heading, items };
}

export interface FlowEntry {
  text: string;
  heading: boolean;
  gapBefore: number;
  /** Start this entry in the next column when the current one has content. */
  columnBreak?: boolean;
  /** The fixed key-feature scope line: drawn, never recorded as a printed item. */
  note?: boolean;
}

export function toEntries(
  sections: Section[], headingCase: (s: string) => string, gap: number,
  breakBefore?: (heading: string, index: number) => boolean,
  note?: string,
): FlowEntry[] {
  const out: FlowEntry[] = [];
  sections.forEach((s, i) => {
    out.push({
      text: headingCase(s.heading), heading: true, gapBefore: i === 0 ? 0 : gap,
      ...(i > 0 && breakBefore?.(s.heading, i) ? { columnBreak: true } : {}),
    });
    for (const item of s.items) out.push({ text: item, heading: false, gapBefore: 0 });
  });
  if (note) out.push({ text: note, heading: false, gapBefore: gap * 3, note: true });
  return out;
}

export interface ColumnSpec {
  x: number;
  w: number;
  top: number;
  bottom: number;
}

export interface FlowStyle {
  size: number;
  lh: number;
  /** Hanging indent of wrapped item lines. */
  hang: number;
  /** Left inset for item lines (room for a bullet). */
  inset: number;
}

export interface PlacedLine {
  text: string;
  x: number;
  y: number;
  heading: boolean;
  first: boolean;
}

export function flow(entries: FlowEntry[], cols: ColumnSpec[], style: FlowStyle): { placed: PlacedLine[]; rest: FlowEntry[] } {
  const placed: PlacedLine[] = [];
  let col = 0;
  let y = cols[0]?.top ?? 0;
  let i = 0;
  while (i < entries.length && col < cols.length) {
    const c = cols[col];
    const e = entries[i];
    if (e.columnBreak && y !== c.top && col < cols.length - 1) {
      col++;
      y = cols[col].top;
      continue;
    }
    const inset = e.heading ? 0 : style.inset;
    const lines = wrapD(e.text, e.heading ? "bold" : "body", style.size, c.w - inset - 2);
    const gap = y === c.top ? 0 : e.gapBefore;
    const keep = e.heading ? style.lh : 0;
    if (y + gap + lines.length * style.lh + keep > c.bottom) {
      if (y === c.top && col === cols.length - 1) break;
      col++;
      y = cols[col]?.top ?? 0;
      continue;
    }
    y += gap;
    lines.forEach((text, li) => {
      placed.push({
        text,
        x: c.x + inset + (li > 0 ? style.hang : 0),
        y,
        heading: e.heading,
        first: li === 0,
      });
      y += style.lh;
    });
    i++;
  }
  return { placed, rest: entries.slice(i) };
}

export function paintPlaced(
  p: Painter, placed: PlacedLine[], style: FlowStyle,
  o: { bullet?: "square" | "dot"; headingFont?: "underlined" | "bold" } = {},
): void {
  for (const l of placed) {
    if (l.heading) {
      if (o.headingFont === "bold") tx(p, l.text, l.x, l.y, style.size, "bold");
      else underlined(p, l.text, l.x, l.y, style.size);
      continue;
    }
    tx(p, l.text, l.x, l.y, style.size, "body");
    if (o.bullet && l.first) {
      const s = o.bullet === "square" ? style.size * 0.36 : style.size * 0.3;
      bx(p, l.x - style.inset + 1, l.y + style.size * 0.46, s, s, INK);
    }
  }
}

// ── Pricing ───────────────────────────────────────────────────────────

export interface PriceRow {
  label: string;
  amount: string | null;
  features: string[];
}

export function priceAmount(price: number | undefined, status: string, money: (n: number) => string = formatMoney): string {
  if (status === "INCLUDED") return "INCLUDED";
  if (status === "NO_CHARGE") return "NO CHARGE";
  if (price === undefined) return "N/A";
  return money(price);
}

export function priceRows(d: FactoryStickerData, money: (n: number) => string = formatMoney): PriceRow[] {
  const eq = d.equipment;
  return [
    ...eq.packages.map((k) => ({ label: k.name, amount: priceAmount(k.price, k.priceStatus, money), features: k.features })),
    ...eq.options.map((o) => ({ label: o.name, amount: priceAmount(o.price, o.priceStatus, money), features: o.features ?? [] })),
    ...(eq.portInstalled ?? []).map((o) => ({ label: o.name, amount: priceAmount(o.price, o.priceStatus, money), features: [] })),
  ];
}

/** Price rows without the unpriced paint and trim entries the decoder lists as options; the colour rows already print them. */
export function priceRowsWithoutColors(d: FactoryStickerData, money: (n: number) => string = formatMoney): PriceRow[] {
  const colors = new Set([d.vehicle.exteriorColor, d.vehicle.interiorColor].filter((c): c is string => !!c).map((c) => c.trim().toUpperCase()));
  return priceRows(d, money).filter((r) => !(r.amount === "N/A" && !r.features.length && colors.has(r.label.trim().toUpperCase())));
}

export function totalMsrp(d: FactoryStickerData): number | undefined {
  return d.pricing.sourceReportedTotalMsrp ?? d.pricing.calculatedTotalMsrp;
}

export { formatMoney, formatPlain };

// ── Safety ratings panel ──────────────────────────────────────────────

export interface SafetyOpts {
  headerH: number;
  footerH: number;
  subFrac: number;
  valFrac: number;
  titleSize: number;
  labelSize: number;
  noteSize: number;
  footSize: number;
  /** Vertical stretch of the row offsets (1 = Hyundai master spacing). */
  stretch?: number;
  /** Some masters pin data rows to measured physical points rather than uniformly scaling. */
  regRowsPt?: Partial<Record<number, number>>;
  starPitchPt?: number;
  starSizePt?: number;
  starXPt?: number;
  rulePt?: number;
}

export function paintSafetyPanel(p: Painter, d: FactoryStickerData, x: number, y: number, w: number, h: number, o: SafetyOpts): void {
  const r = d.regulatory;
  const s = o.stretch ?? 1;
  bx(p, x, y, w, h, INK);
  const bodyTop = y + o.headerH;
  const bodyH = h - o.headerH - o.footerH;
  bx(p, x + 4, bodyTop, w - 8, bodyH, PAPER);
  tx(p, "GOVERNMENT 5-STAR SAFETY RATINGS", x + w / 2, y + (o.headerH - o.titleSize) / 2 - 1, o.titleSize, "bold", { align: "center", color: PAPER });

  const value = (n: number | undefined): number | string => {
    if (r.nhtsaStatus === "UNAVAILABLE") return "Not Available";
    if (n === undefined && r.nhtsaDecodeOnly && r.nhtsaStatus !== "NOT_RATED") return "Not Available";
    if (r.nhtsaStatus === "NOT_RATED" || n === undefined || n <= 0) return "Not Rated";
    return Math.min(5, Math.round(n));
  };
  const combinedFrontal = r.frontalRating !== undefined && r.frontalDriverRating === undefined && r.frontalPassengerRating === undefined;
  const combinedSide = r.sideRating !== undefined && r.sideFrontRating === undefined && r.sideRearRating === undefined;
  const L = x + 9;
  const subX = x + w * o.subFrac;
  const valX = x + w * o.valFrac;
  const cell = (v: number | string, top: number): void => {
    if (typeof v === "number" && o.starPitchPt !== undefined && o.starSizePt !== undefined) {
      const startX = o.starXPt === undefined ? valX : x + o.starXPt / DISPLAY_PT;
      for (let i = 0; i < v; i++) starsAt(p, startX + i * o.starPitchPt / DISPLAY_PT, top + 1, 1, o.starSizePt / DISPLAY_PT);
    } else if (typeof v === "number") starsAt(p, valX, top + 1, v, o.labelSize * 1.05);
    else tx(p, v, valX, top, o.labelSize, "bold");
  };
  const at = (off: number): number => {
    const measured = o.regRowsPt?.[off];
    return bodyTop + (measured === undefined ? off * s : measured / DISPLAY_PT);
  };
  const note = (str: string, off: number): void => tx(p, str, L, at(off), o.noteSize, "body");
  const rule = (off: number): void => bx(p, L, at(off), w - 22, o.rulePt === undefined ? 2 : o.rulePt / DISPLAY_PT, INK);

  tx(p, "Overall Vehicle Score", L, at(5), o.labelSize, "bold");
  cell(value(r.overallRating), at(5));
  note("Based on the combined ratings of frontal, side and rollover.", 28);
  note("Should ONLY be compared to other vehicles of similar size and weight.", 40);
  rule(67);
  // A single combined rating is NHTSA's overall frontal (or side) rating and is
  // labeled that way; it is never presented as a per-seat rating.
  tx(p, combinedFrontal ? "Overall Frontal" : "Frontal", L, at(71), o.labelSize, "bold");
  tx(p, "Crash", L, at(95), o.labelSize, "bold");
  if (combinedFrontal) {
    cell(value(r.frontalRating), at(83));
  } else {
    tx(p, "Driver", subX, at(71), o.labelSize, "body");
    tx(p, "Passenger", subX, at(95), o.labelSize, "body");
    cell(value(r.frontalDriverRating), at(71));
    cell(value(r.frontalPassengerRating), at(95));
  }
  note("Based on the risk of injury in a frontal impact.", 113);
  note("Should ONLY be compared to other vehicles of similar size and weight.", 125);
  rule(145);
  tx(p, combinedSide ? "Overall Side" : "Side", L, at(149), o.labelSize, "bold");
  tx(p, "Crash", L, at(173), o.labelSize, "bold");
  if (combinedSide) {
    cell(value(r.sideRating), at(161));
  } else {
    tx(p, "Front seat", subX, at(149), o.labelSize, "body");
    tx(p, "Rear seat", subX, at(173), o.labelSize, "body");
    cell(value(r.sideFrontRating), at(149));
    cell(value(r.sideRearRating), at(173));
  }
  note("Based on the risk of injury in a side impact.", 189);
  rule(206);
  tx(p, "Rollover", L, at(210), o.labelSize, "bold");
  cell(value(r.rolloverRating), at(210));
  note("Based on the risk of rollover in a single-vehicle crash.", 232);

  const footTop = y + h - o.footerH;
  const lines = [
    "Star ratings range from 1 to 5 stars; 5 is the highest.",
    "Source: National Highway Traffic Safety Administration (NHTSA).",
    "www.nhtsa.gov/ratings",
  ];
  const pitch = o.footSize * 1.28;
  const first = footTop + (o.footerH - pitch * 3) / 2 + 2;
  lines.forEach((l, i) => tx(p, l, x + w / 2, first + i * pitch, o.footSize, "bold", { align: "center", color: PAPER }));
}

// ── Passport QR slot ──────────────────────────────────────────────────

export function paintQrSlot(p: Painter, url: string, x: number, y: number, w: number, h: number): void {
  if (!url) return;
  bx(p, x, y, w, h, PAPER);
  tx(p, QR_PANEL_HEADING, x + w / 2, y + 6, 11.5, "bold", { align: "center" });
  const size = Math.min(w - 36, h - 50);
  p.qr(u(D(x + w / 2 - size / 2)), u(D(y + 24)), u(D(size)), url, INK);
  tx(p, PASSPORT_QR_CAPTION, x + w / 2, y + h - 18, 10.2, "body", { align: "center" });
}

// ── Parts content and origin ──────────────────────────────────────────

export interface PartsFacts {
  usCan?: { label: string; value: string };
  other: Array<{ label: string; value: string }>;
  engine?: { label: string; value: string };
  trans?: { label: string; value: string };
  assembly?: string;
}

/** Label for the final-assembly line: a country alone is never presented as a plant or city. */
export function assemblyLabel(d: FactoryStickerData): string {
  const country = d.factory.assemblyCountry;
  return country && d.factory.finalAssemblyPoint === country ? "COUNTRY OF FINAL ASSEMBLY" : "FINAL ASSEMBLY POINT";
}

export function partsFacts(d: FactoryStickerData): PartsFacts {
  const entries = (d.factory.partsContent ?? []).filter((e) => e.sourceVerified);
  const find = (re: RegExp) => entries.find((e) => re.test(e.label.toLowerCase()));
  const usCan = find(/u\.?s\.?.*canad|domestic|us\/canadian/);
  const engine = find(/engine/);
  const trans = find(/transmission/);
  const other = entries.filter((e) => e !== usCan && e !== engine && e !== trans && !/assembly/i.test(e.label));
  return {
    ...(usCan ? { usCan } : {}),
    ...(engine ? { engine } : {}),
    ...(trans ? { trans } : {}),
    other,
    ...(d.factory.finalAssemblyPoint ? { assembly: d.factory.finalAssemblyPoint } : {}),
  };
}

// ── Page assembly ─────────────────────────────────────────────────────

export interface FirstPageContext {
  input: VariantRenderInput;
  d: FactoryStickerData;
  footerTop: number;
  /** Equipment type for this attempt, from the spec's compaction ladder. */
  style: FlowStyle;
  /** Columns added to the master's equipment region for this attempt. */
  extraColumns: number;
}

/**
 * Re-splits the master's equipment region into more, narrower columns. The
 * region (outer edges, top, bottom) never changes; only the split does.
 */
export function withColumns(base: ColumnSpec[], extra: number): ColumnSpec[] {
  if (extra <= 0 || !base.length) return base;
  const n = base.length + extra;
  const gap = 12;
  const x0 = base[0].x;
  const x1 = base[base.length - 1].x + base[base.length - 1].w;
  const w = (x1 - x0 - gap * (n - 1)) / n;
  return Array.from({ length: n }, (_, i) => ({ x: x0 + i * (w + gap), w, top: base[0].top, bottom: base[0].bottom }));
}

export const MAX_EXTRA_COLUMNS = 2;

/** Equipment left unplaced, and the items that were placed whole. */
export interface FirstPageResult {
  rest: FlowEntry[];
  printed: string[];
  /** The template reserves a dedicated, visible notice area on page one. */
  embeddedDisclosure?: boolean;
}

export function placedResult(entries: FlowEntry[], rest: FlowEntry[]): FirstPageResult {
  return {
    rest,
    printed: entries.slice(0, entries.length - rest.length).filter((e) => !e.heading && !e.note).map((e) => e.text),
  };
}

export interface TabloidSpec {
  /** Paints page 1 (below the banner); returns null when pricing cannot fit. */
  paintFirst: (p: Painter, ctx: FirstPageContext) => FirstPageResult | null;
  /** The approved master equipment type; the ladder never grows past it. */
  eqStyle: FlowStyle;
  /**
   * Keep the equipment at eqStyle in the template's own columns: no smaller
   * type and no added columns. Equipment that does not fit is left to the
   * significance selection, which prints the scope note.
   */
  fixedStyle?: boolean;
}

/** Tightest leading ratio found across the approved tabloid masters. */
export const VARIANT_MIN_LINE_HEIGHT_RATIO = 1.06;

const DISPLAY_PT = (K * 1) / 2;

/**
 * Compaction ladder for a reference layout: leading tightens first, then
 * type size steps down to the equipment floor. The floor is the readable
 * minimum, or the master's own size when the approved master is already
 * smaller. Sizes are display units.
 */
export function styleLadder(master: FlowStyle): FlowStyle[] {
  const floorSize = Math.min(master.size, EQUIPMENT_MIN_FONT_PT / DISPLAY_PT);
  const out: FlowStyle[] = [master];
  const minLh = (size: number): number => size * VARIANT_MIN_LINE_HEIGHT_RATIO;
  for (let i = 1; i <= 3; i++) {
    const lh = master.lh - ((master.lh - Math.min(master.lh, minLh(master.size))) * i) / 3;
    if (lh < out[out.length - 1].lh - 0.01) out.push({ ...master, lh });
  }
  for (let size = master.size - 0.25; size > floorSize + 0.01; size -= 0.25) {
    out.push({ ...master, size, lh: Math.min(master.lh, minLh(size)) });
  }
  if (floorSize < master.size - 0.01) out.push({ ...master, size: floorSize, lh: Math.min(master.lh, minLh(floorSize)) });
  return out;
}

export function assembleTabloid(input: VariantRenderInput, spec: TabloidSpec): LayoutModel | null {
  const d = input.layout.data;
  const disclosure = disclosureLines(input);
  const footerTop = footerTopFor(disclosure);

  for (const style of spec.fixedStyle ? [spec.eqStyle] : styleLadder(spec.eqStyle)) {
   for (let extraColumns = 0; extraColumns <= (spec.fixedStyle ? 0 : MAX_EXTRA_COLUMNS); extraColumns++) {
    const ctx: FirstPageContext = { input, d, footerTop, style, extraColumns };
    const probe = spec.paintFirst(new Painter(null), ctx);
    if (probe === null) return null;
    if (probe.rest.length) continue;

    const drawn: string[] = [];
    const p = new Painter(drawn);
    paintBanner(p, "PAGE 1 OF 1");
    spec.paintFirst(p, ctx);
    if (!probe.embeddedDisclosure) paintDisclosure(p, disclosure, footerTop);
    const model: LayoutModel = {
      width: TABLOID_WIDTH,
      height: TABLOID_HEIGHT,
      mode: style === spec.eqStyle ? "STANDARD" : "DENSE",
      pages: [{ primitives: p.primitives }],
      drawnStrings: drawn,
      printedEquipment: probe.printed,
      fontFamilies: { heading: "Helvetica-Bold", body: "Helvetica", numeric: "Courier" },
      fit: fitOk(0, style.size * DISPLAY_PT),
    };
    validateModel(model);
    return model;
   }
  }
  return null;
}
