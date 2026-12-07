// Shared MarketPASS Branding block: one selected design from the catalog,
// scaled into a template's reserved box, with the live vehicle QR in the
// design's own QR slot. Every template adapter, the admin preview and the
// final print go through planMarketpassBranding + paintMarketpassBranding,
// so what a dealer previews is what prints.

import { MIN_BODY_FONT_SIZE, measureText, type LayoutFont, type Painter } from "../layout.ts";
import { encodeQrMatrix } from "../qrMatrix.ts";
import { PASSPORT_PUBLIC_BASE } from "../../reproduction.ts";
import { MARKETPASS_BRANDING_ART, MARKETPASS_BRANDING_VARIANTS } from "./catalog.generated.ts";
import type { ArtOp, MarketpassBrandingArt, MarketpassBrandingShape, MarketpassBrandingVariant } from "./types.ts";

export type { MarketpassBrandingShape, MarketpassBrandingVariant } from "./types.ts";

/** The pre-catalog panel each template already prints. Persisted as null, never as an id. */
export const LEGACY_MARKETPASS_PANEL = "legacy-panel";

export const MARKETPASS_BRANDING_VERSION = "1.0.0";

export interface MarketpassBrandingSelection {
  variantId: string;
  manufacturerName?: string | null;
  dealerName?: string | null;
}

export interface BrandingBox { x: number; y: number; w: number; h: number }

/**
 * Print profile for the QR tile (quiet zone included). The defaults are the
 * values the owner approves for production; a template may only print a
 * design whose QR meets them.
 */
export interface MarketpassQrProfile { minTilePt: number; minModulePt: number }

export const DEFAULT_MARKETPASS_QR_PROFILE: MarketpassQrProfile = {
  // 0.5in (12.7mm) tile including the four-module quiet zone.
  minTilePt: 36,
  // 0.34mm module: four printer dots at 300dpi.
  minModulePt: 0.96,
};

export type MarketpassBrandingRefusal =
  | "unknown_variant"
  | "shape_not_supported"
  | "destination_not_approved"
  | "qr_below_print_profile"
  | "identity_missing"
  | "text_does_not_fit";

export type MarketpassBrandingPlan =
  | {
    ok: true;
    variantId: string;
    shape: MarketpassBrandingShape;
    scale: number;
    art: BrandingBox;
    qr: { x: number; y: number; size: number; modules: number; modulePt: number };
    texts: PlannedText[];
  }
  | { ok: false; variantId: string; reason: MarketpassBrandingRefusal; detail: string };

interface PlannedRun { s: string; x: number; size: number; font: LayoutFont; color: string }
interface PlannedText { y: number; runs: PlannedRun[]; italic: boolean }

const VARIANT_BY_ID = new Map(MARKETPASS_BRANDING_VARIANTS.map((v) => [v.id, v]));

export function marketpassBrandingVariant(id: string | null | undefined): MarketpassBrandingVariant | null {
  return id ? VARIANT_BY_ID.get(id) ?? null : null;
}

export function isMarketpassBrandingId(id: unknown): id is string {
  return typeof id === "string" && VARIANT_BY_ID.has(id);
}

const ptToMm = (v: number): number => (v * 25.4) / 72;

function approvedDestination(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password && !u.hash &&
      u.origin === new URL(PASSPORT_PUBLIC_BASE).origin && /^\/v\/[^/]+$/.test(u.pathname);
  } catch {
    return false;
  }
}

function slotLabel(slot: string | undefined, sel: MarketpassBrandingSelection): string | null {
  if (!slot) return null;
  const raw = slot === "dealer" ? sel.dealerName : sel.manufacturerName;
  const clean = String(raw ?? "").replace(/[\u0000-\u001f]/g, "").trim();
  if (!clean || clean.length > 90) return "";
  return slot === "manufacturer" ? clean.toUpperCase() : clean;
}

/**
 * Lays out one design in `box` (points, top-left origin). Refuses with a
 * reason instead of shrinking the QR below the profile, clipping text or
 * printing a placeholder identity: the caller then keeps its existing panel.
 */
