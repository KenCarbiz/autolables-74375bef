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
const money = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** The copy for this VIN, or null when absent, for another VIN, unreviewed or self-inconsistent. */
export function oemLabelCopyOf(value: unknown, vin: string): OemLabelCopy | null {
  if (!isObj(value)) return null;
  const copyVin = str(value.vin)?.toUpperCase();
  const sha = str(value.source_sha256);
  const reviewedAt = str(value.reviewed_at);
  if (!copyVin || copyVin !== vin.trim().toUpperCase() || !sha || !/^[0-9a-f]{64}$/.test(sha) || !reviewedAt) return null;
  const lines = (Array.isArray(value.options) ? value.options : []).flatMap((o): OemLabelCopyLine[] => {
    if (!isObj(o) || !str(o.name)) return [];
    return [{
      name: str(o.name)!,
      price: money(o.price),
      contents: (Array.isArray(o.contents) ? o.contents : []).map(str).filter((s): s is string => !!s),
    }];
  });
  const baseMsrp = money(value.base_msrp);
  const destination = money(value.destination);
  const total = money(value.total);
  if (baseMsrp !== null && destination !== null && total !== null) {
    const sum = baseMsrp + destination + lines.reduce((s, l) => s + (l.price ?? 0), 0);
    if (Math.abs(sum - total) > 0.005) return null;
  }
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
