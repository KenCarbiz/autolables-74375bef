// Client for the shared instant-vin edge function, contract "instant-vin/1".
//
// The server is the authority: it checks the caller, the rooftop switches,
// the tenant's inventory and the pull allowance, and it draws the sticker.
// This module only builds requests, reads answers and refuses anything that
// does not carry the contract it was written against. Every field added after
// the first release (session, session_expires_at, data_revision, detail,
// retry hints) is optional, so an answer from a server without them still
// reads. A sticker already on screen is redrawn, printed or shared by
// presenting its decode session again, which never buys a second decode.

export const INSTANT_VIN_CONTRACT = "instant-vin/1";
export const INSTANT_VIN_FUNCTION = "instant-vin";

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const known = (v: unknown): string | null => (isObj(v) && v.status === "available" ? str(v.value) : null);
const int = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);

// ---------------------------------------------------------------------------
// Wire types. These mirror supabase/functions/instant-vin/contract.ts; the
// suite reads data/instant-vin/v1 through them so a drift fails a test.

export type Availability<T> = { status: "available"; value: T } | { status: "missing"; reason: string };
export type InstantVinIdentityKey = "year" | "make" | "model" | "trim" | "version" | "body" | "engine" | "transmission" | "drivetrain" | "fuel_type";

export interface InstantVinItem { code: string | null; name: string; msrp_cents: number | null; kind: "option" | "package"; contents: string[] }

export const INSTANT_VIN_RESULT_STATES = ["complete", "partial", "unsupported", "unavailable"] as const;
export type InstantVinResultState = typeof INSTANT_VIN_RESULT_STATES[number];

export interface InstantVinResult {
  contract: typeof INSTANT_VIN_CONTRACT;
  vin: string;
  state: InstantVinResultState;
  generated_at: string;
  document_label: string;
  disclosure: string;
  identity: Partial<Record<InstantVinIdentityKey, Availability<string>>>;
  colors: { exterior?: Availability<{ name: string; code: string | null }>; interior?: Availability<{ name: string; code: string | null }> };
  installed: InstantVinItem[];
  unverified_options: string[];
  standard_equipment_count: number;
  pricing: {
    currency: "USD";
    base_msrp_cents: number | null;
    options_total_cents: number | null;
    destination_cents: number | null;
    stated_total_cents: number | null;
    calculated_total_cents: number | null;
    reconciliation: string;
    reasons: string[];
  };
  epa: { status: string; reason?: string; label_basis?: string; record?: Json };
  nhtsa: { status: string; reason?: string; ratings?: Json; vehicle_ids?: number[]; evidence?: string };
  template: { status: string; reason?: string; template_key?: string | null; layout_family?: string; theme_version?: string; approved_master?: boolean };
  provenance: {
    decode: { source: string; record_source: string | null; partial: boolean; parser_version: number; fixture: boolean };
    epa_source: string | null;
    nhtsa_source: string | null;
    nhtsa_version: string;
  };
  missing: string[];
  persisted: false;
}

/** "neovin:<12 hex>" for the decode; "local:<revision>", "live:<host>" or "none" for EPA and NHTSA; the template version. */
export interface InstantVinDataRevision { decode: string | null; epa: string | null; nhtsa: string | null; templates: string | null }

export type InstantVinWant = "preview" | "enrich" | "pdf";
export type InstantVinEnrichmentStatus = "complete" | "deferred" | "unavailable" | "not_applicable";
export interface InstantVinEnrichment { epa: InstantVinEnrichmentStatus | null; nhtsa: InstantVinEnrichmentStatus | null }
export type InstantVinSessionReuse = "issued" | "reused" | "unconfigured";

/**
 * A fresh lookup: inventory, the claim ledger, then the provider. request_id is
 * the claim's idempotency key (one per person's action, reused on its retries);
 * confirm_repurchase is sent only after a person explicitly agreed to buy again.
 * store_id names the store (dealer_stores.id) the scan is for; a tenant with
 * more than one active store must send it (STORE-CONTRACT.md).
 */
