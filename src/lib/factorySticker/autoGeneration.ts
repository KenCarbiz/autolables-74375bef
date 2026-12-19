// Automatic factory window sticker generation for primary inventory: the
// reason vocabulary, the verdicts the intake ledger records, and the rules
// for when an automatic run may ask MarketCheck for a build sheet.
//
// An HTTP 200 from marketcheck-specs or factory-sticker-orchestrate is not a
// success. vin_decode succeeds only when a usable build sheet is saved on the
// intended listing; factory_sticker succeeds only when a usable document was
// generated or a current one reused. Everything else carries one of the codes
// below so staff can see why a sticker is pending.

export type StickerBlockerCode =
  | "policy_denied"
  | "provider_refused"
  | "rate_limited"
  | "timeout"
  | "budget_denied"
  | "missing_factory_data"
  | "persist_failed"
  | "template_unavailable"
  | "render_failed"
  | "not_eligible"
  | "not_primary_inventory";

/** Codes the existing sweeps retry on their own. The rest wait on data, an approval or a person. */
export const RETRYABLE_BLOCKERS: ReadonlySet<StickerBlockerCode> = new Set<StickerBlockerCode>([
  "policy_denied", "provider_refused", "rate_limited", "timeout", "budget_denied", "persist_failed", "render_failed",
]);

export type LedgerVerdictStatus = "succeeded" | "parked" | "failed" | "skipped";

export interface StepVerdict {
  status: LedgerVerdictStatus;
  code: StickerBlockerCode | "ok";
  detail: string;
}

/** last_error / review_reason text: the code first, so the Studio and the ledger read the same reason. */
export const blockerText = (code: StickerBlockerCode, detail: string): string =>
  `${code}: ${String(detail || "").trim() || code}`.slice(0, 500);

/**
 * A build sheet a factory sticker may be generated from: a structured NeoVIN
 * record for this VIN. A typical-for-trim (generic) match, a basic-decoder
 * answer and a facts-only sheet (warranty or colors with no equipment or
 * factory pricing, marked sticker_sufficient: false) are never usable.
 */
export function isUsableBuildSheet(sheet: unknown): boolean {
  if (!sheet || typeof sheet !== "object" || Array.isArray(sheet)) return false;
  const s = sheet as Record<string, unknown>;
  if (s.generic === true) return false;
  if (s.sticker_sufficient === false) return false;
  if (s.source === "basic_decode" || s.request_tier === "basic_decoder") return false;
  const has = (v: unknown) => Array.isArray(v) ? v.length > 0 : !!v && typeof v === "object" && Object.keys(v as object).length > 0;
  return has(s.packages) || has(s.options) || has(s.key_features) || has(s.standard) || has(s.pricing);
}

/** Maps a marketcheck-specs error field to the blocker it means. */
export function decodeErrorCode(error: unknown): StickerBlockerCode {
  const e = String(error ?? "").toLowerCase();
  if (e === "not_primary_inventory") return "not_primary_inventory";
  if (e === "policy_denied" || e === "store_policy_denied" || e === "not_configured") return "policy_denied";
  if (e === "budget_denied" || e === "account_quota") return "budget_denied";
  if (e === "provider_rate_limited" || e === "rate_limited") return "rate_limited";
  if (e === "provider_unauthorized" || e === "provider_forbidden" || e === "provider_refused") return "provider_refused";
  if (e === "provider_timeout" || e === "timeout") return "timeout";
  if (e === "persist_failed") return "persist_failed";
  return "missing_factory_data";
}

interface InvokeLike { ok: boolean; status: number; data: unknown; error?: string | null; rateLimited?: boolean }

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? v as Record<string, unknown> : {});

function transportVerdict(r: InvokeLike, fn: string): StepVerdict | null {
  if (r.rateLimited) return { status: "parked", code: "rate_limited", detail: `the platform throttled ${fn}` };
  if (r.ok) return null;
  if (r.status === 0) return { status: "parked", code: "timeout", detail: `${fn} did not answer: ${r.error ?? "network error"}` };
  return { status: "parked", code: "render_failed", detail: `${fn} answered ${r.status}: ${r.error ?? "error"}` };
}

