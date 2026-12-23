// Super Admin controls for Instant VIN: the client side of the proposed claim
// ledger (instant_vin_decode_claims.sql) and its admin RPCs (20261223090100).
// Parsing, validation and verdicts only; the server repeats every check and is
// the authority. Nothing here reads the database by itself or calls a provider.

export const INSTANT_VIN_CLAIMS_PROPOSAL = "instant_vin_decode_claims.sql";
export const INSTANT_VIN_ADMIN_MIGRATION = "20261223090100";
export const INSTANT_VIN_GUARD_MIGRATION = "20261223090200";

export const INSTANT_VIN_ADMIN_RPC = {
  overview: "instant_vin_admin_overview",
  update: "instant_vin_admin_update",
  setRooftop: "instant_vin_admin_set_rooftop",
  setStore: "instant_vin_admin_set_store",
  approvePull: "instant_vin_admin_approve_pull",
  revokeApproval: "instant_vin_admin_revoke_approval",
  reconcile: "instant_vin_admin_reconcile",
} as const;

/** The same limits the SQL enforces. */
export const INSTANT_VIN_LIMITS = {
  maxCap: 100000,
  reuseWindowMaxSeconds: 86400,
  pendingTimeoutMinSeconds: 5,
  pendingTimeoutMaxSeconds: 600,
  approvalMaxMinutes: 1440,
  noteMin: 5,
  noteMax: 500,
} as const;

/** The edge function's default NeoVIN decode timeout (INSTANT_VIN_DECODE_TIMEOUT_MS). */
export const DECODE_TIMEOUT_MS = 4500;

/** Function environment switches. None is readable from the browser. */
export const INSTANT_VIN_ENV_SWITCHES: ReadonlyArray<{ name: string; label: string; detail: string }> = [
  { name: "INSTANT_VIN_MASTER", label: "Master switch", detail: "\"on\" lets the instant-vin function answer at all. Any other value refuses every lookup as disabled." },
  { name: "INSTANT_VIN_FIXTURES", label: "Synthetic fixtures", detail: "\"on\" answers from synthetic fixtures and never calls the provider." },
  { name: "INSTANT_VIN_SESSION_KEY", label: "Decode session", detail: "Seals the decode session that preview, PDF, print and share reuse, so one VIN is bought once." },
  { name: "INSTANT_VIN_REFERENCE", label: "Reference data", detail: "\"local\" reads EPA and NHTSA from the bundled government index; anything else keeps the live lookups." },
  { name: "INSTANT_VIN_SISTER_SECRET", label: "AutoFilm secret", detail: "The secret AutoFilm presents as x-lookup-secret (AUTOLABELS_LOOKUP_SECRET until it is set). Unset refuses every AutoFilm call." },
];

export type Tone = "neutral" | "success" | "warning" | "danger" | "info";
export type ApprovalMode = "automatic" | "approval_required";