export type InstantVinLookupRequest = {
  mode?: "lookup"; vin: string; tenant_id: string; entry_kind?: "vin"; want?: "preview" | "pdf"; session?: undefined;
  request_id?: string; confirm_repurchase?: true; store_id?: string;
};
/** Everything after the first answer: the decode session alone, which buys nothing. It names the same store. */
export type InstantVinSessionRequest = { mode?: undefined; vin: string; tenant_id: string; session: string; want: InstantVinWant; store_id?: string };
export type InstantVinRequest = InstantVinLookupRequest | InstantVinSessionRequest;

export interface InstantVinWireAnswer { status: number | null; data: unknown }
export type InstantVinTransport = (body: InstantVinRequest, options?: { signal?: AbortSignal }) => Promise<InstantVinWireAnswer>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A dealer_stores.id as the server reads it: strict 8-4-4-4-12 hex, lower-cased; anything else is null. */
export const normalizeStoreId = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  return UUID.test(s) ? s : null;
};

const storeField = (storeId: string | null | undefined): { store_id?: string } => {
  const id = normalizeStoreId(storeId);
  return id ? { store_id: id } : {};
};

/** The first lookup of a VIN: the preview only, so the drawing arrives as early as the server can make it. */
export const previewLookup = (
  vin: string, tenantId: string, opts: { requestId?: string | null; confirmRepurchase?: boolean; storeId?: string | null } = {},
): InstantVinLookupRequest => ({
  vin, tenant_id: tenantId, want: "preview",
  ...(opts.requestId ? { request_id: opts.requestId } : {}),
  ...(opts.confirmRepurchase === true ? { confirm_repurchase: true as const } : {}),
  ...storeField(opts.storeId),
});

/** Everything after the first answer: the held session is the only input, so nothing is bought. */
export const sessionRequest = (vin: string, tenantId: string, session: string, want: InstantVinWant, storeId?: string | null): InstantVinSessionRequest =>
  ({ vin, tenant_id: tenantId, session, want, ...storeField(storeId) });

