// Development fixture for the Instant VIN Super Admin console: an in-memory
// stand-in for the three admin RPCs, answering in the SQL shape and applying
// the same validation, so screenshots and tests drive the real screen. Every
// rooftop, count and latency here is made up.
import { FIXTURE_VINS } from "@/lib/instantSticker/fixtures/v1";
import { INSTANT_VIN_LIMITS, type AdminRpc, type RpcError } from "@/lib/instantVinAdmin";

export const FIXTURE_SCENARIOS = ["live", "stopped", "empty", "missing", "forbidden", "error"] as const;
export type FixtureScenario = (typeof FIXTURE_SCENARIOS)[number];
export const isFixtureScenario = (v: unknown): v is FixtureScenario => FIXTURE_SCENARIOS.some((s) => s === v);

type Json = Record<string, unknown>;

export interface AuthorizationRow {
  id: number;
  enabled: boolean;
  monthly_pull_cap: number;
  per_tenant_monthly_cap: number;
  note: string | null;
  updated_at: string;
  emergency_stop: boolean;
  emergency_note: string | null;
  daily_pull_cap: number | null;
  per_tenant_daily_cap: number | null;
  duplicate_window_minutes: number;
  product_autolabels: boolean;
  product_autofilm: boolean;
  updated_by: string | null;
}

const BOOL_KEYS = ["enabled", "product_autolabels", "product_autofilm", "emergency_stop"] as const;
const INT_KEYS: ReadonlyArray<{ k: keyof AuthorizationRow; nullable: boolean; hi: number }> = [
  { k: "monthly_pull_cap", nullable: false, hi: INSTANT_VIN_LIMITS.maxCap },
  { k: "per_tenant_monthly_cap", nullable: false, hi: INSTANT_VIN_LIMITS.maxCap },
  { k: "daily_pull_cap", nullable: true, hi: INSTANT_VIN_LIMITS.maxCap },
  { k: "per_tenant_daily_cap", nullable: true, hi: INSTANT_VIN_LIMITS.maxCap },
  { k: "duplicate_window_minutes", nullable: false, hi: INSTANT_VIN_LIMITS.maxDuplicateWindowMinutes },
];
const ALLOWED = [...BOOL_KEYS, ...INT_KEYS.map((x) => x.k), "emergency_note", "note", "reason"] as string[];
const CHANGE_KEYS = ALLOWED.filter((k) => k !== "emergency_note" && k !== "reason");

