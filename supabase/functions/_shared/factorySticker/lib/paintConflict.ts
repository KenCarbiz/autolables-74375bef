// GENERATED — do not edit.
// Mirror of src/lib/factorySticker/paintConflict.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
export const PAINT_CONFIDENCE_FLOOR = 0.5;
const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2));
function sameColor(a: string, b: string): boolean {
    const wa = words(a);
    for (const w of words(b))
        if (wa.has(w))
            return true;
    return false;
}
export function exteriorColorConflict(decoded: {
    name?: unknown;
    confidence?: unknown;
} | null | undefined, feedColor: string | null | undefined): {
    decoded: string;
    feed: string;
} | null {
    const name = typeof decoded?.name === "string" ? decoded.name.trim() : "";
    const feed = (feedColor ?? "").trim();
    if (!name || !feed)
        return null;
    const c = Number(decoded?.confidence);
    if (Number.isFinite(c) && c >= PAINT_CONFIDENCE_FLOOR)
        return null;
    if (!Number.isFinite(c) && decoded?.confidence !== undefined)
        return null;
    if (decoded?.confidence === undefined)
        return null;
    return sameColor(name, feed) ? null : { decoded: name, feed };
}