export function planMarketpassBranding(
  variantId: string,
  box: BrandingBox,
  passportUrl: string,
  selection: MarketpassBrandingSelection,
  allowedShapes: readonly MarketpassBrandingShape[],
  opts: { profile?: MarketpassQrProfile; valign?: "top" | "center" } = {},
): MarketpassBrandingPlan {
  const profile = opts.profile ?? DEFAULT_MARKETPASS_QR_PROFILE;
  const refuse = (reason: MarketpassBrandingRefusal, detail: string): MarketpassBrandingPlan => ({ ok: false, variantId, reason, detail });
  const variant = VARIANT_BY_ID.get(variantId);
  const art: MarketpassBrandingArt | undefined = MARKETPASS_BRANDING_ART[variantId];
  if (!variant || !art) return refuse("unknown_variant", `No MarketPASS design has the id ${variantId}.`);
  if (!allowedShapes.includes(variant.shape)) {
    return refuse("shape_not_supported", `This template has no reserved ${variant.shape} space for MarketPASS.`);
  }
  const url = passportUrl.trim();
  if (!approvedDestination(url)) {
    return refuse("destination_not_approved", "The QR must open this vehicle's public autolabels.io page.");
  }

  const k = Math.min(box.w / art.w, box.h / art.h);
  const w = art.w * k;
  const h = art.h * k;
  const ox = box.x + (box.w - w) / 2;
  const oy = opts.valign === "top" ? box.y : box.y + (box.h - h) / 2;
  const modules = encodeQrMatrix(url).size;
  const tile = art.qr.size * k;
  const modulePt = tile / modules;
  if (tile + 1e-6 < profile.minTilePt || modulePt + 1e-6 < profile.minModulePt) {
    return refuse("qr_below_print_profile",
      `The QR would print ${ptToMm(tile).toFixed(1)} mm with ${ptToMm(modulePt).toFixed(2)} mm modules; ` +
      `the print profile needs ${ptToMm(profile.minTilePt).toFixed(1)} mm and ${ptToMm(profile.minModulePt).toFixed(2)} mm.`);
  }

  const texts: PlannedText[] = [];
  for (const op of art.ops) {
    if (op.k !== "t") continue;
    const label = slotLabel(op.slot, selection);
    if (label === "") {
      return refuse("identity_missing", `This design prints the ${op.slot} name, and none is on file.`);
    }
    let runs = op.runs.map((r) => ({
      s: label ?? r.s,
      size: Math.max(MIN_BODY_FONT_SIZE, r.size * k),
      font: (r.b ? "bold" : "body") as LayoutFont,
      color: r.f,
    }));
    if (label !== null) runs = runs.slice(0, 1);
    const margin = 6 * k;
    const width = (): number => runs.reduce((n, r) => n + measureText(r.s, r.font, r.size), 0);
    const anchorX = ox + op.x * k;
    const room = op.a === "c"
      ? 2 * Math.min(anchorX - ox, ox + w - anchorX) - 2 * margin
      : op.a === "r" ? anchorX - ox - margin : ox + w - anchorX - margin;
    if (label !== null) {
      while (width() > room && runs[0].size > MIN_BODY_FONT_SIZE) {
        runs[0].size = Math.max(MIN_BODY_FONT_SIZE, runs[0].size - 0.25);
      }
    }
    const total = width();
    if (total > room + 0.5) {
      return refuse("text_does_not_fit", `"${runs.map((r) => r.s).join("")}" needs ${total.toFixed(1)} pt and the design has ${room.toFixed(1)} pt at this size.`);
    }
    let x = op.a === "c" ? anchorX - total / 2 : op.a === "r" ? anchorX - total : anchorX;
    const placed: PlannedRun[] = [];
    for (const r of runs) {
      placed.push({ s: r.s, x, size: r.size, font: r.font, color: r.color });
      x += measureText(r.s, r.font, r.size);
    }
    texts.push({ y: oy + op.y * k, runs: placed, italic: !!op.it });
  }

  return {
    ok: true,
    variantId,
    shape: variant.shape,
    scale: k,
    art: { x: ox, y: oy, w, h },
    qr: { x: ox + art.qr.x * k, y: oy + art.qr.y * k, size: tile, modules, modulePt },
    texts,
  };
}

const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
const scalePath = (d: string, f: number): string => d.replace(NUMBER, (n) => String(Math.round(Number(n) * f * 1000) / 1000));

function roundedRect(w: number, h: number, r: number): string {
  const q = Math.max(0, Math.min(r, w / 2, h / 2));
  if (q === 0) return `M0 0 L${w} 0 L${w} ${h} L0 ${h} Z`;
  return [
    `M${q} 0`, `L${w - q} 0`, `Q${w} 0 ${w} ${q}`, `L${w} ${h - q}`, `Q${w} ${h} ${w - q} ${h}`,
    `L${q} ${h}`, `Q0 ${h} 0 ${h - q}`, `L0 ${q}`, `Q0 0 ${q} 0`, "Z",
  ].join(" ");
}

function paintShape(p: Painter, op: Exclude<ArtOp, { k: "t" }>, k: number, ox: number, oy: number, art: BrandingBox): void {
  if (op.k === "r") {
    const x = ox + op.x * k;
    const y = oy + op.y * k;
    p.path(roundedRect(op.w * k, op.h * k, op.rx * k), x, y, op.w * k, op.h * k, op.f,
      op.s, op.s ? (op.sw ?? 1) * k : undefined);
    return;
  }
  const x = ox + op.tx * k;
  const y = oy + op.ty * k;
  p.path(scalePath(op.d, k * op.sc), x, y, art.x + art.w - x, art.y + art.h - y, op.f,
    op.s, op.s ? (op.sw ?? 1) * k : undefined);
}

/** Paints a plan from planMarketpassBranding. The live QR replaces the design's proof tile. */
export function paintMarketpassBranding(p: Painter, plan: Extract<MarketpassBrandingPlan, { ok: true }>, passportUrl: string): void {
  const art = MARKETPASS_BRANDING_ART[plan.variantId];
  let t = 0;
  for (const op of art.ops) {
    if (op.k === "t") {
      const text = plan.texts[t++];
      for (const r of text.runs) {
        p.text(r.s, r.x, text.y, r.size, r.font, r.color, text.italic ? { italic: true } : {});
      }
    } else {
      paintShape(p, op, plan.scale, plan.art.x, plan.art.y, plan.art);
    }
  }
  p.rect(plan.qr.x, plan.qr.y, plan.qr.size, plan.qr.size, "#ffffff");
  p.qr(plan.qr.x, plan.qr.y, plan.qr.size, passportUrl.trim(), "#000000");
}

/** Human-readable outcome recorded on the render, so no substitution is silent. */
export interface MarketpassBrandingOutcome {
  requested: string;
  applied: boolean;
  reason?: MarketpassBrandingRefusal | "template_not_adapted" | "slot_occupied";
  detail?: string;
  qrTileMm?: number;
  qrModuleMm?: number;
}

export function outcomeOf(plan: MarketpassBrandingPlan): MarketpassBrandingOutcome {
  return plan.ok
    ? { requested: plan.variantId, applied: true, qrTileMm: Math.round(ptToMm(plan.qr.size) * 100) / 100, qrModuleMm: Math.round(ptToMm(plan.qr.modulePt) * 1000) / 1000 }
    : { requested: plan.variantId, applied: false, reason: plan.reason, detail: plan.detail };
}