export interface PullAuthorization {
  enabled: boolean;
  monthlyPullCap: number;
  perTenantMonthlyCap: number;
  dailyPullCap: number;
  reuseWindowSeconds: number;
  pendingTimeoutSeconds: number;
  productAutolabels: boolean;
  productAutofilm: boolean;
  emergencyStop: boolean;
  emergencyNote: string | null;
  emergencyAt: string | null;
  note: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface Spend {
  month: { claims: number; legacy: number; total: number; cap: number; perTenantCap: number; byProduct: { autolabels: number; autofilm: number } };
  day: { claims: number; legacy: number; total: number; cap: number };
}

export interface Percentiles { n: number; p50: number | null; p95: number | null }
export interface LatencyWindow { since: string | null; requests: Percentiles; decoded: Percentiles; reused: Percentiles; provider: Percentiles }

export interface ProviderWindow {
  since: string | null;
  total: number;
  ok: number;
  errors: number;
  refused: number;
  unrecorded: number;
  byOutcome: Record<string, number>;
  lastOkAt: string | null;
  lastErrorAt: string | null;
}
export interface ProviderHealth {
  available: boolean;
  day: ProviderWindow;
  week: ProviderWindow;
  account: { monthlyCallCap: number | null; enabled: boolean | null; monthCalls: number | null } | null;
}

export interface RooftopLedger {
  enabled: boolean;
  monthlyCap: number;
  dailyCap: number;
  perEmployeeDailyCap: number;
  autofilmEnabled: boolean;
  autofilmRooftopId: string | null;
  approvalMode: ApprovalMode;
  note: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface StoreLedger {
  enabled: boolean;
  /** 0 is no cap of the store's own; the rooftop group's caps still apply. */
  monthlyCap: number;
  dailyCap: number;
  autofilmEnabled: boolean;
  note: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

/** One dealer_stores row of a rooftop group (tenant). */
export interface StoreRow {
  storeId: string;
  name: string;
  status: "active" | "inactive";
  ledger: StoreLedger | null;
  /** In dealer_profiles.settings.instant_vin.stores; null when the rooftop has no stores list yet. */
  listed: boolean | null;
  /** What the edge lets through before the ledger equals what the ledger allows. */
  inSync: boolean;
  spend: { month: number; day: number; lastAt: string | null; monthCap: number | null; dayCap: number | null };
}

export interface RooftopRow {
  tenantId: string;
  name: string;
  isActive: boolean;
  autolabelsStatus: string | null;
  ledger: RooftopLedger | null;
  settings: { present: boolean; valid: boolean; enabled: boolean; automaticMiss: boolean; autofilm: boolean };
  inSync: boolean;
  spend: { month: number; day: number; employeeMaxDay: number; monthCap: number | null; dayCap: number | null; employeeDayCap: number | null; lastAt: string | null };
  lastClaim: { at: string; decision: string } | null;
  openApprovals: number;
  awaitingApproval: number;
  /** Every store of the group, active first. */
  stores: StoreRow[];
  activeStores: number;
  enabledStores: number;
  /** More than one active store: every lookup must name its store (store_id). */
  storeRequired: boolean;
  /** settings.instant_vin.stores: absent lets every active store through before the ledger. */
  storeList: { present: boolean; valid: boolean };
}

export interface Approval {
  id: number;
  tenantId: string;
  tenantName: string | null;
  vin: string;
  grantedBy: string | null;
  grantedAt: string | null;
  expiresAt: string | null;
  note: string | null;
  consumedAt: string | null;
  consumedClaimId: number | null;
  revokedAt: string | null;
  state: "open" | "consumed" | "revoked" | "expired";
}

export interface ApprovalRequest { tenantId: string; tenantName: string | null; vin: string; attempts: number; lastAt: string | null; openApproval: boolean }

export interface RecentClaim {
  id: number;
  at: string;
  tenantId: string;
  tenantName: string | null;
  vin: string;
  requestedVia: string;
  decision: string;
  status: string;
  repurchaseConfirmed: boolean;
  httpStatus: number | null;
  latencyMs: number | null;
  settledAt: string | null;
  settledBy: string | null;
}

export interface InstantVinAdminOverview {
  generatedAt: string | null;
  window: { timezone: string | null; monthStart: string | null; dayStart: string | null };
  authorization: PullAuthorization | null;
  functions: { claimDecode: boolean; settleClaim: boolean; authorizePullV1: boolean; adminSummary: boolean; settingsGuard: boolean };
  spend: Spend;
  decisions: { today: Record<string, number>; month: Record<string, number>; statusToday: Record<string, number>; statusMonth: Record<string, number> };
  latency: { day: LatencyWindow; week: LatencyWindow };
  provider: ProviderHealth;
  rooftops: RooftopRow[];
  rooftopsTotal: number;
  approvals: Approval[];
  approvalRequests: ApprovalRequest[];
  recentClaims: RecentClaim[];
  stalePending: number;
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const obj = (v: unknown): Json => (isObj(v) ? v : {});
const num = (v: unknown, fallback = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const bool = (v: unknown): boolean => v === true;
const counts = (v: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(obj(v))) if (typeof n === "number" && Number.isFinite(n)) out[k] = n;
  return out;
};
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObj) : []);

function parseAuthorization(v: unknown): PullAuthorization | null {
  if (!isObj(v)) return null;
  return {
    enabled: bool(v.enabled),
    monthlyPullCap: num(v.monthly_pull_cap),
    perTenantMonthlyCap: num(v.per_tenant_monthly_cap),
    dailyPullCap: num(v.daily_pull_cap),
    reuseWindowSeconds: num(v.reuse_window_seconds, 1800),
    pendingTimeoutSeconds: num(v.pending_timeout_seconds, 30),
    productAutolabels: v.product_autolabels !== false,
    productAutofilm: v.product_autofilm !== false,
    emergencyStop: bool(v.emergency_stop),
    emergencyNote: str(v.emergency_note),
    emergencyAt: str(v.emergency_at),
    note: str(v.note),
    updatedAt: str(v.updated_at),
    updatedBy: str(v.updated_by),
  };
}

const percentiles = (v: unknown): Percentiles => { const p = obj(v); return { n: num(p.n), p50: numOrNull(p.p50), p95: numOrNull(p.p95) }; };
const latencyWindow = (v: unknown): LatencyWindow => {
  const w = obj(v);
  return { since: str(w.since), requests: percentiles(w.requests), decoded: percentiles(w.decoded), reused: percentiles(w.reused), provider: percentiles(w.provider) };
};
const providerWindow = (v: unknown): ProviderWindow => {
  const w = obj(v);
  return {
    since: str(w.since), total: num(w.total), ok: num(w.ok), errors: num(w.errors), refused: num(w.refused), unrecorded: num(w.unrecorded),
    byOutcome: counts(w.by_outcome), lastOkAt: str(w.last_ok_at), lastErrorAt: str(w.last_error_at),
  };
};

function parseLedger(v: unknown): RooftopLedger | null {
  if (!isObj(v)) return null;
  return {
    enabled: bool(v.enabled),
    monthlyCap: num(v.monthly_cap),
    dailyCap: num(v.daily_cap),
    perEmployeeDailyCap: num(v.per_employee_daily_cap),
    autofilmEnabled: bool(v.autofilm_enabled),
    autofilmRooftopId: str(v.autofilm_rooftop_id),
    approvalMode: v.approval_mode === "approval_required" ? "approval_required" : "automatic",
    note: str(v.note),
    updatedAt: str(v.updated_at),
    updatedBy: str(v.updated_by),
  };
}

function parseStoreLedger(v: unknown): StoreLedger | null {
  if (!isObj(v)) return null;
  return {
    enabled: bool(v.enabled), monthlyCap: num(v.monthly_cap), dailyCap: num(v.daily_cap), autofilmEnabled: bool(v.autofilm_enabled),
    note: str(v.note), updatedAt: str(v.updated_at), updatedBy: str(v.updated_by),
  };
}

function parseStore(v: Json): StoreRow {
  const sp = obj(v.spend);
  return {
    storeId: String(v.store_id ?? ""),
    name: str(v.name) ?? "Unnamed store",
    status: v.status === "active" ? "active" : "inactive",
    ledger: parseStoreLedger(v.ledger),
    listed: typeof v.listed === "boolean" ? v.listed : null,
    inSync: v.in_sync !== false,
    spend: { month: num(sp.month), day: num(sp.day), lastAt: str(sp.last_at), monthCap: numOrNull(sp.month_cap), dayCap: numOrNull(sp.day_cap) },
  };
}

function parseRooftop(r: Json): RooftopRow {
  const s = obj(r.settings);
  const sp = obj(r.spend);
  const last = obj(r.last_claim);
  const stores = list(r.stores).map(parseStore);
  const storeList = obj(r.store_list);
  return {
    tenantId: String(r.tenant_id ?? ""),
    name: str(r.name) ?? "Unnamed dealership",
    isActive: r.is_active !== false,
    autolabelsStatus: str(r.autolabels_status),
    ledger: parseLedger(r.ledger),
    settings: { present: bool(s.present), valid: s.valid !== false, enabled: bool(s.enabled), automaticMiss: bool(s.automatic_miss), autofilm: bool(s.autofilm) },
    inSync: r.in_sync !== false,
    spend: {
      month: num(sp.month), day: num(sp.day), employeeMaxDay: num(sp.employee_max_day),
      monthCap: numOrNull(sp.month_cap), dayCap: numOrNull(sp.day_cap), employeeDayCap: numOrNull(sp.employee_day_cap), lastAt: str(sp.last_at),
    },
    lastClaim: str(last.at) && str(last.decision) ? { at: str(last.at) as string, decision: str(last.decision) as string } : null,
    openApprovals: num(r.open_approvals),
    awaitingApproval: num(r.awaiting_approval),
    stores,
    activeStores: num(r.active_stores, stores.filter((x) => x.status === "active").length),
    enabledStores: num(r.enabled_stores, stores.filter((x) => x.status === "active" && x.ledger?.enabled).length),
    storeRequired: typeof r.store_required === "boolean" ? r.store_required : stores.filter((x) => x.status === "active").length > 1,
    storeList: { present: bool(storeList.present), valid: storeList.valid !== false },
  };
}

const APPROVAL_STATES = ["open", "consumed", "revoked", "expired"] as const;

/** Reads the overview RPC's answer; null when it is not the schema this screen knows. */
export function parseOverview(raw: unknown): InstantVinAdminOverview | null {
  if (!isObj(raw) || raw.schema !== 2) return null;
  const win = obj(raw.window);
  const fn = obj(raw.functions);
  const spend = obj(raw.spend);
  const sm = obj(spend.month);
  const sd = obj(spend.day);
  const byProduct = obj(sm.by_product);
  const dec = obj(raw.decisions);
  const lat = obj(raw.latency);
  const prov = obj(raw.provider);
  const account = isObj(prov.account) ? prov.account : null;
  const rooftops = list(raw.rooftops);
  return {
    generatedAt: str(raw.generated_at),
    window: { timezone: str(win.timezone), monthStart: str(win.month_start), dayStart: str(win.day_start) },
    authorization: parseAuthorization(raw.authorization),
    functions: {
      claimDecode: bool(fn.claim_decode), settleClaim: bool(fn.settle_claim), authorizePullV1: bool(fn.authorize_pull_v1),
      adminSummary: bool(fn.admin_summary), settingsGuard: bool(fn.settings_guard),
    },
    spend: {
      month: {
        claims: num(sm.claims), legacy: num(sm.legacy), total: num(sm.total), cap: num(sm.cap), perTenantCap: num(sm.per_tenant_cap),
        byProduct: { autolabels: num(byProduct.autolabels), autofilm: num(byProduct.autofilm) },
      },
      day: { claims: num(sd.claims), legacy: num(sd.legacy), total: num(sd.total), cap: num(sd.cap) },
    },
    decisions: { today: counts(dec.today), month: counts(dec.month), statusToday: counts(dec.status_today), statusMonth: counts(dec.status_month) },
    latency: { day: latencyWindow(lat["24h"]), week: latencyWindow(lat["7d"]) },
    provider: {
      available: bool(prov.available),
      day: providerWindow(prov["24h"]),
      week: providerWindow(prov["7d"]),
      account: account ? { monthlyCallCap: numOrNull(account.monthly_call_cap), enabled: typeof account.enabled === "boolean" ? account.enabled : null, monthCalls: numOrNull(account.month_calls) } : null,
    },
    rooftops: rooftops.map(parseRooftop),
    rooftopsTotal: num(raw.rooftops_total, rooftops.length),
    approvals: list(raw.approvals).map((a) => ({
      id: num(a.id),
      tenantId: String(a.tenant_id ?? ""),
      tenantName: str(a.tenant_name),
      vin: str(a.vin) ?? "",
      grantedBy: str(a.granted_by),
      grantedAt: str(a.granted_at),
      expiresAt: str(a.expires_at),
      note: str(a.note),
      consumedAt: str(a.consumed_at),
      consumedClaimId: numOrNull(a.consumed_claim_id),
      revokedAt: str(a.revoked_at),
      state: APPROVAL_STATES.find((s) => s === a.state) ?? "expired",
    })),
    approvalRequests: list(raw.approval_requests).map((q) => ({
      tenantId: String(q.tenant_id ?? ""), tenantName: str(q.tenant_name), vin: str(q.vin) ?? "", attempts: num(q.attempts),
      lastAt: str(q.last_at), openApproval: bool(q.open_approval),
    })),
    recentClaims: list(raw.recent_claims).map((c) => ({
      id: num(c.id),
      at: str(c.at) ?? "",
      tenantId: String(c.tenant_id ?? ""),
      tenantName: str(c.tenant_name),
      vin: str(c.vin) ?? "",
      requestedVia: str(c.requested_via) ?? "",
      decision: str(c.decision) ?? "unknown",
      status: str(c.status) ?? "unknown",
      repurchaseConfirmed: bool(c.repurchase_confirmed),
      httpStatus: numOrNull(c.http_status),
      latencyMs: numOrNull(c.latency_ms),
      settledAt: str(c.settled_at),
      settledBy: str(c.settled_by),
    })),
    stalePending: num(raw.stale_pending),
  };
}

export interface ReconcileReport {
  applied: boolean;
  generatedAt: string | null;
  pendingTimeoutSeconds: number | null;
  stale: { count: number; claims: Array<{ claimId: number; tenantId: string; vin: string; at: string | null; ageSeconds: number }> };
  settled: number;
  providerEventsAvailable: boolean;
  claimsWithoutEvent: { count: number; claims: Array<{ claimId: number; tenantId: string; vin: string; at: string | null; status: string }> };
  eventsWithoutClaim: { count: number; events: Array<{ eventId: number; tenantId: string | null; vin: string | null; at: string | null; outcome: string; legacyPullId: number | null }> } | null;
  totals: {
    month: { claims: number; legacyUnlinked: number; legacyLinked: number; legacyRows: number; total: number; cap: number; providerEvents: number | null };
    day: { claims: number; legacyUnlinked: number; total: number; cap: number };
  };
  rooftops: Array<{ tenantId: string; name: string | null; month: { claims: number; legacy: number; total: number; cap: number | null }; day: { total: number; cap: number | null }; overCap: boolean }>;
}

export function parseReconcile(raw: unknown): ReconcileReport | null {
  if (!isObj(raw) || raw.ok !== true) return null;
  const stale = obj(raw.stale_pending);
  const cwe = obj(raw.claims_without_event);
  const ewc = isObj(raw.events_without_claim) ? raw.events_without_claim : null;
  const totals = obj(raw.totals);
  const tm = obj(totals.month);
  const td = obj(totals.day);
  return {
    applied: bool(raw.applied),
    generatedAt: str(raw.generated_at),
    pendingTimeoutSeconds: numOrNull(raw.pending_timeout_seconds),
    stale: {
      count: num(stale.count),
      claims: list(stale.claims).map((c) => ({ claimId: num(c.claim_id), tenantId: String(c.tenant_id ?? ""), vin: str(c.vin) ?? "", at: str(c.at), ageSeconds: num(c.age_seconds) })),
    },
    settled: num(raw.settled),
    providerEventsAvailable: bool(raw.provider_events_available),
    claimsWithoutEvent: {
      count: num(cwe.count),
      claims: list(cwe.claims).map((c) => ({ claimId: num(c.claim_id), tenantId: String(c.tenant_id ?? ""), vin: str(c.vin) ?? "", at: str(c.at), status: str(c.status) ?? "unknown" })),
    },
    eventsWithoutClaim: ewc ? {
      count: num(ewc.count),
      events: list(ewc.events).map((e) => ({
        eventId: num(e.event_id), tenantId: str(e.tenant_id), vin: str(e.vin), at: str(e.at), outcome: str(e.outcome) ?? "unknown", legacyPullId: numOrNull(e.legacy_pull_id),
      })),
    } : null,
    totals: {
      month: {
        claims: num(tm.claims), legacyUnlinked: num(tm.legacy_unlinked), legacyLinked: num(tm.legacy_linked), legacyRows: num(tm.legacy_rows),
        total: num(tm.total), cap: num(tm.cap), providerEvents: numOrNull(tm.provider_events),
      },
      day: { claims: num(td.claims), legacyUnlinked: num(td.legacy_unlinked), total: num(td.total), cap: num(td.cap) },
    },
    rooftops: list(raw.rooftops).map((r) => {
      const m = obj(r.month);
      const d = obj(r.day);
      return {
        tenantId: String(r.tenant_id ?? ""), name: str(r.name),
        month: { claims: num(m.claims), legacy: num(m.legacy), total: num(m.total), cap: numOrNull(m.cap) },
        day: { total: num(d.total), cap: numOrNull(d.cap) },
        overCap: bool(r.over_cap),
      };
    }),
  };
}

// ── Errors ───────────────────────────────────────────────────────────────

export interface RpcError { code?: string; message?: string; details?: string | null; hint?: string | null }
export type AdminFailure =
  | { kind: "not_installed" }
  | { kind: "forbidden" }
  | { kind: "invalid"; code: string; message: string }
  | { kind: "failed"; message: string };

const sentence = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) + (/[.!?]$/.test(s) ? "" : ".") : s);

