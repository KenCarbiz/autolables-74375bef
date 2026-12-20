// Inbound AutoFilm Sales Desk ownership events (contract autofilm-ownership-1.0.0).
// Pure so it can be unit-tested without Deno; autofilm-ownership-ingest/index.ts
// wires it.
//
// Events:
//   sale.recorded       AutoFilm recorded a verified sale: the episode moves to Sold.
//   delivery.confirmed  AutoFilm recorded a confirmed delivery: the episode moves to
//                       Delivered, shown as "Retired to Ownership", with one
//                       ownership link. Never sent for a sale that is only pending.
//
// Auth: X-Autofilm-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">
// with AUTOFILM_OWNERSHIP_SECRET. Older or newer than five minutes is refused.
// Within the window a replay is harmless: the database answers a repeated event
// with its first receipt.
//
// Status codes tell AutoFilm what to do with the event:
//   200  applied or already done; store the receipt
//   403  this rooftop is not connected or not enabled here; retry later
//   409  no current episode for the VIN yet (feed lag); retry later
//   422  never retry: malformed, a reused event id, or a conflict a person must
//        resolve (another sale owns the episode, a delivery dated before its sale)
//   503  hold or outage; retry later
export const SIGNATURE_HEADER = "x-autofilm-signature";
export const SIGNATURE_TOLERANCE_SECONDS = 300;
export const CONTRACT_VERSION = "autofilm-ownership-1.0.0";

export interface OwnershipEvent {
  event_id: string;
  event_type: "sale.recorded" | "delivery.confirmed";
  tenant_id: string;
  rooftop_id: string;
  sale_ref: string;
  customer_ref?: string | null;
  vin: string;
  revision: number;
  sold_at: string;
  delivered_at?: string | null;
}

export interface IngestDeps {
  secret: string | undefined;
  enabled: boolean;
  nowSeconds: () => number;
  rpc: (event: OwnershipEvent) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
}

export interface IngestResult { status: number; body: Record<string, unknown> }

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}

const safeEqual = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

export async function verifySignature(header: string | null, rawBody: string, secret: string, nowSeconds: number): Promise<"ok" | "missing" | "malformed" | "stale" | "mismatch"> {
  if (!header) return "missing";
  const parts = Object.fromEntries(header.split(",").map((p) => p.trim().split("=", 2) as [string, string]));
  const t = Number(parts.t);
  if (!parts.t || !/^\d{9,11}$/.test(parts.t) || !parts.v1 || !/^[0-9a-f]{64}$/.test(parts.v1)) return "malformed";
  if (Math.abs(nowSeconds - t) > SIGNATURE_TOLERANCE_SECONDS) return "stale";
  return safeEqual(await hmacHex(secret, `${parts.t}.${rawBody}`), parts.v1) ? "ok" : "mismatch";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isIso = (v: unknown) => typeof v === "string" && !Number.isNaN(Date.parse(v));
const ALLOWED_KEYS = new Set(["event_id", "event_type", "tenant_id", "rooftop_id", "sale_ref", "customer_ref", "vin", "revision", "sold_at", "delivered_at", "contract"]);

export function contractProblems(e: Record<string, unknown>): string[] {
  const p: string[] = [];
  for (const k of Object.keys(e)) if (!ALLOWED_KEYS.has(k)) p.push(`unexpected_key:${k}`);
  if (e.contract !== undefined && e.contract !== CONTRACT_VERSION) p.push("contract_version");
  if (typeof e.event_id !== "string" || !e.event_id.trim() || e.event_id.length > 200) p.push("event_id_invalid");
  if (e.event_type !== "sale.recorded" && e.event_type !== "delivery.confirmed") p.push("event_type_invalid");
  if (typeof e.tenant_id !== "string" || !UUID.test(e.tenant_id)) p.push("tenant_id_invalid");
  if (typeof e.rooftop_id !== "string" || !UUID.test(e.rooftop_id)) p.push("rooftop_id_invalid");
  if (typeof e.sale_ref !== "string" || !e.sale_ref.trim() || e.sale_ref.length > 100) p.push("sale_ref_invalid");
  if (e.customer_ref != null && (typeof e.customer_ref !== "string" || e.customer_ref.length > 100)) p.push("customer_ref_invalid");
  if (typeof e.vin !== "string" || !/^[A-HJ-NPR-Z0-9]{17}$/.test(e.vin)) p.push("vin_invalid");
  if (!Number.isInteger(e.revision) || (e.revision as number) < 1) p.push("revision_invalid");
  if (!isIso(e.sold_at)) p.push("sold_at_invalid");
  if (e.event_type === "delivery.confirmed" && !isIso(e.delivered_at)) p.push("delivered_at_required");
  if (e.event_type === "sale.recorded" && e.delivered_at != null) p.push("delivered_at_on_sale");
  if (isIso(e.sold_at) && isIso(e.delivered_at) && Date.parse(e.delivered_at as string) < Date.parse(e.sold_at as string)) p.push("delivered_before_sold");
  return p;
}

export function statusFor(receipt: { status?: string; code?: string }): number {
  switch (receipt.status) {
    case "applied":
    case "already": return 200;
    case "unmatched": return 409;
    case "held": return 503;
    case "conflict": return 422;
    case "rejected": return receipt.code === "connection_not_enabled" ? 403 : 422;
    default: return 503;
  }
}

export async function handleOwnershipIngest(method: string, signature: string | null, rawBody: string, deps: IngestDeps): Promise<IngestResult> {
  if (method !== "POST") return { status: 405, body: { error: "method_not_allowed" } };
  if (!deps.enabled) return { status: 503, body: { error: "disabled" } };
  if (!deps.secret) return { status: 503, body: { error: "not_configured" } };
  const sig = await verifySignature(signature, rawBody, deps.secret, deps.nowSeconds());
  if (sig !== "ok") return { status: 401, body: { error: `signature_${sig}` } };

  let parsed: unknown;
  try { parsed = JSON.parse(rawBody); } catch { return { status: 400, body: { error: "invalid_json" } }; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { status: 400, body: { error: "invalid_body" } };
  const problems = contractProblems(parsed as Record<string, unknown>);
  if (problems.length) return { status: 422, body: { error: "contract_violation", problems } };

  const e = parsed as OwnershipEvent;
  const { data, error } = await deps.rpc({
    event_id: e.event_id, event_type: e.event_type, tenant_id: e.tenant_id, rooftop_id: e.rooftop_id,
    sale_ref: e.sale_ref, customer_ref: e.customer_ref ?? null, vin: e.vin, revision: e.revision,
    sold_at: e.sold_at, delivered_at: e.delivered_at ?? null,
  });
  if (error) return { status: 503, body: { error: "store_unavailable" } };
  const receipt = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  return { status: statusFor(receipt as { status?: string; code?: string }), body: receipt };
}