/** The vin_decode verdict for one marketcheck-specs answer. */
export function classifyDecodeResponse(r: InvokeLike): StepVerdict {
  const t = transportVerdict(r, "marketcheck-specs");
  if (t) return t.code === "render_failed" ? { ...t, code: "missing_factory_data", status: "failed" } : t;
  const d = obj(r.data);
  const fd = obj(d.factory_data);
  if (d.ok === true && fd.usable === true && fd.saved === true) {
    const how = fd.source === "listing" ? "already saved on the listing"
      : fd.source === "snapshot" ? "restored from the saved NeoVIN response without a new purchase"
      : "decoded by NeoVIN";
    return { status: "succeeded", code: "ok", detail: `usable factory build sheet ${how} and verified on listing ${String(fd.listing_id ?? "")}`.trim() };
  }
  if (d.ok === true) {
    if (fd.usable === true && fd.saved !== true) {
      return { status: "parked", code: "persist_failed", detail: `the build sheet was decoded but could not be verified on the listing${fd.detail ? `: ${String(fd.detail)}` : ""}` };
    }
    return { status: "failed", code: "missing_factory_data", detail: `marketcheck-specs answered but returned no usable build sheet (${String(fd.reason ?? (d.buildSheet ? "generic or basic decode only" : "no build sheet"))})` };
  }
  const code = decodeErrorCode(d.error);
  const why = [d.error, d.policy_reason, d.provider_status].filter((x) => x != null && x !== "").join(", ");
  if (code === "not_primary_inventory") {
    return { status: "skipped", code, detail: `no decode bought: this is not primary inventory (${why})` };
  }
  return {
    status: RETRYABLE_BLOCKERS.has(code) || d.retryable === true ? "parked" : "failed",
    code, detail: `marketcheck-specs did not save a build sheet (${why || "no reason given"})`,
  };
}

/** The factory_sticker verdict for one factory-sticker-orchestrate answer. */
export function classifyStickerResponse(r: InvokeLike): StepVerdict {
  const t = transportVerdict(r, "factory-sticker-orchestrate");
  if (t) return t;
  const d = obj(r.data);
  const outcome = obj(d.outcome);
  if (typeof outcome.status === "string" && typeof outcome.code === "string") {
    return { status: outcome.status as LedgerVerdictStatus, code: outcome.code as StepVerdict["code"], detail: String(outcome.detail ?? "") };
  }
  if (d.document_id) {
    return { status: "succeeded", code: "ok", detail: d.reused ? `current document ${String(d.document_id)} reused` : `document ${String(d.document_id)} generated` };
  }
  const why = String(d.error ?? d.skipped ?? d.status ?? "no document");
  return { status: "parked", code: d.error ? "render_failed" : "missing_factory_data", detail: `no factory sticker document was produced (${why})` };
}

/** The orchestrator's verdict for one run, attached to its answer as `outcome`. */
export function stickerOutcome(result: Record<string, unknown>): StepVerdict {
  if (result.document_id) {
    const review = result.status === "REVIEW_REQUIRED" ? " and is held for the existing document review" : "";
    return {
      status: "succeeded", code: "ok",
      detail: result.reused ? `current document ${String(result.document_id)} reused${review}` : `document ${String(result.document_id)} generated${review}`,
    };
  }
  const code = (result.blocker_code as StickerBlockerCode | undefined)
    ?? (result.error ? "render_failed" : result.skipped === "no_build_sheet" ? "missing_factory_data" : "not_eligible");
  const detail = String(result.blocker_detail ?? result.error ?? result.skipped ?? result.status ?? code);
  if (code === "not_primary_inventory") return { status: "skipped", code, detail };
  return { status: RETRYABLE_BLOCKERS.has(code) ? "parked" : "failed", code, detail };
}

// ── When an automatic run may buy a decode ───────────────────────────

