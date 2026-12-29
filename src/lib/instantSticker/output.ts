// Getting a reconstructed factory build report out of the browser: print,
// share or download the PDF the server rendered. Nothing here uploads, stores
// or links the file anywhere, and nothing here asks the server for anything:
// the caller hands over a PDF it already holds.
//
// Every entry point takes an explicit `authorized` flag. The caller sets it
// only for a signed-in person, in a dealership, whose role may print and
// share documents; anything else is refused before the file is touched.

export const DEFAULT_DOCUMENT_LABEL = "Reconstructed factory build report";

/** Said wherever the file goes, so a copy is never taken for the manufacturer's label. */
export const REPRODUCTION_NOTE =
  "This is a reproduction built from decoded factory data. It is not the original manufacturer-issued window sticker (Monroney label).";

export interface OutputMeta {
  /** The answer's own document_label; the default label is used when it is empty. */
  documentLabel?: string | null;
  vin: string;
  /** The vehicle, for example "2026 INFINITI QX60 SENSORY AWD". */
  title?: string | null;
  /** The answer's disclosure; REPRODUCTION_NOTE when it is empty. */
  disclosure?: string | null;
  /** Fixture answers: the file name and the share text say so. */
  sampleData?: boolean;
}

export const documentLabelOf = (meta: Pick<OutputMeta, "documentLabel">): string =>
  meta.documentLabel?.trim() || DEFAULT_DOCUMENT_LABEL;

/** The print document's title (browsers print it in the page header) and the share title. */
export const outputTitle = (meta: OutputMeta): string => `${documentLabelOf(meta)} ${meta.vin}`;

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "document";

export const pdfFilename = (meta: OutputMeta): string =>
  `${meta.sampleData ? "SAMPLE-" : ""}${slug(documentLabelOf(meta))}-${String(meta.vin).toUpperCase().replace(/[^A-Z0-9]/g, "")}.pdf`;

export const shareText = (meta: OutputMeta): string =>
  [
    `${documentLabelOf(meta)}${meta.title ? ` for ${meta.title}` : ""}, VIN ${meta.vin}.`,
    meta.disclosure?.trim() || REPRODUCTION_NOTE,
    meta.sampleData ? "Sample data: this vehicle is made up." : null,
  ].filter(Boolean).join(" ");

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

const headOf = async (blob: Blob, n: number): Promise<Uint8Array> => {
  const part = blob.slice(0, n);
  if (typeof part.arrayBuffer === "function") return new Uint8Array(await part.arrayBuffer());
  // Older WebKit has no Blob.arrayBuffer.
  return new Uint8Array(await new Promise<ArrayBuffer>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(part);
  }));
};

/** A non-empty file that starts like a PDF. Anything else is not handed to a printer or a share sheet. */
export async function isReadablePdf(blob: Blob | null | undefined): Promise<boolean> {
  if (!blob || blob.size < PDF_MAGIC.length) return false;
  try {
    const head = await headOf(blob, PDF_MAGIC.length);
    return PDF_MAGIC.every((b, i) => head[i] === b);
  } catch {
    return false;
  }
}

export type OutputRefusal = "unauthorized" | "unreadable";

export type PrintOutcome =
  /** download: this browser shows no PDF itself, so the file was saved under its own name for the person to print. */
  | { ok: true; via: "frame" | "tab" | "download" }
  /** blocked: the browser refused both the print frame and a new tab; the caller offers a fresh tap or the download. */
  | { ok: false; reason: OutputRefusal | "blocked" };

export type ShareOutcome =
  | { ok: true; via: "share" | "download" }
  /** dismissed: the person closed the share sheet. needs_gesture: the browser wants a fresh tap before it opens. */
  | { ok: false; reason: OutputRefusal | "dismissed" | "needs_gesture" };

export interface OutputOptions {
  authorized: boolean;
  meta: OutputMeta;
}

export interface OutputEnv {
  doc: Document;
  win: Window;
  nav: Navigator;
  /** iPhone and iPad print a PDF frame as the page around it, so they open the file in a tab instead. */
  appleTouch: boolean;
  /** navigator.pdfViewerEnabled; false where the browser hands every PDF to a download. Undefined where it does not say. */
  pdfViewer?: boolean;
  /** How long to wait for the print frame to load before falling back to a tab. */
  frameTimeoutMs: number;
}

const isAppleTouch = (nav: Navigator): boolean =>
  /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === "MacIntel" && (nav.maxTouchPoints ?? 0) > 1);

const defaultEnv = (): OutputEnv => ({
  doc: document, win: window, nav: navigator, appleTouch: isAppleTouch(navigator), frameTimeoutMs: 10_000,
  pdfViewer: (navigator as Navigator & { pdfViewerEnabled?: boolean }).pdfViewerEnabled,
});

const later = (fn: () => void, ms: number) => { setTimeout(fn, ms); };

