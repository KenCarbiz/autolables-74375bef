// GET /autocurb-handoff?tenant_id=<uuid>&vin=<VIN>, signed by AutoCurb
// (contract autocurb-handoff-1.1.0). Pure so it can be unit-tested without
// Deno; autocurb-handoff/index.ts wires it.
//
// Auth: X-Autocurb-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of
// "t.GET./autocurb-handoff?<query>"> with AUTOCURB_HANDOFF_SECRET. The signed
// path is the function name alone, never the gateway prefix, so the signature
// does not depend on how the platform mounts functions. Outside a 300 second
// window the request is refused.
//
// Status codes: 200 payload, 400 bad parameters, 401 bad or stale signature,
// 404 VIN is not a listing of that tenant, 405 wrong method, 422 the assembled
// payload failed validation (nothing partial is sent), 503 not configured or
// the store is unavailable.
import { buildAutocurbHandoff, validateAutocurbHandoff } from "./autocurbContract.ts";
import { assembleHandoffParts, type HandoffListingRow, type ReconInput } from "./assemble.ts";

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}

export const HANDOFF_SIGNATURE_HEADER = "x-autocurb-signature";
export const HANDOFF_PATH = "/autocurb-handoff";
export const HANDOFF_TOLERANCE_SECONDS = 300;

export interface HandoffDeps {
  secret: string | undefined;
  nowSeconds: () => number;
  loadListing: (tenantId: string, vin: string) => Promise<{ row: HandoffListingRow | null; error: boolean }>;
  /** The active inventory instance for the VIN and the estimates stamped to it.
   *  Omitted only by callers that carry no recon; a read error is a 503, never "none". */
  loadRecon?: (tenantId: string, vin: string) => Promise<{ recon: ReconInput | null; error: boolean }>;
  /** Test seam; defaults to assembleHandoffParts. */
  assemble?: typeof assembleHandoffParts;
}

export interface HandoffResult { status: number; body: Record<string, unknown> }

const safeEqual = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

export async function verifyHandoffSignature(
  header: string | null, method: string, search: string, secret: string, nowSeconds: number,
): Promise<"ok" | "missing" | "malformed" | "stale" | "mismatch"> {
  if (!header) return "missing";
  const parts = Object.fromEntries(header.split(",").map((p) => p.trim().split("=", 2) as [string, string]));
  const t = Number(parts.t);
  if (!parts.t || !/^\d{9,11}$/.test(parts.t) || !parts.v1 || !/^[0-9a-f]{64}$/.test(parts.v1)) return "malformed";
  if (Math.abs(nowSeconds - t) > HANDOFF_TOLERANCE_SECONDS) return "stale";
  const expected = await hmacHex(secret, `${parts.t}.${method}.${HANDOFF_PATH}${search}`);
  return safeEqual(expected, parts.v1) ? "ok" : "mismatch";
}

export async function signHandoffRequest(secret: string, method: string, search: string, nowSeconds: number): Promise<string> {
  return `t=${nowSeconds},v1=${await hmacHex(secret, `${nowSeconds}.${method}.${HANDOFF_PATH}${search}`)}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;

export async function handleAutocurbHandoff(method: string, signature: string | null, search: string, deps: HandoffDeps): Promise<HandoffResult> {
  if (method !== "GET") return { status: 405, body: { error: "method_not_allowed" } };
  if (!deps.secret) return { status: 503, body: { error: "not_configured" } };
  const nowSeconds = deps.nowSeconds();
  const sig = await verifyHandoffSignature(signature, method, search, deps.secret, nowSeconds);
  if (sig !== "ok") return { status: 401, body: { error: `signature_${sig}` } };

  const q = new URLSearchParams(search);
  const tenantId = q.get("tenant_id") ?? "";
  const vin = (q.get("vin") ?? "").toUpperCase();
  const problems: string[] = [];
  if (!UUID.test(tenantId)) problems.push("tenant_id_invalid");
  if (!VIN.test(vin)) problems.push("vin_invalid");
  if (problems.length) return { status: 400, body: { error: "bad_request", problems } };

  const { row, error } = await deps.loadListing(tenantId, vin);
  if (error) return { status: 503, body: { error: "store_unavailable" } };
  // Re-checked here as well as in the query: a loader that forgot the tenant
  // filter must still never serve another tenant's vehicle.
  if (!row || row.tenant_id !== tenantId || String(row.vin ?? "").toUpperCase() !== vin) {
    return { status: 404, body: { error: "not_found" } };
  }

  const recon = deps.loadRecon ? await deps.loadRecon(tenantId, vin) : { recon: null, error: false };
  if (recon.error) return { status: 503, body: { error: "store_unavailable" } };

  const handoff = buildAutocurbHandoff((deps.assemble ?? assembleHandoffParts)(row, nowSeconds * 1000, recon.recon), {
    generatedAt: new Date(nowSeconds * 1000).toISOString(),
  });
  const v = validateAutocurbHandoff(handoff);
  if (!v.ok) return { status: 422, body: { error: "contract_violation", problems: v.problems } };
  return { status: 200, body: handoff as unknown as Record<string, unknown> };
}
