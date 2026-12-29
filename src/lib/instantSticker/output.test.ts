import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_DOCUMENT_LABEL, REPRODUCTION_NOTE, canSharePdfFiles, downloadPdf, isReadablePdf, outputTitle, pdfFilename, printPdf, sharePdf, shareText,
  type OutputEnv, type OutputMeta,
} from "./output";

const VIN = "5N1DL1FS7TC000017";
const META: OutputMeta = {
  documentLabel: "Reconstructed factory build report",
  vin: VIN,
  title: "2026 INFINITI QX60 LUXE",
  disclosure: "This reconstruction is not the original manufacturer-issued Monroney label.",
};
const pdf = () => new Blob([new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF")], { type: "application/pdf" });
const junk = () => new Blob([new TextEncoder().encode("<html>not a pdf</html>")], { type: "application/pdf" });

let urls: string[] = [];
beforeEach(() => {
  urls = [];
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => { const u = `blob:http://localhost/${urls.length}`; urls.push(u); return u; }, revokeObjectURL: () => {} }));
});
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ""; });

describe("names", () => {
  it("call the file by the answer's document label, never 'Window sticker' alone (AF-8)", () => {
    expect(outputTitle(META)).toBe(`Reconstructed factory build report ${VIN}`);
    expect(pdfFilename(META)).toBe(`reconstructed-factory-build-report-${VIN}.pdf`);
    expect(pdfFilename({ ...META, sampleData: true })).toBe(`SAMPLE-reconstructed-factory-build-report-${VIN}.pdf`);
    expect(outputTitle({ vin: VIN })).toBe(`${DEFAULT_DOCUMENT_LABEL} ${VIN}`);
    expect(outputTitle({ vin: VIN, documentLabel: "  " })).toBe(`${DEFAULT_DOCUMENT_LABEL} ${VIN}`);
    for (const s of [outputTitle(META), pdfFilename(META), shareText(META)]) expect(s).not.toMatch(/^window[ -]sticker/i);
  });

  it("put the reproduction disclosure in the share text", () => {
    expect(shareText(META)).toBe(`Reconstructed factory build report for 2026 INFINITI QX60 LUXE, VIN ${VIN}. ${META.disclosure}`);
    expect(shareText({ vin: VIN })).toContain(REPRODUCTION_NOTE);
    expect(shareText({ ...META, sampleData: true })).toMatch(/Sample data/);
  });
});

describe("isReadablePdf", () => {
  it("accepts only a file that starts like a PDF", async () => {
    expect(await isReadablePdf(pdf())).toBe(true);
    expect(await isReadablePdf(junk())).toBe(false);
    expect(await isReadablePdf(new Blob([]))).toBe(false);
    expect(await isReadablePdf(null)).toBe(false);
  });
});

describe("downloadPdf", () => {
  it("saves under the document-label name, and refuses without authorization or a readable file", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe(`reconstructed-factory-build-report-${VIN}.pdf`);
    });
    expect(await downloadPdf(pdf(), { authorized: true, meta: META })).toEqual({ ok: true });
    expect(click).toHaveBeenCalledTimes(1);
    expect(await downloadPdf(pdf(), { authorized: false, meta: META })).toEqual({ ok: false, reason: "unauthorized" });
    expect(await downloadPdf(junk(), { authorized: true, meta: META })).toEqual({ ok: false, reason: "unreadable" });
    expect(click).toHaveBeenCalledTimes(1);
  });
});

const fakeEnv = (over: Partial<OutputEnv> = {}): OutputEnv => ({
  doc: document, win: window, nav: navigator, appleTouch: false, frameTimeoutMs: 1000, ...over,
});

