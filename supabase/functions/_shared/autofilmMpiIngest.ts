// Inbound AutoFilm MPI events (contract autofilm-mpi-chapters-1.0.0). Pure so
// it can be unit-tested without Deno; autofilm-mpi-ingest/index.ts wires it.
//
// Auth: X-Autofilm-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">
// with AUTOFILM_MPI_SECRET. Older or newer than five minutes is refused, so a
// captured request cannot be replayed later; within the window a replay is
// harmless because events are idempotent on event_id in the database.
//
// Status codes tell AutoFilm whether to retry: 2xx done (including duplicates),
// 401 bad signature, 400/422 never retry (fix the payload), 503 retry later.
import { validateAutofilmMpi, publicMpiView, type AutofilmMpiPayload } from "./factorySticker/lib/intelligence/autofilmMpiContract.ts";

export const SIGNATURE_HEADER = "x-autofilm-signature";
export const SIGNATURE_TOLERANCE_SECONDS = 300;

export interface MpiEvent {
  event_id: string;
  event_type: "mpi.published" | "mpi.withdrawn";
  tenant_id: string;
  vin: string;
  inspection_id: string;
  occurred_at: string;
  expires_at?: string | null;
  payload?: AutofilmMpiPayload | null;
}

export interface IngestDeps {
  secret: string | undefined;
  nowSeconds: () => number;
  rpc: (args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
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

export async function handleMpiIngest(method: string, signature: string | null, rawBody: string, deps: IngestDeps): Promise<IngestResult> {
  if (method !== "POST") return { status: 405, body: { error: "method_not_allowed" } };
  if (!deps.secret) return { status: 503, body: { error: "not_configured" } };
  const sig = await verifySignature(signature, rawBody, deps.secret, deps.nowSeconds());
  if (sig !== "ok") return { status: 401, body: { error: `signature_${sig}` } };

  let e: MpiEvent;
  try { e = JSON.parse(rawBody); } catch { return { status: 400, body: { error: "invalid_json" } }; }
  const problems: string[] = [];
  if (!e || typeof e !== "object") return { status: 400, body: { error: "invalid_body" } };
  if (typeof e.event_id !== "string" || !e.event_id.trim() || e.event_id.length > 200) problems.push("event_id_invalid");
  if (e.event_type !== "mpi.published" && e.event_type !== "mpi.withdrawn") problems.push("event_type_invalid");
  if (typeof e.tenant_id !== "string" || !UUID.test(e.tenant_id)) problems.push("tenant_id_invalid");
  if (typeof e.vin !== "string" || !/^[A-HJ-NPR-Z0-9]{17}$/.test(e.vin)) problems.push("vin_invalid");
  if (typeof e.inspection_id !== "string" || !e.inspection_id.trim()) problems.push("inspection_id_invalid");
  if (!isIso(e.occurred_at)) problems.push("occurred_at_invalid");
  if (e.expires_at != null && !isIso(e.expires_at)) problems.push("expires_at_invalid");

  let view: ReturnType<typeof publicMpiView> = null;
  let approvedAt: string | null = null;
  if (e.event_type === "mpi.published" && problems.length === 0) {
    const p = e.payload;
    if (!p) problems.push("payload_missing");
    else {
      const v = validateAutofilmMpi(p, e.vin);
      if (!v.ok) problems.push(...v.problems);
      if (p.inspectionId !== e.inspection_id) problems.push("inspection_id_mismatch");
      view = problems.length ? null : publicMpiView(p, e.vin);
      approvedAt = p.publicApproval?.approvedAt ?? null;
    }
  }
  if (problems.length) return { status: 422, body: { error: "contract_violation", problems } };

  const { data, error } = await deps.rpc({
    p_event_id: e.event_id, p_event_type: e.event_type, p_tenant: e.tenant_id, p_vin: e.vin,
    p_inspection_id: e.inspection_id, p_occurred_at: e.occurred_at, p_view: view,
    p_approved_at: approvedAt, p_expires_at: e.expires_at ?? null,
  });
  if (error) return { status: 503, body: { error: "store_unavailable" } };
  const r = (data || {}) as { outcome?: string; duplicate?: boolean };
  const outcome = r.outcome || "unknown";
  const status = outcome.startsWith("rejected_") || outcome === "event_id_reused" ? 422 : 200;
  return { status, body: { outcome, duplicate: !!r.duplicate, event_id: e.event_id } };
}