/** A v4 uuid for the claim ledger's request_id. */
export function newRequestId(): string {
  const c = typeof globalThis.crypto !== "undefined" ? globalThis.crypto : undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const isRequestId = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

// ---------------------------------------------------------------------------
// Reading an answer.

export interface InstantVinSticker { previewSvg: string | null; pdfBase64: string | null; pages: number | null }
export interface InstantVinReuse { token: string; expiresAt: string | null }

/** What the screen can tell a person about a refusal. Derived from state, reason and detail together. */
export type InstantVinRefusal =
  | "invalid_vin" | "stock_entry" | "unauthorized" | "disabled" | "not_configured" | "emergency_stop"
  | "budget" | "duplicate_recent_pull" | "in_flight" | "inventory_match" | "inventory_ambiguous"
  | "inventory_unconfirmed" | "unsupported" | "provider_unavailable" | "cancelled"
  | "reuse_unavailable" | "reuse_invalid" | "reuse_expired" | "reuse_tenant_mismatch"
  | "store_required" | "store_not_in_tenant" | "store_not_enabled" | "unknown";

export type InstantVinAnswer =
  | {
    kind: "result";
    mode: "lookup" | "render";
    httpStatus: number | null;
    /** The result's own completeness, also for a render answer whose envelope says "ready". */
    state: InstantVinResultState;
    result: InstantVinResult;
    sticker: InstantVinSticker | null;
    reuse: InstantVinReuse | null;
    dataRevision: InstantVinDataRevision | null;
    timings: Record<string, number> | null;
    /** Whether EPA and NHTSA were answered in time; "deferred" asks for want="enrich". Null from a server without it. */
    enrichment: InstantVinEnrichment | null;
    sessionReuse: InstantVinSessionReuse | null;
    want: InstantVinWant | null;
    /** The store the server says it answered for, when it says. */
    storeId: string | null;
  }
  | {
    kind: "refusal";
    mode: "lookup" | "render";
    httpStatus: number | null;
    state: string;
    reason: string;
    detail: string | null;
    refusal: InstantVinRefusal;
    retryAfterSeconds: number | null;
    retryAfterMs: number | null;
    /** The claim ledger will sell this VIN again only with confirm_repurchase. */
    repurchaseRequiresConfirmation: boolean;
    want: InstantVinWant | null;
  }
  | {
    kind: "broken";
    mode: "lookup" | "render";
    httpStatus: number | null;
    why: "contract_mismatch" | "malformed" | "vin_mismatch" | "store_mismatch" | "no_answer" | "not_deployed";
  };

// The decode session's refusals, read as the screen's reuse refusals.
const SESSION_REFUSALS: Record<string, InstantVinRefusal> = {
  session_invalid: "reuse_invalid", session_malformed: "reuse_invalid", session_wrong_vin: "reuse_invalid",
  session_expired: "reuse_expired", session_unconfigured: "reuse_unavailable", session_missing: "reuse_unavailable",
  session_wrong_store: "reuse_invalid",
};

const STORE_REFUSALS: Record<string, InstantVinRefusal> = {
  store_required: "store_required", store_not_in_tenant: "store_not_in_tenant", store_not_enabled: "store_not_enabled",
};

export function classifyRefusal(state: string, reason: string, detail: string | null, mode: "lookup" | "render"): InstantVinRefusal {
  const words = `${reason} ${detail ?? ""}`.toLowerCase();
  const has = (token: string) => new RegExp(`(^|[^a-z_])(pull_|claim_)?${token}($|[^a-z_])`).test(words);
  if (SESSION_REFUSALS[reason]) return SESSION_REFUSALS[reason];
  if (STORE_REFUSALS[reason]) return STORE_REFUSALS[reason];
  for (const r of ["reuse_unavailable", "reuse_invalid", "reuse_expired", "reuse_tenant_mismatch"] as const) if (has(r)) return r;
  // A server that predates render mode reads the request as a lookup with no VIN.
  if (mode === "render" && state === "candidate") return "reuse_unavailable";
  // The pull ledger's own reason is more specific than the envelope's, so it is read first.
  if (has("emergency_stop")) return "emergency_stop";
  if (["duplicate_recent_pull", "recently_decoded", "charge_uncertain"].some(has)) return "duplicate_recent_pull";
  if (["in_flight", "decode_in_flight"].some(has)) return "in_flight";
  if (["daily_cap", "tenant_daily_cap", "monthly_cap", "tenant_monthly_cap", "employee_daily_cap"].some(has)) return "budget";
  if (["not_authorized", "tenant_not_authorized", "rooftop_mismatch", "product_disabled", "sister_app_disabled"].some(has)) return "disabled";
  if (has("not_configured")) return "not_configured";
  if (["budget_refused", "budget_exhausted"].some(has)) return "budget";
  if (state === "candidate") return "invalid_vin";
  if (state === "confirmed_miss" && has("stock_entry")) return "stock_entry";
  if (state === "unauthorized") return "unauthorized";
  if (state === "cancelled") return "cancelled";
  if (state === "match") return "inventory_match";
  if (state === "ambiguous_match") return "inventory_ambiguous";
  if (state === "lookup_failure") return "inventory_unconfirmed";
  if (state === "disabled" || has("disabled")) return "disabled";
  if (state === "unsupported" || has("provider_unsupported")) return "unsupported";
  if (state === "unavailable") return "provider_unavailable";
  return "unknown";
}

const retryAfter = (body: Json, now: number): number | null => {
  const seconds = int(body.retry_after_seconds);
  if (seconds !== null && seconds >= 0) return seconds;
  const ms = typeof body.retry_after_ms === "number" && Number.isFinite(body.retry_after_ms) ? body.retry_after_ms : null;
  if (ms !== null && ms >= 0) return Math.ceil(ms / 1000);
  const at = str(body.retry_at);
  const when = at ? Date.parse(at) : NaN;
  return Number.isFinite(when) ? Math.max(0, Math.ceil((when - now) / 1000)) : null;
};

const retryAfterMs = (body: Json): number | null => {
  const ms = typeof body.retry_after_ms === "number" && Number.isFinite(body.retry_after_ms) && body.retry_after_ms >= 0 ? Math.round(body.retry_after_ms) : null;
  if (ms !== null) return ms;
  const seconds = int(body.retry_after_seconds);
  return seconds !== null && seconds >= 0 ? seconds * 1000 : null;
};

const ENRICHMENT = new Set<string>(["complete", "deferred", "unavailable", "not_applicable"]);
const readEnrichment = (v: unknown): InstantVinEnrichment | null => {
  if (!isObj(v)) return null;
  const pick = (x: unknown) => (typeof x === "string" && ENRICHMENT.has(x) ? (x as InstantVinEnrichmentStatus) : null);
  const out = { epa: pick(v.epa), nhtsa: pick(v.nhtsa) };
  return out.epa || out.nhtsa ? out : null;
};
const readWant = (v: unknown): InstantVinWant | null => (v === "preview" || v === "enrich" || v === "pdf" ? v : null);
const readReuse = (v: unknown): InstantVinSessionReuse | null => (v === "issued" || v === "reused" || v === "unconfigured" ? v : null);

const RESULT_STATE_SET = new Set<string>(INSTANT_VIN_RESULT_STATES);

function readResult(v: unknown): InstantVinResult | null {
  if (!isObj(v) || v.contract !== INSTANT_VIN_CONTRACT) return null;
  if (!str(v.vin) || !RESULT_STATE_SET.has(String(v.state)) || !isObj(v.identity) || !isObj(v.pricing)) return null;
  const arr = <T>(x: unknown): T[] => (Array.isArray(x) ? (x as T[]) : []);
  const prov = isObj(v.provenance) ? v.provenance : {};
  const decode = isObj(prov.decode) ? prov.decode : {};
  return {
    ...(v as unknown as InstantVinResult),
    installed: arr<InstantVinItem>(v.installed),
    unverified_options: arr<string>(v.unverified_options),
    missing: arr<string>(v.missing),
    colors: isObj(v.colors) ? (v.colors as InstantVinResult["colors"]) : {},
    epa: isObj(v.epa) ? (v.epa as InstantVinResult["epa"]) : { status: "not_requested" },
    nhtsa: isObj(v.nhtsa) ? (v.nhtsa as InstantVinResult["nhtsa"]) : { status: "not_requested" },
    template: isObj(v.template) ? (v.template as InstantVinResult["template"]) : { status: "unsupported" },
    provenance: {
      decode: {
        source: str(decode.source) ?? "unknown", record_source: str(decode.record_source),
        partial: decode.partial === true, parser_version: int(decode.parser_version) ?? 0, fixture: decode.fixture === true,
      },
      epa_source: str(prov.epa_source), nhtsa_source: str(prov.nhtsa_source), nhtsa_version: str(prov.nhtsa_version) ?? "",
    },
  };
}

function readRevision(v: unknown): InstantVinDataRevision | null {
  if (!isObj(v)) return null;
  const rev = { decode: str(v.decode), epa: str(v.epa), nhtsa: str(v.nhtsa), templates: str(v.templates) };
  return Object.values(rev).some((x) => x !== null) ? rev : null;
}

function readTimings(v: unknown): Record<string, number> | null {
  if (!isObj(v)) return null;
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v)) if (typeof n === "number" && Number.isFinite(n)) out[k] = n;
  return Object.keys(out).length ? out : null;
}

