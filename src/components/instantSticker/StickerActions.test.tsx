import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { browserOutput, useStickerActions, type PdfLoad, type StickerActionsProps } from "./StickerActions";
import type { PrintOutcome } from "@/lib/instantSticker/output";

const VIN = "5N1DL1FS7TC000017";
const META = { documentLabel: "Reconstructed factory build report", vin: VIN, title: "2026 INFINITI QX60", disclosure: "Not the Monroney label." };
const pdf = () => new Blob([new TextEncoder().encode("%PDF-1.7\n%%EOF")], { type: "application/pdf" });

function Harness(props: StickerActionsProps) {
  const { actions, notes } = useStickerActions(props);
  return <div>{actions}{notes}</div>;
}

let names: string[] = [];
beforeEach(() => {
  names = [];
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:http://localhost/x", revokeObjectURL: () => {} }));
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
});
afterEach(() => { vi.restoreAllMocks(); });

const mount = (loadPdf: StickerActionsProps["loadPdf"], over: Partial<StickerActionsProps> = {}) =>
  render(<Harness authorized meta={META} loadPdf={loadPdf} {...over} />);

describe("useStickerActions", () => {
  it("downloads under the document-label name (AF-8)", async () => {
    const loadPdf = vi.fn(async (): Promise<PdfLoad> => ({ ok: true, blob: pdf() }));
    mount(loadPdf);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Download PDF" })); });
    await waitFor(() => expect(names).toEqual([`reconstructed-factory-build-report-${VIN}.pdf`]));
    expect(loadPdf).toHaveBeenCalledTimes(1);
  });

  it("says which action waits for the PDF and leaves the others usable; a second tap meanwhile starts nothing", async () => {
    let release: (v: PdfLoad) => void = () => {};
    const loadPdf = vi.fn(() => new Promise<PdfLoad>((r) => { release = r; }));
    mount(loadPdf);
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(await screen.findByText("Preparing PDF")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preparing PDF" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Print" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Share" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Print" }));
    expect(loadPdf).toHaveBeenCalledTimes(1);
    await act(async () => { release({ ok: true, blob: pdf() }); });
    await waitFor(() => expect(names).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Download PDF" })).not.toHaveAttribute("aria-busy", "true");
  });

  it("lets the other actions run while a print the browser is slow to open is still on its way", async () => {
    const print = vi.fn(() => new Promise<PrintOutcome>(() => {}));
    const share = vi.fn().mockResolvedValue({ ok: true, via: "share" });
    mount(async () => ({ ok: true, blob: pdf() }), { output: { print, share, canShareFiles: () => true } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Print" })); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Print" })).not.toHaveAttribute("aria-busy", "true");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Share" })); });
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
  });

  it("holds its place disabled until the drawing is on screen, and warms the PDF without disabling anything", () => {
    const onWarm = vi.fn();
    const { rerender } = render(<Harness authorized meta={META} loadPdf={vi.fn()} ready={false} onWarm={onWarm} />);
    for (const name of ["Download PDF", "Print", "Share"]) expect(screen.getByRole("button", { name })).toBeDisabled();
    rerender(<Harness authorized meta={META} loadPdf={vi.fn()} ready onWarm={onWarm} />);
    const button = screen.getByRole("button", { name: "Download PDF" });
    fireEvent.pointerEnter(button);
    expect(onWarm).toHaveBeenCalled();
    expect(button).toBeEnabled();
  });

  it("recovers from a loader that throws: a note, and every button usable again (COR-11)", async () => {
    const loadPdf = vi.fn<StickerActionsProps["loadPdf"]>()
      .mockRejectedValueOnce(new DOMException("bad base64", "InvalidCharacterError"))
      .mockResolvedValueOnce({ ok: true, blob: pdf() });
    mount(loadPdf);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Download PDF" })); });
    expect(await screen.findByRole("alert")).toHaveTextContent("The PDF could not be prepared.");
    const button = screen.getByRole("button", { name: "Download PDF" });
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute("aria-busy", "true");
    await act(async () => { fireEvent.click(button); });
    await waitFor(() => expect(names).toHaveLength(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("refuses an unreadable PDF with a note, saves nothing, and lets the next tap try again (COR-11)", async () => {
    const loadPdf = vi.fn<StickerActionsProps["loadPdf"]>()
      .mockResolvedValueOnce({ ok: true, blob: new Blob(["<html>"], { type: "application/pdf" }) })
      .mockResolvedValueOnce({ ok: true, blob: pdf() });
    mount(loadPdf);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Download PDF" })); });
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not be read/);
    expect(names).toEqual([]);
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Download PDF" })); });
    await waitFor(() => expect(names).toHaveLength(1));
    expect(loadPdf).toHaveBeenCalledTimes(2);
  });

  it("shows the server's reason when there is no PDF, and prints the drawing instead", async () => {
    const frames: HTMLIFrameElement[] = [];
    const append = document.body.appendChild.bind(document.body);
    vi.spyOn(document.body, "appendChild").mockImplementation(<T extends Node>(n: T): T => { if (n instanceof HTMLIFrameElement) frames.push(n); return append(n); });
    mount(async () => ({ ok: false, note: "A PDF needs the decode session, and this sticker has none." }), {
      fallbackSvg: { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="792" height="612"/>', width: 792, height: 612 },
    });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Print" })); });
    expect(await screen.findByRole("alert")).toHaveTextContent("A PDF needs the decode session, and this sticker has none. The drawing on screen was printed instead.");
    expect(frames.map((f) => f.title)).toEqual([`Reconstructed factory build report ${VIN}`]);
    expect(frames[0].contentDocument?.title).toBe(`Reconstructed factory build report ${VIN}`);
    expect(screen.getByRole("button", { name: "Print" })).toBeEnabled();
  });

  it("offers a confirmed new lookup when the PDF needs one, and leaves the asking to the caller", async () => {
    const onRelookup = vi.fn();
    mount(async () => ({ ok: false, note: "This sticker's decode session has ended.", offer: "relookup" }), { onRelookup });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Download PDF" })); });
    fireEvent.click(await screen.findByRole("button", { name: "Look it up again" }));
    expect(onRelookup).toHaveBeenCalledTimes(1);
    expect(names).toEqual([]);
  });

  it("hands the PDF to print and share through the output it is given, and asks for a fresh tap where the browser wants one", async () => {
    const print = vi.fn().mockResolvedValueOnce({ ok: false, reason: "blocked" });
    const share = vi.fn().mockResolvedValueOnce({ ok: false, reason: "needs_gesture" });
    mount(async () => ({ ok: true, blob: pdf() }), { output: { print, share, canShareFiles: () => true } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Print" })); });
    await waitFor(() => expect(print).toHaveBeenCalledWith(expect.any(Blob), { authorized: true, meta: META }));
    expect(await screen.findByRole("button", { name: "Print now" })).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Share" })); });
    await waitFor(() => expect(share).toHaveBeenCalledWith(expect.any(Blob), { authorized: true, meta: META }));
    expect(await screen.findByRole("button", { name: "Share now" })).toBeInTheDocument();
    expect(screen.getByText(/Tap Share now to open the share sheet/)).toBeInTheDocument();
  });

  it("says at once that the PDF was downloaded when the browser cannot show one to print, and not as an error (UI2-04)", async () => {
    const print = vi.fn().mockResolvedValue({ ok: true, via: "download" });
    mount(async () => ({ ok: true, blob: pdf() }), { output: { print, canShareFiles: () => true } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Print" })); });
    const note = await screen.findByText("This browser has no PDF viewer of its own, so the PDF was downloaded instead of opened for printing. Open the downloaded file to print it.");
    expect(note).toHaveAttribute("role", "status");
    expect(note.className).not.toContain("text-adm-danger");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(print).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Print" })).toBeEnabled();
    // A print that opened the dialog says nothing.
    print.mockResolvedValue({ ok: true, via: "frame" });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Print" })); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/was downloaded instead/)).toBeNull();
  });

  it("offers nothing without authorization and never asks for the PDF", () => {
    const loadPdf = vi.fn();
    mount(loadPdf, { authorized: false });
    expect(screen.queryByRole("button")).toBeNull();
    expect(loadPdf).not.toHaveBeenCalled();
  });

  it("goes out through src/lib/instantSticker/output.ts by default", () => {
    expect(Object.keys(browserOutput).sort()).toEqual(["canShareFiles", "download", "print", "printDrawing", "share"]);
  });

  it("gives every action a 44px target on touch screens of any width (UI-01), and no icon under 20px", () => {
    const { container } = mount(async () => ({ ok: true, blob: pdf() }));
    for (const name of ["Download PDF", "Print", "Share"]) {
      const cls = screen.getByRole("button", { name }).className;
      expect(cls).toContain("[@media(pointer:coarse)]:min-h-[44px]");
      expect(cls).toContain("[@media(pointer:coarse)]:min-w-[44px]");
    }
    for (const icon of container.querySelectorAll("svg")) expect(icon.getAttribute("class")).toMatch(/\bw-5 h-5\b/);
  });
});