const INVALID_TEXT: Record<string, string> = {
  invalid_patch: "That change is not valid",
  unknown_key: "Unknown setting",
  invalid_value: "A value is not valid",
  invalid_caps: "The budgets do not fit together",
  reason_required: "A reason is required",
  emergency_note_required: "A reason is required to stop pulls",
  emergency_note_requires_stop: "An emergency note goes only with an emergency stop",
  emergency_stop_engaged: "The emergency stop is engaged",
  enabled_required: "Say whether Instant VIN is on for this rooftop",
  settings_unreadable: "This rooftop's settings cannot be read",
  invalid_tenant: "A dealership is required",
  unknown_tenant: "That dealership does not exist",
  invalid_store: "A store is required",
  store_not_in_tenant: "That store is not a store of this dealership",
  store_inactive: "That store is inactive",
};

/** What a failed admin RPC means for the screen. A missing function is the migration not applied yet. */
export function classifyAdminError(err: RpcError | null | undefined): AdminFailure | null {
  if (!err) return null;
  const code = String(err.code ?? "");
  const message = String(err.message ?? "");
  if (code === "PGRST202" || code === "42883" || /could not find the function|function .* does not exist/i.test(message)) return { kind: "not_installed" };
  if (code === "42501" || /platform admin required|permission denied/i.test(message)) return { kind: "forbidden" };
  if (code === "22023") {
    const head = INVALID_TEXT[message] ?? "That change was refused";
    const detail = err.details ? sentence(String(err.details)) : "";
    return { kind: "invalid", code: message, message: detail ? `${head}: ${detail}` : `${head}.` };
  }
  return { kind: "failed", message: message || "The request failed." };
}

