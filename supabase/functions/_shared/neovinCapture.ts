// Raw NeoVIN / MarketCheck decode capture.
//
// Every successful JSON response is archived to neovin_snapshots the moment it
// is parsed, before any probe, selection or extraction, and the capture
// reports what actually happened: stored, deduplicated against an identical
// earlier response, or failed. A failed capture is never folded into success:
// the caller marks the sheet capture_status "failed" and never reports the
// decode as persisted. No Deno globals: marketcheck-specs runs it, vitest
// proves it.

// deno-lint-ignore no-explicit-any
type Admin = any;

export type RequestTier = "neovin_strict" | "neovin_include_generic" | "basic_decoder";
export type CaptureStatus = "stored" | "deduplicated" | "failed";

/** Query parameters that carry credentials. Matched case-insensitively. */
export const SECRET_PARAMS = ["api_key", "apikey", "key", "token", "access_token", "secret"] as const;

const SECRET_PARAM_RE = new RegExp(
  `(^|[?&;\\s"'(,])(${SECRET_PARAMS.join("|")})=([^&#\\s"')]*)`,
  "gi",
);

/**
 * The one redaction used for every persisted URL, log line and error string:
 * masks the value of every credential parameter (not only the first) and any
 * bearer token.
 */
export function redactSecrets(text: unknown): string {
  return String(text ?? "")
    .replace(SECRET_PARAM_RE, (_m, lead: string, name: string) => `${lead}${name}=***`)
    .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1***");
}

/** The request URL with every credential parameter removed, for storage and responses. */
export function sanitizeEndpoint(url: string): string {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) {
      if ((SECRET_PARAMS as readonly string[]).includes(k.toLowerCase())) u.searchParams.delete(k);
    }
    return redactSecrets(u.toString());
  } catch {
    return redactSecrets(url);
  }
}

/** Which request produced a response: a strict NeoVIN decode, the include_generic fallback, or the basic decoder. */
export function requestTierOf(endpoint: string | null | undefined): RequestTier | null {
  const e = String(endpoint ?? "");
  if (!e) return null;
  if (e.includes("/neovin/")) return /include_generic=true/i.test(e) ? "neovin_include_generic" : "neovin_strict";
  if (e.includes("/decode/car/")) return "basic_decoder";
  return null;
}