const refuse = (message: string, details: string): { error: RpcError } => ({ error: { code: "22023", message, details } });
const trimmed = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** instant_vin_admin_update in TypeScript, for the fixture only. The SQL function is the authority. */
export function applyAuthorizationPatch(before: AuthorizationRow, patch: unknown, uid: string, now: string):
  { after: AuthorizationRow; changed: string[] } | { error: RpcError } {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) return refuse("invalid_patch", "the patch must be a JSON object");
  const p = patch as Json;
  const keys = Object.keys(p).sort();
  const bad = keys.filter((k) => !ALLOWED.includes(k));
  if (bad.length) return refuse("unknown_key", bad.join(","));
  for (const k of BOOL_KEYS) if (k in p && typeof p[k] !== "boolean") return refuse("invalid_value", `${k} must be true or false`);
  if ("emergency_note" in p && p.emergency_stop !== true) return refuse("emergency_note_requires_stop", "an emergency note is written only together with emergency_stop true");
  if (!keys.some((k) => CHANGE_KEYS.includes(k))) return refuse("invalid_patch", "nothing to change");
  for (const { k, nullable, hi } of INT_KEYS) {
    if (!(k in p)) continue;
    const v = p[k];
    if (v === null) { if (!nullable) return refuse("invalid_value", `${k} cannot be empty`); continue; }
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > hi) return refuse("invalid_value", `${k} must be a whole number from 0 to ${hi}`);
  }
  for (const k of ["note", "emergency_note", "reason"]) {
    if (k in p && p[k] !== null && typeof p[k] !== "string") return refuse("invalid_value", `${k} must be text`);
    if ((trimmed(p[k]) ?? "").length > INSTANT_VIN_LIMITS.noteMax) return refuse("invalid_value", `${k} is longer than ${INSTANT_VIN_LIMITS.noteMax} characters`);
  }
  const reason = trimmed(p.reason);
  const reasonOk = !!reason && reason.length >= INSTANT_VIN_LIMITS.noteMin;
  const after: AuthorizationRow = { ...before };
  if (p.emergency_stop === true) {
    const note = trimmed(p.emergency_note);
    if (!note || note.length < INSTANT_VIN_LIMITS.noteMin) return refuse("emergency_note_required", `say why pulls are being stopped, at least ${INSTANT_VIN_LIMITS.noteMin} characters`);
    if (p.enabled === true) return refuse("invalid_patch", "an emergency stop turns pull authorization off; it cannot be turned on in the same change");
    Object.assign(after, { emergency_stop: true, emergency_note: note, enabled: false });
  } else {
    if (p.emergency_stop === false && before.emergency_stop) {
      if (!reasonOk) return refuse("reason_required", `say why the emergency stop is being released, at least ${INSTANT_VIN_LIMITS.noteMin} characters`);
      Object.assign(after, { emergency_stop: false, emergency_note: null });
    }
    if (typeof p.enabled === "boolean") {
      after.enabled = p.enabled;
      if (after.enabled && after.emergency_stop) return refuse("emergency_stop_engaged", "release the emergency stop before turning pull authorization on");
      if (after.enabled !== before.enabled && !reasonOk) return refuse("reason_required", `say why pull authorization is being turned ${after.enabled ? "on" : "off"}, at least ${INSTANT_VIN_LIMITS.noteMin} characters`);
    }
  }
  if (typeof p.product_autolabels === "boolean") after.product_autolabels = p.product_autolabels;
  if (typeof p.product_autofilm === "boolean") after.product_autofilm = p.product_autofilm;
  for (const { k } of INT_KEYS) if (k in p) (after as unknown as Json)[k] = p[k];
  if ("note" in p) after.note = trimmed(p.note);
  if (keys.some((k) => ["monthly_pull_cap", "per_tenant_monthly_cap", "daily_pull_cap", "per_tenant_daily_cap"].includes(k))) {
    if (after.per_tenant_monthly_cap > after.monthly_pull_cap) return refuse("invalid_caps", "the per-rooftop monthly cap is above the monthly cap");
    if (after.daily_pull_cap !== null && after.daily_pull_cap > after.monthly_pull_cap) return refuse("invalid_caps", "the daily cap is above the monthly cap");
    if (after.per_tenant_daily_cap !== null && after.per_tenant_daily_cap > after.per_tenant_monthly_cap) return refuse("invalid_caps", "the per-rooftop daily cap is above the per-rooftop monthly cap");
    if (after.per_tenant_daily_cap !== null && after.daily_pull_cap !== null && after.per_tenant_daily_cap > after.daily_pull_cap) return refuse("invalid_caps", "the per-rooftop daily cap is above the daily cap");
  }
  const changed = (Object.keys(after) as Array<keyof AuthorizationRow>)
    .filter((k) => k !== "updated_at" && k !== "updated_by" && after[k] !== before[k]).sort();
  if (changed.length) Object.assign(after, { updated_at: now, updated_by: uid });
  return { after: changed.length ? after : before, changed };
}

interface FixtureRooftop {
  tenant_id: string;
  name: string;
  is_active: boolean;
  autolabels_status: string | null;
  instant_vin: unknown;
  month_pulls: number;
  day_pulls: number;
  last_pull_at: string | null;
}

const ago = (now: number, minutes: number): string => new Date(now - minutes * 60_000).toISOString();
const ADMIN_UID = "00000000-0000-4000-8000-0000000000ad";

