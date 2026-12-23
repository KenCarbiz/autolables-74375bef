// Which data a sticker was drawn from (contract instant-vin/1, data_revision).
// decode names the provider answer by its content, never by storing it.
import { INSTANT_VIN_TEMPLATE_VERSION } from "./contract.ts";

export interface DataRevision {
  /** "neovin:" + the first 12 hex characters of SHA-256 over the decode in canonical JSON. */
  decode: string;
  /** "local:<revision>" (bundled government index), "live:<host>", or "none" when no source answered. */
  epa: string;
  nhtsa: string;
  templates: string;
}

export const EPA_LIVE = "live:fueleconomy.gov";
export const NHTSA_LIVE = "live:api.nhtsa.gov";

/** JSON with object keys sorted at every depth; values serialize as JSON.stringify would. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    const s = JSON.stringify(value);
    return s === undefined ? "null" : s;
  }
  if (typeof (value as { toJSON?: unknown }).toJSON === "function") return canonicalJson((value as { toJSON(): unknown }).toJSON());
  const skip = (v: unknown) => v === undefined || typeof v === "function" || typeof v === "symbol";
  if (Array.isArray(value)) return `[${value.map((v) => (skip(v) ? "null" : canonicalJson(v))).join(",")}]`;
  const o = value as Record<string, unknown>;
  const keys = Object.keys(o).filter((k) => !skip(o[k])).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
}

export async function decodeRevision(payload: unknown): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson(payload))));
  let hex = "";
  for (let i = 0; i < 6; i++) hex += digest[i].toString(16).padStart(2, "0");
  return `neovin:${hex}`;
}

export const dataRevision = (decode: string, epa: string, nhtsa: string): DataRevision =>
  ({ decode, epa, nhtsa, templates: INSTANT_VIN_TEMPLATE_VERSION });