// ── RPC calls ────────────────────────────────────────────────────────────

export type AdminRpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: RpcError | null }>;
export type AdminResult<T> = { ok: true; value: T } | { ok: false; failure: AdminFailure };

async function call(rpc: AdminRpc, fn: string, args?: Record<string, unknown>): Promise<AdminResult<unknown>> {
  try {
    const { data, error } = await rpc(fn, args);
    const failure = classifyAdminError(error);
    return failure ? { ok: false, failure } : { ok: true, value: data };
  } catch (e) {
    return { ok: false, failure: { kind: "failed", message: e instanceof Error ? e.message : "The request failed." } };
  }
}

const shapeFailure = (what: string): AdminResult<never> => ({ ok: false, failure: { kind: "failed", message: `The ${what} came back in a shape this screen does not read.` } });

export async function loadOverview(rpc: AdminRpc): Promise<AdminResult<InstantVinAdminOverview>> {
  const r = await call(rpc, INSTANT_VIN_ADMIN_RPC.overview);
  if (!r.ok) return r;
  const overview = parseOverview(r.value);
  return overview ? { ok: true, value: overview } : shapeFailure("overview");
}

export type AuthorizationPatch = Partial<{
  enabled: boolean;
  monthly_pull_cap: number;
  per_tenant_monthly_cap: number;
  daily_pull_cap: number;
  reuse_window_seconds: number;
  pending_timeout_seconds: number;
  product_autolabels: boolean;
  product_autofilm: boolean;
  emergency_stop: boolean;
  emergency_note: string;
  note: string | null;
  reason: string;
}>;

const changedKeys = (v: unknown): string[] => (isObj(v) && Array.isArray(v.changed) ? v.changed.filter((k): k is string => typeof k === "string") : []);

export async function updateAuthorization(rpc: AdminRpc, patch: AuthorizationPatch): Promise<AdminResult<{ changed: string[] }>> {
  const r = await call(rpc, INSTANT_VIN_ADMIN_RPC.update, { p_patch: patch });
  return r.ok ? { ok: true, value: { changed: changedKeys(r.value) } } : r;
}

export type RooftopPatch = Partial<{
  enabled: boolean;
  automatic_miss: boolean;
  autofilm: boolean;
  autofilm_rooftop_id: string | null;
  monthly_cap: number;
  daily_cap: number;
  per_employee_daily_cap: number;
  approval_mode: ApprovalMode;
  note: string | null;
  reason: string;
}>;

/** One rooftop, atomically: its ledger row and dealer_profiles.settings.instant_vin. */
export async function setRooftop(rpc: AdminRpc, tenantId: string, patch: RooftopPatch): Promise<AdminResult<{ changed: boolean }>> {
  const r = await call(rpc, INSTANT_VIN_ADMIN_RPC.setRooftop, { p_tenant_id: tenantId, p_patch: patch });
  return r.ok ? { ok: true, value: { changed: isObj(r.value) && r.value.changed === true } } : r;
}

export interface StoreSettings {
  enabled: boolean;
  monthlyCap: number;
  dailyCap: number;
  autofilmEnabled: boolean;
  /** Kept on the store row; when this change turns paid pulls on it says why. */
  note: string;
}

/** One store, atomically: its ledger row and the rooftop's dealer_profiles.settings.instant_vin.stores. */
export async function setStore(rpc: AdminRpc, tenantId: string, storeId: string, v: StoreSettings): Promise<AdminResult<{ changed: boolean; stores: string[] }>> {
  const r = await call(rpc, INSTANT_VIN_ADMIN_RPC.setStore, {
    p_tenant_id: tenantId, p_store_id: storeId, p_enabled: v.enabled, p_monthly_cap: v.monthlyCap, p_daily_cap: v.dailyCap,
    p_autofilm_enabled: v.autofilmEnabled, p_note: v.note,
  });
  if (!r.ok) return r;
  const out = obj(r.value);
  const listed = Array.isArray(out.stores) ? out.stores.filter((x): x is string => typeof x === "string") : [];
  return { ok: true, value: { changed: out.changed === true, stores: listed } };
}

export async function approvePull(rpc: AdminRpc, tenantId: string, vin: string, minutes: number, note: string | null): Promise<AdminResult<{ approvalId: number | null; expiresAt: string | null; superseded: number }>> {
  const r = await call(rpc, INSTANT_VIN_ADMIN_RPC.approvePull, { p_tenant_id: tenantId, p_vin: vin, p_minutes: minutes, p_note: note });
  if (!r.ok) return r;
  const v = obj(r.value);
  return { ok: true, value: { approvalId: numOrNull(v.approval_id), expiresAt: str(v.expires_at), superseded: Array.isArray(v.superseded) ? v.superseded.length : 0 } };
}

export async function revokeApproval(rpc: AdminRpc, approvalId: number, reason: string | null): Promise<AdminResult<{ changed: boolean }>> {
  const r = await call(rpc, INSTANT_VIN_ADMIN_RPC.revokeApproval, { p_approval_id: approvalId, p_reason: reason });
  return r.ok ? { ok: true, value: { changed: isObj(r.value) && r.value.changed === true } } : r;
}

