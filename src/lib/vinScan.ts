import { vinNormalize, VinValidationError } from "@/lib/factorySticker/validate";

// What produced the characters. A Code-39 barcode is exact, so an I, O or Q
// inside it is a bad read and must be reported rather than "fixed". A person
// reading the dashboard plate genuinely transcribes 1/0/0 as I/O/Q, so that
// substitution is applied only to hand-entered and OCR text.
export type VinScanSource = "barcode" | "typed";

export interface VinScanReading {
  ok: true;
  vin: string;
  raw: string;
  /** Characters outside the VIN were dropped — a Code-39 wrapper or check digit. */
  trimmed: boolean;
  /** I/O/Q were read back as 1/0/0. */
  corrected: boolean;
}

export type VinScanReason = "empty" | "too_short" | "too_long" | "characters";

export interface VinScanRejection {
  ok: false;
  raw: string;
  reason: VinScanReason;
  message: string;
}

export type VinScanOutcome = VinScanReading | VinScanRejection;

const MAX_PAYLOAD = 40;

const TRANSLIT: Record<string, number> = {
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
  S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
};
const WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

export type VinCheckDigit = "passed" | "failed" | "not_applicable";

/** The position-9 character a 17-character VIN must carry, or null when it holds a character no VIN may use. */
export const expectedCheckDigit = (vin: string): string | null => {
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return null;
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const c = vin[i];
    sum += (c >= "0" && c <= "9" ? Number(c) : TRANSLIT[c]) * WEIGHTS[i];
  }
  return sum % 11 === 10 ? "X" : String(sum % 11);
};

/**
 * The same rule instant-vin applies before it will look a VIN up: the check
 * digit is mandatory for North American manufacturer codes (first character
 * 1 to 5) and position 9 is free everywhere else.
 */
export const vinCheckDigit = (vin: string): VinCheckDigit => {
  const v = String(vin ?? "").trim().toUpperCase();
  const expect = expectedCheckDigit(v);
  if (expect === null) return "failed";
  if (!/^[1-5]/.test(v)) return "not_applicable";
  return v[8] === expect ? "passed" : "failed";
};

export const CHECK_DIGIT_MESSAGE =
  "The check digit (the 9th character) does not match the rest of this VIN, so one character was misread or mistyped. Compare it with the door-jamb label or the dashboard plate.";

const strip = (raw: string): string => String(raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

const ocrFix = (candidate: string): string => candidate.replace(/I/g, "1").replace(/[OQ]/g, "0");

const accepts = (candidate: string): string | null => {
  try {
    return vinNormalize(candidate);
  } catch (err) {
    if (err instanceof VinValidationError) return null;
    throw err;
  }
};

const reject = (raw: string, reason: VinScanReason, message: string): VinScanRejection => ({
  ok: false,
  raw,
  reason,
  message,
});

/**
 * Turn what a scanner, a camera or a thumb produced into a VIN we can resolve.
 *
 * Door-jamb Code-39 labels do not all encode the bare VIN: some prefix the
 * Roman-numeral style "I" delimiter, some append a check character, and readers
 * differ on whether they hand back the `*` start/stop pair. So every 17-character
 * window of the payload is offered to the ONE VIN validator this app has
 * (vinNormalize), exact reads first, before any character is second-guessed.
 */
export const normalizeScannedVin = (
  raw: string,
  source: VinScanSource = "typed",
): VinScanOutcome => {
  const cleaned = strip(raw);

  if (!cleaned) {
    return reject(
      raw,
      "empty",
      "Nothing was read. Aim at the barcode on the driver's door jamb, or type the 17-character VIN from the dashboard plate.",
    );
  }

  if (cleaned.length < 17) {
    return reject(
      raw,
      "too_short",
      `That read ${cleaned.length} of the 17 characters a VIN needs. Hold the camera steady over the whole barcode, or type the VIN from the dashboard plate.`,
    );
  }

  if (cleaned.length > MAX_PAYLOAD) {
    return reject(
      raw,
      "too_long",
      `That read ${cleaned.length} characters, so more than the VIN was in frame. Aim at the VIN barcode on its own, or type the 17-character VIN.`,
    );
  }

  const offsets = Array.from({ length: cleaned.length - 16 }, (_, i) => i);

  for (const offset of offsets) {
    const hit = accepts(cleaned.slice(offset, offset + 17));
    if (hit) return { ok: true, vin: hit, raw, trimmed: cleaned.length !== 17, corrected: false };
  }

  if (source === "typed") {
    for (const offset of offsets) {
      const hit = accepts(ocrFix(cleaned.slice(offset, offset + 17)));
      if (hit) return { ok: true, vin: hit, raw, trimmed: cleaned.length !== 17, corrected: true };
    }
  }

  return reject(
    raw,
    "characters",
    "That read contains an I, O or Q. A VIN never uses those letters — on the plate they are the digits 1, 0 and 0. Scan again, or type the VIN.",
  );
};
