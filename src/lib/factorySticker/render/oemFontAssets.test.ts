import { writeFileSync, mkdirSync } from "node:fs";
import { expect, it } from "vitest";
import { PDFDocument, PDFName, PDFDict } from "pdf-lib";
import { renderFactorySticker } from "./index.ts";
import { productionLayoutKey } from "./contract.ts";
import { ram2500ReferenceMatchData, ram2500RenderData } from "./__fixtures__/ram2500.ts";
import { ram2500GasReferenceMatchData, ram2500GasRenderData } from "./__fixtures__/ram2500Gas.ts";
import { themeFor } from "./__fixtures__/renderData.ts";
import { OEM_FACE } from "./oemFontAssets.ts";

const diesel = ram2500ReferenceMatchData(ram2500RenderData());
const gas = ram2500GasReferenceMatchData(ram2500GasRenderData());
const theme = themeFor(null);
for (const [id, data] of [["ram_2026_2500_gas", gas], ["ram_2026_2500_limited", diesel]] as const) {
  it(`embeds the approved open font in the one-page production-path PDF and its SVG: ${id}`, async () => {
    expect(productionLayoutKey(data, theme)).toBe(id);
    const doc = await renderFactorySticker(data, theme);
    expect(doc.layout.fit.ok).toBe(true);
    expect(doc.layout.pages).toBe(1);
    expect(doc.layout.drawnStrings).toContain("REPRODUCTION WINDOW STICKER - NOT AN ORIGINAL MANUFACTURER LABEL");
    expect(doc.previewSvg).toContain(OEM_FACE);
    expect(doc.previewSvg).toContain("data:font/ttf;base64,");
    expect(doc.previewSvg).toMatch(/<text[^>]*font-family="AutoLabels Label Sans"/);
    const pdf = await PDFDocument.load(doc.pdfBytes);
    const names = pdf.context.enumerateIndirectObjects().flatMap(([, o]) =>
      o instanceof PDFDict ? [o.get(PDFName.of("BaseFont"))?.toString() ?? ""] : []
    );
    expect(names.some(n => n.includes("AutoLabelsLabelSans"))).toBe(true);
    const out = process.env.OEM_FONT_PROOF_DIR;
    if (out) { mkdirSync(out, { recursive: true }); writeFileSync(`${out}/${id}.pdf`, doc.pdfBytes); }
  });
}
it("does not put an unmeasured font on an older same-make vehicle", async () => {
  const result = await renderFactorySticker({ ...diesel, identity: { ...diesel.identity, year: "2025" } }, theme);
  expect(result.previewSvg).not.toContain(OEM_FACE);
});
