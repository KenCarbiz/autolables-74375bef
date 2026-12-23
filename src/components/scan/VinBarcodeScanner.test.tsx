import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import VinBarcodeScanner, { activeFormats, VIN_BARCODE_FORMATS } from "./VinBarcodeScanner";
import type { BarcodeReader } from "./barcodeEngine";
import { fakeVinOcrEngine, lazyVinOcr } from "@/lib/instantSticker/vinOcr";

const VIN = "1HGCM82633A004352";
const JAPAN = "JN1BJ1CW0LW000029";
const setDetector = (value: unknown) => Object.defineProperty(window, "BarcodeDetector", { configurable: true, writable: true, value });

afterEach(() => {
  delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
  vi.restoreAllMocks();
});

describe("barcode formats", () => {
  it("covers Code 39, Code 128, Data Matrix and QR for VINs", () => {
    expect(VIN_BARCODE_FORMATS).toEqual(["code_39", "code_128", "data_matrix", "qr_code"]);
  });

  it("asks only for the formats the browser says it reads", async () => {
    class Detector { static getSupportedFormats = async () => ["code_128", "qr_code", "ean_13"]; }
    setDetector(Detector);
    expect(await activeFormats(VIN_BARCODE_FORMATS)).toEqual(["code_128", "qr_code"]);
  });

  it("asks for everything requested when the browser cannot list its formats, and for nothing without a detector", async () => {
    setDetector(class {});
    expect(await activeFormats(VIN_BARCODE_FORMATS)).toEqual(VIN_BARCODE_FORMATS);
    delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
    expect(await activeFormats(VIN_BARCODE_FORMATS)).toEqual([]);
  });
});

const noCamera = () => {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: vi.fn().mockRejectedValue(Object.assign(new Error("denied"), { name: "NotAllowedError" })) },
  });
};

const reader = (codes: string[] = [], kind: BarcodeReader["kind"] = "fallback"): BarcodeReader => ({
  kind, formats: VIN_BARCODE_FORMATS, detect: async () => codes.map((rawValue) => ({ rawValue, format: "code_39" })),
});

const photo = () => new File([new Uint8Array([1, 2, 3])], "plate.jpg", { type: "image/jpeg" });

