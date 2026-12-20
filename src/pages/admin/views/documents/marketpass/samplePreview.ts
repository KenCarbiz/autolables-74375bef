import { buildRenderLayout } from "@/lib/factorySticker/render/contract";
import { layoutToSvg } from "@/lib/factorySticker/render/previewSvg";
import { qx60ReferenceMatchData } from "@/lib/factorySticker/render/__fixtures__/letterMasters";
import type { MarketpassBrandingOutcome } from "@/lib/factorySticker/render/marketpassBranding/paint";

// Full-sticker preview through the production renderer (the same layout,
// placement and painting code the PDF uses) on a labelled sample vehicle.
// The sample's QR opens a sample address; nothing here is ever printed.

export interface SamplePreview { svgDataUrl: string; outcome: MarketpassBrandingOutcome | null }

const cache = new Map<string, SamplePreview>();

export function sampleStickerPreview(variantId: string | null, dealerName: string | null): SamplePreview {
  const key = `${variantId ?? "legacy"}|${dealerName ?? ""}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const base = qx60ReferenceMatchData();
  const data = {
    ...base,
    // No verified origin facts, so the box beside the safety ratings is free, as on the supplied QX50 proof.
    assembly: { plant: null, city: null, country: null },
    partsContent: null,
    ...(variantId ? { marketpassBranding: { variantId, dealerName } } : {}),
  };
  const model = buildRenderLayout(data, {
    oemThemeId: "oem-infiniti", oemThemeVersion: "1", canonicalOemId: "infiniti", templateFamilyId: "factory-sticker-standard",
    templateVersion: "1.0.0", logoAssetId: null, logoAssetVersion: null,
  });
  const svg = layoutToSvg(model);
  const out: SamplePreview = {
    svgDataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    outcome: model.marketpassBranding ?? null,
  };
  if (cache.size > 40) cache.clear();
  cache.set(key, out);
  return out;
}