/** After a billable attempt that produced no usable sheet. */
export const ATTEMPT_COOLDOWN_MS = 24 * 3600_000;
/** After a policy, budget or provider refusal: retryable, but not on every pass. */
export const REFUSAL_COOLDOWN_MS = 6 * 3600_000;
/** After a throttle or a timeout. */
export const TRANSIENT_COOLDOWN_MS = 3600_000;

export interface SpecsOutcomeStamp { code?: unknown; at?: unknown }

export interface AutoFetchInput {
  build_sheet?: unknown;
  specs_attempts?: unknown;
  specs_attempted_at?: unknown;
  specs_last_outcome?: unknown;
}

export type AutoFetchDecision =
  | { fetch: true; reason: "no_usable_build_sheet" }
  | { fetch: false; reason: "usable_sheet_saved" | "attempt_cap_reached" | "attempt_cooldown" | "refusal_cooldown" };

export function autoFetchDecision(mc: AutoFetchInput | null | undefined, nowMs: number, maxAttempts = 3): AutoFetchDecision {
  const m = mc ?? {};
  if (isUsableBuildSheet(m.build_sheet)) return { fetch: false, reason: "usable_sheet_saved" };
  if ((Number(m.specs_attempts) || 0) >= maxAttempts) return { fetch: false, reason: "attempt_cap_reached" };
  const attemptedAt = Date.parse(String(m.specs_attempted_at ?? ""));
  if (Number.isFinite(attemptedAt) && nowMs - attemptedAt < ATTEMPT_COOLDOWN_MS) return { fetch: false, reason: "attempt_cooldown" };
  const last = obj(m.specs_last_outcome) as SpecsOutcomeStamp;
  const lastAt = Date.parse(String(last.at ?? ""));
  if (Number.isFinite(lastAt)) {
    const code = decodeErrorCode(last.code);
    const wait = code === "rate_limited" || code === "timeout" ? TRANSIENT_COOLDOWN_MS
      : RETRYABLE_BLOCKERS.has(code) ? REFUSAL_COOLDOWN_MS : 0;
    if (nowMs - lastAt < wait) return { fetch: false, reason: "refusal_cooldown" };
  }
  return { fetch: true, reason: "no_usable_build_sheet" };
}

// ── Which inventory may start the paid workflow ──────────────────────

export interface InventoryScopeFacts {
  listingArchived: boolean;
  /** The listing's own store, when it has one. */
  owningStore: { id: string; isPrimary: boolean; active: boolean } | null;
  /** A store whose feed carries this VIN, for a listing that names no store. */
  feedStore: { id: string; isPrimary: boolean; active: boolean } | null;
}

export type InventoryScope =
  | { primary: true; scope: "primary_store" | "tenant_inventory"; storeId: string | null }
  | { primary: false; scope: "archived" | "secondary_store" | "inactive_store"; storeId: string | null };

/**
 * Primary inventory is a listing of the tenant's primary inventory store, or
 * a legacy tenant listing that no store's feed claims. A listing owned by, or
 * whose VIN is carried by, a secondary or shared store never starts the paid
 * workflow.
 */
export function decideInventoryScope(f: InventoryScopeFacts): InventoryScope {
  if (f.listingArchived) return { primary: false, scope: "archived", storeId: f.owningStore?.id ?? null };
  const store = f.owningStore ?? f.feedStore;
  if (!store) return { primary: true, scope: "tenant_inventory", storeId: null };
  if (!store.active) return { primary: false, scope: "inactive_store", storeId: store.id };
  if (!store.isPrimary) return { primary: false, scope: "secondary_store", storeId: store.id };
  return { primary: true, scope: "primary_store", storeId: store.id };
}

/**
 * Automatic runs that may buy a missing decode. Only the sticker sweep's
 * paced, budgeted, single-runner loop: intake dispatches marketcheck-specs
 * itself just before the sticker call, and the hourly resync and nightly
 * reconcile call the orchestrator with a 20s timeout a NeoVIN decode can
 * outlast. Those runs generate from saved data and leave the purchase to
 * the sweep. A run started by a person carries its own permission check.
 */
export const AUTOMATIC_REASONS: ReadonlySet<string> = new Set([
  "nightly_sweep", "primary_intake", "feed_apply",
]);