export async function responseTextHash(text: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface CaptureInput {
  tenantId: string | null;
  vehicleId: string | null;
  vin: string;
  /** The request URL as called; it is sanitized here before it is stored. */
  url: string;
  requestTier: RequestTier | null;
  httpStatus: number | null;
  /** The parsed JSON body. */
  payload: unknown;
  /** The exact response text that was parsed; the payload hash is taken over it. */
  responseText?: string | null;
  fetchedAt: string;
  /** Non-secret metadata about the request (caller, attempt index). */
  context?: Record<string, unknown>;
}

export interface CaptureResult {
  status: CaptureStatus;
  snapshotId: string | null;
  payloadHash: string;
  endpoint: string;
  requestTier: RequestTier | null;
  fetchedAt: string;
  errorCode?: string;
  /** Redacted. */
  error?: string;
}

const errText = (e: unknown): string => {
  const o = (e && typeof e === "object" ? e : {}) as { message?: unknown; details?: unknown; hint?: unknown };
  const parts = [o.message ?? (typeof e === "string" ? e : String(e ?? "")), o.details, o.hint].filter((x) => x != null && x !== "");
  return redactSecrets(parts.join(" ")).slice(0, 300);
};

async function findExisting(admin: Admin, tenantId: string | null, vin: string, hash: string): Promise<{ id: string | null; error?: unknown }> {
  let q = admin.from("neovin_snapshots").select("id").eq("vin", vin).eq("payload_hash", hash);
  q = tenantId ? q.eq("tenant_id", tenantId) : q.is("tenant_id", null);
  const { data, error } = await q.order("fetched_at", { ascending: true }).limit(1);
  if (error) return { id: null, error };
  const row = Array.isArray(data) ? data[0] : data;
  return { id: row && typeof row.id === "string" ? row.id : null };
}

/**
 * Archives one decode response. The payload hash is SHA-256 over the response
 * text exactly as received and parsed (falling back to JSON.stringify of the
 * payload only when no text is supplied, recorded in capture_context). The
 * payload column is JSONB: it keeps the JSON content, not the exact HTTP bytes
 * or key order, which is why the hash is taken over the text and not over the
 * stored value. Identical responses dedupe on (tenant_id, vin, payload_hash);
 * a null tenant is matched with IS NULL because the unique index treats nulls
 * as distinct.
 */
export async function captureNeovinResponse(admin: Admin, input: CaptureInput): Promise<CaptureResult> {
  const hashBasis = typeof input.responseText === "string" ? "response_text" : "json_stringify";
  const text = typeof input.responseText === "string" ? input.responseText : JSON.stringify(input.payload ?? null);
  const payloadHash = await responseTextHash(text);
  const endpoint = sanitizeEndpoint(input.url);
  const base = { payloadHash, endpoint, requestTier: input.requestTier, fetchedAt: input.fetchedAt };
  const failed = (errorCode: string, e: unknown): CaptureResult => ({ ...base, status: "failed", snapshotId: null, errorCode, error: errText(e) });
  const deduplicated = (id: string): CaptureResult => ({ ...base, status: "deduplicated", snapshotId: id });
  const resolveExisting = async (why: string): Promise<CaptureResult> => {
    const found = await findExisting(admin, input.tenantId, input.vin, payloadHash);
    if (found.id) return deduplicated(found.id);
    return failed(found.error ? "dedupe_lookup_failed" : "capture_unconfirmed", found.error ?? `${why}; no existing snapshot found`);
  };

  try {
    if (!input.tenantId) {
      const found = await findExisting(admin, null, input.vin, payloadHash);
      if (found.error) return failed("dedupe_lookup_failed", found.error);
      if (found.id) return deduplicated(found.id);
    }
    const payload = input.payload;
    const row = {
      tenant_id: input.tenantId,
      vehicle_id: input.vehicleId,
      vin: input.vin,
      endpoint,
      payload,
      payload_hash: payloadHash,
      http_status: input.httpStatus,
      raw_key_count: payload && typeof payload === "object" && !Array.isArray(payload) ? Object.keys(payload).length : null,
      fetched_at: input.fetchedAt,
      request_tier: input.requestTier,
      response_bytes: new TextEncoder().encode(text).length,
      capture_context: { ...(input.context ?? {}), hash_basis: hashBasis },
    };
    let { data, error } = await admin.from("neovin_snapshots").insert(row).select("id");
    if (error && isMissingColumn(error)) {
      // Before the capture-metadata migration is applied the three new
      // columns do not exist; the response itself is still archived.
      const { request_tier: _t, response_bytes: _b, capture_context: _c, ...core } = row;
      ({ data, error } = await admin.from("neovin_snapshots").insert(core).select("id"));
    }
    if (error) {
      if (String((error as { code?: unknown }).code ?? "") === "23505") return await resolveExisting("unique violation");
      return failed(String((error as { code?: unknown }).code ?? "insert_error") || "insert_error", error);
    }
    const inserted = Array.isArray(data) ? data[0] : data;
    if (inserted && typeof inserted.id === "string") return { ...base, status: "stored", snapshotId: inserted.id };
    return await resolveExisting("insert returned no row");
  } catch (e) {
    return failed("capture_threw", e);
  }
}

const isMissingColumn = (error: unknown): boolean => {
  const e = error as { code?: unknown; message?: unknown };
  const code = String(e?.code ?? "");
  return code === "PGRST204" || code === "42703"
    || /column .*(request_tier|response_bytes|capture_context)/i.test(String(e?.message ?? ""));
};

/** build_sheet.source_snapshot for a capture (CONTRACT shape). */
export function sourceSnapshotOf(c: CaptureResult): {
  id: string | null; payload_hash: string | null; endpoint: string | null;
  request_tier: RequestTier | null; fetched_at: string | null; capture_status: CaptureStatus;
} {
  return {
    id: c.snapshotId, payload_hash: c.payloadHash, endpoint: c.endpoint,
    request_tier: c.requestTier, fetched_at: c.fetchedAt, capture_status: c.status,
  };
}

/**
 * Opens or refreshes one exception per (tenant, VIN, type). The dedupe index
 * is partial (open and in-progress rows only), which an ON CONFLICT upsert
 * cannot target, so this reads the open row and updates it or inserts.
 */
export async function raiseVehicleException(admin: Admin, row: {
  tenant_id: string; vin: string; vehicle_listing_id?: string | null; exception_type: string;
  severity: "info" | "low" | "medium" | "high" | "critical"; title: string; explanation: string;
  source_values: Record<string, unknown>; recommended_action: string;
}): Promise<boolean> {
  try {
    const { data: open, error: readErr } = await admin.from("vehicle_exceptions").select("id")
      .eq("tenant_id", row.tenant_id).eq("vin", row.vin).eq("exception_type", row.exception_type)
      .in("status", ["open", "in_progress"]).limit(1);
    if (readErr) return false;
    const existing = Array.isArray(open) ? open[0] : open;
    const patch = { ...row, explanation: redactSecrets(row.explanation) };
    const { error } = existing?.id
      ? await admin.from("vehicle_exceptions").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", existing.id)
      : await admin.from("vehicle_exceptions").insert({ ...patch, status: "open" });
    return !error;
  } catch {
    return false;
  }
}
