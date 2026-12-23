import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useStickerActions, type PdfLoad, type StickerActionsProps } from "./StickerActions";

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
  it("downloads under the document-label name and asks for the PDF once (AF-8)", async () => {
    const loadPdf = vi.fn(async (): Promise<PdfLoad> => ({ ok: true, blob: pdf() }));
    mount(loadPdf);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Download PDF" })); });
    await waitFor(() => expect(names).toHaveLength(1));
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Download PDF" })); });
    await waitFor(() => expect(names).toEqual([`reconstructed-factory-build-report-${VIN}.pdf`, `reconstructed-factory-build-report-${VIN}.pdf`]));
    expect(loadPdf).toHaveBeenCalledTimes(1);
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

  it("refuses an unreadable PDF with an outcome, keeps nothing, and lets the next tap try again (COR-11)", async () => {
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

  it("shows the server's reason when the PDF is refused, and prints the drawing instead", async () => {
    const frames: HTMLIFrameElement[] = [];
    const append = document.body.appendChild.bind(document.body);
    vi.spyOn(document.body, "appendChild").mockImplementation(<T extends Node>(n: T): T => { if (n instanceof HTMLIFrameElement) frames.push(n); return append(n); });
    mount(async () => ({ ok: false, note: "The PDF needs a fresh lookup, and the lookup allowance is used up." }), {
      fallbackSvg: { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="792" height="612"/>', width: 792, height: 612 },
    });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Print" })); });
    expect(await screen.findByRole("alert")).toHaveTextContent("The PDF needs a fresh lookup, and the lookup allowance is used up. The drawing on screen was printed instead.");
    expect(frames.map((f) => f.title)).toEqual([`Reconstructed factory build report ${VIN}`]);
    expect(frames[0].contentDocument?.title).toBe(`Reconstructed factory build report ${VIN}`);
    expect(screen.getByRole("button", { name: "Print" })).toBeEnabled();
  });

  it("offers nothing without authorization and never asks for the PDF", () => {
    const loadPdf = vi.fn();
    mount(loadPdf, { authorized: false });
    expect(screen.queryByRole("button")).toBeNull();
    expect(loadPdf).not.toHaveBeenCalled();
  });

  it("gives every action a 44px target on touch screens of any width (UI-01)", () => {
    mount(async () => ({ ok: true, blob: pdf() }));
    for (const name of ["Download PDF", "Print", "Share"]) {
      const cls = screen.getByRole("button", { name }).className;
      expect(cls).toContain("[@media(pointer:coarse)]:min-h-[44px]");
      expect(cls).toContain("[@media(pointer:coarse)]:min-w-[44px]");
    }
  });
});