/**
 * One answer from instant-vin, read without trusting it. expect.vin is the
 * VIN that was asked about: a result for any other VIN is refused, so a
 * mixed-up answer can never put one car's sticker on another's screen.
 * expect.storeId is the store the request named: a result that says it was
 * answered for another store is refused the same way.
 */
export function parseInstantVinAnswer(answer: InstantVinWireAnswer, expect: { mode: "lookup" | "render"; vin?: string; now?: number; storeId?: string | null }): InstantVinAnswer {
  const { mode } = expect;
  const httpStatus = answer.status;
  const body = answer.data;
  if (!isObj(body)) {
    return { kind: "broken", mode, httpStatus, why: httpStatus === 404 ? "not_deployed" : "no_answer" };
  }
  if (body.contract !== INSTANT_VIN_CONTRACT) return { kind: "broken", mode, httpStatus, why: "contract_mismatch" };
  const state = str(body.state) ?? "";
  if (body.result !== undefined && body.result !== null) {
    const result = readResult(body.result);
    if (!result || !(RESULT_STATE_SET.has(state) || state === "ready")) return { kind: "broken", mode, httpStatus, why: "malformed" };
    if (expect.vin && result.vin.toUpperCase() !== expect.vin.toUpperCase()) return { kind: "broken", mode, httpStatus, why: "vin_mismatch" };
    const echoed = body.store_id === undefined || body.store_id === null ? null : normalizeStoreId(body.store_id) ?? "unreadable";
    const asked = normalizeStoreId(expect.storeId);
    if (asked && echoed !== null && echoed !== asked) return { kind: "broken", mode, httpStatus, why: "store_mismatch" };
    const s = isObj(body.sticker) ? body.sticker : null;
    const token = str(body.session) ?? str(body.reuse_token);
    return {
      kind: "result", mode, httpStatus,
      state: state === "ready" ? result.state : (state as InstantVinResultState),
      result,
      sticker: s ? { previewSvg: str(s.preview_svg), pdfBase64: str(s.pdf_base64), pages: int(s.pages) } : null,
      reuse: token ? { token, expiresAt: str(body.session_expires_at) ?? str(body.reuse_expires_at) } : null,
      dataRevision: readRevision(body.data_revision),
      timings: readTimings(body.timings_ms),
      enrichment: readEnrichment(body.enrichment),
      sessionReuse: readReuse(body.session_reuse),
      want: readWant(body.want),
      storeId: echoed === "unreadable" ? null : echoed,
    };
  }
  if (!state) return { kind: "broken", mode, httpStatus, why: "malformed" };
  const reason = str(body.reason) ?? "";
  const detail = str(body.detail);
  return {
    kind: "refusal", mode, httpStatus, state, reason, detail,
    refusal: classifyRefusal(state, reason, detail, mode),
    retryAfterSeconds: retryAfter(body, expect.now ?? Date.now()),
    retryAfterMs: retryAfterMs(body),
    repurchaseRequiresConfirmation: body.repurchase_requires_confirmation === true,
    want: readWant(body.want),
  };
}

