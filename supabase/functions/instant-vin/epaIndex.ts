// A local EPA reference set built offline from fueleconomy.gov's bulk file
// (https://www.fueleconomy.gov/feg/epadata/vehicles.csv.zip, unzipped), so a
// lookup needs no request. Pure: callers read the files and store the result.
// The index is as fresh as the file it was built from; sourceDate says when
// that was, and it is the date the fuel-cost figures are current as of.
import type { EpaCandidate, EpaVehicle } from "../_shared/epaMatch.ts";
import type { EpaReferenceIndex } from "../_shared/epaLookup.ts";

export const EPA_INDEX_SCHEMA = 1;

export interface EpaIndexData {
  schema: typeof EPA_INDEX_SCHEMA;
  sourceDate: string;
  /** Keyed by "year|make" (make lower-cased, letters and digits only). */
  vehicles: Record<string, EpaCandidate[]>;
  /** Certification rows by vehicle id; absent when emissions.csv was not supplied. */
  emissions?: Record<string, { efid: string; salesArea: string; score: string }[]>;
}

/** Columns a record needs; a file without one of them is not the expected file. */
const VEHICLE_COLUMNS = [
  "id", "year", "make", "model", "trany", "drive", "cylinders", "displ", "tCharger", "sCharger",
  "fuelType", "fuelType1", "fuelType2", "atvType", "city08", "highway08", "comb08", "co2TailpipeGpm",
  "co2TailpipeAGpm", "ghgScore", "feScore", "fuelCost08", "youSaveSpend", "range", "rangeA",
  "combA08", "combE", "charge240",
] as const;

/** RFC 4180 rows: quoted fields may hold commas, doubled quotes and line breaks. */
function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (quoted) throw new Error("epa_index_unterminated_quote");
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function records(text: string, required: readonly string[]): Record<string, string>[] {
  const [header, ...rows] = csvRows(text.replace(/^\uFEFF/, ""));
  const missing = required.filter((c) => !header?.includes(c));
  if (missing.length) throw new Error(`epa_index_missing_columns:${missing.join(",")}`);
  return rows.filter((r) => r.length > 1).map((r) => {
    // A short row is a truncated download: its blanks must not read as data.
    if (r.length !== header.length) throw new Error("epa_index_malformed_row");
    return Object.fromEntries(header.map((h, i) => [h, r[i]]));
  });
}

const keyOf = (year: string, make: string) => `${year}|${make.toLowerCase().replace(/[^a-z0-9]/g, "")}`;

/** The option text fueleconomy.gov's menu shows: "Auto (S8), 4 cyl, 2.5 L, Turbo". */
export function menuOptionText(r: Record<string, string>): string {
  const trany = (r.trany ?? "").replace(/^Automatic\b/, "Auto").replace(/^Manual\b/, "Man");
  const displ = Number(r.displ);
  return [
    trany,
    Number(r.cylinders) > 0 ? `${Number(r.cylinders)} cyl` : "",
    Number.isFinite(displ) && displ > 0 ? `${displ.toFixed(1)} L` : "",
    r.sCharger === "S" ? "SC" : "",
    r.tCharger === "T" ? "Turbo" : "",
  ].filter(Boolean).join(", ");
}

export function buildEpaIndex(
  vehiclesCsv: string,
  opts: { sourceDate: string; minYear?: number; emissionsCsv?: string | null },
): EpaIndexData {
  if (!Number.isFinite(Date.parse(opts.sourceDate))) throw new Error("epa_index_source_date");
  const vehicles: EpaIndexData["vehicles"] = {};
  const kept = new Set<string>();
  for (const r of records(vehiclesCsv, VEHICLE_COLUMNS)) {
    if (!r.id || !r.make || !r.model || Number(r.year) < (opts.minYear ?? 0)) continue;
    const vehicle: EpaVehicle = {
      id: r.id,
      ...Object.fromEntries(VEHICLE_COLUMNS.filter((c) => c !== "id" && r[c] !== "").map((c) => [c, r[c]])),
    };
    (vehicles[keyOf(r.year, r.make)] ??= []).push({ model: r.model, option: menuOptionText(r), vehicle });
    kept.add(r.id);
  }
  if (!kept.size) throw new Error("epa_index_empty");
  if (!opts.emissionsCsv) return { schema: EPA_INDEX_SCHEMA, sourceDate: opts.sourceDate, vehicles };
  const emissions: NonNullable<EpaIndexData["emissions"]> = {};
  for (const r of records(opts.emissionsCsv, ["id", "efid", "salesArea", "score"])) {
    if (kept.has(r.id)) (emissions[r.id] ??= []).push({ efid: r.efid, salesArea: r.salesArea, score: r.score });
  }
  return { schema: EPA_INDEX_SCHEMA, sourceDate: opts.sourceDate, vehicles, emissions };
}

/** The reader lookupEpa takes. */
export function epaReferenceIndex(data: EpaIndexData): EpaReferenceIndex {
  if (data?.schema !== EPA_INDEX_SCHEMA) throw new Error("epa_index_schema");
  const emissions = data.emissions;
  return {
    sourceDate: data.sourceDate,
    candidates: (year, make) => data.vehicles[keyOf(year, make)] ?? [],
    ...(emissions ? { emissions: (id: string) => emissions[id] ?? [] } : {}),
  };
}
