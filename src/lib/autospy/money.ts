import type { Cents } from "./contracts.ts";

// Integer cents only. Zero, negative, non-finite, non-integer and absurd values
// are "unknown", never "cheap": a blank or zero price must not read as a drop.
export const MAX_VEHICLE_CENTS = 2_000_000_00;

export function validCents(v: unknown): Cents | null {
  if (typeof v !== "number" || !Number.isSafeInteger(v)) return null;
  if (v <= 0 || v > MAX_VEHICLE_CENTS) return null;
  return v;
}

/** A provider dollar amount (number or numeric string) to cents, or null. */
export function dollarsToCents(v: unknown): Cents | null {
  const n = typeof v === "string" ? Number(v.replace(/[$,\s]/g, "")) : typeof v === "number" ? v : NaN;
  if (!Number.isFinite(n)) return null;
  return validCents(Math.round(n * 100));
}

/** A non-negative add-on or discount amount in cents; zero allowed. */
export function amountCents(v: unknown): Cents | null {
  const n = typeof v === "string" ? Number(v.replace(/[$,\s]/g, "")) : typeof v === "number" ? v : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  const c = Math.round(n * 100);
  return Number.isSafeInteger(c) && c <= MAX_VEHICLE_CENTS ? c : null;
}

export function formatCents(c: Cents | null | undefined, opts: { signed?: boolean } = {}): string {
  if (c == null) return "—";
  const abs = Math.abs(c) / 100;
  const s = abs.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: abs % 1 === 0 ? 0 : 2 });
  if (!opts.signed) return c < 0 ? `-${s}` : s;
  return c > 0 ? `+${s}` : c < 0 ? `-${s}` : s;
}