function seed(scenario: FixtureScenario, now: number) {
  const empty = scenario === "empty";
  const authorization: AuthorizationRow = {
    id: 1,
    enabled: !empty && scenario !== "stopped",
    monthly_pull_cap: empty ? 0 : 100,
    per_tenant_monthly_cap: empty ? 0 : 60,
    note: empty ? null : "Sample: pilot budget for two rooftops.",
    updated_at: ago(now, 180),
    emergency_stop: scenario === "stopped",
    emergency_note: scenario === "stopped" ? "Sample: provider reported duplicate billing, pausing until confirmed." : null,
    daily_pull_cap: empty ? null : 20,
    per_tenant_daily_cap: empty ? null : 10,
    duplicate_window_minutes: 60,
    product_autolabels: true,
    product_autofilm: true,
    updated_by: empty ? null : ADMIN_UID,
  };
  const rooftops: FixtureRooftop[] = [
    { tenant_id: "5a000000-0000-4000-8000-000000000001", name: "Sample Rooftop North", is_active: true, autolabels_status: "active",
      instant_vin: { enabled: true, automatic_miss: true, sister_apps: { autofilm: true } }, month_pulls: empty ? 0 : 37, day_pulls: empty ? 0 : 6, last_pull_at: empty ? null : ago(now, 12) },
    { tenant_id: "5a000000-0000-4000-8000-000000000002", name: "Sample Rooftop South", is_active: true, autolabels_status: "active",
      instant_vin: { enabled: true, automatic_miss: false }, month_pulls: empty ? 0 : 4, day_pulls: empty ? 0 : 1, last_pull_at: empty ? null : ago(now, 95) },
    { tenant_id: "5a000000-0000-4000-8000-000000000003", name: "Sample Rooftop East", is_active: true, autolabels_status: "trial",
      instant_vin: null, month_pulls: 0, day_pulls: 0, last_pull_at: null },
    { tenant_id: "5a000000-0000-4000-8000-000000000004", name: "Sample Pre-Owned Center", is_active: true, autolabels_status: "active",
      instant_vin: { enabled: false, automatic_miss: false, sister_apps: { autofilm: false } }, month_pulls: 0, day_pulls: 0, last_pull_at: null },
  ];
  const vins = [FIXTURE_VINS.gasoline, FIXTURE_VINS.hybrid, FIXTURE_VINS.ev, FIXTURE_VINS.diesel, FIXTURE_VINS.phev, FIXTURE_VINS.unsupported];
  const recent = empty ? [] : [
    { at: 12, t: 0, vin: 0, via: "member", product: "autolabels", outcome: "ok", status: 200, latency: 1180 },
    { at: 31, t: 0, vin: 1, via: "sister_app", product: "autofilm", outcome: "ok", status: 200, latency: 1420 },
    { at: 58, t: 0, vin: 5, via: "member", product: "autolabels", outcome: "unsupported", status: 404, latency: 610 },
    { at: 95, t: 1, vin: 2, via: "member", product: "autolabels", outcome: "ok", status: 200, latency: 1260 },
    { at: 140, t: 0, vin: 3, via: "sister_app", product: "autofilm", outcome: "rate_limited", status: 429, latency: 240 },
    { at: 260, t: 0, vin: 4, via: "member", product: "autolabels", outcome: "ok", status: 200, latency: 2890 },
    { at: 1500, t: 1, vin: 0, via: "member", product: null, outcome: null, status: null, latency: null },
  ].map((r, i) => ({
    id: 300 - i, at: ago(now, r.at), tenant_id: rooftops[r.t].tenant_id, tenant_name: rooftops[r.t].name, vin: vins[r.vin],
    requested_via: r.via, product: r.product, outcome: r.outcome, http_status: r.status, latency_ms: r.latency,
    finished_at: r.outcome ? ago(now, r.at - 0.05) : null,
  }));
  const health = empty
    ? { "24h": windowJson(ago(now, 1440), 0, 0, 0, 0, {}, {}, null, null, 0, null, null), "7d": windowJson(ago(now, 10080), 0, 0, 0, 0, {}, {}, null, null, 0, null, null) }
    : {
      "24h": windowJson(ago(now, 1440), 9, 8, 1, 0, { ok: 6, unsupported: 1, rate_limited: 1, in_flight: 1 }, { "200": 6, "404": 1, "429": 1 }, ago(now, 140), ago(now, 12), 8, 1240, 2890),
      "7d": windowJson(ago(now, 10080), 41, 37, 0, 4, { ok: 31, unsupported: 3, rate_limited: 2, timeout: 1, unrecorded: 4 }, { "200": 31, "404": 3, "429": 2, none: 1 }, ago(now, 140), ago(now, 12), 36, 1310, 3420),
    };
  return { authorization, rooftops, recent, health };
}

function windowJson(since: string, total: number, finished: number, inFlight: number, unrecorded: number, byOutcome: Json, byStatus: Json,
  lastError: string | null, lastOk: string | null, samples: number, p50: number | null, p95: number | null): Json {
  return { since, total, finished, in_flight: inFlight, unrecorded, by_outcome: byOutcome, by_http_status: byStatus, last_error_at: lastError, last_ok_at: lastOk, latency_ms: { samples, p50, p95 } };
}

const strictTrue = (v: unknown) => v === true;