describe("VinBarcodeScanner", () => {
  it("offers no text reading unless the caller turns it on, and loads no barcode reader without a camera", async () => {
    noCamera();
    const openReader = vi.fn(async () => reader());
    render(<VinBarcodeScanner onDetected={vi.fn()} onClose={vi.fn()} openReader={openReader} />);
    await waitFor(() => expect(screen.getByText("Can't open the camera")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /Read printed VIN|Read a photo/ })).toBeNull();
    expect(screen.getByPlaceholderText("17-character VIN")).toBeInTheDocument();
    expect(openReader).not.toHaveBeenCalled();
  });

  it("offers a photo read when the camera is refused and text reading is on", async () => {
    noCamera();
    const ocr = lazyVinOcr(async () => fakeVinOcrEngine(VIN));
    render(<VinBarcodeScanner onDetected={vi.fn()} onClose={vi.fn()} ocr={ocr} openReader={async () => reader()} />);
    await waitFor(() => expect(screen.getByText("Can't open the camera")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /Read a photo/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Read printed VIN/ })).toBeNull();
  });

  it("hides the typing footer while the read is being checked, so its actions are never covered (UI-04)", async () => {
    noCamera();
    const ocr = lazyVinOcr(async () => fakeVinOcrEngine(`VIN ${VIN}`));
    render(<VinBarcodeScanner onDetected={vi.fn()} onClose={vi.fn()} ocr={ocr} openReader={async () => null} />);
    await waitFor(() => expect(screen.getByRole("button", { name: /Read a photo/ })).toBeInTheDocument());
    await act(async () => { fireEvent.change(screen.getByLabelText("Photo of the VIN"), { target: { files: [photo()] } }); });
    expect(await screen.findByRole("button", { name: "Use this VIN" })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("17-character VIN")).toBeNull();
    expect(screen.getByRole("button", { name: "Read again" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Type it" }));
    expect(screen.getByPlaceholderText("17-character VIN")).toBeInTheDocument();
  });

  it("reads a photo of the door-jamb barcode as a barcode before any text read", async () => {
    noCamera();
    const load = vi.fn(async () => fakeVinOcrEngine(VIN));
    const onDetected = vi.fn();
    render(<VinBarcodeScanner onDetected={onDetected} onClose={vi.fn()} ocr={lazyVinOcr(load)} openReader={async () => reader([`I${VIN}`])} />);
    await waitFor(() => expect(screen.getByRole("button", { name: /Read a photo/ })).toBeInTheDocument());
    await act(async () => { fireEvent.change(screen.getByLabelText("Photo of the VIN"), { target: { files: [photo()] } }); });
    await waitFor(() => expect(onDetected).toHaveBeenCalledWith(VIN, "barcode"));
    expect(load).not.toHaveBeenCalled();
  });

  it("puts a barcode two VINs fit to the person instead of guessing", async () => {
    noCamera();
    const onDetected = vi.fn();
    render(<VinBarcodeScanner onDetected={onDetected} onClose={vi.fn()} ocr={lazyVinOcr(async () => fakeVinOcrEngine(""))} openReader={async () => reader([`${JAPAN}7`])} />);
    await waitFor(() => expect(screen.getByRole("button", { name: /Read a photo/ })).toBeInTheDocument());
    await act(async () => { fireEvent.change(screen.getByLabelText("Photo of the VIN"), { target: { files: [photo()] } }); });
    expect(await screen.findByText(/More than one VIN fits/)).toBeInTheDocument();
    expect(onDetected).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Use ${JAPAN}`) }));
    expect(onDetected).toHaveBeenCalledWith(JAPAN, "barcode");
  });

  it("offers I, O and Q back as 1 and 0 for a typed VIN, and uses it only when pressed", () => {
    noCamera();
    const onDetected = vi.fn();
    render(<VinBarcodeScanner onDetected={onDetected} onClose={vi.fn()} openReader={async () => null} />);
    fireEvent.change(screen.getByPlaceholderText("17-character VIN"), { target: { value: "IHGCM82633AOO4352" } });
    expect(onDetected).not.toHaveBeenCalled();
    expect(screen.getByText("Is this the VIN?")).toBeInTheDocument();
    expect(screen.getByText(/I entered, 1 proposed at position 1/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Use ${VIN}`) }));
    expect(onDetected).toHaveBeenCalledWith(VIN, "typed");
  });

  it("says the check digit fails rather than sending a typed VIN that cannot be right", () => {
    noCamera();
    const onDetected = vi.fn();
    render(<VinBarcodeScanner onDetected={onDetected} onClose={vi.fn()} openReader={async () => null} />);
    fireEvent.change(screen.getByPlaceholderText("17-character VIN"), { target: { value: "1HGCM82643A004352" } });
    expect(onDetected).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/check digit/);
    fireEvent.change(screen.getByPlaceholderText("17-character VIN"), { target: { value: VIN } });
    expect(onDetected).toHaveBeenCalledWith(VIN, "typed");
  });

  it("holds a typed VIN no check digit can verify until it is pressed", () => {
    noCamera();
    const onDetected = vi.fn();
    render(<VinBarcodeScanner onDetected={onDetected} onClose={vi.fn()} openReader={async () => null} />);
    fireEvent.change(screen.getByPlaceholderText("17-character VIN"), { target: { value: JAPAN } });
    expect(onDetected).not.toHaveBeenCalled();
    expect(screen.getByText("This VIN cannot be verified. Is it the one on the vehicle?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Use ${JAPAN}. Not verified`) }));
    expect(onDetected).toHaveBeenCalledWith(JAPAN, "typed");
  });

  it("opens the reader for Code 39, Code 128, Data Matrix and QR unless told otherwise", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [], getVideoTracks: () => [{ getCapabilities: () => ({}) }] }) },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const openReader = vi.fn(async () => reader());
    render(<VinBarcodeScanner onDetected={vi.fn()} onClose={vi.fn()} openReader={openReader} />);
    await waitFor(() => expect(openReader).toHaveBeenCalledWith(VIN_BARCODE_FORMATS));
  });

  it("sizes the top-bar targets at 44px with 24px glyphs (UI-05)", async () => {
    noCamera();
    render(<VinBarcodeScanner onDetected={vi.fn()} onClose={vi.fn()} openReader={async () => null} />);
    const close = screen.getByRole("button", { name: "Close scanner" });
    expect(close.className).toMatch(/\bh-11\b/);
    expect(close.className).toMatch(/\bw-11\b/);
    expect(close.querySelector("svg")?.getAttribute("class")).toMatch(/\bh-6\b.*\bw-6\b/);
    expect(screen.getByText("Or type the VIN").className).toContain("text-[12px]");
  });
});