export async function reconcile(rpc: AdminRpc, apply: boolean): Promise<AdminResult<ReconcileReport>> {
  const r = await call(rpc, INSTANT_VIN_ADMIN_RPC.reconcile, { p_apply: apply });
  if (!r.ok) return r;
  const report = parseReconcile(r.value);
  return report ? { ok: true, value: report } : shapeFailure("reconciliation");
}

// ── Forms ────────────────────────────────────────────────────────────────

const wholeNumber = (raw: string, lo: number, hi: number): number | null => {
  const t = raw.trim().replace(/,/g, "");
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= lo && n <= hi ? n : null;
};
const fmtLimit = (n: number) => n.toLocaleString("en-US");

export interface BudgetDraft {
  monthlyPullCap: string;
  perTenantMonthlyCap: string;
  dailyPullCap: string;
  reuseWindowMinutes: string;
  pendingTimeoutSeconds: string;
  note: string;
}

const minutesText = (seconds: number): string => (seconds % 60 === 0 ? String(seconds / 60) : (seconds / 60).toFixed(2).replace(/0+$/, "").replace(/\.$/, ""));

export const budgetDraftFrom = (a: PullAuthorization): BudgetDraft => ({
  monthlyPullCap: String(a.monthlyPullCap),
  perTenantMonthlyCap: String(a.perTenantMonthlyCap),
  dailyPullCap: String(a.dailyPullCap),
  reuseWindowMinutes: minutesText(a.reuseWindowSeconds),
  pendingTimeoutSeconds: String(a.pendingTimeoutSeconds),
  note: a.note ?? "",
});

/**
 * The patch for the keys that changed, or the problems that stop it being
 * sent. Mirrors instant_vin_admin_update: the per-rooftop and daily caps
 * cannot exceed the monthly cap. A daily cap of 0 refuses every pull.
 */
