import { canSharePdfFiles, downloadPdf, printPdf, sharePdf, type OutputMeta } from "@/lib/instantSticker/output";
import { pdfBlob, printSvg } from "../stickerFiles";

// How the flow gets a sticker out of the browser. The PDF comes from the
// decode session (InstantStickerFlow.pdf); these only hand it on. The print
// and share functions are passed in, so the screen is wired to
// src/lib/instantSticker/output.ts (printPdf(blob), sharePdf(blob, meta)) by
// the page, and works, and is tested, without it.

export type ShareMeta = OutputMeta;

/** Injectable stand-ins for src/lib/instantSticker/output.ts (tests pass these). */
export interface StickerOutputFns {
  printPdf(blob: Blob, meta?: OutputMeta): void | Promise<unknown>;
  sharePdf(blob: Blob, meta: OutputMeta): Promise<unknown>;
}

export type ShareResult = "shared" | "dismissed" | "needs_gesture" | "downloaded";

export interface StickerOutput {
  printPdf(blob: Blob, meta: OutputMeta): Promise<void>;
  share(blob: Blob, meta: OutputMeta): Promise<ShareResult>;
  download(blob: Blob, meta: OutputMeta): Promise<void>;
  /** Printing the drawing on screen, when no PDF can be had without a new lookup. */
  printDrawing(svg: string, page: { width: number; height: number }, meta: OutputMeta): void;
  canShareFiles(): boolean;
}

export { pdfBlob };

const refused = (reason: string): never => { throw new Error(`sticker_output_${reason}`); };

/**
 * The flow's print, share and download, delegating to src/lib/instantSticker/output.ts
 * with the caller's authorization. Nothing is printed, shared or saved unless authorized.
 */
export function stickerOutput(fns: Partial<StickerOutputFns> = {}, { authorized = false }: { authorized?: boolean } = {}): StickerOutput {
  return {
    async printPdf(blob, meta) {
      if (fns.printPdf) { await fns.printPdf(blob, meta); return; }
      const r = await printPdf(blob, { authorized, meta });
      if (!r.ok) refused(r.reason);
    },
    async share(blob, meta) {
      if (fns.sharePdf) {
        try {
          const out = await fns.sharePdf(blob, meta);
          return out === "dismissed" || out === "needs_gesture" || out === "downloaded" ? out : "shared";
        } catch (err) {
          const name = (err as DOMException | null)?.name;
          if (name === "AbortError") return "dismissed";
          if (name === "NotAllowedError") return "needs_gesture";
          throw err;
        }
      }
      const r = await sharePdf(blob, { authorized, meta });
      if (r.ok) return r.via === "download" ? "downloaded" : "shared";
      if (r.reason === "dismissed" || r.reason === "needs_gesture") return r.reason;
      return refused(r.reason);
    },
    async download(blob, meta) {
      const r = await downloadPdf(blob, { authorized, meta });
      if (!r.ok) refused(r.reason);
    },
    printDrawing: (svg, page, meta) => { printSvg(svg, page.width, page.height, { authorized, meta }); },
    canShareFiles: () => canSharePdfFiles(),
  };
}
