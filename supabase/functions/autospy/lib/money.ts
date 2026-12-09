// GENERATED — do not edit.
// Mirror of src/lib/autospy/money.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { Cents } from "./contracts.ts";
export const MAX_VEHICLE_CENTS = 200000000;
export function validCents(v: unknown): Cents | null {
    if (typeof v !== "number" || !Number.isSafeInteger(v))
        return null;
    if (v <= 0 || v > MAX_VEHICLE_CENTS)
        return null;
    return v;
}
export function dollarsToCents(v: unknown): Cents | null {
    const n = typeof v === "string" ? Number(v.replace(/[$,\s]/g, "")) : typeof v === "number" ? v : NaN;
    if (!Number.isFinite(n))
        return null;
    return validCents(Math.round(n * 100));
}
export function amountCents(v: unknown): Cents | null {
    const n = typeof v === "string" ? Number(v.replace(/[$,\s]/g, "")) : typeof v === "number" ? v : NaN;
    if (!Number.isFinite(n) || n < 0)
        return null;
    const c = Math.round(n * 100);
    return Number.isSafeInteger(c) && c <= MAX_VEHICLE_CENTS ? c : null;
}
export function formatCents(c: Cents | null | undefined, opts: {
    signed?: boolean;
} = {}): string {
    if (c == null)
        return "\u2014";
    const abs = Math.abs(c) / 100;
    const s = abs.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: abs % 1 === 0 ? 0 : 2 });
    if (!opts.signed)
        return c < 0 ? `-${s}` : s;
    return c > 0 ? `+${s}` : c < 0 ? `-${s}` : s;
}
