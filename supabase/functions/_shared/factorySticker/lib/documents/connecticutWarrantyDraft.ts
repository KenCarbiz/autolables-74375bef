// GENERATED — do not edit.
// Mirror of src/lib/documents/connecticutWarrantyDraft.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
export function connecticutWarrantyDraft(modelYear: unknown, asOf = new Date()) {
    const options: Intl.DateTimeFormatOptions = { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" };
    const date = new Intl.DateTimeFormat("en-US", options).formatToParts(asOf);
    function get(part: string) {
        for (const entry of date) {
            if (entry.type === part) {
                return Number(entry.value);
            }
        }
        return NaN;
    }
    const year = get("year");
    const raw = String(modelYear ?? "").trim();
    if (year * 10000 + get("month") * 100 + get("day") < 20261001 || !/^\d{4}$/.test(raw)) {
        return "review";
    }
    const age = year - Number(raw);
    return Number(raw) >= 1900 && age >= -2 && age < 10 ? "statutory" : "review";
}
export function canMarkConnecticutK208AsIs(modelYear: unknown, asOf = new Date()): boolean {
    const raw = String(modelYear ?? "").trim();
    if (!/^\d{4}$/.test(raw)) {
        return false;
    }
    const year = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric" }).format(asOf));
    return Number(raw) >= 1900 && year - Number(raw) >= 10;
}
