// Pure decisions for record-engagement, kept free of Deno and Supabase imports so vitest runs the
// exact code the edge function runs. Outcome names match the Analytics 2.0 contract (AutoFilm
// docs/analytics-2/RECEIPT-ARCHITECTURE.md): stored, duplicate_confirmed, suppressed_by_policy,
// partial, rejected, retryable_failure. The browser maps a reply to an outcome from these fields only.

export interface ResolvedListing {
  id: string;
  tenant_id: string;
  store_id: string | null;
  vin: string | null;
  stock_number: string | null;
}

export type Resolution =
  | { ok: true; listing: ResolvedListing }
  | { ok: false; reason: "vehicle_not_resolved" | "ambiguous_vehicle" | "vehicle_mismatch" };

type Claim = { vehicle_id?: unknown; vin?: unknown; tenant_id?: unknown; store_id?: unknown };

const clean = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** A vehicle id names one listing. A VIN alone is accepted only when exactly one published listing
 *  carries it after the client's own tenant/store claim narrows the candidates: the same VIN can sit
 *  in two rooftops, and picking the first would write one rooftop's customer into another's file. */
export function resolveVehicle(
  e: Claim,
  byId: Map<string, ResolvedListing>,
  byVin: Map<string, ResolvedListing[]>,
): Resolution {
  const id = clean(e.vehicle_id);
  const vin = clean(e.vin).toUpperCase();
  if (id) {
    const hit = byId.get(id);
    if (!hit) return { ok: false, reason: "vehicle_not_resolved" };
    if (vin && hit.vin && hit.vin.toUpperCase() !== vin) return { ok: false, reason: "vehicle_mismatch" };
    return { ok: true, listing: hit };
  }
  if (!vin) return { ok: false, reason: "vehicle_not_resolved" };
  const tenant = clean(e.tenant_id);
  const store = clean(e.store_id);
  const candidates = (byVin.get(vin) ?? []).filter(
    (l) => (!tenant || l.tenant_id === tenant) && (!store || l.store_id === store),
  );
  if (candidates.length === 0) return { ok: false, reason: "vehicle_not_resolved" };
  const rooftops = new Set(candidates.map((l) => `${l.tenant_id}|${l.store_id ?? ""}`));
  if (candidates.length > 1 || rooftops.size > 1) return { ok: false, reason: "ambiguous_vehicle" };
  return { ok: true, listing: candidates[0] };
}

const EVENT_ID_RE = /^[A-Za-z0-9_-]{8,100}$/;

export function cleanEventId(v: unknown): string | null {
  return typeof v === "string" && EVENT_ID_RE.test(v) ? v : null;
}

/** Server-scoped identity. Tenant and vehicle come from the resolved listing, never from the client,
 *  so a client cannot collide with, or probe, another rooftop's events by choosing an id. */
export function ingestKey(listing: ResolvedListing, sessionId: string, eventId: string): string {
  return `alv1:${listing.tenant_id}:${listing.id}:${sessionId.slice(0, 120)}:${eventId}`;
}

export type EventResult =
  | { eventId: string | null; outcome: "stored" | "duplicate_confirmed" | "suppressed_by_policy" }
  | { eventId: string | null; outcome: "rejected"; reason: string };

export interface BatchReply {
  status: number;
  body: Record<string, unknown>;
}

/** One reply for the whole batch. `event_stored` is true only when every event is kept (stored or a
 *  verified duplicate); anything else says so, and the page never counts it as stored. */
export function summarizeBatch(results: EventResult[]): BatchReply {
  const n = (o: EventResult["outcome"]) => results.filter((r) => r.outcome === o).length;
  const stored = n("stored");
  const duplicate = n("duplicate_confirmed");
  const suppressed = n("suppressed_by_policy");
  const rejected = n("rejected");
  const kept = stored + duplicate;
  const detail = results.slice(0, 20).map((r) => ({
    event_id: r.eventId,
    outcome: r.outcome,
    ...(r.outcome === "rejected" ? { reason: r.reason } : {}),
  }));
  const counts = { inserted: stored, duplicates: duplicate, suppressed_count: suppressed, rejected_count: rejected, results: detail };

  if (results.length === 0) return { status: 422, body: { ok: false, outcome: "rejected", event_stored: false, ...counts } };
  if (rejected > 0 && kept === 0 && suppressed === 0) {
    return { status: 422, body: { ok: false, outcome: "rejected", event_stored: false, ...counts } };
  }
  if (rejected > 0) {
    return { status: 200, body: { ok: true, outcome: "partial", event_stored: false, retry: false, ...counts } };
  }
  if (kept === 0) {
    return { status: 200, body: { ok: true, outcome: "suppressed_by_policy", suppressed: true, event_stored: false, ...counts } };
  }
  if (stored === 0 && suppressed === 0) {
    return { status: 200, body: { ok: true, outcome: "duplicate_confirmed", duplicate: true, event_stored: true, ...counts } };
  }
  return { status: 200, body: { ok: true, outcome: "stored", event_stored: true, ...counts } };
}

export const RETRYABLE_REPLY: BatchReply = {
  status: 503,
  body: { ok: false, outcome: "retryable_failure", error: "not_stored", event_stored: false },
};

export const RATE_LIMITED_REPLY: BatchReply = {
  status: 429,
  body: { ok: false, outcome: "retryable_failure", error: "rate_limited", event_stored: false },
};
