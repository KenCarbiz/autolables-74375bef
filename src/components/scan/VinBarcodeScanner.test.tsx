import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import VinBarcodeScanner, { activeFormats, VIN_BARCODE_FORMATS } from "./VinBarcodeScanner";
import { fakeVinOcrEngine, lazyVinOcr } from "@/lib/instantSticker/vinOcr";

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

describe("VinBarcodeScanner", () => {
  const noCamera = () => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockRejectedValue(Object.assign(new Error("denied"), { name: "NotAllowedError" })) },
    });
  };

  it("offers no text reading unless the caller turns it on, so /scan is unchanged", async () => {
    noCamera();
    render(<VinBarcodeScanner onDetected={vi.fn()} onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("Can't open the camera")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /Read printed VIN|Read a photo/ })).toBeNull();
    expect(screen.getByPlaceholderText("17-character VIN")).toBeInTheDocument();
  });

  it("offers a photo read when the camera is refused and text reading is on", async () => {
    noCamera();
    const ocr = lazyVinOcr(async () => fakeVinOcrEngine("1HGCM82633A004352"));
    render(<VinBarcodeScanner onDetected={vi.fn()} onClose={vi.fn()} ocr={ocr} />);
    await waitFor(() => expect(screen.getByText("Can't open the camera")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /Read a photo/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Read printed VIN/ })).toBeNull();
  });
});
