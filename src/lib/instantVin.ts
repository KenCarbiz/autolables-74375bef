export const INSTANT_VIN_CONTRACT = "instant-vin/1";

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const known = (v: unknown): string | null => (isObj(v) && v.status === "available" ? str(v.value) : null);

export interface InstantVinPriceRow {
  key: string;
  label: string;
  value: string;
}

export interface InstantVinView {
  vin: string;
  completeness: "complete" | "partial" | "unsupported" | "unavailable";
  title: string;
  note: string;
  priceRows: InstantVinPriceRow[];
  pricingNote: string;
  epaLine: string;
  safetyLine: string;
  label: string;
  disclosure: string | null;
  imageSrc: string | null;
}

export function centsToDollars(cents: unknown): string | null {
  if (typeof cents !== "number" || !Number.isInteger(cents)) return null;
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toLocaleString("en-US");
  const frac = abs % 100;
  return (cents < 0 ? "-$" : "$") + whole + (frac ? "." + String(frac).padStart(2, "0") : "");
}

const RESULT_STATES = ["complete", "partial", "unsupported", "unavailable"] as const;

function epaLine(epa: unknown): string {
  if (isObj(epa) && epa.status === "matched" && isObj(epa.record)) {
    const r = epa.record;
    const part = (v: unknown, word: string) => (typeof v === "number" && v ? `${v} ${word}` : null);
    const mpg = [part(r.city, "city"), part(r.highway, "highway"), part(r.combined, "combined")].filter(Boolean).join(" / ");
    return mpg ? `${mpg} MPG (EPA, fueleconomy.gov, current estimate)` : "EPA record matched; no MPG figures on it.";
  }
  if (isObj(epa) && epa.status === "ambiguous") return "EPA fuel economy: more than one EPA record fits this vehicle, so none is shown.";
  if (isObj(epa) && epa.status === "source_unavailable") return "EPA fuel economy: fueleconomy.gov did not answer.";
  return "EPA fuel economy: no matching EPA record.";
}

function safetyLine(nhtsa: unknown): string {
  if (isObj(nhtsa) && nhtsa.status === "rated" && isObj(nhtsa.ratings)) {
    const overall = nhtsa.ratings.overall;
    return typeof overall === "number"
      ? `NHTSA overall safety rating: ${overall} of 5 stars.`
      : "NHTSA has not given this vehicle an overall rating.";
  }
  if (isObj(nhtsa) && nhtsa.status === "not_rated") return "NHTSA lists this vehicle as not rated.";
  if (isObj(nhtsa) && nhtsa.status === "not_yet_available") return "NHTSA crash-test ratings are not published yet for this model year.";
  if (isObj(nhtsa) && nhtsa.status === "source_unavailable") return "NHTSA crash-test ratings: NHTSA did not answer.";
  return "NHTSA crash-test ratings: the tested variant could not be matched, so none is shown.";
}

export function readInstantVin(body: unknown, vin: string): InstantVinView | null {
  if (!isObj(body) || body.contract !== INSTANT_VIN_CONTRACT) return null;
  const state = RESULT_STATES.find((s) => s === body.state);
  const result = isObj(body.result) ? body.result : null;
  if (!state || !result) return null;
  if (String(result.vin ?? "").toUpperCase() !== vin.toUpperCase()) return null;

  const id = isObj(result.identity) ? result.identity : {};
  const head = [known(id.year), known(id.make), known(id.model)].filter(Boolean).join(" ");
  const pricing = isObj(result.pricing) ? result.pricing : {};
  const priceRows = (
    [
      ["base", "Base MSRP", pricing.base_msrp_cents],
      ["options", "Factory options", pricing.options_total_cents],
      ["destination", "Destination", pricing.destination_cents],
      ["total", "Total MSRP", pricing.stated_total_cents],
    ] as const
  ).flatMap(([key, label, cents]) => {
    const value = centsToDollars(cents);
    return value === null ? [] : [{ key, label, value }];
  });
  const hasTotal = centsToDollars(pricing.stated_total_cents) !== null;
  const svg = isObj(body.sticker) ? str(body.sticker.preview_svg) : null;
  const drawable = svg !== null && (state === "complete" || state === "partial");

  return {
    vin: vin.toUpperCase(),
    completeness: state,
    title: [head, known(id.trim)].filter(Boolean).join(" ") || "Decoded vehicle",
    note: !drawable
      ? "This VIN was decoded, but a build report can't be drawn for it. The details the decode returned are below."
      : state === "partial"
        ? "This VIN was decoded. Some details could not be confirmed and are marked below."
        : "This VIN was decoded. The build report below is reconstructed from the decode.",
    priceRows,
    pricingNote: !hasTotal
      ? "The decode did not include a total MSRP."
      : pricing.reconciliation === "MATCHED"
        ? "The total equals base MSRP, factory options and destination from the decode."
        : "The total could not be confirmed against the itemized prices. Treat it as a reference.",
    epaLine: epaLine(result.epa),
    safetyLine: safetyLine(result.nhtsa),
    label: str(result.document_label) ?? "Reconstructed factory build report",
    disclosure: str(result.disclosure),
    imageSrc: drawable ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg) : null,
  };
}

let knownOff = false;
export const resetInstantVinSwitch = () => {
  knownOff = false;
};

export type InstantVinInvoke = (body: { vin: string; want: "data" }) => Promise<{ data: unknown; status: number | null }>;

export async function askInstantVin(vin: string, invoke: InstantVinInvoke): Promise<InstantVinView | null> {
  if (knownOff) return null;
  let answer: { data: unknown; status: number | null };
  try {
    answer = await invoke({ vin, want: "data" });
  } catch {
    return null;
  }
  if (answer.status === 404 || (isObj(answer.data) && answer.data.state === "disabled")) {
    knownOff = true;
    return null;
  }
  return readInstantVin(answer.data, vin);
}