export function budgetPatch(current: PullAuthorization, draft: BudgetDraft): { patch: AuthorizationPatch; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const max = INSTANT_VIN_LIMITS.maxCap;
  const field = (key: keyof BudgetDraft, label: string, lo: number, hi: number): number | null => {
    const n = wholeNumber(draft[key], lo, hi);
    if (n === null) errors[key] = `${label} must be a whole number from ${fmtLimit(lo)} to ${fmtLimit(hi)}.`;
    return n;
  };
  const monthly = field("monthlyPullCap", "Monthly pulls", 0, max);
  const perMonthly = field("perTenantMonthlyCap", "Monthly pulls per rooftop", 0, max);
  const daily = field("dailyPullCap", "Daily pulls", 0, max);
  const original = budgetDraftFrom(current);
  const windowUnchanged = draft.reuseWindowMinutes.trim() === original.reuseWindowMinutes;
  const reuseMinutes = windowUnchanged ? null : field("reuseWindowMinutes", "Reuse window", 0, INSTANT_VIN_LIMITS.reuseWindowMaxSeconds / 60);
  const pending = field("pendingTimeoutSeconds", "Pending timeout", INSTANT_VIN_LIMITS.pendingTimeoutMinSeconds, INSTANT_VIN_LIMITS.pendingTimeoutMaxSeconds);
  const note = draft.note.trim();
  if (note.length > INSTANT_VIN_LIMITS.noteMax) errors.note = `The note is longer than ${INSTANT_VIN_LIMITS.noteMax} characters.`;
  if (monthly !== null && perMonthly !== null && perMonthly > monthly) errors.perTenantMonthlyCap = "Monthly pulls per rooftop cannot be above monthly pulls.";
  if (monthly !== null && daily !== null && daily > monthly) errors.dailyPullCap = "Daily pulls cannot be above monthly pulls.";

  const patch: AuthorizationPatch = {};
  if (Object.keys(errors).length) return { patch, errors };
  if (monthly !== null && monthly !== current.monthlyPullCap) patch.monthly_pull_cap = monthly;
  if (perMonthly !== null && perMonthly !== current.perTenantMonthlyCap) patch.per_tenant_monthly_cap = perMonthly;
  if (daily !== null && daily !== current.dailyPullCap) patch.daily_pull_cap = daily;
  if (reuseMinutes !== null && reuseMinutes * 60 !== current.reuseWindowSeconds) patch.reuse_window_seconds = reuseMinutes * 60;
  if (pending !== null && pending !== current.pendingTimeoutSeconds) patch.pending_timeout_seconds = pending;
  if ((note || null) !== current.note) patch.note = note || null;
  return { patch, errors };
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RooftopDraft {
  enabled: boolean;
  automaticMiss: boolean;
  autofilm: boolean;
  autofilmRooftopId: string;
  approvalMode: ApprovalMode;
  monthlyCap: string;
  dailyCap: string;
  perEmployeeDailyCap: string;
  note: string;
}

export const rooftopDraftFrom = (r: RooftopRow): RooftopDraft => ({
  enabled: r.ledger?.enabled ?? false,
  automaticMiss: r.settings.automaticMiss,
  autofilm: r.ledger?.autofilmEnabled ?? false,
  autofilmRooftopId: r.ledger?.autofilmRooftopId ?? "",
  approvalMode: r.ledger?.approvalMode ?? "automatic",
  monthlyCap: String(r.ledger?.monthlyCap ?? 0),
  dailyCap: String(r.ledger?.dailyCap ?? 0),
  perEmployeeDailyCap: String(r.ledger?.perEmployeeDailyCap ?? 0),
  note: r.ledger?.note ?? "",
});

/**
 * The rooftop patch for what changed, mirroring instant_vin_admin_set_rooftop:
 * a rooftop with no ledger row must say whether it is on, its daily cap cannot
 * exceed its monthly cap, and the per-employee cap cannot exceed the daily cap.
 * Turning paid pulls on (Instant VIN or AutoFilm) needs a reason.
 */
export function rooftopPatch(r: RooftopRow, draft: RooftopDraft): { patch: RooftopPatch; errors: Record<string, string>; needsReason: boolean } {
  const errors: Record<string, string> = {};
  const max = INSTANT_VIN_LIMITS.maxCap;
  const field = (key: "monthlyCap" | "dailyCap" | "perEmployeeDailyCap", label: string): number | null => {
    const n = wholeNumber(draft[key], 0, max);
    if (n === null) errors[key] = `${label} must be a whole number from 0 to ${fmtLimit(max)}.`;
    return n;
  };
  const monthly = field("monthlyCap", "Monthly pulls");
  const daily = field("dailyCap", "Daily pulls");
  const employee = field("perEmployeeDailyCap", "Daily pulls per employee");
  const l = r.ledger;
  const roof = draft.autofilmRooftopId.trim();
  if (roof && !UUID_RE.test(roof)) errors.autofilmRooftopId = "Enter the AutoFilm rooftop id (a UUID), or leave it blank.";
  else if (draft.autofilm && !(l?.autofilmEnabled ?? false) && !roof) errors.autofilmRooftopId = "Bind AutoFilm to its rooftop id before switching AutoFilm on.";
  const note = draft.note.trim();
  if (note.length > INSTANT_VIN_LIMITS.noteMax) errors.note = `The note is longer than ${INSTANT_VIN_LIMITS.noteMax} characters.`;
  if (monthly !== null && daily !== null && daily > monthly) errors.dailyCap = "Daily pulls cannot be above monthly pulls.";
  else if (daily !== null && employee !== null && employee > daily) errors.perEmployeeDailyCap = "Daily pulls per employee cannot be above daily pulls.";

  const patch: RooftopPatch = {};
  const was = rooftopDraftFrom(r);
  if (!Object.keys(errors).length) {
    if (!l || draft.enabled !== l.enabled) patch.enabled = draft.enabled;
    if (draft.automaticMiss !== was.automaticMiss) patch.automatic_miss = draft.automaticMiss;
    if (draft.autofilm !== was.autofilm) patch.autofilm = draft.autofilm;
    if ((roof || null) !== (l?.autofilmRooftopId ?? null)) patch.autofilm_rooftop_id = roof ? roof.toLowerCase() : null;
    if (draft.approvalMode !== was.approvalMode) patch.approval_mode = draft.approvalMode;
    if (monthly !== null && monthly !== (l?.monthlyCap ?? 0)) patch.monthly_cap = monthly;
    if (daily !== null && daily !== (l?.dailyCap ?? 0)) patch.daily_cap = daily;
    if (employee !== null && employee !== (l?.perEmployeeDailyCap ?? 0)) patch.per_employee_daily_cap = employee;
    if ((note || null) !== (l?.note ?? null)) patch.note = note || null;
    // A rooftop with no ledger row that stays off writes nothing.
    if (!l && !draft.enabled && Object.keys(patch).length === 1) delete patch.enabled;
  }
  const needsReason = (draft.enabled && !(l?.enabled ?? false)) || (draft.autofilm && !(l?.autofilmEnabled ?? false));
  return { patch, errors, needsReason };
}

export interface StoreDraft {
  enabled: boolean;
  autofilm: boolean;
  monthlyCap: string;
  dailyCap: string;
  note: string;
}

export const storeDraftFrom = (s: StoreRow): StoreDraft => ({
  enabled: s.ledger?.enabled ?? false,
  autofilm: s.ledger?.autofilmEnabled ?? false,
  monthlyCap: String(s.ledger?.monthlyCap ?? 0),
  dailyCap: String(s.ledger?.dailyCap ?? 0),
  note: s.ledger?.note ?? "",
});

export type StoreChange = "enabled" | "autofilm" | "monthlyCap" | "dailyCap" | "note" | "list";

/**
 * The values to send for one store, mirroring instant_vin_admin_set_store: caps are whole
 * numbers from 0 (no cap of the store's own) to the limit, a daily cap cannot exceed a monthly
 * cap that is set, an inactive store cannot be turned on, and turning paid pulls on (Instant VIN
 * or AutoFilm) needs a note of at least 5 characters. A store whose list entry disagrees with its
 * ledger row is a change too: saving writes the two together.
 */
export function storePatch(s: StoreRow, draft: StoreDraft): { value: StoreSettings | null; changes: StoreChange[]; errors: Record<string, string>; needsNote: boolean } {
  const errors: Record<string, string> = {};
  const max = INSTANT_VIN_LIMITS.maxCap;
  const monthly = wholeNumber(draft.monthlyCap, 0, max);
  const daily = wholeNumber(draft.dailyCap, 0, max);
  if (monthly === null) errors.monthlyCap = `Monthly pulls must be a whole number from 0 to ${fmtLimit(max)}.`;
  if (daily === null) errors.dailyCap = `Daily pulls must be a whole number from 0 to ${fmtLimit(max)}.`;
  else if (monthly !== null && monthly > 0 && daily > monthly) errors.dailyCap = "Daily pulls cannot be above this store's monthly pulls.";
  if (draft.enabled && s.status !== "active") errors.enabled = "An inactive store cannot be turned on.";
  const note = draft.note.trim();
  if (note.length > INSTANT_VIN_LIMITS.noteMax) errors.note = `The note is longer than ${INSTANT_VIN_LIMITS.noteMax} characters.`;
  const needsNote = (draft.enabled && !(s.ledger?.enabled ?? false)) || (draft.autofilm && !(s.ledger?.autofilmEnabled ?? false));
  if (needsNote && !errors.note && note.length < INSTANT_VIN_LIMITS.noteMin) errors.note = `Say why paid pulls are being turned on, at least ${INSTANT_VIN_LIMITS.noteMin} characters.`;
  const was = storeDraftFrom(s);
  const changes: StoreChange[] = [];
  if (!s.ledger || draft.enabled !== was.enabled) changes.push("enabled");
  if (draft.autofilm !== was.autofilm) changes.push("autofilm");
  if (monthly !== null && monthly !== (s.ledger?.monthlyCap ?? 0)) changes.push("monthlyCap");
  if (daily !== null && daily !== (s.ledger?.dailyCap ?? 0)) changes.push("dailyCap");
  if ((note || null) !== (s.ledger?.note ?? null)) changes.push("note");
  if (!s.inSync && !changes.length) changes.push("list");
  // A store with no row that stays off writes nothing.
  if (!s.ledger && !draft.enabled && changes.length === 1 && changes[0] === "enabled" && s.inSync) changes.length = 0;
  const value = Object.keys(errors).length || !changes.length || monthly === null || daily === null
    ? null : { enabled: draft.enabled, monthlyCap: monthly, dailyCap: daily, autofilmEnabled: draft.autofilm, note };
  return { value, changes, errors, needsNote };
}

export const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
export const normalizeVin = (v: string): string => v.trim().toUpperCase().replace(/\s+/g, "");

export function approvalProblems(vin: string, minutes: string, note: string): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!VIN_RE.test(normalizeVin(vin))) errors.vin = "A VIN is 17 letters and digits, without I, O or Q.";
  if (wholeNumber(minutes, 1, INSTANT_VIN_LIMITS.approvalMaxMinutes) === null) errors.minutes = `An approval lasts from 1 to ${fmtLimit(INSTANT_VIN_LIMITS.approvalMaxMinutes)} minutes.`;
  if (note.trim().length > INSTANT_VIN_LIMITS.noteMax) errors.note = `The note is longer than ${INSTANT_VIN_LIMITS.noteMax} characters.`;
  return errors;
}

/** A reason the server will accept: trimmed, 5 to 500 characters. */
export const reasonProblem = (reason: string): string | null => {
  const t = reason.trim();
  if (t.length < INSTANT_VIN_LIMITS.noteMin) return `Write at least ${INSTANT_VIN_LIMITS.noteMin} characters.`;
  if (t.length > INSTANT_VIN_LIMITS.noteMax) return `Keep it under ${INSTANT_VIN_LIMITS.noteMax} characters.`;
  return null;
};

// ── Verdicts ─────────────────────────────────────────────────────────────

export interface Verdict { tone: Tone; label: string; detail: string }