/** True when the answer carries a drawing a person may be shown. */
export const drawable = (a: Extract<InstantVinAnswer, { kind: "result" }>): boolean =>
  !!a.sticker?.previewSvg && (a.state === "complete" || a.state === "partial");

export interface InvokeLike {
  (name: string, options: { body: InstantVinRequest; signal?: AbortSignal }): Promise<{ data: unknown; error: unknown }>;
}

/**
 * supabase.functions.invoke as a transport. A refusal arrives as an HTTP
 * error whose body is still the contract's answer, so it is read back.
 */
export function invokeTransport(invoke: InvokeLike): InstantVinTransport {
  return async (body, options) => {
    const { data, error } = await invoke(INSTANT_VIN_FUNCTION, { body, signal: options?.signal });
    if (!error) return { data, status: 200 };
    const ctx = isObj(error) && "context" in error ? (error as { context: unknown }).context : null;
    const refused = typeof Response !== "undefined" && ctx instanceof Response ? ctx : null;
    if (!refused) throw error instanceof Error ? error : new Error("instant_vin_request_failed");
    return { data: await refused.clone().json().catch(() => null), status: refused.status };
  };
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------------------------------------------------------------------------
// The short read-out the /scan page shows under a decoded VIN.

export interface InstantVinPriceRow {
  key: string;
  label: string;
  value: string;
}

export interface InstantVinView {
  vin: string;
  completeness: "complete" | "partial" | "unsupported" | "unavailable";
  title: string;
  note: string;
  priceRows: InstantVinPriceRow[];
  pricingNote: string;
  epaLine: string;
  safetyLine: string;
  label: string;
  disclosure: string | null;
  imageSrc: string | null;
}

export function centsToDollars(cents: unknown): string | null {
  if (typeof cents !== "number" || !Number.isInteger(cents)) return null;
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toLocaleString("en-US");
  const frac = abs % 100;
  return (cents < 0 ? "-$" : "$") + whole + (frac ? "." + String(frac).padStart(2, "0") : "");
}

export function epaLine(epa: unknown): string {
  if (isObj(epa) && epa.status === "matched" && isObj(epa.record)) {
    const r = epa.record;
    const part = (v: unknown, word: string) => (typeof v === "number" && v ? `${v} ${word}` : null);
    const mpg = [part(r.city, "city"), part(r.highway, "highway"), part(r.combined, "combined")].filter(Boolean).join(" / ");
    return mpg ? `${mpg} MPG (EPA, fueleconomy.gov, current estimate)` : "EPA record matched; no MPG figures on it.";
  }
  if (isObj(epa) && epa.status === "ambiguous") return "EPA fuel economy: more than one EPA record fits this vehicle, so none is shown.";
  if (isObj(epa) && epa.status === "source_unavailable") return "EPA fuel economy: fueleconomy.gov did not answer.";
  return "EPA fuel economy: no matching EPA record.";
}

export function safetyLine(nhtsa: unknown): string {
  if (isObj(nhtsa) && nhtsa.status === "rated" && isObj(nhtsa.ratings)) {
    const overall = nhtsa.ratings.overall;
    return typeof overall === "number"
      ? `NHTSA overall safety rating: ${overall} of 5 stars.`
      : "NHTSA has not given this vehicle an overall rating.";
  }
  if (isObj(nhtsa) && nhtsa.status === "not_rated") return "NHTSA lists this vehicle as not rated.";
  if (isObj(nhtsa) && nhtsa.status === "not_yet_available") return "NHTSA crash-test ratings are not published yet for this model year.";
  if (isObj(nhtsa) && nhtsa.status === "source_unavailable") return "NHTSA crash-test ratings: NHTSA did not answer.";
  return "NHTSA crash-test ratings: the tested variant could not be matched, so none is shown.";
}

export function vehicleTitle(result: unknown): string {
  const id = isObj(result) && isObj(result.identity) ? result.identity : {};
  const head = [known(id.year), known(id.make), known(id.model)].filter(Boolean).join(" ");
  return [head, known(id.trim)].filter(Boolean).join(" ") || "Decoded vehicle";
}

export function priceRows(result: unknown): InstantVinPriceRow[] {
  const pricing = isObj(result) && isObj(result.pricing) ? result.pricing : {};
  return (
    [
      ["base", "Base MSRP", pricing.base_msrp_cents],
      ["options", "Factory options", pricing.options_total_cents],
      ["destination", "Destination", pricing.destination_cents],
      ["total", "Total MSRP", pricing.stated_total_cents],
    ] as const
  ).flatMap(([key, label, cents]) => {
    const value = centsToDollars(cents);
    return value === null ? [] : [{ key, label, value }];
  });
}

export function pricingNote(result: unknown): string {
  const pricing = isObj(result) && isObj(result.pricing) ? result.pricing : {};
  if (centsToDollars(pricing.stated_total_cents) === null) return "The decode did not include a total MSRP.";
  return pricing.reconciliation === "MATCHED"
    ? "The total equals base MSRP, factory options and destination from the decode."
    : "The total could not be confirmed against the itemized prices. Treat it as a reference.";
}

export function readInstantVin(body: unknown, vin: string): InstantVinView | null {
  if (!isObj(body) || body.contract !== INSTANT_VIN_CONTRACT) return null;
  const state = INSTANT_VIN_RESULT_STATES.find((s) => s === body.state);
  const result = isObj(body.result) ? body.result : null;
  if (!state || !result) return null;
  if (String(result.vin ?? "").toUpperCase() !== vin.toUpperCase()) return null;

  const svg = isObj(body.sticker) ? str(body.sticker.preview_svg) : null;
  const canDraw = svg !== null && (state === "complete" || state === "partial");

  return {
    vin: vin.toUpperCase(),
    completeness: state,
    title: vehicleTitle(result),
    note: !canDraw
      ? "This VIN was decoded, but a build report can't be drawn for it. The details the decode returned are below."
      : state === "partial"
        ? "This VIN was decoded. Some details could not be confirmed and are marked below."
        : "This VIN was decoded. The build report below is reconstructed from the decode.",
    priceRows: priceRows(result),
    pricingNote: pricingNote(result),
    epaLine: epaLine(result.epa),
    safetyLine: safetyLine(result.nhtsa),
    label: str(result.document_label) ?? "Reconstructed factory build report",
    disclosure: str(result.disclosure),
    imageSrc: canDraw ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg) : null,
  };
}

