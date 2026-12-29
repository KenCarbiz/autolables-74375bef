import { CHECK_DIGIT_MESSAGE, normalizeScannedVin, vinCheckDigit, type VinScanSource } from "@/lib/vinScan";
import { base64ToBytes } from "@/lib/instantVin";

// What a scan or a typed entry means before anything is asked for, and the
// server's PDF read back into bytes. The scan itself runs in flow.ts.

/** Where the characters came from. OCR text reaches here only after a person confirmed it. */
export type EntrySource = VinScanSource | "ocr";

// A stock number is 3 to 10 characters, starts with a letter or digit, and is never 17
// VIN characters; anything else that fails VIN validation is a bad VIN.
const STOCK_PATTERN = /^[A-Z0-9][A-Z0-9-]{2,9}$/;

export type ParsedEntry =
  | { kind: "vin"; vin: string }
  | { kind: "stock"; stock: string }
  | { kind: "invalid"; message: string };

export function parseEntry(raw: string, source: EntrySource): ParsedEntry {
  const read = normalizeScannedVin(raw, source === "barcode" ? "barcode" : "typed");
  if (read.ok) {
    // The server refuses a failed check digit too; refusing it here spends no inventory read either.
    return vinCheckDigit(read.vin) === "failed" ? { kind: "invalid", message: CHECK_DIGIT_MESSAGE } : { kind: "vin", vin: read.vin };
  }
  const text = String(raw ?? "").trim().toUpperCase();
  if (source === "typed" && read.reason === "too_short" && STOCK_PATTERN.test(text)) {
    return { kind: "stock", stock: text };
  }
  return { kind: "invalid", message: read.message };
}

/** instant-vin answered, but not in a form this screen can use. */
export interface ServiceError { kind: "service_error"; why: "malformed" }

export type PdfBytes = { ok: true; bytes: Uint8Array } | { ok: false; outcome: ServiceError };

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

/**
 * The server's pdf_base64 as bytes. Base64 that does not decode, or bytes that
 * are not a PDF, are a service_error outcome (COR-11), never a throw, so a
 * damaged answer cannot leave a screen stuck preparing its PDF.
 */
export function pdfFromBase64(b64: unknown): PdfBytes {
  const malformed: PdfBytes = { ok: false, outcome: { kind: "service_error", why: "malformed" } };
  if (typeof b64 !== "string" || !b64.trim()) return malformed;
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(b64.trim());
  } catch {
    return malformed;
  }
  return bytes.length > PDF_MAGIC.length && PDF_MAGIC.every((b, i) => bytes[i] === b) ? { ok: true, bytes } : malformed;
}
