// Super Admin controls for Instant VIN: the client side of proposed migration
// 20261223090100 (instant_vin_admin_overview, _update, _set_rooftop). Parsing,
// validation and verdicts only; the server repeats every check and is the
// authority. Nothing here reads the database by itself or calls a provider.

export const INSTANT_VIN_ADMIN_MIGRATION = "20261223090100";
export const INSTANT_VIN_LEDGER_MIGRATION = "20261223090000";

export const INSTANT_VIN_ADMIN_RPC = {
  overview: "instant_vin_admin_overview",
  update: "instant_vin_admin_update",
  setRooftop: "instant_vin_admin_set_rooftop",
} as const;

/** The same limits the SQL enforces. */
export const INSTANT_VIN_LIMITS = { maxCap: 100000, maxDuplicateWindowMinutes: 10080, noteMin: 5, noteMax: 500 } as const;

/** The edge function's NeoVIN decode timeout (supabase/functions/instant-vin/index.ts). */
export const DECODE_TIMEOUT_MS = 4000;

/** Function environment switches. None is readable from the browser. */
export const INSTANT_VIN_ENV_SWITCHES: ReadonlyArray<{ name: string; label: string; detail: string }> = [
  { name: "INSTANT_VIN_MASTER", label: "Master switch", detail: "\"on\" lets the instant-vin function answer at all. Any other value refuses every lookup as disabled." },
  { name: "INSTANT_VIN_FIXTURES", label: "Synthetic fixtures", detail: "\"on\" answers from synthetic fixtures and never calls the provider." },
  { name: "INSTANT_VIN_REUSE_SECRET", label: "Reuse tokens", detail: "When set, a ready lookup returns a signed token so the PDF is drawn without a second decode." },
  { name: "INSTANT_VIN_REFERENCE", label: "Reference data", detail: "\"local\" reads EPA and NHTSA from the bundled government index; anything else keeps the live lookups." },
  { name: "AUTOLABELS_LOOKUP_SECRET", label: "AutoFilm secret", detail: "The shared secret AutoFilm presents as x-lookup-secret. Unset refuses every AutoFilm call." },
];

export type Tone = "neutral" | "success" | "warning" | "danger" | "info";

export interface PullAuthorization {
  enabled: boolean;
  monthlyPullCap: number;
  perTenantMonthlyCap: number;
  dailyPullCap: number | null;
  perTenantDailyCap: number | null;
  duplicateWindowMinutes: number;
  productAutolabels: boolean;
  productAutofilm: boolean;
  emergencyStop: boolean;
  emergencyNote: string | null;
  note: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface HealthWindow {
  since: string | null;
  total: number;
  finished: number;
  inFlight: number;
  unrecorded: number;
  byOutcome: Record<string, number>;
  byHttpStatus: Record<string, number>;
  lastErrorAt: string | null;
  lastOkAt: string | null;
  latency: { samples: number; p50: number | null; p95: number | null };
}

export interface RooftopRow {
  tenantId: string;
  name: string;
  isActive: boolean;
  autolabelsStatus: string | null;
  settingsPresent: boolean;
  settingsValid: boolean;
  enabled: boolean;
  automaticMiss: boolean;
  autofilm: boolean;
  monthPulls: number;
  dayPulls: number;
  lastPullAt: string | null;
}

export interface RecentPull {
  id: number;
  at: string;
  tenantId: string;
  tenantName: string | null;
  vin: string;
  requestedVia: string;
  product: string | null;
  outcome: string | null;
  httpStatus: number | null;
  latencyMs: number | null;
}

export interface InstantVinAdminOverview {
  generatedAt: string | null;
  window: { timezone: string | null; monthStart: string | null; dayStart: string | null };
  authorization: PullAuthorization | null;
  functions: { authorizePullV1: boolean; authorizePullV2: boolean; finishPull: boolean };
  pulls: { month: number; day: number; monthByProduct: { autolabels: number; autofilm: number } };
  health: { day: HealthWindow; week: HealthWindow };
  rooftops: RooftopRow[];
  rooftopsTotal: number;
  recentPulls: RecentPull[];
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const bool = (v: unknown): boolean => v === true;
const counts = (v: unknown): Record<string, number> => {
  if (!isObj(v)) return {};
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v)) if (typeof n === "number" && Number.isFinite(n)) out[k] = n;
  return out;
};

