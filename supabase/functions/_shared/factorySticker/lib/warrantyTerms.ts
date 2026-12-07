// GENERATED — do not edit.
// Mirror of src/lib/factorySticker/warrantyTerms.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
export type WarrantyField = "basic" | "powertrain" | "corrosion" | "roadside" | "emissions";
const FIELDS: Array<{
    test: RegExp;
    field: WarrantyField;
    label: string;
}> = [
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
export function originalWarrantyTerms(value: unknown): Partial<Record<WarrantyField, string>> | null {
    const raw = value && typeof value === "object" ? (value as {
        terms?: unknown;
    }).terms : null;
    const terms = Array.isArray(raw) ? raw as Array<Record<string, unknown>> : [];
    const out: Partial<Record<WarrantyField, string>> = {};
    for (const t of terms) {
        const map = FIELDS.find((f) => f.test.test(String(t?.type ?? "")));
        if (!map || out[map.field])
            continue;
        const months = positive(t.months);
        const miles = positive(t.miles);
        const distance = t.unlimited_miles === true || (miles !== null && miles >= UNLIMITED_MILES_SENTINEL) ? "unlimited miles"
            : miles !== null ? `${miles.toLocaleString("en-US")} miles` : null;
        const text = typeof t.text === "string" ? t.text.trim() : "";
        const span = [months !== null ? `${months} months` : null, distance].filter(Boolean).join(" / ") || text;
        if (span)
            out[map.field] = `${map.label}: ${span}`;
    }
    return Object.keys(out).length ? out : null;
}
