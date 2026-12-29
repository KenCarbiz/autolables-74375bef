import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as pdfLib from "pdf-lib";
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { renderFactorySticker } from "./index.ts";
import { buildRenderLayout, productionLayoutKey } from "./contract.ts";
import { layoutToSvg } from "./previewSvg.ts";
import { realizePdf, type PdfLibModule } from "./toPdf.ts";
import { measureText, type TextPrimitive } from "./layout.ts";
import { ram2500ReferenceMatchData, ram2500RenderData } from "./__fixtures__/ram2500.ts";
import { ram2500GasReferenceMatchData, ram2500GasRenderData } from "./__fixtures__/ram2500Gas.ts";
import { themeFor } from "./__fixtures__/renderData.ts";
import { OEM_FACE, OEM_FACE_WOFF, oemFaceFit, oemFaceUnits } from "./oemFontAssets.ts";

const diesel = ram2500ReferenceMatchData(ram2500RenderData());
const gas = ram2500GasReferenceMatchData(ram2500GasRenderData());
const theme = themeFor(null);
const layouts = [["ram_2026_2500_gas", gas], ["ram_2026_2500_limited", diesel]] as const;
const bytes = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const texts = (data: typeof gas): TextPrimitive[] =>
  buildRenderLayout(data, theme).pages.flatMap((p) => p.primitives.filter((x): x is TextPrimitive => x.kind === "text"));