function parseAuthorization(v: unknown): PullAuthorization | null {
  if (!isObj(v)) return null;
  return {
    enabled: bool(v.enabled),
    monthlyPullCap: num(v.monthly_pull_cap),
    perTenantMonthlyCap: num(v.per_tenant_monthly_cap),
    dailyPullCap: numOrNull(v.daily_pull_cap),
    perTenantDailyCap: numOrNull(v.per_tenant_daily_cap),
    duplicateWindowMinutes: num(v.duplicate_window_minutes, 60),
    productAutolabels: v.product_autolabels !== false,
    productAutofilm: v.product_autofilm !== false,
    emergencyStop: bool(v.emergency_stop),
    emergencyNote: str(v.emergency_note),
    note: str(v.note),
    updatedAt: str(v.updated_at),
    updatedBy: str(v.updated_by),
  };
}

function parseHealth(v: unknown): HealthWindow {
  const w = isObj(v) ? v : {};
  const lat = isObj(w.latency_ms) ? w.latency_ms : {};
  return {
    since: str(w.since),
    total: num(w.total),
    finished: num(w.finished),
    inFlight: num(w.in_flight),
    unrecorded: num(w.unrecorded),
    byOutcome: counts(w.by_outcome),
    byHttpStatus: counts(w.by_http_status),
    lastErrorAt: str(w.last_error_at),
    lastOkAt: str(w.last_ok_at),
    latency: { samples: num(lat.samples), p50: numOrNull(lat.p50), p95: numOrNull(lat.p95) },
  };
}