// /scan asks once per VIN, tenant and store in a page load: a later decode of the same
// VIN shows the answer already held, or joins the one still on its way, so the
// page never buys the same decode twice. Nothing is kept past the page.
const offFor = new Set<string>();
const asked = new Map<string, Promise<InstantVinView | null>>();
export const resetInstantVinSwitch = () => {
  offFor.clear();
  asked.clear();
};

export type InstantVinInvoke = (body: { vin: string; tenant_id: string; want: "preview"; request_id: string; store_id?: string }) => Promise<{ data: unknown; status: number | null }>;

/**
 * The /scan read-out for a VIN, for the signed-in member's own tenant and the
 * store the scan is for. No tenant, no request; a store id that is given but
 * unreadable sends nothing either. storeId null: the tenant has no store on record.
 */
export async function askInstantVin(vin: string, tenantId: string | null | undefined, invoke: InstantVinInvoke, scope: { storeId: string | null }): Promise<InstantVinView | null> {
  if (!tenantId) return null;
  const storeId = scope.storeId === null ? null : normalizeStoreId(scope.storeId);
  if (scope.storeId !== null && !storeId) return null;
  const scopeKey = `${tenantId}:${storeId ?? "-"}`;
  if (offFor.has(scopeKey)) return null;
  const v = vin.toUpperCase();
  const key = `${scopeKey}:${v}`;
  const held = asked.get(key);
  if (held) return held;
  const pending = (async (): Promise<InstantVinView | null> => {
    let answer: { data: unknown; status: number | null };
    try {
      answer = await invoke({ vin: v, tenant_id: tenantId, want: "preview", request_id: newRequestId(), ...storeField(storeId) });
    } catch {
      return null;
    }
    if (answer.status === 404 || (isObj(answer.data) && answer.data.state === "disabled")) {
      offFor.add(scopeKey);
      return null;
    }
    if (storeId && isObj(answer.data) && answer.data.store_id !== undefined && answer.data.store_id !== null && normalizeStoreId(answer.data.store_id) !== storeId) return null;
    return readInstantVin(answer.data, v);
  })();
  asked.set(key, pending);
  // Only an answer worth showing is kept; a refusal may be asked again on the next decode.
  void pending.then((view) => { if (!view && asked.get(key) === pending) asked.delete(key); });
  return pending;
}
