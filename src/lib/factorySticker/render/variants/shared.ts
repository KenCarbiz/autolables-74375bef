// Drawing helpers shared by the reference-variant layouts. Coordinates are
// in Figma units (the masters are drawn at 2x) and halved into PDF points.

import { VARIANT_LOGOS } from "./logoArtwork.ts";
import { MIN_BODY_FONT_SIZE, Painter, starPath, wrapText, type LayoutFont, type LayoutModel, type StickerLayoutInput } from "../layout.ts";

export const u = (figma: number): number => figma / 2;
export const INK = "#000000";
export const PAPER = "#ffffff";
export const EPA_BLUE = "#8cc4e3";

/** Font size: Figma px halved, floored at the engine's readable minimum. */
export const pt = (figmaPx: number): number => Math.max(MIN_BODY_FONT_SIZE, figmaPx / 2);

/** Baseline for a text box whose top edge is `top` (Figma units). */
export const baseline = (top: number, sizePx: number, lineHeightPx = sizePx * 1.05): number =>
  top + (lineHeightPx - 1.117 * sizePx) / 2 + 0.905 * sizePx;

export interface VariantRenderInput {
  layout: StickerLayoutInput;
  /** Source equipment groups by their original group names. */
  equipmentGroups: Array<{ hint: string; items: string[] }>;
  displayMake: string;
  /** One fixed line printed after the equipment when only the key-feature layer fits. */
  equipmentNote?: string;
}

/** Returns null when the content cannot be represented faithfully. */
export type VariantLayoutBuilder = (input: VariantRenderInput) => LayoutModel | null;

export function txt(
  p: Painter, s: string, xFigma: number, topFigma: number, sizePx: number, font: LayoutFont,
  opts: { align?: "left" | "right" | "center"; color?: string; lh?: number; spacing?: number } = {},
): void {
  p.text(s, u(xFigma), u(baseline(topFigma, sizePx, opts.lh)), pt(sizePx), font, opts.color ?? INK, {
    ...(opts.align ? { align: opts.align } : {}),
    ...(opts.spacing ? { charSpacing: opts.spacing } : {}),
  });
}

export function box(p: Painter, x: number, y: number, w: number, h: number, fill: string | null, strokePx?: number): void {
  if (strokePx) {
    const s = u(strokePx);
    p.rect(u(x) + s / 2, u(y) + s / 2, u(w) - s, u(h) - s, fill, INK, s);
  } else {
    p.rect(u(x), u(y), u(w), u(h), fill);
  }
}

export function stars(p: Painter, xFigma: number, topFigma: number, count: number): void {
  const size = u(15);
  // Always five slots: a rating of 4 shows four filled stars and one outline.
  for (let i = 0; i < 5; i++) {
    p.path(starPath(size), u(xFigma) + i * (size + 1.2), u(topFigma), size, size, i < count ? INK : null, INK, Math.max(0.4, size / 22));
  }
}

export function pump(p: Painter, xFigma: number, yFigma: number, hFigma: number, color: string): void {
  // Plain fuel-pump glyph built from rectangles (no source artwork).
  const h = u(hFigma);
  const x = u(xFigma);
  const y = u(yFigma);
  p.rect(x, y + h * 0.08, h * 0.5, h * 0.84, color);
  p.rect(x + h * 0.08, y + h * 0.18, h * 0.34, h * 0.22, color === INK ? PAPER : INK);
  p.rect(x + h * 0.56, y + h * 0.28, h * 0.08, h * 0.5, color);
  p.rect(x + h * 0.5, y + h * 0.24, h * 0.14, h * 0.07, color);
}

export function wrapFigma(s: string, font: LayoutFont, sizePx: number, widthFigma: number): string[] {
  return wrapText(s, font, pt(sizePx), u(widthFigma));
}

export function roundedRectPath(w: number, h: number, r: number): string {
  return [
    `M${r} 0`, `L${w - r} 0`, `Q${w} 0 ${w} ${r}`, `L${w} ${h - r}`, `Q${w} ${h} ${w - r} ${h}`,
    `L${r} ${h}`, `Q0 ${h} 0 ${h - r}`, `L0 ${r}`, `Q0 0 ${r} 0`, "Z",
  ].join(" ");
}

/**
 * Center of a 1-10 score on a track whose end indicators are centered at
 * `left` and `right`: left + (right - left) * (score - 1) / 9. Null for
 * anything that is not an integer 1..10 (EPA's -1 sentinel included).
 */
export function scorePosition(score: number | undefined | null, left: number, right: number): number | null {
  if (typeof score !== "number" || !Number.isInteger(score) || score < 1 || score > 10) return null;
  return left + (right - left) * (score - 1) / 9;
}

/** Black score marker (number in a box, pointer touching the track top at y), Figma units. */
export function scoreMarker(p: Painter, cx: number, y: number, score: number, sizePx = 16): void {
  const w = sizePx * 2.1;
  const h = sizePx * 1.4;
  const tip = sizePx * 0.45;
  box(p, cx - w / 2, y - tip - h, w, h, INK);
  p.path(`M0 0 L${u(w * 0.5)} 0 L${u(w * 0.25)} ${u(tip)} Z`, u(cx - w * 0.25), u(y - tip), u(w * 0.5), u(tip), INK);
  txt(p, String(score), cx, y - tip - h + (h - sizePx) / 2, sizePx, "bold", { align: "center", color: PAPER, lh: sizePx });
}

/** EPA-style 1-10 track; with a valid score it carries the marker at scorePosition(). */
export function scale(p: Painter, x: number, y: number, w: number, score?: number): void {
  box(p, x, y, w, 16, EPA_BLUE);
  box(p, x, y, 20, 16, INK);
  box(p, x + w - 20, y, 20, 16, INK);
  txt(p, "1", x + 10, y + 1, 13, "bold", { align: "center", color: PAPER, lh: 16 });
  txt(p, "10", x + w - 10, y + 1, 13, "bold", { align: "center", color: PAPER, lh: 16 });
  const cx = scorePosition(score, x + 10, x + w - 10);
  if (cx !== null) scoreMarker(p, cx, y, score as number);
}

/** Draws a brand's authorized logo in its master slot (Figma units on the master page). */
export function paintVariantLogo(p: Painter, brand: keyof typeof VARIANT_LOGOS): void {
  const logo = VARIANT_LOGOS[brand];
  p.image(logo.png, logo.assetId, u(logo.slot.x), u(logo.slot.y), u(logo.slot.w), u(logo.slot.h));
}

/** The cost sentence under a fuel economy box: original-label basis or dated current estimate (labelCostBasis.ts). */
export const costNoteOf = (d: { regulatory: { fuelCostNote?: string } }): string =>
  d.regulatory.fuelCostNote ?? "Cost estimates are current EPA estimates, not the figures printed on the original label.";
