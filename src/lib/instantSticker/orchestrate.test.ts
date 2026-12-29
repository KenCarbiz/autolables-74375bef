import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseEntry, pdfFromBase64 } from "./orchestrate";
import { NO_BUILD_VIN, READY_VIN } from "./fixtures/backend";

const READY_PDF = readFileSync("src/lib/instantSticker/fixtures/phase2/sticker-ready.pdf.b64", "utf8").trim();

describe("parseEntry", () => {
  it("reads a VIN, a stock number and a bad entry apart", () => {
    expect(parseEntry(READY_VIN, "typed")).toEqual({ kind: "vin", vin: READY_VIN });
    expect(parseEntry("n90101", "typed")).toEqual({ kind: "stock", stock: "N90101" });
    expect(parseEntry("5N1DL1FS7TC00001", "typed").kind).toBe("invalid");
    expect(parseEntry("", "typed").kind).toBe("invalid");
  });

  it("refuses a North American VIN whose check digit fails, as instant-vin would", () => {
    const parsed = parseEntry("5N1DL1FS5TC000017", "typed");
    expect(parsed.kind).toBe("invalid");
    expect(parsed.kind === "invalid" && parsed.message).toMatch(/check digit/);
    expect(parseEntry(NO_BUILD_VIN, "typed")).toEqual({ kind: "vin", vin: NO_BUILD_VIN });
  });

  it("never treats a short barcode read as a stock number, and never folds I, O or Q on its own", () => {
    expect(parseEntry("N90101", "barcode").kind).toBe("invalid");
    // The OCR confirm step hands over the VIN the person picked, already read as 1 and 0.
    expect(parseEntry(READY_VIN, "ocr")).toEqual({ kind: "vin", vin: READY_VIN });
    expect(parseEntry("5N1DLIFS7TCOOOO17", "ocr").kind).toBe("invalid");
    expect(parseEntry("5N1DLIFS7TCOOOO17", "barcode").kind).toBe("invalid");
  });
});

describe("pdfFromBase64 (COR-11)", () => {
  it("reads the server's PDF into bytes that start like a PDF", () => {
    const got = pdfFromBase64(READY_PDF);
    expect(got.ok).toBe(true);
    expect(got.ok && new TextDecoder().decode(got.bytes.slice(0, 5))).toBe("%PDF-");
  });

  it.each([
    ["base64 that does not decode", "%%%not base64%%%"],
    ["bytes that are not a PDF", btoa("<html>not a pdf</html>")],
    ["an empty string", ""],
    ["something other than a string", 42],
    ["a PDF header and nothing else", btoa("%PDF-")],
  ])("returns a service_error outcome for %s instead of throwing", (_name, input) => {
    expect(() => pdfFromBase64(input)).not.toThrow();
    expect(pdfFromBase64(input)).toEqual({ ok: false, outcome: { kind: "service_error", why: "malformed" } });
  });
});