/** The effective state of pulls, most restrictive first. The function environment is not readable here. */
export function pullState(a: PullAuthorization | null): Verdict {
  if (!a) return { tone: "danger", label: "No authorization row", detail: "instant_vin_authorization has no row, so every pull is refused." };
  if (a.emergencyStop) return { tone: "danger", label: "Emergency stop", detail: a.emergencyNote ? `Every pull is refused. Reason given: ${a.emergencyNote}` : "Every pull is refused." };
  if (!a.enabled) return { tone: "neutral", label: "Off", detail: "Pull authorization is off, so no NeoVIN decode is requested." };
  if (a.monthlyPullCap === 0 || a.dailyPullCap === 0) return { tone: "warning", label: "On, no budget", detail: `Pull authorization is on with a ${a.monthlyPullCap === 0 ? "monthly" : "daily"} cap of 0, so every pull is refused.` };
  if (!a.productAutolabels && !a.productAutofilm) return { tone: "warning", label: "On, no product", detail: "Both products are switched off, so every pull is refused." };
  return { tone: "success", label: "On", detail: "Pulls are authorized within the caps below, for rooftops that are on, once the function environment allows them." };
}

/** Why one rooftop would or would not buy a decode now, from its ledger row and the global row. */
export function rooftopVerdict(r: RooftopRow, a: PullAuthorization | null): Verdict {
  if (!r.ledger) {
    return r.settings.enabled
      ? { tone: "warning", label: "Not activated", detail: "Its settings say on, but it has no ledger row, so it cannot buy a decode. Activate it here to make the two agree." }
      : { tone: "neutral", label: "Off", detail: "No ledger row: this rooftop cannot buy a decode." };
  }
  if (!r.ledger.enabled) return { tone: "neutral", label: "Off", detail: "Switched off for this rooftop." };
  if (!r.inSync) return { tone: "warning", label: "Out of sync", detail: "Its settings and its ledger row disagree. Save it here to write both together." };
  if (r.spend.monthCap === 0 || r.ledger.dailyCap === 0) return { tone: "warning", label: "On, no budget", detail: "A cap of 0 refuses every pull for this rooftop." };
  if (r.spend.monthCap !== null && r.spend.month >= r.spend.monthCap) return { tone: "danger", label: "Month used up", detail: "This rooftop reached its monthly cap." };
  if (r.spend.day >= r.ledger.dailyCap) return { tone: "danger", label: "Day used up", detail: "This rooftop reached its daily cap." };
  if (a && (a.emergencyStop || !a.enabled)) return { tone: "neutral", label: "On, held", detail: "On for this rooftop; pulls are held globally." };
  if (r.ledger.approvalMode === "approval_required") return { tone: "info", label: "On, approval", detail: "Every pull needs a platform admin's approval for that VIN." };
  return { tone: "success", label: "On", detail: "Buys decodes within its caps." };
}

/** Why one store would or would not buy a decode now: its row, the rooftop group's row and the global row. */
export function storeVerdict(s: StoreRow, r: RooftopRow, a: PullAuthorization | null): Verdict {
  if (s.status !== "active") return { tone: "neutral", label: "Inactive", detail: "An inactive store buys nothing." };
  if (!s.ledger) {
    return s.inSync
      ? { tone: "neutral", label: "Off", detail: "No store row: this store cannot buy a decode." }
      : { tone: "warning", label: "Not activated", detail: "The rooftop has no stores list, so the edge lets this store through, but it has no row, so the ledger refuses it. Save it on or off to write both." };
  }
  if (!s.ledger.enabled) {
    return s.inSync ? { tone: "neutral", label: "Off", detail: "Switched off for this store." }
      : { tone: "warning", label: "Out of sync", detail: "The stores list lets this store through but its row is off. Save it to write both." };
  }
  if (!s.inSync) return { tone: "warning", label: "Out of sync", detail: "Its row is on but the stores list leaves it out. Save it to write both." };
  if (s.ledger.monthlyCap > 0 && s.spend.month >= s.ledger.monthlyCap) return { tone: "danger", label: "Month used up", detail: "This store reached its own monthly cap." };
  if (s.ledger.dailyCap > 0 && s.spend.day >= s.ledger.dailyCap) return { tone: "danger", label: "Day used up", detail: "This store reached its own daily cap." };
  if (!r.ledger?.enabled) return { tone: "neutral", label: "On, group off", detail: "On for this store; its rooftop group is off." };
  if (a && (a.emergencyStop || !a.enabled)) return { tone: "neutral", label: "On, held", detail: "On for this store; pulls are held globally." };
  return { tone: "success", label: "On", detail: "Buys decodes within its own caps and its group's." };
}

/** A store's own cap: 0 is none, so the group's caps are the only limit. */
export const storeCapUse = (used: number, cap: number): { percent: number | null; tone: Tone; label: string } =>
  cap > 0 ? capUse(used, cap) : { percent: null, tone: "neutral", label: `${used.toLocaleString("en-US")}, no own cap` };

export function capUse(used: number, cap: number | null): { percent: number | null; tone: Tone; label: string } {
  if (cap === null) return { percent: null, tone: "neutral", label: `${used.toLocaleString("en-US")} used, no cap` };
  if (cap === 0) return { percent: 100, tone: used > 0 ? "danger" : "warning", label: `${used.toLocaleString("en-US")} of 0` };
  const percent = Math.min(100, Math.round((used / cap) * 100));
  const tone: Tone = used >= cap ? "danger" : percent >= 80 ? "warning" : "success";
  return { percent, tone, label: `${used.toLocaleString("en-US")} of ${cap.toLocaleString("en-US")}` };
}

export function providerVerdict(p: ProviderHealth, w: ProviderWindow): Verdict {
  if (!p.available) return { tone: "neutral", label: "Not available", detail: "The shared provider call ledger is not in this database." };
  if (w.total === 0) return { tone: "neutral", label: "No calls", detail: "instant-vin made no NeoVIN call in this window." };
  const finished = w.ok + w.errors;
  if (finished === 0) return { tone: "neutral", label: "Not recorded", detail: "Calls were admitted but none recorded an outcome yet." };
  if (w.errors === 0) return { tone: "success", label: "Operational", detail: `${w.ok.toLocaleString("en-US")} answered, none failed.` };
  const tone: Tone = w.errors * 2 >= finished ? "danger" : "warning";
  return { tone, label: tone === "danger" ? "Failing" : "Errors seen", detail: `${w.errors.toLocaleString("en-US")} of ${finished.toLocaleString("en-US")} answered calls failed.` };
}

export function latencyVerdict(p: Percentiles, target = DECODE_TIMEOUT_MS): Verdict {
  if (!p.n || p.p50 === null || p.p95 === null) return { tone: "neutral", label: "Not measured", detail: "Nothing in this window recorded its latency." };
  if (p.p95 >= target) return { tone: "danger", label: "At the timeout", detail: `p95 ${p.p95.toLocaleString("en-US")} ms reaches the ${target.toLocaleString("en-US")} ms limit.` };
  if (p.p95 >= target * 0.75) return { tone: "warning", label: "Slow", detail: `p95 ${p.p95.toLocaleString("en-US")} ms is within a quarter of the ${target.toLocaleString("en-US")} ms limit.` };
  return { tone: "success", label: "Within limit", detail: `p95 ${p.p95.toLocaleString("en-US")} ms over ${p.n.toLocaleString("en-US")}.` };
}

