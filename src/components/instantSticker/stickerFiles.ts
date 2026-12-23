// Getting the server's sticker out of the browser: a download, a share sheet
// or a print. Nothing here uploads, stores or links the file anywhere.

export const pdfBlob = (bytes: Uint8Array): Blob => {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: "application/pdf" });
};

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

/** Whether this browser's share sheet takes a PDF file. Asked with an empty probe file, before any PDF exists. */
export const canSharePdf = (): boolean => {
  if (typeof navigator === "undefined" || typeof navigator.canShare !== "function" || typeof File === "undefined") return false;
  try {
    return navigator.canShare({ files: [new File([new Uint8Array(0)], "sticker.pdf", { type: "application/pdf" })] });
  } catch {
    return false;
  }
};

export type ShareOutcome = "shared" | "dismissed" | "needs_gesture";

/** Hands the PDF to the system share sheet. A browser that wants a fresh tap answers needs_gesture. */
export async function sharePdf(blob: Blob, filename: string, title: string): Promise<ShareOutcome> {
  try {
    await navigator.share({ files: [new File([blob], filename, { type: "application/pdf" })], title });
    return "shared";
  } catch (err) {
    const name = (err as DOMException | null)?.name;
    if (name === "AbortError") return "dismissed";
    if (name === "NotAllowedError") return "needs_gesture";
    throw err;
  }
}

/** The page size an SVG states for itself, in points (the renderer draws in points). */
export function svgPageSize(svg: string): { width: number; height: number } | null {
  const root = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? "";
  const width = Number(/\swidth="([\d.]+)"/.exec(root)?.[1]);
  const height = Number(/\sheight="([\d.]+)"/.exec(root)?.[1]);
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? { width, height } : null;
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
  // The drawing goes in as an image, so nothing inside the SVG can run in the print frame.
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  doc.open();
  doc.write(
    `<!doctype html><html><head><title>${title.replace(/[<&]/g, "")}</title><style>` +
      `@page{size:${widthPt}pt ${heightPt}pt;margin:0}html,body{margin:0;padding:0}` +
      `img{display:block;width:${widthPt}pt;height:${heightPt}pt}</style></head><body><img alt="" src="${src}"></body></html>`,
  );
  doc.close();
  const img = doc.querySelector("img");
  const go = () => { win.focus(); win.print(); };
  win.addEventListener("afterprint", () => frame.remove(), { once: true });
  if (img && !img.complete) img.addEventListener("load", () => setTimeout(go, 50), { once: true });
  else setTimeout(go, 50);
  setTimeout(() => frame.remove(), 120_000);
}
