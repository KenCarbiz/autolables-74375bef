// Session reuse token (contract instant-vin/1, reuse_token): what a ready
// lookup composed, signed so a later PDF, print or share is drawn again from it
// without another decode. Never stored server-side; the client keeps it in
// memory or sessionStorage until it expires.
//
//   token = base64url(JSON payload) + "." + base64url(HMAC-SHA256(secret, payloadPart))
import { constantTimeEquals } from "../_shared/functionAuth.ts";
import { INSTANT_VIN_CONTRACT, vinVerdict, type InstantVinResult } from "./contract.ts";
import type { DataRevision } from "./revision.ts";
import type { FactoryStickerRenderData, FactoryStickerTheme } from "../_shared/factorySticker/lib/render/contract.ts";

export const REUSE_TTL_DEFAULT_S = 1800;
export const REUSE_TTL_MIN_S = 60;
export const REUSE_TTL_MAX_S = 3600;
/** A shorter HMAC key is treated as no key: reuse stays off. */
export const REUSE_SECRET_MIN_CHARS = 32;
const MAX_TOKEN_CHARS = 8 * 1024 * 1024;
const CLOCK_SKEW_S = 300;

export interface ReusePayload {
  v: 1;
  tid: string;
  vin: string;
  via: "member" | "sister_app";
  iat: number;
  exp: number;
  rev: DataRevision;
  result: InstantVinResult;
  render: { data: FactoryStickerRenderData; theme: FactoryStickerTheme };
}

export type ReuseRefusal = "reuse_invalid" | "reuse_expired" | "reuse_tenant_mismatch";
export type ReuseVerdict = { ok: true; payload: ReusePayload } | { ok: false; reason: ReuseRefusal };

export function reuseTtlSeconds(raw: string | null | undefined): number {
  const n = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return REUSE_TTL_DEFAULT_S;
  return Math.min(REUSE_TTL_MAX_S, Math.max(REUSE_TTL_MIN_S, Math.floor(n)));
}

export const usableReuseSecret = (raw: string | null | undefined): string | null =>
  typeof raw === "string" && raw.length >= REUSE_SECRET_MIN_CHARS ? raw : null;

const B64URL = /^[A-Za-z0-9_-]+$/;

function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): Uint8Array | null {
  if (!B64URL.test(s) || s.length % 4 === 1) return null;
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function sign(secret: string, payloadPart: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toBase64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadPart))));
}

export async function issueReuseToken(secret: string, payload: ReusePayload): Promise<string> {
  const part = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  return `${part}.${await sign(secret, part)}`;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);

function readPayload(v: unknown): ReusePayload | null {
  if (!isObj(v) || v.v !== 1 || typeof v.tid !== "string" || !v.tid) return null;
  const vin = vinVerdict(v.vin);
  if (!vin.ok || vin.vin !== v.vin || (v.via !== "member" && v.via !== "sister_app")) return null;
  if (!isInt(v.iat) || !isInt(v.exp) || v.exp <= v.iat || v.exp - v.iat > REUSE_TTL_MAX_S) return null;
  const rev = v.rev;
  if (!isObj(rev) || !["decode", "epa", "nhtsa", "templates"].every((k) => typeof rev[k] === "string")) return null;
  const result = v.result;
  if (!isObj(result) || result.contract !== INSTANT_VIN_CONTRACT || result.vin !== v.vin) return null;
  const render = v.render;
  if (!isObj(render) || !isObj(render.data) || !isObj(render.theme) || render.data.vin !== v.vin) return null;
  return v as unknown as ReusePayload;
}

/** Signature first, in constant time; then shape, expiry, and the tenant the caller is authorized for. */
export async function verifyReuseToken(
  secret: string,
  token: unknown,
  ctx: { tenantId: string; nowS: number },
): Promise<ReuseVerdict> {
  const invalid: ReuseVerdict = { ok: false, reason: "reuse_invalid" };
  if (typeof token !== "string" || token.length < 3 || token.length > MAX_TOKEN_CHARS) return invalid;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return invalid;
  const part = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!B64URL.test(part) || !B64URL.test(sig)) return invalid;
  if (!(await constantTimeEquals(sig, await sign(secret, part)))) return invalid;
  const bytes = fromBase64Url(part);
  if (!bytes) return invalid;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return invalid;
  }
  const payload = readPayload(parsed);
  if (!payload || payload.iat > ctx.nowS + CLOCK_SKEW_S) return invalid;
  if (ctx.nowS >= payload.exp) return { ok: false, reason: "reuse_expired" };
  if (payload.tid.toLowerCase() !== ctx.tenantId.toLowerCase()) return { ok: false, reason: "reuse_tenant_mismatch" };
  return { ok: true, payload };
}
