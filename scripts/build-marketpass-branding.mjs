#!/usr/bin/env node
// Compiles the MarketPASS Branding handoff (catalog.json + editable-vector
// SVGs) into the sticker engine's art module, and copies the approved
// source-matched SVGs to public/ for the admin picker.
//
//   node scripts/build-marketpass-branding.mjs <extracted-handoff-dir>
//
// The print path uses the editable vector redraws: the source-matched SVGs
// embed a raster crop of the design boards, which is thumbnail resolution at
// sticker size and would put ~2 MB of PNG into the edge bundle.
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(process.argv[2] ?? "");
const repo = resolve(new URL("..", import.meta.url).pathname);
const catalogRaw = readFileSync(join(root, "catalog.json"), "utf8");
const catalog = JSON.parse(catalogRaw);
const sha = (b) => createHash("sha256").update(b).digest("hex");

const QR_START = "<!-- MARKETPASS_QR_START -->";
const QR_END = "<!-- MARKETPASS_QR_END -->";

function attrs(s) {
  const out = {};
  for (const m of s.matchAll(/([a-zA-Z:-]+)="([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}
const num = (v, d = 0) => (v === undefined ? d : Number(v));
const round = (n) => Math.round(n * 1000) / 1000;
const colour = (v) => (v === undefined || v === "none" ? null : v.toLowerCase());
const decode = (s) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#183;|&middot;/g, "·");

function parseTransform(t) {
  if (!t) return { tx: 0, ty: 0, sc: 1 };
  const m = /^translate\(([-\d.]+)[ ,]+([-\d.]+)\)(?: scale\(([-\d.]+)\))?$/.exec(t.trim());
  if (!m) throw new Error(`unsupported transform: ${t}`);
  return { tx: Number(m[1]), ty: Number(m[2]), sc: m[3] ? Number(m[3]) : 1 };
}

function compile(svg, id) {
  const start = svg.indexOf(QR_START);
  const end = svg.indexOf(QR_END);
  if (start < 0 || end < start || svg.lastIndexOf(QR_START) !== start) throw new Error(`${id}: expected one QR placeholder`);
  const body = svg.slice(0, start) + svg.slice(end + QR_END.length);
  const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  const ops = [];
  const groups = [];
  let text = null;
  const runStack = [];
  for (const m of body.matchAll(/<(\/?)([a-zA-Z]+)([^>]*?)(\/?)>|([^<]+)/g)) {
    const [, close, tag, rawAttrs, selfClose, chars] = m;
    if (chars !== undefined) {
      if (text && chars.length) {
        const style = runStack[runStack.length - 1];
        text.runs.push({ s: decode(chars), ...style });
      }
      continue;
    }
    const a = attrs(rawAttrs ?? "");
    if (tag === "svg" || tag === "title" || tag === "desc") continue;
    if (close) {
      if (tag === "g") groups.pop();
      if (tag === "tspan") runStack.pop();
      if (tag === "text") {
        text.runs = text.runs.filter((r) => r.s.length);
        ops.push(text);
        text = null;
        runStack.length = 0;
      }
      continue;
    }
    const g = groups[groups.length - 1] ?? { tx: 0, ty: 0, sc: 1 };
    if (tag === "g") {
      const t = parseTransform(a.transform);
      groups.push({ tx: g.tx + g.sc * t.tx, ty: g.ty + g.sc * t.ty, sc: g.sc * t.sc });
      if (selfClose) groups.pop();
      continue;
    }
    if (tag === "rect") {
      if (a["stroke-dasharray"]) throw new Error(`${id}: dashed rect outside the QR placeholder`);
      ops.push({
        k: "r",
        x: round(g.tx + g.sc * num(a.x)), y: round(g.ty + g.sc * num(a.y)),
        w: round(g.sc * num(a.width)), h: round(g.sc * num(a.height)), rx: round(g.sc * num(a.rx)),
        f: colour(a.fill ?? "#000000"),
        ...(a.stroke && a.stroke !== "none" ? { s: a.stroke.toLowerCase(), sw: round(g.sc * num(a["stroke-width"], 1)) } : {}),
      });
      continue;
    }
    if (tag === "path") {
      if (/[aAcCsStT]/.test(a.d)) throw new Error(`${id}: unsupported path command in ${a.d}`);
      ops.push({
        k: "p", tx: round(g.tx), ty: round(g.ty), sc: round(g.sc), d: a.d,
        f: colour(a.fill ?? "#000000"),
        ...(a.stroke && a.stroke !== "none" ? { s: a.stroke.toLowerCase(), sw: round(g.sc * num(a["stroke-width"], 1)) } : {}),
      });
      continue;
    }
    if (tag === "text") {
      const base = {
        size: round(g.sc * num(a["font-size"], 16)),
        b: Number(a["font-weight"] ?? 400) >= 600 || a["font-weight"] === "bold",
        f: (a.fill ?? "#000000").toLowerCase(),
      };
      text = {
        k: "t", x: round(g.tx + g.sc * num(a.x)), y: round(g.ty + g.sc * num(a.y)),
        a: a["text-anchor"] === "middle" ? "c" : a["text-anchor"] === "end" ? "r" : "l",
        runs: [],
        ...(a["font-style"] === "italic" ? { it: true } : {}),
        ...(a["data-brand-slot"] ? { slot: a["data-brand-slot"] } : {}),
      };
      runStack.push(base);
      continue;
    }
    if (tag === "tspan") {
      const parent = runStack[runStack.length - 1];
      runStack.push({
        size: a["font-size"] ? round(g.sc * num(a["font-size"])) : parent.size,
        b: a["font-weight"] ? Number(a["font-weight"]) >= 600 || a["font-weight"] === "bold" : parent.b,
        f: (a.fill ?? parent.f).toLowerCase(),
      });
      continue;
    }
    throw new Error(`${id}: unsupported element <${tag}>`);
  }
  return { w: Number(vb[1]), h: Number(vb[2]), ops };
}

const outDir = join(repo, "public", "marketpass-branding");
mkdirSync(outDir, { recursive: true });
const variants = [];
const art = {};
for (const v of catalog.variants) {
  if (!/^[vsw]-[a-z]+(-[a-z]+)?$/.test(v.id)) throw new Error(`bad id ${v.id}`);
  if (v.benefits.length !== 3) throw new Error(`${v.id}: expected three benefits`);
  const preview = readFileSync(join(root, v.svg));
  copyFileSync(join(root, v.svg), join(outDir, `${v.id}.svg`));
  const editable = readFileSync(join(root, v.editableVector), "utf8");
  const compiled = compile(editable, v.id);
  const [, , ew, eh] = v.editableVectorViewBox;
  if (compiled.w !== ew || compiled.h !== eh) throw new Error(`${v.id}: viewBox mismatch`);
  art[v.id] = { ...compiled, qr: v.editableVectorQrSlot, slots: v.brandSlots ?? [] };
  variants.push({
    id: v.id, shape: v.shape, style: v.style, title: v.title, description: v.description,
    benefits: v.benefits, preview: `/marketpass-branding/${v.id}.svg`, previewSha256: sha(preview),
    previewAspect: round(v.viewBox[2] / v.viewBox[3]),
  });
}

const header = `// GENERATED by scripts/build-marketpass-branding.mjs from the MarketPASS
// Branding handoff (catalog.json sha256 ${sha(catalogRaw)}). Do not edit.
`;
const ts = `${header}
import type { MarketpassBrandingArt, MarketpassBrandingVariant } from "./types.ts";

export const MARKETPASS_BRANDING_CATALOG_SHA256 = ${JSON.stringify(sha(catalogRaw))};
export const MARKETPASS_BRANDING_SHAPE_ORDER = ${JSON.stringify(catalog.shapeOrder)} as const;
export const MARKETPASS_BRANDING_STYLE_ORDER = ${JSON.stringify(catalog.styleOrder)} as const;

export const MARKETPASS_BRANDING_VARIANTS: readonly MarketpassBrandingVariant[] = ${JSON.stringify(variants, null, 2)};

export const MARKETPASS_BRANDING_ART: Readonly<Record<string, MarketpassBrandingArt>> = ${JSON.stringify(art)};
`;
writeFileSync(join(repo, "src/lib/factorySticker/render/marketpassBranding/catalog.generated.ts"), ts);
console.log(`compiled ${variants.length} variants; ${Object.values(art).reduce((n, a) => n + a.ops.length, 0)} ops`);
