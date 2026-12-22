import { realizePdf, type PdfLibModule } from "@/lib/factorySticker/render/toPdf.ts";
import type { LayoutModel } from "@/lib/factorySticker/render/layout.ts";

// pdf-lib is loaded only when a PDF is wanted, so it never delays the sticker.
export async function stickerPdf(model: LayoutModel): Promise<Blob> {
  const lib = await import("pdf-lib");
  const bytes = await realizePdf(model, lib as unknown as PdfLibModule);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: "application/pdf" });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export const canShareFile = (blob: Blob, filename: string): boolean => {
  if (typeof navigator === "undefined" || !navigator.canShare) return false;
  return navigator.canShare({ files: [new File([blob], filename, { type: blob.type })] });
};

export async function shareBlob(blob: Blob, filename: string, title: string): Promise<void> {
  try {
    await navigator.share({ files: [new File([blob], filename, { type: blob.type })], title });
  } catch (err) {
    if ((err as DOMException).name !== "AbortError") throw err;
  }
}

/** Prints the sticker alone, at the template's own page size, from a hidden frame. */
export function printSvg(svg: string, widthPt: number, heightPt: number, title: string): void {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.title = title;
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) { frame.remove(); return; }
  doc.open();
  doc.write(
    `<!doctype html><html><head><title>${title.replace(/[<&]/g, "")}</title><style>` +
      `@page{size:${widthPt}pt ${heightPt}pt;margin:0}html,body{margin:0;padding:0}` +
      `svg{display:block;width:${widthPt}pt;height:${heightPt}pt}</style></head><body>${svg}</body></html>`,
  );
  doc.close();
  win.addEventListener("afterprint", () => frame.remove(), { once: true });
  setTimeout(() => { win.focus(); win.print(); }, 50);
  setTimeout(() => frame.remove(), 120_000);
}
