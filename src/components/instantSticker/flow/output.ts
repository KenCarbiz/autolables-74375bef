import { canSharePdf, downloadBlob, pdfBlob, printSvg, sharePdf as shareWithSheet } from "../stickerFiles";

// How the flow gets a sticker out of the browser. The PDF comes from the
// decode session (InstantStickerFlow.pdf); these only hand it on. The print
// and share functions are passed in, so the screen is wired to
// src/lib/instantSticker/output.ts (printPdf(blob), sharePdf(blob, meta)) by
// the page, and works, and is tested, without it.

export interface ShareMeta {
  filename: string;
  title: string;
  vin: string;
}

/** The signature src/lib/instantSticker/output.ts provides. */
export interface StickerOutputFns {
  printPdf(blob: Blob): void | Promise<unknown>;
  sharePdf(blob: Blob, meta: ShareMeta): Promise<unknown>;
}

export type ShareResult = "shared" | "dismissed" | "needs_gesture" | "downloaded";

export interface StickerOutput {
  printPdf(blob: Blob): Promise<void>;
  share(blob: Blob, meta: ShareMeta): Promise<ShareResult>;
  download(blob: Blob, filename: string): void;
  /** Printing the drawing on screen, when no PDF can be had without a new lookup. */
  printDrawing(svg: string, page: { width: number; height: number }, title: string): void;
  canShareFiles(): boolean;
}

export { pdfBlob };

/** Until output.ts lands: the PDF in a hidden frame, printed by the browser. */
export function printPdfInFrame(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.title = "Window sticker PDF";
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  frame.addEventListener("load", () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      // A browser that will not print a PDF in a frame opens it in its own viewer instead.
      window.open(url, "_blank", "noopener");
    }
  }, { once: true });
  frame.src = url;
  document.body.appendChild(frame);
  setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 120_000);
}

const shareFallback = (blob: Blob, meta: ShareMeta) => shareWithSheet(blob, meta.filename, meta.title);

export function stickerOutput(fns: Partial<StickerOutputFns> = {}): StickerOutput {
  const printPdf = fns.printPdf ?? printPdfInFrame;
  const sharePdf = fns.sharePdf ?? shareFallback;
  return {
    async printPdf(blob) { await printPdf(blob); },
    async share(blob, meta) {
      if (!canSharePdf()) {
        downloadBlob(blob, meta.filename);
        return "downloaded";
      }
      try {
        const out = await sharePdf(blob, meta);
        return out === "dismissed" || out === "needs_gesture" || out === "downloaded" ? out : "shared";
      } catch (err) {
        const name = (err as DOMException | null)?.name;
        if (name === "AbortError") return "dismissed";
        if (name === "NotAllowedError") return "needs_gesture";
        throw err;
      }
    },
    download: downloadBlob,
    printDrawing: (svg, page, title) => printSvg(svg, page.width, page.height, title),
    canShareFiles: canSharePdf,
  };
}
