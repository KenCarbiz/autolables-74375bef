// A reviewed transcription of a manufacturer-issued informational copy of
// this VIN's window label (for example INFINITI's "Unofficial Copy / Not
// actual Monroney Label" PDFs), saved on mc_attributes.oem_label_copy.
//
// It is the best evidence for the facts it states about its own VIN, so a
// valid copy supplies the option lines, origin box and identity codes the
// decoder lacks or gets wrong. It is never the original Monroney label and
// the sticker says so. A copy that names another VIN, carries no source hash
// or review time, or whose lines do not add up to its own total is ignored
// whole. Its price lines replace the decoder's only when its base price,
// destination and total equal the decode's; a disagreement is a named hold.
// Lives in the orchestrator folder, not the shared edge lib, which is at its size ceiling.

export const OEM_LABEL_COPY_NOTE =
  "Options, prices, origin and codes are transcribed from a manufacturer informational copy of this vehicle's label; it is not the original Monroney label.";

export interface OemLabelCopyLine {
  name: string;
  /** Printed price; null where the copy prints no amount. */
  price: number | null;
  contents: string[];
}

export interface OemLabelCopy {
  vin: string;
  sourceSha256: string;
  reviewedAt: string;
  /** The year as the copy's title prints it, e.g. "2027.5". */
  titleYear: string | null;
  midYearChange: boolean;
  /** Drive as the copy's title prints it (the 2027 QX80 copies say 4WD where the decode says AWD). */
  drivetrain: string | null;
  baseMsrp: number | null;
  destination: number | null;
  total: number | null;
  lines: OemLabelCopyLine[];
  modelLine: string | null;
  optionCodes: string | null;
  emissions: string | null;
  transportMethod: string | null;
  finalAssembly: string | null;
  partsContent: Array<{ label: string; value: string }>;
}

type Row = Record<string, unknown>;
const isObj = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim() : "";
  return s || null;
};
// Price amounts are non-negative USD with at most two decimal places.
// Return integer cents to avoid floating point reconciliation tolerance.
const cents = (v: unknown): number | null => {
  if (typeof v !== "number" && typeof v !== "string") return null;
  const s = String(v).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) return null;
  const [whole, fraction = ""] = s.split(".");
  const n = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};

const validReviewTime = (s: string): boolean => {
  // Review metadata must be a timestamp with an explicit timezone.
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(s) &&
    Number.isFinite(Date.parse(s));
};

/** The copy for this VIN, or null when absent, malformed, unreviewed or self-inconsistent. */
export function oemLabelCopyOf(value: unknown, vin: string): OemLabelCopy | null {
  if (!isObj(value)) return null;
  const copyVin = str(value.vin)?.toUpperCase();
  const sha = str(value.source_sha256);
  const reviewedAt = str(value.reviewed_at);
  if (!copyVin || copyVin !== vin.trim().toUpperCase() || !sha || !/^[0-9a-f]{64}$/.test(sha) ||
      !reviewedAt || !validReviewTime(reviewedAt)) return null;
  const baseCents = cents(value.base_msrp);
  const destinationCents = cents(value.destination);
  const totalCents = cents(value.total);
  if (baseCents === null || baseCents === 0 || destinationCents === null || totalCents === null ||
      !Array.isArray(value.options)) return null;
  const lines: OemLabelCopyLine[] = [];
  let lineCents = 0;
  for (const o of value.options) {
    if (!isObj(o)) return null;
    const name = str(o.name);
    if (!name) return null;
    // Explicit null means the informational copy prints no separate amount.
    // A missing, nonnumeric, negative or fractional-cent price is not null.
    const amount = o.price === null ? null : cents(o.price);
    if (o.price !== null && amount === null) return null;
    if (o.contents !== undefined && (!Array.isArray(o.contents) || o.contents.some((s) => !str(s)))) return null;
    lines.push({ name, price: amount === null ? null : amount / 100,
      contents: (Array.isArray(o.contents) ? o.contents : []).map((s) => str(s)!) });
    lineCents += amount ?? 0;
    if (!Number.isSafeInteger(lineCents)) return null;
  }
  const sum = baseCents + destinationCents + lineCents;
  if (!Number.isSafeInteger(sum) || sum !== totalCents) return null;
  const baseMsrp = baseCents / 100;
  const destination = destinationCents / 100;
  const total = totalCents / 100;
  const parts = isObj(value.parts_content) ? value.parts_content : null;
  const partsContent: Array<{ label: string; value: string }> = [];
  if (parts && str(parts.us_canadian)) partsContent.push({ label: "U.S./CANADIAN PARTS CONTENT", value: str(parts.us_canadian)! });
  if (parts && str(parts.major_sources)) partsContent.push({ label: "MAJOR SOURCES OF FOREIGN PARTS CONTENT", value: str(parts.major_sources)! });
  if (str(value.engine_origin)) partsContent.push({ label: "ENGINE", value: str(value.engine_origin)! });
  if (str(value.transmission_origin)) partsContent.push({ label: "TRANSMISSION", value: str(value.transmission_origin)! });
  return {
    vin: copyVin, sourceSha256: sha, reviewedAt,
    titleYear: str(value.title_year),
    midYearChange: value.mid_year_change === true,
    drivetrain: /^(AWD|4WD|4X4|FWD|RWD|2WD)$/i.test(str(value.drivetrain) ?? "") ? str(value.drivetrain)!.toUpperCase() : null,
    baseMsrp, destination, total, lines,
    modelLine: str(value.model_line),
    optionCodes: str(value.option_codes),
    emissions: str(value.emissions),
    transportMethod: str(value.transport_method),
    finalAssembly: str(value.final_assembly),
    partsContent,
  };
}

/** Whether the copy's price lines may replace the decode's: every stated total must agree. */
export function copyPricesAgree(
  copy: OemLabelCopy,
  decode: { baseMsrp: number | null; destination: number | null; total: number | null },
): boolean {
  if (copy.baseMsrp === null || copy.destination === null || copy.total === null) return false;
  return copy.baseMsrp === decode.baseMsrp && copy.destination === decode.destination && copy.total === decode.total;
}