/** Claims the gate refused because the decode was already bought or being bought. */
export const DUPLICATE_DECISIONS = ["in_flight", "recently_decoded", "charge_uncertain"] as const;
export const duplicatesPrevented = (d: Record<string, number>): number => DUPLICATE_DECISIONS.reduce((n, k) => n + (d[k] ?? 0), 0);

export const DECISION_LABEL: Record<string, string> = {
  authorized: "Authorized",
  in_flight: "Already in flight",
  recently_decoded: "Recently decoded",
  charge_uncertain: "Possible charge",
  emergency_stop: "Emergency stop",
  not_authorized: "Pulls off",
  product_disabled: "Product off",
  tenant_not_authorized: "Rooftop off",
  sister_app_not_enabled: "AutoFilm off",
  rooftop_mismatch: "Wrong AutoFilm rooftop",
  daily_cap: "Daily cap",
  monthly_cap: "Monthly cap",
  tenant_daily_cap: "Rooftop daily cap",
  tenant_monthly_cap: "Rooftop monthly cap",
  employee_daily_cap: "Employee daily cap",
  approval_required: "Needs approval",
  invalid_request: "Invalid request",
  store_required: "No store named",
  store_not_in_tenant: "Store not in group",
  store_not_enabled: "Store off",
  store_daily_cap: "Store daily cap",
  store_monthly_cap: "Store monthly cap",
};

export const decisionTone = (d: string): Tone =>
  d === "authorized" ? "success" : (DUPLICATE_DECISIONS as readonly string[]).includes(d) ? "info" : d === "emergency_stop" ? "danger" : d === "approval_required" ? "warning" : "neutral";

export const STATUS_LABEL: Record<string, string> = {
  pending: "In flight",
  succeeded: "Decoded",
  rejected: "Not supported",
  error: "Error",
  rate_limited: "Rate limited",
  uncertain: "Possible charge",
  not_sent: "Not sent",
  prevented: "Not requested",
};

export const statusTone = (s: string): Tone =>
  s === "succeeded" ? "success" : s === "pending" ? "info" : s === "uncertain" || s === "rate_limited" ? "warning" : s === "error" ? "danger" : "neutral";

/** Statuses that count toward the caps (instant_vin_claim_is_spend). */
export const SPEND_STATUSES = ["pending", "succeeded", "rejected", "error", "rate_limited", "uncertain"] as const;

// ── Reference datasets (data/reference/manifest.json) ────────────────────

export type DatasetKey = "epa_vehicles" | "nhtsa_ncap";
export const DATASET_LABEL: Record<DatasetKey, string> = { epa_vehicles: "EPA fuel economy", nhtsa_ncap: "NHTSA 5-Star ratings" };

export interface DatasetCheck { name: string; ok: boolean; detail: string | null }
export interface DatasetRevision {
  revision: string;
  status: string;
  sourceUrl: string | null;
  retrievedAt: string | null;
  sha256: string | null;
  rows: number | null;
  modelYears: [number, number] | null;
  validationOk: boolean | null;
  checks: DatasetCheck[];
}
export interface DatasetHealth {
  key: DatasetKey;
  label: string;
  verdict: Verdict;
  active: DatasetRevision | null;
  previous: string | null;
  others: DatasetRevision[];
}

function parseRevision(revision: string, v: unknown): DatasetRevision {
  const r = obj(v);
  const val = obj(r.validation);
  const years = Array.isArray(r.model_years) && r.model_years.length === 2 && r.model_years.every((y) => typeof y === "number")
    ? [r.model_years[0] as number, r.model_years[1] as number] as [number, number] : null;
  return {
    revision,
    status: str(r.status) ?? "unknown",
    sourceUrl: str(r.source_url),
    retrievedAt: str(r.retrieved_at),
    sha256: str(r.sha256),
    rows: numOrNull(r.rows),
    modelYears: years,
    validationOk: typeof val.ok === "boolean" ? val.ok : null,
    checks: list(val.checks).map((c) => ({ name: str(c.name) ?? "check", ok: c.ok === true, detail: str(c.detail) })),
  };
}

/** Health of the bundled government datasets, read from data/reference/manifest.json when it exists. */
export function datasetHealth(manifest: unknown): DatasetHealth[] {
  const datasets = isObj(manifest) && manifest.schema === 1 && isObj(manifest.datasets) ? manifest.datasets : null;
  return (["epa_vehicles", "nhtsa_ncap"] as const).map((key) => {
    const d = datasets && isObj(datasets[key]) ? datasets[key] as Json : null;
    const label = DATASET_LABEL[key];
    if (!d) return { key, label, verdict: { tone: "neutral", label: "No dataset", detail: "No bundled dataset. Lookups use the live government service." }, active: null, previous: null, others: [] };
    const all = Object.entries(obj(d.revisions)).map(([rev, v]) => parseRevision(rev, v));
    const activeRev = str(d.active);
    const active = activeRev ? all.find((r) => r.revision === activeRev) ?? null : null;
    const others = all.filter((r) => r !== active);
    let verdict: Verdict;
    if (activeRev && !active) verdict = { tone: "danger", label: "Manifest broken", detail: `The active revision ${activeRev} is not listed.` };
    else if (active && active.validationOk === false) verdict = { tone: "danger", label: "Validation failed", detail: `Revision ${active.revision} is active but did not pass validation.` };
    else if (active) verdict = { tone: "success", label: "Active", detail: `Revision ${active.revision}${active.rows !== null ? `, ${active.rows.toLocaleString("en-US")} rows` : ""}.` };
    else if (others.some((r) => r.status === "pending_download")) verdict = { tone: "warning", label: "Download pending", detail: "A revision is listed but its source file has not been downloaded." };
    else if (others.some((r) => r.status === "staged")) verdict = { tone: "info", label: "Staged, not active", detail: "A revision is staged. Lookups use the live government service until one is activated." };
    else verdict = { tone: "neutral", label: "No active dataset", detail: "Lookups use the live government service." };
    return { key, label, verdict, active, previous: str(d.previous), others };
  });
}

export const hostOf = (url: string | null): string | null => {
  if (!url) return null;
  try { return new URL(url).host; } catch { return null; }
};

/** "2026 Spectre Spectre" from a template whose trim repeats its model reads "2026 Spectre". */
export function servesLabel(source: { modelYear: number | string; model: string; trim: string }): string {
  const model = source.model.trim();
  let trim = source.trim.trim();
  if (model && trim.toLowerCase().startsWith(model.toLowerCase())) trim = trim.slice(model.length).trim();
  return `${source.modelYear} ${model} ${trim}`.replace(/\s+/g, " ").trim();
}
