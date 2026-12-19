// Original factory warranty terms from a NeoVIN decode, as sticker lines.
//
// The decode's `warranty` (build_sheet.warranty, canonical.warranty or the
// lifted mc_attributes.factory_warranty) carries `terms` of
// { type, months, miles, unlimited_miles, text }. They are the terms when the
// vehicle was new: a remaining figure needs an in-service date and mileage the
// decode does not have, so none is derived or implied here. No dependencies,
// so the edge orchestrator can import it.

export type WarrantyField = "basic" | "powertrain" | "corrosion" | "roadside" | "emissions";

const FIELDS: Array<{ test: RegExp; field: WarrantyField; label: string }> = [
  { test: /^(total|basic|bumper|new_vehicle|comprehensive|limited)/i, field: "basic", label: "Basic" },
  { test: /powertrain/i, field: "powertrain", label: "Powertrain" },
  { test: /corrosion|rust|perforation/i, field: "corrosion", label: "Corrosion" },
  { test: /roadside/i, field: "roadside", label: "Roadside Assistance benefit" },
  { test: /emission/i, field: "emissions", label: "Emissions" },
];

export const UNLIMITED_MILES_SENTINEL = 999999;

const positive = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * total → basic, anti_corrosion → corrosion, roadside_assistance → roadside,
 * each as a self-labelled line ("Basic: 48 months / 60,000 miles"; the
 * provider's no-limit sentinel as "unlimited miles"). The first term of a
 * type wins; unmapped types (hybrid battery, …) are left out. Null when no
 * term maps.
 */
export function originalWarrantyTerms(value: unknown): Partial<Record<WarrantyField, string>> | null {
  const raw = value && typeof value === "object" ? (value as { terms?: unknown }).terms : null;
  const terms = Array.isArray(raw) ? raw as Array<Record<string, unknown>> : [];
  const out: Partial<Record<WarrantyField, string>> = {};
  for (const t of terms) {
    const map = FIELDS.find((f) => f.test.test(String(t?.type ?? "")));
    if (!map || out[map.field]) continue;
    const months = positive(t.months);
    const miles = positive(t.miles);
    // NeoVIN writes 999,999 miles for a term with no mileage limit (the 2019
    // INFINITI booklet's corrosion and roadside terms, which it renders as
    // 999,999 / 999,999): print what the term means, never the sentinel.
    const distance = t.unlimited_miles === true || (miles !== null && miles >= UNLIMITED_MILES_SENTINEL) ? "unlimited miles"
      : miles !== null ? `${miles.toLocaleString("en-US")} miles` : null;
    const text = typeof t.text === "string" ? t.text.trim() : "";
    const span = [months !== null ? `${months} months` : null, distance].filter(Boolean).join(" / ") || text;
    if (span) out[map.field] = `${map.label}: ${span}`;
  }
  return Object.keys(out).length ? out : null;
}