describe("printPdf", () => {
  it("does nothing at all without authorization", async () => {
    const open = vi.fn();
    expect(await printPdf(pdf(), { authorized: false, meta: META }, fakeEnv({ win: { open } as unknown as Window }))).toEqual({ ok: false, reason: "unauthorized" });
    expect(urls).toHaveLength(0);
    expect(document.querySelector("iframe")).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });

  it("refuses an unreadable file before any frame or tab exists (COR-11)", async () => {
    expect(await printPdf(junk(), { authorized: true, meta: META }, fakeEnv())).toEqual({ ok: false, reason: "unreadable" });
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("prints the PDF from a same-origin blob frame titled with the document label", async () => {
    const done = printPdf(pdf(), { authorized: true, meta: META }, fakeEnv());
    await vi.waitFor(() => expect(document.querySelector("iframe")).not.toBeNull());
    const frame = document.querySelector("iframe")!;
    expect(frame.getAttribute("src")).toMatch(/^blob:http:\/\/localhost\//);
    expect(frame.title).toBe(`Reconstructed factory build report ${VIN}`);
    const print = vi.fn();
    Object.defineProperty(frame, "contentWindow", { configurable: true, value: { focus: vi.fn(), print, addEventListener: vi.fn() } });
    frame.dispatchEvent(new Event("load"));
    expect(await done).toEqual({ ok: true, via: "frame" });
    expect(print).toHaveBeenCalledTimes(1);
  });

  it("opens the PDF in a tab when the frame cannot be scripted, and says when that is blocked too", async () => {
    const tab = { opener: {} };
    const open = vi.fn(() => tab);
    const win = { open } as unknown as Window;
    const first = printPdf(pdf(), { authorized: true, meta: META }, fakeEnv({ win }));
    await vi.waitFor(() => expect(document.querySelector("iframe")).not.toBeNull());
    const frame = document.querySelector("iframe")!;
    Object.defineProperty(frame, "contentWindow", { configurable: true, value: { focus: () => {}, print: () => { throw new DOMException("Blocked", "SecurityError"); } } });
    frame.dispatchEvent(new Event("load"));
    expect(await first).toEqual({ ok: true, via: "tab" });
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/^blob:/), "_blank");
    expect(tab.opener).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();

    const blocked = await printPdf(pdf(), { authorized: true, meta: META }, fakeEnv({ win: { open: () => null } as unknown as Window, appleTouch: true }));
    expect(blocked).toEqual({ ok: false, reason: "blocked" });
  });

  it("goes straight to a tab on iPhone and iPad, where a PDF frame prints the page around it", async () => {
    const open = vi.fn(() => ({ opener: null }));
    expect(await printPdf(pdf(), { authorized: true, meta: META }, fakeEnv({ appleTouch: true, win: { open } as unknown as Window }))).toEqual({ ok: true, via: "tab" });
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("saves one named file, with no frame and no tab, where the browser has no PDF viewer of its own (UI2-04)", async () => {
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    const open = vi.fn();
    for (const appleTouch of [false, true]) {
      const out = await printPdf(pdf(), { authorized: true, meta: { ...META, sampleData: true } }, fakeEnv({ pdfViewer: false, appleTouch, win: { open } as unknown as Window }));
      expect(out).toEqual({ ok: true, via: "download" });
    }
    expect(names).toEqual([`SAMPLE-reconstructed-factory-build-report-${VIN}.pdf`, `SAMPLE-reconstructed-factory-build-report-${VIN}.pdf`]);
    expect(document.querySelector("iframe")).toBeNull();
    expect(open).not.toHaveBeenCalled();
    // Still refused before anything is saved.
    expect(await printPdf(junk(), { authorized: true, meta: META }, fakeEnv({ pdfViewer: false }))).toEqual({ ok: false, reason: "unreadable" });
    expect(await printPdf(pdf(), { authorized: false, meta: META }, fakeEnv({ pdfViewer: false }))).toEqual({ ok: false, reason: "unauthorized" });
    expect(names).toHaveLength(2);
  });

  it("keeps the print frame where the browser has a viewer, or does not say", async () => {
    for (const pdfViewer of [true, undefined]) {
      const done = printPdf(pdf(), { authorized: true, meta: META }, fakeEnv({ pdfViewer }));
      await vi.waitFor(() => expect(document.querySelector("iframe")).not.toBeNull());
      const frame = document.querySelector("iframe")!;
      Object.defineProperty(frame, "contentWindow", { configurable: true, value: { focus: vi.fn(), print: vi.fn(), addEventListener: vi.fn() } });
      frame.dispatchEvent(new Event("load"));
      expect(await done).toEqual({ ok: true, via: "frame" });
      frame.remove();
    }
  });

  it("falls back to a tab when the frame never loads", async () => {
    vi.useFakeTimers();
    try {
      const open = vi.fn(() => ({ opener: null }));
      const done = printPdf(pdf(), { authorized: true, meta: META }, fakeEnv({ win: { open } as unknown as Window, frameTimeoutMs: 50 }));
      await vi.advanceTimersByTimeAsync(60);
      expect(await done).toEqual({ ok: true, via: "tab" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("sharePdf", () => {
  const nav = (over: Partial<Navigator>) => ({ ...over }) as Navigator;

  it("hands the file to the share sheet with the document's name and the disclosure", async () => {
    const share = vi.fn(async () => {});
    const out = await sharePdf(pdf(), { authorized: true, meta: META }, { doc: document, nav: nav({ share, canShare: () => true }) });
    expect(out).toEqual({ ok: true, via: "share" });
    const data = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(data.title).toBe(`Reconstructed factory build report ${VIN}`);
    expect(data.text).toContain(META.disclosure);
    expect(data.files?.[0].name).toBe(`reconstructed-factory-build-report-${VIN}.pdf`);
    expect(data.files?.[0].type).toBe("application/pdf");
  });

  it("downloads instead where files cannot be shared", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    expect(await sharePdf(pdf(), { authorized: true, meta: META }, { doc: document, nav: nav({}) })).toEqual({ ok: true, via: "download" });
    expect(await sharePdf(pdf(), { authorized: true, meta: META }, { doc: document, nav: nav({ share: vi.fn(), canShare: () => false }) })).toEqual({ ok: true, via: "download" });
    expect(click).toHaveBeenCalledTimes(2);
  });

  it("reports a dismissed sheet and a browser that wants a fresh tap, and downloads on any other refusal", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const failing = (name: string) => nav({ canShare: () => true, share: vi.fn(async () => { throw new DOMException("x", name); }) });
    expect(await sharePdf(pdf(), { authorized: true, meta: META }, { doc: document, nav: failing("AbortError") })).toEqual({ ok: false, reason: "dismissed" });
    expect(await sharePdf(pdf(), { authorized: true, meta: META }, { doc: document, nav: failing("NotAllowedError") })).toEqual({ ok: false, reason: "needs_gesture" });
    expect(await sharePdf(pdf(), { authorized: true, meta: META }, { doc: document, nav: failing("DataError") })).toEqual({ ok: true, via: "download" });
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("shares nothing without authorization or a readable file", async () => {
    const share = vi.fn();
    const n = nav({ share, canShare: () => true });
    expect(await sharePdf(pdf(), { authorized: false, meta: META }, { doc: document, nav: n })).toEqual({ ok: false, reason: "unauthorized" });
    expect(await sharePdf(junk(), { authorized: true, meta: META }, { doc: document, nav: n })).toEqual({ ok: false, reason: "unreadable" });
    expect(share).not.toHaveBeenCalled();
  });

  it("probes file sharing without a real PDF", () => {
    expect(canSharePdfFiles(nav({}))).toBe(false);
    expect(canSharePdfFiles(nav({ canShare: () => true }))).toBe(true);
    expect(canSharePdfFiles(nav({ canShare: () => { throw new Error("no"); } }))).toBe(false);
  });
});
