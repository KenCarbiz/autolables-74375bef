// GENERATED — do not edit.
// Mirror of src/lib/documents/connecticutWarrantyDraft.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
// PA 26-100 §§27–28 and CT DMV Z-4 (rev. 10/26). Draft reference date, not sale certification.
export function connecticutWarrantyDraft(modelYear: unknown, asOf = new Date()) {
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(asOf);
  const get = (part: string) => Number(date.find(x => x.type === part)?.value);
  const year = get("year");
  const raw = String(modelYear ?? "").trim();
  if (year * 10000 + get("month") * 100 + get("day") < 20261001 || !/^\d{4}$/.test(raw)) return "review";
  const age = year - Number(raw);
  return Number(raw) >= 1900 && age >= -2 && age < 10 ? "statutory" : "review";
}