describe("AutoLabels Label Sans on the two approved Ram 2500 layouts", () => {
  for (const [id, data] of layouts) {
    it(`embeds the open font in the one-page production-path PDF and its SVG: ${id}`, async () => {
      expect(productionLayoutKey(data, theme)).toBe(id);
      const doc = await renderFactorySticker(data, theme);
      expect(doc.layout.fit.ok).toBe(true);
      expect(doc.layout.pages).toBe(1);
      expect(doc.layout.drawnStrings).toContain("REPRODUCTION WINDOW STICKER - NOT AN ORIGINAL MANUFACTURER LABEL");
      expect(doc.previewSvg).toContain("data:font/woff;base64,");
      expect(doc.previewSvg).toMatch(/<text[^>]*font-family="AutoLabels Label Sans"/);
      const pdf = await PDFDocument.load(doc.pdfBytes);
      expect(pdf.getPageCount()).toBe(1);
      const names = pdf.context.enumerateIndirectObjects().flatMap(([, o]) =>
        o instanceof PDFDict ? [o.get(PDFName.of("BaseFont"))?.toString() ?? ""] : []
      );
      expect(names.some((n) => n.includes("AutoLabelsLabelSans-Regular"))).toBe(true);
      expect(names.some((n) => n.includes("AutoLabelsLabelSans-Bold"))).toBe(true);
      const out = process.env.OEM_FONT_PROOF_DIR;
      if (out) {
        mkdirSync(out, { recursive: true });
        writeFileSync(`${out}/${id}.pdf`, doc.pdfBytes);
        writeFileSync(`${out}/${id}.svg`, doc.previewSvg);
      }
    });

    it(`draws the preview, the sample and the PDF pipeline's SVG as one page: ${id}`, async () => {
      const preview = layoutToSvg(buildRenderLayout(data, theme));
      const full = await renderFactorySticker(data, theme);
      expect(preview).toBe(full.previewSvg);
      expect(layoutToSvg(buildRenderLayout(data, theme, undefined, { sampleTemplateId: id }))).toBe(preview);
      const again = await renderFactorySticker(data, theme);
      expect(Buffer.from(again.pdfBytes).equals(Buffer.from(full.pdfBytes))).toBe(true);
    });

    it(`keeps every line inside the width the layout budgeted, at 5.5pt or above: ${id}`, () => {
      let fitted = 0;
      for (const t of texts(data)) {
        const fit = oemFaceFit(t);
        if (!fit) continue;
        fitted++;
        expect(fit.size, t.str).toBeLessThanOrEqual(t.size);
        expect(fit.width, t.str).toBeLessThanOrEqual(measureText(t.str, t.font, t.size) + 1e-9);
        if (fit.size !== t.size) expect(fit.size, t.str).toBeGreaterThanOrEqual(5.5);
      }
      expect(fitted).toBeGreaterThan(100);
    });

    it(`leaves the reproduction banners, the page label, tracked text and the numeric font alone: ${id}`, () => {
      const all = texts(data);
      const kept = all.filter((t) => !oemFaceFit(t)).map((t) => t.str);
      expect(kept.filter((s) => s === "REPRODUCTION WINDOW STICKER - NOT AN ORIGINAL MANUFACTURER LABEL").length).toBe(2);
      expect(kept).toContain("PAGE 1 OF 1");
      for (const t of all) {
        if (t.charSpacing || t.italic || t.font === "numeric") expect(oemFaceFit(t), t.str).toBeNull();
      }
      const disclosure = all.filter((t) => /^Reproduction window sticker prepared|^Original factory build specifications/.test(t.str));
      expect(disclosure.length).toBe(2);
      for (const t of disclosure) expect(oemFaceFit(t), t.str).not.toBeNull();
    });
  }

  it("does not put an unmeasured font on an older same-make vehicle", async () => {
    const older = { ...diesel, identity: { ...diesel.identity, year: "2025" } };
    const result = await renderFactorySticker(older, theme);
    expect(result.previewSvg).not.toContain(OEM_FACE);
    expect(buildRenderLayout(older, theme).oemFace).toBeUndefined();
  });

  it("is carried only by the exact approved route and an explicit sample of either template", () => {
    const borrowed = [
      { ...gas, identity: { ...gas.identity, year: "2027" } },
      { ...gas, identity: { ...gas.identity, model: "1500" } },
      { ...diesel, identity: { ...diesel.identity, model: "3500" } },
    ];
    for (const data of borrowed) {
      const model = buildRenderLayout(data, theme);
      expect(model.fit.ok).toBe(true);
      expect(model.width).toBe(1224);
      expect(model.oemFace).toBeUndefined();
      expect(layoutToSvg(model)).not.toContain(OEM_FACE);
    }
    for (const data of [{ ...gas, generic: true }, gas]) {
      const generic = buildRenderLayout(data, data.generic ? theme : { ...theme, templateOverrideKey: "generic" });
      expect(generic.width).toBe(792);
      expect(generic.oemFace).toBeUndefined();
    }
    expect(buildRenderLayout(gas, themeFor("ram")).oemFace).toBe(true);
    expect(buildRenderLayout(borrowed[0], theme, undefined, { sampleTemplateId: "ram_2026_2500_gas" }).oemFace).toBe(true);
  });

  it("measures every line exactly as the embedded font advances it, for every character it can print", async () => {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const faces = [await doc.embedFont(bytes(OEM_FACE_WOFF[0]), { subset: true }), await doc.embedFont(bytes(OEM_FACE_WOFF[1]), { subset: true })];
    // fontkit lists the cmap's 0xFFFF end marker as a character.
    const printable = faces[0].getCharacterSet().filter((c) => c !== 0xa0 && c !== 0xffff).map((c) => String.fromCodePoint(c));
    expect(printable.length).toBe(99);
    expect(faces[1].getCharacterSet()).toEqual(faces[0].getCharacterSet());
    const strings = new Set([...printable, printable.join(""), "ffi ffl fi fl ff fffi fifl ffli office Traffic fluid"]);
    for (const [, data] of layouts) for (const t of texts(data)) strings.add(t.str);
    const page = doc.addPage([20000, 200]);
    let measured = 0;
    for (const str of strings) {
      for (const face of [0, 1] as const) {
        const units = oemFaceUnits(str, face);
        if (units === null) continue;
        measured++;
        expect(units, str).toBeCloseTo(faces[face].widthOfTextAtSize(str, 2048), 6);
        page.drawText(str, { x: 0, y: 100, size: 8, font: faces[face] });
      }
    }
    expect(measured).toBeGreaterThan(400);
    expect((await doc.save()).length).toBeGreaterThan(10_000);
    for (const missing of ["\u00a0", "\u2014", "\u00e9", "\t"]) expect(oemFaceUnits(`A${missing}B`, 0), missing).toBeNull();
  });

  it("refuses to draw the PDF in another font when fontkit is missing", async () => {
    const model = buildRenderLayout(gas, theme);
    expect(model.oemFace).toBe(true);
    await expect(realizePdf(model, pdfLib as unknown as PdfLibModule)).rejects.toThrow(/embedded_font_unavailable/);
  });

  it("is bound to fontkit in the edge renderer too", () => {
    const edge = readFileSync(resolve("supabase/functions/_shared/factorySticker/render.ts"), "utf8");
    expect(edge).toContain('import fontkit from "https://esm.sh/@pdf-lib/fontkit@1.1.1";');
    expect(edge).toContain("runRenderPipeline(data, theme, pdfLib as unknown as PdfLibModule, fontkit)");
  });
});