/** Saves the PDF under its document-label file name. */
export async function downloadPdf(blob: Blob, { authorized, meta }: OutputOptions, env: Pick<OutputEnv, "doc"> = defaultEnv()): Promise<{ ok: true } | { ok: false; reason: OutputRefusal }> {
  if (!authorized) return { ok: false, reason: "unauthorized" };
  if (!(await isReadablePdf(blob))) return { ok: false, reason: "unreadable" };
  const url = URL.createObjectURL(blob);
  const a = env.doc.createElement("a");
  a.href = url;
  a.download = pdfFilename(meta);
  a.rel = "noopener";
  env.doc.body.appendChild(a);
  a.click();
  a.remove();
  later(() => URL.revokeObjectURL(url), 60_000);
  return { ok: true };
}

/**
 * Prints the PDF itself. It is loaded into a hidden frame from a blob: URL,
 * which is this page's own origin, and that frame's print dialog is opened.
 * Where a browser will not print a PDF frame (iPhone, iPad, or a viewer the
 * page may not script) the PDF opens in a new tab, where the system's own
 * print is one tap away. A browser with no PDF viewer of its own would turn
 * the frame, and then the tab, into two unnamed downloads: there the file is
 * saved once, under its document-label name, and the caller says so.
 */
export async function printPdf(blob: Blob, { authorized, meta }: OutputOptions, env: OutputEnv = defaultEnv()): Promise<PrintOutcome> {
  if (!authorized) return { ok: false, reason: "unauthorized" };
  if (!(await isReadablePdf(blob))) return { ok: false, reason: "unreadable" };
  if (env.pdfViewer === false) {
    const saved = await downloadPdf(blob, { authorized, meta }, env);
    return saved.ok ? { ok: true, via: "download" } : saved;
  }
  const url = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
  later(() => URL.revokeObjectURL(url), 120_000);

  const inTab = (): PrintOutcome => {
    // Without "noopener" so a refused pop-up can be told apart (it returns null); the opener link is cut by hand.
    const tab = env.win.open(url, "_blank");
    if (!tab) return { ok: false, reason: "blocked" };
    try { tab.opener = null; } catch { /* a browser that will not let it be cleared */ }
    return { ok: true, via: "tab" };
  };
  if (env.appleTouch) return inTab();

  const frame = env.doc.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.title = outputTitle(meta);
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
  const done = new Promise<PrintOutcome>((resolve) => {
    const timer = setTimeout(() => { frame.remove(); resolve(inTab()); }, env.frameTimeoutMs);
    frame.addEventListener("load", () => {
      clearTimeout(timer);
      try {
        const w = frame.contentWindow;
        if (!w) throw new Error("no_frame_window");
        w.focus();
        w.print();
        w.addEventListener?.("afterprint", () => frame.remove(), { once: true });
        later(() => frame.remove(), 120_000);
        resolve({ ok: true, via: "frame" });
      } catch {
        frame.remove();
        resolve(inTab());
      }
    }, { once: true });
  });
  frame.src = url;
  env.doc.body.appendChild(frame);
  return done;
}

/** Whether this browser's share sheet takes a PDF file. Asked with an empty probe, before any PDF exists. */
export const canSharePdfFiles = (nav: Navigator | undefined = typeof navigator === "undefined" ? undefined : navigator): boolean => {
  if (!nav || typeof nav.canShare !== "function" || typeof File === "undefined") return false;
  try {
    return nav.canShare({ files: [new File([new Uint8Array(0)], "probe.pdf", { type: "application/pdf" })] });
  } catch {
    return false;
  }
};

/**
 * Hands the PDF to the system share sheet with the document's own name and
 * the reproduction disclosure as its text. A browser that cannot share files
 * gets the download instead.
 */
export async function sharePdf(blob: Blob, { authorized, meta }: OutputOptions, env: Pick<OutputEnv, "doc" | "nav"> = defaultEnv()): Promise<ShareOutcome> {
  if (!authorized) return { ok: false, reason: "unauthorized" };
  if (!(await isReadablePdf(blob))) return { ok: false, reason: "unreadable" };
  const file = new File([blob], pdfFilename(meta), { type: "application/pdf" });
  const data: ShareData = { files: [file], title: outputTitle(meta), text: shareText(meta) };
  let shareable = false;
  try {
    shareable = typeof env.nav.share === "function" && typeof env.nav.canShare === "function" && env.nav.canShare({ files: [file] });
  } catch {
    shareable = false;
  }
  if (shareable) {
    try {
      await env.nav.share(data);
      return { ok: true, via: "share" };
    } catch (err) {
      const name = (err as DOMException | null)?.name;
      if (name === "AbortError") return { ok: false, reason: "dismissed" };
      if (name === "NotAllowedError") return { ok: false, reason: "needs_gesture" };
      // Any other refusal (a type the sheet will not take, a platform bug) falls back to the download.
    }
  }
  const saved = await downloadPdf(blob, { authorized, meta }, env);
  return saved.ok ? { ok: true, via: "download" } : saved;
}