/** Reads the overview RPC's answer; null when it is not the schema this screen knows. */
export function parseOverview(raw: unknown): InstantVinAdminOverview | null {
  if (!isObj(raw) || raw.schema !== 1) return null;
  const win = isObj(raw.window) ? raw.window : {};
  const fn = isObj(raw.functions) ? raw.functions : {};
  const pulls = isObj(raw.pulls) ? raw.pulls : {};
  const byProduct = isObj(pulls.month_by_product) ? pulls.month_by_product : {};
  const health = isObj(raw.health) ? raw.health : {};
  const rooftops = Array.isArray(raw.rooftops) ? raw.rooftops.filter(isObj) : [];
  const recent = Array.isArray(raw.recent_pulls) ? raw.recent_pulls.filter(isObj) : [];
  return {
    generatedAt: str(raw.generated_at),
    window: { timezone: str(win.timezone), monthStart: str(win.month_start), dayStart: str(win.day_start) },
    authorization: parseAuthorization(raw.authorization),
    functions: { authorizePullV1: bool(fn.authorize_pull_v1), authorizePullV2: bool(fn.authorize_pull_v2), finishPull: bool(fn.finish_pull) },
    pulls: { month: num(pulls.month), day: num(pulls.day), monthByProduct: { autolabels: num(byProduct.autolabels), autofilm: num(byProduct.autofilm) } },
    health: { day: parseHealth(health["24h"]), week: parseHealth(health["7d"]) },
    rooftops: rooftops.map((r) => ({
      tenantId: String(r.tenant_id ?? ""),
      name: str(r.name) ?? "Unnamed dealership",
      isActive: r.is_active !== false,
      autolabelsStatus: str(r.autolabels_status),
      settingsPresent: bool(r.settings_present),
      settingsValid: r.settings_valid !== false,
      enabled: bool(r.enabled),
      automaticMiss: bool(r.automatic_miss),
      autofilm: bool(r.autofilm),
      monthPulls: num(r.month_pulls),
      dayPulls: num(r.day_pulls),
      lastPullAt: str(r.last_pull_at),
    })),
    rooftopsTotal: num(raw.rooftops_total, rooftops.length),
    recentPulls: recent.map((p) => ({
      id: num(p.id),
      at: str(p.at) ?? "",
      tenantId: String(p.tenant_id ?? ""),
      tenantName: str(p.tenant_name),
      vin: str(p.vin) ?? "",
      requestedVia: str(p.requested_via) ?? "",
      product: str(p.product),
      outcome: str(p.outcome),
      httpStatus: numOrNull(p.http_status),
      latencyMs: numOrNull(p.latency_ms),
    })),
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
  invalid_tenant: "A dealership is required",
  unknown_tenant: "That dealership does not exist",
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

export async function loadOverview(rpc: AdminRpc): Promise<AdminResult<InstantVinAdminOverview>> {
  const r = await call(rpc, INSTANT_VIN_ADMIN_RPC.overview);
  if (!r.ok) return r;
  const overview = parseOverview(r.value);
  return overview ? { ok: true, value: overview } : { ok: false, failure: { kind: "failed", message: "The overview came back in a shape this screen does not read." } };
}

export type AuthorizationPatch = Partial<{
  enabled: boolean;
  monthly_pull_cap: number;
  per_tenant_monthly_cap: number;
  daily_pull_cap: number | null;
  per_tenant_daily_cap: number | null;
  duplicate_window_minutes: number;
  product_autolabels: boolean;
  product_autofilm: boolean;
  emergency_stop: boolean;
  emergency_note: string;
  note: string | null;
  reason: string;
}>;

export async function updateAuthorization(rpc: AdminRpc, patch: AuthorizationPatch): Promise<AdminResult<{ changed: string[] }>> {
  const r = await call(rpc, INSTANT_VIN_ADMIN_RPC.update, { p_patch: patch });
  if (!r.ok) return r;
  const changed = isObj(r.value) && Array.isArray(r.value.changed) ? r.value.changed.filter((k): k is string => typeof k === "string") : [];
  return { ok: true, value: { changed } };
}

export interface RooftopChange { tenantId: string; enabled?: boolean | null; automaticMiss?: boolean | null; autofilm?: boolean | null }

export async function setRooftop(rpc: AdminRpc, change: RooftopChange): Promise<AdminResult<{ changed: boolean }>> {
  const r = await call(rpc, INSTANT_VIN_ADMIN_RPC.setRooftop, {
    p_tenant_id: change.tenantId,
    p_enabled: change.enabled ?? null,
    p_automatic_miss: change.automaticMiss ?? null,
    p_autofilm: change.autofilm ?? null,
  });
  if (!r.ok) return r;
  return { ok: true, value: { changed: isObj(r.value) && r.value.changed === true } };
}

// ── Budget form ──────────────────────────────────────────────────────────

export interface BudgetDraft {
  monthlyPullCap: string;
  perTenantMonthlyCap: string;
  dailyPullCap: string;
  perTenantDailyCap: string;
  duplicateWindowMinutes: string;
  note: string;
}

export const budgetDraftFrom = (a: PullAuthorization): BudgetDraft => ({
  monthlyPullCap: String(a.monthlyPullCap),
  perTenantMonthlyCap: String(a.perTenantMonthlyCap),
  dailyPullCap: a.dailyPullCap === null ? "" : String(a.dailyPullCap),
  perTenantDailyCap: a.perTenantDailyCap === null ? "" : String(a.perTenantDailyCap),
  duplicateWindowMinutes: String(a.duplicateWindowMinutes),
  note: a.note ?? "",
});

const wholeNumber = (raw: string, max: number): number | null => {
  const t = raw.trim().replace(/,/g, "");
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n <= max ? n : null;
};

/**
 * The patch for the keys that changed, or the problems that stop it being
 * sent. Mirrors the cross-checks in instant_vin_admin_update: per-rooftop
 * caps cannot exceed their global cap and a daily cap cannot exceed its
 * monthly cap. A blank daily cap means no daily cap.
 */
export function budgetPatch(current: PullAuthorization, draft: BudgetDraft): { patch: AuthorizationPatch; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const max = INSTANT_VIN_LIMITS.maxCap;
  const required = (key: keyof BudgetDraft, label: string, limit: number): number | null => {
    const n = wholeNumber(draft[key], limit);
    if (n === null) errors[key] = `${label} must be a whole number from 0 to ${limit.toLocaleString("en-US")}.`;
    return n;
  };
  const optional = (key: keyof BudgetDraft, label: string): number | null | undefined => {
    if (!draft[key].trim()) return null;
    const n = wholeNumber(draft[key], max);
    if (n === null) { errors[key] = `${label} must be blank or a whole number from 0 to ${max.toLocaleString("en-US")}.`; return undefined; }
    return n;
  };
  const monthly = required("monthlyPullCap", "Monthly pulls", max);
  const perMonthly = required("perTenantMonthlyCap", "Monthly pulls per rooftop", max);
  const daily = optional("dailyPullCap", "Daily pulls");
  const perDaily = optional("perTenantDailyCap", "Daily pulls per rooftop");
  const window = required("duplicateWindowMinutes", "Duplicate window", INSTANT_VIN_LIMITS.maxDuplicateWindowMinutes);
  const note = draft.note.trim();
  if (note.length > INSTANT_VIN_LIMITS.noteMax) errors.note = `The note is longer than ${INSTANT_VIN_LIMITS.noteMax} characters.`;

  if (monthly !== null && perMonthly !== null && perMonthly > monthly) errors.perTenantMonthlyCap = "Monthly pulls per rooftop cannot be above monthly pulls.";
  if (monthly !== null && typeof daily === "number" && daily > monthly) errors.dailyPullCap = "Daily pulls cannot be above monthly pulls.";
  if (perMonthly !== null && typeof perDaily === "number" && perDaily > perMonthly) errors.perTenantDailyCap = "Daily pulls per rooftop cannot be above monthly pulls per rooftop.";
  else if (typeof daily === "number" && typeof perDaily === "number" && perDaily > daily) errors.perTenantDailyCap = "Daily pulls per rooftop cannot be above daily pulls.";

  const patch: AuthorizationPatch = {};
  if (Object.keys(errors).length) return { patch, errors };
  if (monthly !== null && monthly !== current.monthlyPullCap) patch.monthly_pull_cap = monthly;
  if (perMonthly !== null && perMonthly !== current.perTenantMonthlyCap) patch.per_tenant_monthly_cap = perMonthly;
  if (daily !== undefined && daily !== current.dailyPullCap) patch.daily_pull_cap = daily;
  if (perDaily !== undefined && perDaily !== current.perTenantDailyCap) patch.per_tenant_daily_cap = perDaily;
  if (window !== null && window !== current.duplicateWindowMinutes) patch.duplicate_window_minutes = window;
  if ((note || null) !== current.note) patch.note = note || null;
  return { patch, errors };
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
  if (a.monthlyPullCap === 0) return { tone: "warning", label: "On, no budget", detail: "Pull authorization is on with a monthly cap of 0, so every pull is refused." };
  if (!a.productAutolabels && !a.productAutofilm) return { tone: "warning", label: "On, no product", detail: "Both products are switched off, so every pull is refused." };
  return { tone: "success", label: "On", detail: "Pulls are authorized within the budgets below, once the function environment and the rooftop allow them." };
}

export function capUse(used: number, cap: number | null): { percent: number | null; tone: Tone; label: string } {
  if (cap === null) return { percent: null, tone: "neutral", label: `${used.toLocaleString("en-US")} used, no cap` };
  if (cap === 0) return { percent: 100, tone: used > 0 ? "danger" : "warning", label: `${used.toLocaleString("en-US")} of 0` };
  const percent = Math.min(100, Math.round((used / cap) * 100));
  const tone: Tone = used >= cap ? "danger" : percent >= 80 ? "warning" : "success";
  return { percent, tone, label: `${used.toLocaleString("en-US")} of ${cap.toLocaleString("en-US")}` };
}

const ERROR_OUTCOMES = ["rate_limited", "timeout", "error"] as const;

export function providerVerdict(w: HealthWindow): Verdict {
  const errors = ERROR_OUTCOMES.reduce((n, k) => n + (w.byOutcome[k] ?? 0), 0);
  if (w.total === 0) return { tone: "neutral", label: "No pulls", detail: "Nothing was requested in this window, so there is nothing to judge." };
  if (w.finished === 0) return { tone: "neutral", label: "Not recorded", detail: "Pulls ran but none recorded an outcome. Outcomes are recorded only once the v2 pull ledger is in use." };
  if (errors === 0) return { tone: "success", label: "Operational", detail: `${w.finished.toLocaleString("en-US")} finished, none failed.` };
  const tone: Tone = errors * 2 >= w.finished ? "danger" : "warning";
  return { tone, label: tone === "danger" ? "Failing" : "Errors seen", detail: `${errors.toLocaleString("en-US")} of ${w.finished.toLocaleString("en-US")} finished pulls failed (rate limited, timed out or errored).` };
}

export function latencyVerdict(w: HealthWindow): Verdict {
  const { samples, p50, p95 } = w.latency;
  if (!samples || p50 === null || p95 === null) return { tone: "neutral", label: "Not measured", detail: "No pull in this window recorded its latency." };
  if (p95 >= DECODE_TIMEOUT_MS) return { tone: "danger", label: "At the timeout", detail: `p95 ${p95.toLocaleString("en-US")} ms reaches the ${DECODE_TIMEOUT_MS.toLocaleString("en-US")} ms decode timeout.` };
  if (p95 >= DECODE_TIMEOUT_MS * 0.75) return { tone: "warning", label: "Slow", detail: `p95 ${p95.toLocaleString("en-US")} ms is within a quarter of the decode timeout.` };
  return { tone: "success", label: "Within timeout", detail: `p95 ${p95.toLocaleString("en-US")} ms over ${samples.toLocaleString("en-US")} pulls.` };
}

export const OUTCOME_LABEL: Record<string, string> = {
  ok: "Decoded",
  unsupported: "Not supported",
  rate_limited: "Rate limited",
  timeout: "Timed out",
  error: "Error",
  in_flight: "In flight",
  unrecorded: "Not recorded",
};

export const outcomeTone = (o: string | null): Tone =>
  o === "ok" ? "success" : o === "unsupported" ? "neutral" : o === "rate_limited" ? "warning" : o === "timeout" || o === "error" ? "danger" : "neutral";

// ── Reference datasets (D6 manifest) ─────────────────────────────────────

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
  const r = isObj(v) ? v : {};
  const val = isObj(r.validation) ? r.validation : {};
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
    checks: Array.isArray(val.checks) ? val.checks.filter(isObj).map((c) => ({ name: str(c.name) ?? "check", ok: c.ok === true, detail: str(c.detail) })) : [],
  };
}

/** Health of the bundled government datasets, read from data/reference/manifest.json when it exists. */
export function datasetHealth(manifest: unknown): DatasetHealth[] {
  const datasets = isObj(manifest) && manifest.schema === 1 && isObj(manifest.datasets) ? manifest.datasets : null;
  return (["epa_vehicles", "nhtsa_ncap"] as const).map((key) => {
    const d = datasets && isObj(datasets[key]) ? datasets[key] as Json : null;
    const label = DATASET_LABEL[key];
    if (!d) return { key, label, verdict: { tone: "neutral", label: "No dataset", detail: "No bundled dataset. Lookups use the live government service." }, active: null, previous: null, others: [] };
    const revisions = isObj(d.revisions) ? d.revisions : {};
    const all = Object.entries(revisions).map(([rev, v]) => parseRevision(rev, v));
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
