import { outputTitle, type OutputOptions } from "@/lib/instantSticker/output";

// The server's drawing as a file or a print. Printing, sharing and saving the
// PDF live in src/lib/instantSticker/output.ts; this keeps the bytes-to-Blob
// step, the page size and the drawing's own print, used when no PDF can be
// prepared. Nothing here uploads, stores or links anything.

export const pdfBlob = (bytes: Uint8Array): Blob => {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: "application/pdf" });
};

/** The page size an SVG states for itself, in points (the renderer draws in points). */
export function svgPageSize(svg: string): { width: number; height: number } | null {
  const root = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? "";
  const width = Number(/\swidth="([\d.]+)"/.exec(root)?.[1]);
  const height = Number(/\sheight="([\d.]+)"/.exec(root)?.[1]);
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? { width, height } : null;
}

/**
 * Prints the drawing alone, at the template's own page size, from a hidden
 * frame. The print document carries the answer's document label as its title.
 * Returns false, doing nothing, unless the caller is authorized.
 */
export function printSvg(svg: string, widthPt: number, heightPt: number, { authorized, meta }: OutputOptions): boolean {
  if (!authorized) return false;
  const title = outputTitle(meta);
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.title = title;
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) { frame.remove(); return false; }
  // The drawing goes in as an image, so nothing inside the SVG can run in the print frame.
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  doc.open();
  doc.write(
    `<!doctype html><html><head><title>${title.replace(/[<>&"]/g, "")}</title><style>` +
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
  return true;
}
