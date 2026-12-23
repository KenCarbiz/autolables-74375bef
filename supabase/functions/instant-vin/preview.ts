// The approved sticker drawn in two steps from one layout: the SVG preview a
// scan shows first, then the PDF only when one is asked for. runRenderPipeline
// always realizes the PDF before it returns; this is the same layout, the same
// SVG drawing and the same PDF writer, with the PDF step deferred.
import {
  buildRenderLayout,
  type FactoryStickerRenderData,
  type FactoryStickerRenderResult,
  type FactoryStickerTheme,
} from "../_shared/factorySticker/lib/render/contract.ts";
import { layoutToSvg } from "../_shared/factorySticker/lib/render/previewSvg.ts";
import { realizePdf, type PdfLibModule } from "../_shared/factorySticker/lib/render/toPdf.ts";
import type { MarketpassBrandingOutcome } from "../_shared/factorySticker/lib/render/marketpassBranding/paint.ts";

export interface StagedSticker {
  /** As runRenderPipeline reports it. fit.ok false: svg() is "" and pdf() is empty. */
  layout: FactoryStickerRenderResult["layout"];
  svg(): string;
  pdf(): Promise<Uint8Array>;
}

export function stageFactorySticker(
  data: FactoryStickerRenderData,
  theme: FactoryStickerTheme,
  pdfLib: PdfLibModule,
): StagedSticker {
  const model = buildRenderLayout(data, theme);
  const requested = data.marketpassBranding?.variantId;
  const branding: MarketpassBrandingOutcome | undefined = requested
    ? model.marketpassBranding ?? {
      requested,
      applied: false,
      reason: "template_not_adapted",
      detail: "This template keeps its own MarketPASS panel until a reserved MarketPASS Branding box is approved for it.",
    }
    : undefined;
  const layout: StagedSticker["layout"] = {
    pages: model.pages.length,
    drawnStrings: model.drawnStrings,
    widthPt: model.width,
    heightPt: model.height,
    fit: model.fit,
    printedEquipment: model.printedEquipment,
    ...(branding ? { marketpassBranding: branding } : {}),
  };
  let svg: string | null = null;
  let pdf: Promise<Uint8Array> | null = null;
  return {
    layout,
    svg() {
      if (svg === null) svg = model.fit.ok ? layoutToSvg(model) : "";
      return svg;
    },
    pdf() {
      if (pdf === null) pdf = model.fit.ok ? realizePdf(model, pdfLib) : Promise.resolve(new Uint8Array(0));
      return pdf;
    },
  };
}