/** An AdminRpc backed by sample data, for development screens and tests. */
export function createFixtureRpc(scenario: FixtureScenario, opts: { now?: () => number; delayMs?: number } = {}): AdminRpc & { calls: Array<{ fn: string; args?: Record<string, unknown> }> } {
  const now = opts.now ?? (() => Date.now());
  const state = seed(scenario, now());
  const calls: Array<{ fn: string; args?: Record<string, unknown> }> = [];
  const settle = <T,>(v: T): Promise<T> => (opts.delayMs ? new Promise((r) => setTimeout(() => r(v), opts.delayMs)) : Promise.resolve(v));

  const rpc = (fn: string, args?: Record<string, unknown>) => {
    calls.push({ fn, args });
    if (scenario === "missing") return settle({ data: null, error: { code: "PGRST202", message: `Could not find the function public.${fn} in the schema cache` } });
    if (scenario === "forbidden") return settle({ data: null, error: { code: "42501", message: "platform admin required" } });
    if (scenario === "error") return settle({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });

    if (fn === "instant_vin_admin_overview") {
      const t = now();
      const month = state.rooftops.reduce((n, r) => n + r.month_pulls, 0);
      const day = state.rooftops.reduce((n, r) => n + r.day_pulls, 0);
      const monthStart = new Date(Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth(), 1)).toISOString();
      const dayStart = new Date(Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth(), new Date(t).getUTCDate())).toISOString();
      const rooftops = state.rooftops.map((r) => {
        const iv = r.instant_vin as Json | null;
        const obj = typeof iv === "object" && iv !== null && !Array.isArray(iv);
        const apps = obj && typeof iv.sister_apps === "object" && iv.sister_apps !== null ? iv.sister_apps as Json : {};
        return {
          tenant_id: r.tenant_id, name: r.name, is_active: r.is_active, autolabels_status: r.autolabels_status,
          settings_present: r.instant_vin !== null, settings_valid: r.instant_vin === null || obj,
          enabled: obj && strictTrue(iv.enabled), automatic_miss: obj && strictTrue(iv.automatic_miss), autofilm: strictTrue(apps.autofilm),
          month_pulls: r.month_pulls, day_pulls: r.day_pulls, last_pull_at: r.last_pull_at,
        };
      }).sort((a, b) => Number(b.enabled) - Number(a.enabled) || b.month_pulls - a.month_pulls || a.name.localeCompare(b.name));
      return settle({
        data: {
          schema: 1,
          generated_at: new Date(t).toISOString(),
          window: { timezone: "UTC", month_start: monthStart, day_start: dayStart },
          authorization: { ...state.authorization },
          functions: { authorize_pull_v1: true, authorize_pull_v2: scenario !== "empty", finish_pull: scenario !== "empty" },
          limits: { max_cap: INSTANT_VIN_LIMITS.maxCap, max_duplicate_window_minutes: INSTANT_VIN_LIMITS.maxDuplicateWindowMinutes, note_min: INSTANT_VIN_LIMITS.noteMin, note_max: INSTANT_VIN_LIMITS.noteMax },
          pulls: { month, day, month_by_product: { autolabels: Math.max(0, month - 9), autofilm: Math.min(month, 9) } },
          health: state.health,
          rooftops,
          rooftops_total: rooftops.length,
          recent_pulls: state.recent,
        },
        error: null,
      });
    }
    if (fn === "instant_vin_admin_update") {
      const out = applyAuthorizationPatch(state.authorization, args?.p_patch, ADMIN_UID, new Date(now()).toISOString());
      if ("error" in out) return settle({ data: null, error: out.error });
      state.authorization = out.after;
      return settle({ data: { ok: true, changed: out.changed, authorization: { ...out.after } }, error: null });
    }
    if (fn === "instant_vin_admin_set_rooftop") {
      const id = args?.p_tenant_id;
      const row = state.rooftops.find((r) => r.tenant_id === id);
      if (!row) return settle({ data: null, error: { code: "22023", message: "unknown_tenant", details: String(id) } });
      const [en, am, af] = [args?.p_enabled, args?.p_automatic_miss, args?.p_autofilm];
      if (en == null && am == null && af == null) return settle({ data: null, error: { code: "22023", message: "invalid_patch", details: "nothing to change" } });
      const before = row.instant_vin;
      const cur: Json = typeof before === "object" && before !== null && !Array.isArray(before) ? { ...(before as Json) } : {};
      const next: Json = { ...cur, enabled: typeof en === "boolean" ? en : strictTrue(cur.enabled), automatic_miss: typeof am === "boolean" ? am : strictTrue(cur.automatic_miss) };
      if (typeof af === "boolean") next.sister_apps = { ...(typeof cur.sister_apps === "object" && cur.sister_apps !== null ? cur.sister_apps as Json : {}), autofilm: af };
      const changed = JSON.stringify(next) !== JSON.stringify(before);
      row.instant_vin = next;
      return settle({ data: { ok: true, changed, tenant_id: row.tenant_id, instant_vin: next, before }, error: null });
    }
    return settle({ data: null, error: { code: "PGRST202", message: `Could not find the function public.${fn}` } });
  };
  return Object.assign(rpc, { calls });
}
