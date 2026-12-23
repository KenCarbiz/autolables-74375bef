import { vinNormalize, VinValidationError } from "@/lib/factorySticker/validate";

// What produced the characters. A Code-39 barcode is exact, so an I, O or Q
// inside it is a bad read and must be reported rather than "fixed". A person
// reading the dashboard plate often transcribes 1/0/0 as I/O/Q, so for typed
// and OCR text that substitution is offered back as a proposal the person
// confirms. It is never applied on its own.
export type VinScanSource = "barcode" | "typed";

export interface VinScanReading {
  ok: true;
  vin: string;
  raw: string;
  /** Characters outside the VIN were dropped: a Code-39 wrapper, a check character or a stray keystroke. */
  trimmed: boolean;
  /** What was dropped before and after the 17 characters used. */
  dropped: { before: string; after: string };
  /** Always false. I, O and Q are only ever proposed back as 1, 0 and 0 (see VinScanProposal). Kept for older callers. */
  corrected: false;
  checkDigit: VinCheckDigit;
}

export type VinScanReason = "empty" | "too_short" | "too_long" | "characters" | "check_digit" | "ambiguous" | "needs_confirmation" | "unverified";

/** The rejections that carry VINs for the person to pick from. */
export type VinScanChoiceReason = "needs_confirmation" | "ambiguous" | "unverified";

export const isChoiceReason = (reason: VinScanReason): reason is VinScanChoiceReason =>
  reason === "needs_confirmation" || reason === "ambiguous" || reason === "unverified";

/** A VIN the input may have meant. Nothing is looked up until a person picks it. */
export interface VinScanProposal {
  vin: string;
  checkDigit: VinCheckDigit;
  /** Characters changed from what was read (I, O or Q read back as 1, 0 or 0). Empty when none. */
  corrections: Array<{ position: number; read: string; as: string }>;
  dropped: { before: string; after: string };
}

export interface VinScanRejection {
  ok: false;
  raw: string;
  reason: VinScanReason;
  message: string;
  /** For needs_confirmation, ambiguous and unverified: the VINs to offer, checked ones first. */
  proposals: VinScanProposal[];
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

const FOLD: Record<string, string> = { I: "1", O: "0", Q: "0" };

const accepts = (candidate: string): string | null => {
  try {
    return vinNormalize(candidate);
  } catch (err) {
    if (err instanceof VinValidationError) return null;
    throw err;
  }
};

const reject = (raw: string, reason: VinScanReason, message: string, proposals: VinScanProposal[] = []): VinScanRejection => ({
  ok: false,
  raw,
  reason,
  message,
  proposals,
});

const RANK: Record<VinCheckDigit, number> = { passed: 0, not_applicable: 1, failed: 2 };

/**
 * Turn what a scanner, a camera or a thumb produced into a VIN we can resolve.
 *
 * Door-jamb Code-39 labels do not all encode the bare VIN: some prefix the
 * "I" delimiter, some append a check character, and readers differ on
 * whether they hand back the `*` start/stop pair. So when more than 17
 * characters arrive, every 17-character window is offered to the ONE VIN
 * validator this app has (vinNormalize), and a window is used only when it is
 * the single one whose check digit passes. When none or several pass, the
 * person is asked: a different car's VIN is never sent on a guess.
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

  const exact: VinScanProposal[] = [];
  const folded: VinScanProposal[] = [];
  for (let offset = 0; offset + 17 <= cleaned.length; offset++) {
    const window = cleaned.slice(offset, offset + 17);
    const dropped = { before: cleaned.slice(0, offset), after: cleaned.slice(offset + 17) };
    const hit = accepts(window);
    if (hit) {
      exact.push({ vin: hit, checkDigit: vinCheckDigit(hit), corrections: [], dropped });
      continue;
    }
    if (source !== "typed") continue;
    const corrections: VinScanProposal["corrections"] = [];
    const fixed = window.split("").map((ch, i) => {
      const as = FOLD[ch];
      if (as) corrections.push({ position: i + 1, read: ch, as });
      return as ?? ch;
    }).join("");
    const fold = accepts(fixed);
    if (fold) folded.push({ vin: fold, checkDigit: vinCheckDigit(fold), corrections, dropped });
  }

  const seen = new Set<string>();
  const all = [...exact, ...folded]
    .filter((p) => (seen.has(p.vin) ? false : (seen.add(p.vin), true)))
    .sort((a, b) => RANK[a.checkDigit] - RANK[b.checkDigit] || a.corrections.length - b.corrections.length);
  const passing = all.filter((p) => p.checkDigit === "passed");

  const ok = (p: VinScanProposal): VinScanReading => ({
    ok: true, vin: p.vin, raw, trimmed: cleaned.length !== 17, dropped: p.dropped, corrected: false, checkDigit: p.checkDigit,
  });
  const askFold = (p: VinScanProposal) => reject(
    raw,
    "needs_confirmation",
    `A VIN never uses I, O or Q. Read as the digits 1 and 0 it would be ${p.vin}. Check that against the plate before it is used.`,
    [p],
  );
  const ask = (ps: VinScanProposal[]) => reject(
    raw,
    "ambiguous",
    `More than one VIN fits what was ${source === "barcode" ? "scanned" : "entered"}: ${ps.map((p) => p.vin).join(", ")}. Pick the one on the vehicle, or type its 17 characters.`,
    ps,
  );

  if (cleaned.length === 17) {
    // Exactly what was given; its check digit is reported for the caller to act on.
    if (exact.length) return ok(exact[0]);
    if (folded.length) return askFold(folded[0]);
    return reject(
      raw,
      "characters",
      "That read contains an I, O or Q. A VIN never uses those letters; on the plate they are the digits 1, 0 and 0. Scan again, or type the VIN.",
    );
  }

  if (passing.length === 1) return passing[0].corrections.length ? askFold(passing[0]) : ok(passing[0]);
  if (passing.length > 1) return ask(passing);

  // Nothing longer than a VIN can be checked here. A barcode whose only valid
  // window is a VIN from outside North America (no check digit) is that VIN.
  if (source === "barcode" && exact.length === 1 && exact[0].checkDigit === "not_applicable") return ok(exact[0]);
  const unchecked = all.filter((p) => p.checkDigit === "not_applicable");
  if (unchecked.length > 1) return ask(unchecked);
  if (unchecked.length === 1) {
    return reject(
      raw,
      "unverified",
      `Only ${unchecked[0].vin} in what was ${source === "barcode" ? "scanned" : "entered"} could be a VIN, and it cannot be checked: a VIN from outside North America has no check digit. Compare every character with the plate before it is used.`,
      unchecked,
    );
  }
  if (all.length) {
    return reject(
      raw,
      "check_digit",
      "That is longer than a VIN, and no 17 characters of it pass the check digit. Type the 17-character VIN from the door-jamb label or the dashboard plate.",
    );
  }
  return reject(
    raw,
    "characters",
    "That read contains an I, O or Q. A VIN never uses those letters; on the plate they are the digits 1, 0 and 0. Scan again, or type the VIN.",
  );
};
