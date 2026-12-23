// Development fixture for the Instant VIN Super Admin console: an in-memory
// stand-in for the seven admin RPCs of 20261223090100, answering in the SQL
// shape and applying the same validation, so screenshots and tests drive the
// real screen. Every rooftop, count and latency here is made up.
import { FIXTURE_VINS } from "@/lib/instantSticker/fixtures/v1";
import { INSTANT_VIN_LIMITS, UUID_RE, VIN_RE, type AdminRpc, type RpcError } from "@/lib/instantVinAdmin";

export const FIXTURE_SCENARIOS = ["live", "stopped", "empty", "missing", "forbidden", "error"] as const;
export type FixtureScenario = (typeof FIXTURE_SCENARIOS)[number];
export const isFixtureScenario = (v: unknown): v is FixtureScenario => FIXTURE_SCENARIOS.some((s) => s === v);

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

export interface AuthorizationRow {
  id: number;
  enabled: boolean;
  monthly_pull_cap: number;
  per_tenant_monthly_cap: number;
  daily_pull_cap: number;
  reuse_window_seconds: number;
  pending_timeout_seconds: number;
  product_autolabels: boolean;
  product_autofilm: boolean;
  emergency_stop: boolean;
  emergency_note: string | null;
  emergency_at: string | null;
  note: string | null;
  updated_at: string;
  updated_by: string | null;
}

interface LedgerRow {
  enabled: boolean;
  monthly_cap: number;
  daily_cap: number;
  per_employee_daily_cap: number;
  autofilm_enabled: boolean;
  autofilm_rooftop_id: string | null;
  approval_mode: "automatic" | "approval_required";
  note: string | null;
  updated_at: string | null;
  updated_by: string | null;
}

interface StoreLedgerRow {
  enabled: boolean;
  monthly_cap: number;
  daily_cap: number;
  autofilm_enabled: boolean;
  note: string | null;
  updated_at: string | null;
  updated_by: string | null;
}

interface FixtureStore {
  store_id: string;
  name: string;
  status: "active" | "inactive";
  ledger: StoreLedgerRow | null;
  month: number;
  day: number;
  last_at: string | null;
}

interface FixtureRooftop {
  tenant_id: string;
  stores: FixtureStore[];
  name: string;
  is_active: boolean;
  autolabels_status: string | null;
  instant_vin: unknown;
  ledger: LedgerRow | null;
  month: number;
  day: number;
  employee_max_day: number;
  last_at: string | null;
  last_claim: { at: string; decision: string } | null;
}

interface ApprovalRow { id: number; tenant_id: string; vin: string; granted_by: string; granted_at: string; expires_at: string; note: string | null; consumed_at: string | null; consumed_claim_id: number | null; revoked_at: string | null }

const refuse = (message: string, details: string): { error: RpcError } => ({ error: { code: "22023", message, details } });
const trimmed = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const reasonOk = (p: Json) => (trimmed(p.reason)?.length ?? 0) >= INSTANT_VIN_LIMITS.noteMin;
const wholeIn = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;

const AUTH_INTS: ReadonlyArray<[keyof AuthorizationRow, number, number]> = [
  ["monthly_pull_cap", 0, INSTANT_VIN_LIMITS.maxCap], ["per_tenant_monthly_cap", 0, INSTANT_VIN_LIMITS.maxCap], ["daily_pull_cap", 0, INSTANT_VIN_LIMITS.maxCap],
  ["reuse_window_seconds", 0, INSTANT_VIN_LIMITS.reuseWindowMaxSeconds], ["pending_timeout_seconds", INSTANT_VIN_LIMITS.pendingTimeoutMinSeconds, INSTANT_VIN_LIMITS.pendingTimeoutMaxSeconds],
];
const AUTH_BOOLS = ["enabled", "product_autolabels", "product_autofilm", "emergency_stop"] as const;
const AUTH_ALLOWED = [...AUTH_BOOLS, ...AUTH_INTS.map((x) => x[0]), "emergency_note", "note", "reason"] as string[];
const AUTH_CHANGES = AUTH_ALLOWED.filter((k) => k !== "emergency_note" && k !== "reason");

/** instant_vin_admin_update in TypeScript, for the fixture only. The SQL function is the authority. */
export function applyAuthorizationPatch(before: AuthorizationRow, patch: unknown, uid: string, now: string):
  { after: AuthorizationRow; changed: string[]; action: string } | { error: RpcError } {
  if (!isObj(patch)) return refuse("invalid_patch", "the patch must be a JSON object");
  const p = patch;
  const keys = Object.keys(p).sort();
  const bad = keys.filter((k) => !AUTH_ALLOWED.includes(k));
  if (bad.length) return refuse("unknown_key", bad.join(","));
  for (const k of AUTH_BOOLS) if (k in p && typeof p[k] !== "boolean") return refuse("invalid_value", `${k} must be true or false`);
  if ("emergency_note" in p && p.emergency_stop !== true) return refuse("emergency_note_requires_stop", "an emergency note is written only together with emergency_stop true");
  if (!keys.some((k) => AUTH_CHANGES.includes(k))) return refuse("invalid_patch", "nothing to change");
  for (const [k, lo, hi] of AUTH_INTS) if (k in p && !wholeIn(p[k], lo, hi)) return refuse("invalid_value", `${k} must be a whole number from ${lo} to ${hi}`);
  for (const k of ["note", "emergency_note", "reason"]) {
    if (k in p && p[k] !== null && typeof p[k] !== "string") return refuse("invalid_value", `${k} must be text`);
    if ((trimmed(p[k]) ?? "").length > INSTANT_VIN_LIMITS.noteMax) return refuse("invalid_value", `${k} is longer than ${INSTANT_VIN_LIMITS.noteMax} characters`);
  }
  const after: AuthorizationRow = { ...before };
  if (p.emergency_stop === true) {
    const note = trimmed(p.emergency_note);
    if (!note || note.length < INSTANT_VIN_LIMITS.noteMin) return refuse("emergency_note_required", `say why pulls are being stopped, at least ${INSTANT_VIN_LIMITS.noteMin} characters`);
    if (p.enabled === true) return refuse("invalid_patch", "an emergency stop turns pull authorization off; it cannot be turned on in the same change");
    Object.assign(after, { emergency_stop: true, emergency_note: note, enabled: false, emergency_at: before.emergency_stop ? before.emergency_at : now });
  } else {
    if (p.emergency_stop === false && before.emergency_stop) {
      if (!reasonOk(p)) return refuse("reason_required", `say why the emergency stop is being released, at least ${INSTANT_VIN_LIMITS.noteMin} characters`);
      if (p.enabled === true) return refuse("invalid_patch", "release the emergency stop first, then turn pull authorization on");
      Object.assign(after, { emergency_stop: false, emergency_note: null, emergency_at: null });
    }
    if (typeof p.enabled === "boolean") {
      after.enabled = p.enabled;
      if (after.enabled && after.emergency_stop) return refuse("emergency_stop_engaged", "release the emergency stop before turning pull authorization on");
      if (after.enabled !== before.enabled && !reasonOk(p)) return refuse("reason_required", `say why pull authorization is being turned ${after.enabled ? "on" : "off"}, at least ${INSTANT_VIN_LIMITS.noteMin} characters`);
    }
  }
  if (typeof p.product_autolabels === "boolean") after.product_autolabels = p.product_autolabels;
  if (typeof p.product_autofilm === "boolean") after.product_autofilm = p.product_autofilm;
  for (const [k] of AUTH_INTS) if (k in p) (after as unknown as Json)[k] = p[k];
  if ("note" in p) after.note = trimmed(p.note);
  if (keys.some((k) => ["monthly_pull_cap", "per_tenant_monthly_cap", "daily_pull_cap"].includes(k))) {
    if (after.per_tenant_monthly_cap > after.monthly_pull_cap) return refuse("invalid_caps", "the per-rooftop monthly cap is above the monthly cap");
    if (after.daily_pull_cap > after.monthly_pull_cap) return refuse("invalid_caps", "the daily cap is above the monthly cap");
  }
  const changed = (Object.keys(after) as Array<keyof AuthorizationRow>)
    .filter((k) => k !== "updated_at" && k !== "updated_by" && k !== "emergency_at" && after[k] !== before[k]).sort();
  if (!changed.length) return { after: before, changed, action: "none" };
  Object.assign(after, { updated_at: now, updated_by: uid });
  const action = after.emergency_stop && !before.emergency_stop ? "instant_vin_emergency_stop_engaged"
    : before.emergency_stop && !after.emergency_stop ? "instant_vin_emergency_stop_released" : "instant_vin_authorization_changed";
  return { after, changed, action };
}

const ROOF_ALLOWED = ["enabled", "automatic_miss", "autofilm", "autofilm_rooftop_id", "monthly_cap", "daily_cap", "per_employee_daily_cap", "approval_mode", "note", "reason"];

/** instant_vin_admin_set_rooftop in TypeScript, for the fixture only. */
export function applyRooftopPatch(row: FixtureRooftop, patch: unknown, uid: string, now: string):
  { ledger: LedgerRow; instantVin: Json; changed: boolean } | { error: RpcError } {
  if (!isObj(patch)) return refuse("invalid_patch", "the patch must be a JSON object");
  const p = patch;
  const keys = Object.keys(p);
  const bad = keys.filter((k) => !ROOF_ALLOWED.includes(k));
  if (bad.length) return refuse("unknown_key", bad.sort().join(","));
  if (!keys.some((k) => k !== "reason")) return refuse("invalid_patch", "nothing to change");
  for (const k of ["enabled", "automatic_miss", "autofilm"]) if (k in p && typeof p[k] !== "boolean") return refuse("invalid_value", `${k} must be true or false`);
  for (const k of ["monthly_cap", "daily_cap", "per_employee_daily_cap"]) if (k in p && !wholeIn(p[k], 0, INSTANT_VIN_LIMITS.maxCap)) return refuse("invalid_value", `${k} must be a whole number from 0 to ${INSTANT_VIN_LIMITS.maxCap}`);
  if ("autofilm_rooftop_id" in p && !(p.autofilm_rooftop_id === null || (typeof p.autofilm_rooftop_id === "string" && UUID_RE.test(p.autofilm_rooftop_id)))) {
    return refuse("invalid_value", "autofilm_rooftop_id must be an AutoFilm rooftop id (uuid) or null");
  }
  if ("approval_mode" in p && p.approval_mode !== "automatic" && p.approval_mode !== "approval_required") return refuse("invalid_value", "approval_mode must be automatic or approval_required");
  if (!row.ledger && !("enabled" in p)) return refuse("enabled_required", "this rooftop has no Instant VIN ledger row yet; say whether Instant VIN is on or off for it");
  const before: LedgerRow = row.ledger ?? { enabled: false, monthly_cap: 0, daily_cap: 0, per_employee_daily_cap: 0, autofilm_enabled: false, autofilm_rooftop_id: null, approval_mode: "automatic", note: null, updated_at: null, updated_by: null };
  const after: LedgerRow = { ...before };
  if ("enabled" in p) after.enabled = p.enabled as boolean;
  if ("autofilm" in p) after.autofilm_enabled = p.autofilm as boolean;
  if ("autofilm_rooftop_id" in p) after.autofilm_rooftop_id = (p.autofilm_rooftop_id as string | null)?.toLowerCase() ?? null;
  for (const k of ["monthly_cap", "daily_cap", "per_employee_daily_cap"] as const) if (k in p) after[k] = p[k] as number;
  if ("approval_mode" in p) after.approval_mode = p.approval_mode as LedgerRow["approval_mode"];
  if ("note" in p) after.note = trimmed(p.note);
  if (keys.some((k) => ["monthly_cap", "daily_cap", "per_employee_daily_cap"].includes(k))) {
    if (after.daily_cap > after.monthly_cap) return refuse("invalid_caps", "the rooftop daily cap is above its monthly cap");
    if (after.per_employee_daily_cap > after.daily_cap) return refuse("invalid_caps", "the per-employee daily cap is above the rooftop daily cap");
  }
  if (((after.enabled && !before.enabled) || (after.autofilm_enabled && !before.autofilm_enabled)) && !reasonOk(p)) {
    return refuse("reason_required", `say why paid pulls are being turned on for this rooftop, at least ${INSTANT_VIN_LIMITS.noteMin} characters`);
  }
  if (row.instant_vin !== null && row.instant_vin !== undefined && !isObj(row.instant_vin) && typeof row.instant_vin !== "string") {
    return refuse("settings_unreadable", "dealer_profiles.settings is not a JSON object; fix it before changing Instant VIN");
  }
  const cur: Json = isObj(row.instant_vin) ? { ...row.instant_vin } : {};
  const apps: Json = isObj(cur.sister_apps) ? { ...cur.sister_apps } : {};
  const iv: Json = { ...cur, enabled: after.enabled, automatic_miss: "automatic_miss" in p ? p.automatic_miss : cur.automatic_miss === true, sister_apps: { ...apps, autofilm: after.autofilm_enabled } };
  const ledgerChanged = !row.ledger || JSON.stringify({ ...after, updated_at: null, updated_by: null }) !== JSON.stringify({ ...before, updated_at: null, updated_by: null });
  const changed = ledgerChanged || JSON.stringify(iv) !== JSON.stringify(row.instant_vin);
  if (ledgerChanged) Object.assign(after, { updated_at: now, updated_by: uid });
  return { ledger: changed ? after : before, instantVin: iv, changed };
}

/** The ids settings.instant_vin.stores lists, lower case; undefined when the key is absent, [] when it is not an array. */
export function storeList(instantVin: unknown): string[] | undefined {
  if (!isObj(instantVin) || !("stores" in instantVin)) return undefined;
  const v = instantVin.stores;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.trim().toLowerCase()) : [];
}

/** instant_vin_admin_set_store in TypeScript, for the fixture only. The SQL function is the authority. */
export function applyStoreChange(row: FixtureRooftop, args: Record<string, unknown> | undefined, uid: string, now: string):
  { store: FixtureStore; ledger: StoreLedgerRow; instantVin: Json; stores: string[]; changed: boolean } | { error: RpcError } {
  const a = args ?? {};
  const max = INSTANT_VIN_LIMITS.maxCap;
  if (typeof a.p_tenant_id !== "string") return refuse("invalid_tenant", "a tenant id is required");
  if (typeof a.p_store_id !== "string") return refuse("invalid_store", "a store id is required");
  if (typeof a.p_enabled !== "boolean" || typeof a.p_autofilm_enabled !== "boolean") return refuse("invalid_value", "enabled and autofilm_enabled must be true or false");
  if (!wholeIn(a.p_monthly_cap, 0, max)) return refuse("invalid_value", `monthly_cap must be a whole number from 0 to ${max}`);
  if (!wholeIn(a.p_daily_cap, 0, max)) return refuse("invalid_value", `daily_cap must be a whole number from 0 to ${max}`);
  const monthly = a.p_monthly_cap as number;
  const daily = a.p_daily_cap as number;
  if (monthly > 0 && daily > monthly) return refuse("invalid_caps", "the store daily cap is above its monthly cap");
  const note = a.p_note === null || a.p_note === undefined ? undefined : trimmed(a.p_note);
  if ((note ?? "").length > INSTANT_VIN_LIMITS.noteMax) return refuse("invalid_value", `note is longer than ${INSTANT_VIN_LIMITS.noteMax} characters`);
  const store = row.stores.find((x) => x.store_id === a.p_store_id);
  if (!store) return refuse("store_not_in_tenant", `store ${String(a.p_store_id)} is not a store of tenant ${row.tenant_id}`);
  if (a.p_enabled && store.status !== "active") return refuse("store_inactive", "an inactive store cannot be turned on");
  const before: StoreLedgerRow = store.ledger ?? { enabled: false, monthly_cap: 0, daily_cap: 0, autofilm_enabled: false, note: null, updated_at: null, updated_by: null };
  const after: StoreLedgerRow = {
    ...before, enabled: a.p_enabled, monthly_cap: monthly, daily_cap: daily, autofilm_enabled: a.p_autofilm_enabled,
    note: note === undefined ? before.note : note,
  };
  if (((after.enabled && !before.enabled) || (after.autofilm_enabled && !before.autofilm_enabled)) && (note ?? "").length < INSTANT_VIN_LIMITS.noteMin) {
    return refuse("reason_required", `say in the note why paid pulls are being turned on for this store, at least ${INSTANT_VIN_LIMITS.noteMin} characters`);
  }
  if (row.instant_vin !== null && row.instant_vin !== undefined && !isObj(row.instant_vin)) {
    return refuse("settings_unreadable", "dealer_profiles.settings.instant_vin is not a JSON object; save the rooftop first, which rewrites it from the ledger");
  }
  const strip = (l: StoreLedgerRow) => JSON.stringify({ ...l, updated_at: null, updated_by: null });
  const rowChanged = !store.ledger || strip(after) !== strip(before);
  const next = row.stores.map((x) => (x.store_id === store.store_id ? { ...x, ledger: after } : x));
  const listAfter = next.filter((x) => x.status === "active" && x.ledger?.enabled).map((x) => x.store_id).sort();
  const listBefore = storeList(row.instant_vin);
  const listChanged = JSON.stringify(listAfter) !== JSON.stringify(listBefore ?? null);
  if (!rowChanged && !listChanged) return { store, ledger: before, instantVin: (isObj(row.instant_vin) ? row.instant_vin : {}) as Json, stores: listAfter, changed: false };
  if (rowChanged) Object.assign(after, { updated_at: now, updated_by: uid });
  const iv: Json = { ...(isObj(row.instant_vin) ? row.instant_vin : {}), stores: listAfter };
  return { store: { ...store, ledger: after }, ledger: after, instantVin: iv, stores: listAfter, changed: true };
}

const ago = (now: number, minutes: number): string => new Date(now - minutes * 60_000).toISOString();
const ahead = (now: number, minutes: number): string => new Date(now + minutes * 60_000).toISOString();
const ADMIN_UID = "00000000-0000-4000-8000-0000000000ad";
const pct = (n: number, p50: number | null, p95: number | null) => ({ n, p50, p95 });

function seed(scenario: FixtureScenario, now: number) {
  const empty = scenario === "empty";
  const authorization: AuthorizationRow = {
    id: 1,
    enabled: !empty && scenario !== "stopped",
    monthly_pull_cap: empty ? 0 : 100,
    per_tenant_monthly_cap: empty ? 0 : 60,
    daily_pull_cap: empty ? 0 : 20,
    reuse_window_seconds: 1800,
    pending_timeout_seconds: 30,
    product_autolabels: true,
    product_autofilm: true,
    emergency_stop: scenario === "stopped",
    emergency_note: scenario === "stopped" ? "Sample: provider reported duplicate billing, pausing until confirmed." : null,
    emergency_at: scenario === "stopped" ? ago(now, 42) : null,
    note: empty ? null : "Sample: pilot budget for two rooftops.",
    updated_at: ago(now, scenario === "stopped" ? 42 : 180),
    updated_by: empty ? null : ADMIN_UID,
  };
  const ledger = (l: Partial<LedgerRow>): LedgerRow => ({
    enabled: true, monthly_cap: 60, daily_cap: 10, per_employee_daily_cap: 4, autofilm_enabled: false, autofilm_rooftop_id: null,
    approval_mode: "automatic", note: null, updated_at: ago(now, 600), updated_by: ADMIN_UID, ...l,
  });
  const storeLedger = (l: Partial<StoreLedgerRow>): StoreLedgerRow => ({
    enabled: true, monthly_cap: 0, daily_cap: 0, autofilm_enabled: false, note: null, updated_at: ago(now, 600), updated_by: ADMIN_UID, ...l,
  });
  const store = (id: string, name: string, l: Partial<FixtureStore> = {}): FixtureStore => ({
    store_id: id, name, status: "active", ledger: null, month: 0, day: 0, last_at: null, ...l,
  });
  const GROUP = "5a000000-0000-4000-8000-000000000006";
  const groupStores: FixtureStore[] = [
    store("5b000000-0000-4000-8000-000000000061", "Sample Group INFINITI", {
      ledger: storeLedger({ monthly_cap: 30, daily_cap: 5, autofilm_enabled: true, note: "Sample: the one pilot store." }), month: 12, day: 2, last_at: ago(now, 9),
    }),
    store("5b000000-0000-4000-8000-000000000062", "Sample Group Nissan", { ledger: storeLedger({ enabled: false, monthly_cap: 10, note: "Sample: after the pilot." }) }),
    store("5b000000-0000-4000-8000-000000000063", "Sample Group Honda"),
    store("5b000000-0000-4000-8000-000000000064", "Sample Group Hyundai"),
    store("5b000000-0000-4000-8000-000000000065", "Sample Group Kia"),
    store("5b000000-0000-4000-8000-000000000066", "Sample Group Used Cars"),
    store("5b000000-0000-4000-8000-000000000067", "Sample Group Closed Store", { status: "inactive" }),
  ];
  const rooftops: FixtureRooftop[] = empty ? [
    { tenant_id: "5a000000-0000-4000-8000-000000000003", name: "Sample Rooftop East", is_active: true, autolabels_status: "trial", instant_vin: null, ledger: null,
      stores: [store("5b000000-0000-4000-8000-000000000031", "Sample East Main")],
      month: 0, day: 0, employee_max_day: 0, last_at: null, last_claim: null },
  ] : [
    { tenant_id: "5a000000-0000-4000-8000-000000000001", name: "Sample Rooftop North", is_active: true, autolabels_status: "active",
      instant_vin: { enabled: true, automatic_miss: true, sister_apps: { autofilm: true }, stores: ["5b000000-0000-4000-8000-000000000011"] },
      ledger: ledger({ autofilm_enabled: true, autofilm_rooftop_id: "af000000-0000-4000-8000-00000000a001", note: "Sample: pilot rooftop." }),
      stores: [store("5b000000-0000-4000-8000-000000000011", "Sample North Main Street", { ledger: storeLedger({ autofilm_enabled: true }), month: 31, day: 5, last_at: ago(now, 12) })],
      month: 31, day: 5, employee_max_day: 3, last_at: ago(now, 12), last_claim: { at: ago(now, 4), decision: "recently_decoded" } },
    { tenant_id: "5a000000-0000-4000-8000-000000000002", name: "Sample Rooftop South", is_active: true, autolabels_status: "active",
      instant_vin: { enabled: true, automatic_miss: false, sister_apps: { autofilm: false }, stores: ["5b000000-0000-4000-8000-000000000021"] },
      ledger: ledger({ monthly_cap: 20, daily_cap: 5, per_employee_daily_cap: 0, approval_mode: "approval_required" }),
      stores: [store("5b000000-0000-4000-8000-000000000021", "Sample South Avenue", { ledger: storeLedger({}), month: 6, day: 1, last_at: ago(now, 95) })],
      month: 6, day: 1, employee_max_day: 1, last_at: ago(now, 95), last_claim: { at: ago(now, 18), decision: "approval_required" } },
    { tenant_id: "5a000000-0000-4000-8000-000000000005", name: "Sample Pilot Group (settings only)", is_active: true, autolabels_status: "active",
      instant_vin: { automatic_miss: true, enabled: true }, ledger: null,
      stores: [store("5b000000-0000-4000-8000-000000000051", "Sample Pilot Downtown"), store("5b000000-0000-4000-8000-000000000052", "Sample Pilot Airport")],
      month: 0, day: 0, employee_max_day: 0, last_at: null, last_claim: { at: ago(now, 300), decision: "tenant_not_authorized" } },
    { tenant_id: "5a000000-0000-4000-8000-000000000003", name: "Sample Rooftop East", is_active: true, autolabels_status: "trial", instant_vin: null, ledger: null,
      stores: [store("5b000000-0000-4000-8000-000000000031", "Sample East Main")],
      month: 0, day: 0, employee_max_day: 0, last_at: null, last_claim: null },
    { tenant_id: "5a000000-0000-4000-8000-000000000004", name: "Sample Pre-Owned Center", is_active: true, autolabels_status: "active",
      instant_vin: { enabled: false, automatic_miss: false, sister_apps: { autofilm: false }, stores: [] }, ledger: ledger({ enabled: false, monthly_cap: 10, daily_cap: 2, per_employee_daily_cap: 0 }),
      stores: [store("5b000000-0000-4000-8000-000000000041", "Sample Pre-Owned Lot", { ledger: storeLedger({ enabled: false }) })],
      month: 0, day: 0, employee_max_day: 0, last_at: null, last_claim: null },
    { tenant_id: GROUP, name: "Sample Auto Group", is_active: true, autolabels_status: "active",
      instant_vin: { enabled: true, automatic_miss: true, sister_apps: { autofilm: true }, stores: ["5b000000-0000-4000-8000-000000000061"] },
      ledger: ledger({ monthly_cap: 60, daily_cap: 10, per_employee_daily_cap: 3, autofilm_enabled: true, autofilm_rooftop_id: "af000000-0000-4000-8000-00000000a006", note: "Sample: six stores, one on." }),
      stores: groupStores,
      month: 12, day: 2, employee_max_day: 2, last_at: ago(now, 9), last_claim: { at: ago(now, 9), decision: "authorized" } },
  ];
  const approvals: ApprovalRow[] = empty ? [] : [
    { id: 12, tenant_id: rooftops[1].tenant_id, vin: FIXTURE_VINS.phev, granted_by: ADMIN_UID, granted_at: ago(now, 7), expires_at: ahead(now, 23), note: "Sample: customer on the lot", consumed_at: null, consumed_claim_id: null, revoked_at: null },
    { id: 11, tenant_id: rooftops[1].tenant_id, vin: FIXTURE_VINS.hybrid, granted_by: ADMIN_UID, granted_at: ago(now, 140), expires_at: ago(now, 80), note: null, consumed_at: ago(now, 95), consumed_claim_id: 296, revoked_at: null },
  ];
  const requests = empty ? [] : [{ tenant_id: rooftops[1].tenant_id, vin: FIXTURE_VINS.diesel, attempts: 2, last_at: ago(now, 18) }];
  const vins = [FIXTURE_VINS.gasoline, FIXTURE_VINS.hybrid, FIXTURE_VINS.ev, FIXTURE_VINS.diesel, FIXTURE_VINS.phev, FIXTURE_VINS.unsupported];
  const recent = empty ? [] : [
    { at: 4, t: 0, vin: 0, via: "member", decision: "recently_decoded", status: "prevented", http: null, ms: null, by: null },
    { at: 12, t: 0, vin: 0, via: "member", decision: "authorized", status: "succeeded", http: 200, ms: 1180, by: "provider" },
    { at: 18, t: 1, vin: 3, via: "member", decision: "approval_required", status: "prevented", http: null, ms: null, by: null },
    { at: 31, t: 0, vin: 1, via: "sister_app", decision: "authorized", status: "succeeded", http: 200, ms: 1420, by: "provider" },
    { at: 33, t: 0, vin: 1, via: "sister_app", decision: "in_flight", status: "prevented", http: null, ms: null, by: null },
    { at: 58, t: 0, vin: 5, via: "member", decision: "authorized", status: "rejected", http: 404, ms: 610, by: "provider" },
    { at: 95, t: 1, vin: 1, via: "member", decision: "authorized", status: "succeeded", http: 200, ms: 1260, by: "provider" },
    { at: 140, t: 0, vin: 3, via: "sister_app", decision: "authorized", status: "rate_limited", http: 429, ms: 240, by: "provider" },
    { at: 260, t: 0, vin: 4, via: "member", decision: "authorized", status: "not_sent", http: null, ms: null, by: "provider" },
    { at: 300, t: 2, vin: 2, via: "member", decision: "tenant_not_authorized", status: "prevented", http: null, ms: null, by: null },
    { at: 1500, t: 1, vin: 2, via: "member", decision: "authorized", status: "uncertain", http: null, ms: null, by: "timeout" },
  ].map((r, i) => ({
    id: 300 - i, at: ago(now, r.at), tenant_id: rooftops[r.t].tenant_id, tenant_name: rooftops[r.t].name, vin: vins[r.vin], requested_via: r.via,
    decision: r.decision, status: r.status, repurchase_confirmed: false, http_status: r.http, latency_ms: r.ms,
    settled_at: r.by ? ago(now, r.at - 0.05) : null, settled_by: r.by,
  }));
  const stale = empty ? [] : [{ claim_id: 301, tenant_id: rooftops[0].tenant_id, vin: FIXTURE_VINS.ev, at: ago(now, 3) }];
  return { authorization, rooftops, approvals, requests, recent, stale, nextApproval: 13, audit: [] as Array<{ action: string; details: Json }> };
}

/** An AdminRpc backed by sample data, for development screens and tests. */
export function createFixtureRpc(scenario: FixtureScenario, opts: { now?: () => number; delayMs?: number } = {}):
  AdminRpc & { calls: Array<{ fn: string; args?: Record<string, unknown> }>; audit: Array<{ action: string; details: Json }> } {
  const now = opts.now ?? (() => Date.now());
  const state = seed(scenario, now());
  const calls: Array<{ fn: string; args?: Record<string, unknown> }> = [];
  const settle = <T,>(v: T): Promise<T> => (opts.delayMs ? new Promise((r) => setTimeout(() => r(v), opts.delayMs)) : Promise.resolve(v));
  const empty = scenario === "empty";
  const nameOf = (id: string) => state.rooftops.find((r) => r.tenant_id === id)?.name ?? null;

  const approvalState = (a: ApprovalRow, t: number) => a.consumed_at ? "consumed" : a.revoked_at ? "revoked" : Date.parse(a.expires_at) <= t ? "expired" : "open";

  const overview = () => {
    const t = now();
    const d = new Date(t);
    const monthStart = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
    const dayStart = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString();
    const a = state.authorization;
    const month = state.rooftops.reduce((n, r) => n + r.month, 0);
    const day = state.rooftops.reduce((n, r) => n + r.day, 0);
    const legacyMonth = empty ? 0 : 3;
    const rooftops = state.rooftops.map((r) => {
      const iv = r.instant_vin;
      const o = isObj(iv);
      const s = {
        present: iv !== null, valid: iv === null || o,
        enabled: o && iv.enabled === true, automatic_miss: o && iv.automatic_miss === true, autofilm: o && isObj(iv.sister_apps) && iv.sister_apps.autofilm === true,
      };
      const open = state.approvals.filter((x) => x.tenant_id === r.tenant_id && approvalState(x, t) === "open").length;
      const listed = storeList(iv);
      const stores = [...r.stores].sort((x, y) => Number(y.status === "active") - Number(x.status === "active") || x.name.localeCompare(y.name)).map((st) => {
        const inList = listed === undefined ? null : listed.includes(st.store_id);
        return {
          store_id: st.store_id, name: st.name, status: st.status, ledger: st.ledger ? { ...st.ledger } : null, listed: inList,
          in_sync: (inList ?? st.status === "active") === (st.ledger?.enabled ?? false),
          spend: { month: st.month, day: st.day, last_at: st.last_at, month_cap: st.ledger?.monthly_cap ?? null, day_cap: st.ledger?.daily_cap ?? null },
        };
      });
      const active = r.stores.filter((x) => x.status === "active");
      return {
        tenant_id: r.tenant_id, name: r.name, is_active: r.is_active, autolabels_status: r.autolabels_status,
        ledger: r.ledger ? { ...r.ledger } : null,
        settings: s,
        in_sync: (r.ledger?.enabled ?? false) === s.enabled && (r.ledger?.autofilm_enabled ?? false) === s.autofilm,
        spend: {
          month: r.month, day: r.day, employee_max_day: r.employee_max_day,
          month_cap: r.ledger ? Math.min(r.ledger.monthly_cap, a.per_tenant_monthly_cap) : null,
          day_cap: r.ledger?.daily_cap ?? null, employee_day_cap: r.ledger?.per_employee_daily_cap ?? null, last_at: r.last_at,
        },
        last_claim: r.last_claim,
        open_approvals: open,
        awaiting_approval: state.requests.filter((q) => q.tenant_id === r.tenant_id).length,
        stores,
        active_stores: active.length,
        enabled_stores: active.filter((x) => x.ledger?.enabled).length,
        store_required: active.length > 1,
        store_list: listed === undefined ? { present: false, valid: true } : { present: true, valid: isObj(iv) && Array.isArray(iv.stores) },
      };
    }).sort((x, y) => Number(y.ledger?.enabled ?? false) - Number(x.ledger?.enabled ?? false) || y.spend.month - x.spend.month || x.name.localeCompare(y.name));
    return {
      schema: 2,
      generated_at: new Date(t).toISOString(),
      window: { timezone: "UTC", session_timezone: "UTC", month_start: monthStart, day_start: dayStart },
      authorization: { ...a },
      functions: { claim_decode: true, settle_claim: true, authorize_pull_v1: true, admin_summary: true, settings_guard: !empty, set_store: true },
      limits: { max_cap: INSTANT_VIN_LIMITS.maxCap, reuse_window_max_seconds: INSTANT_VIN_LIMITS.reuseWindowMaxSeconds, approval_max_minutes: INSTANT_VIN_LIMITS.approvalMaxMinutes },
      spend: {
        month: { claims: month, legacy: legacyMonth, total: month + legacyMonth, cap: a.monthly_pull_cap, per_tenant_cap: a.per_tenant_monthly_cap,
                 by_product: { autolabels: Math.max(0, month + legacyMonth - 9), autofilm: Math.min(month + legacyMonth, 9) } },
        day: { claims: day, legacy: 0, total: day, cap: a.daily_pull_cap },
      },
      decisions: empty ? { today: {}, month: {}, status_today: {}, status_month: {} } : {
        today: { authorized: 6, recently_decoded: 4, in_flight: 2, approval_required: 1, tenant_not_authorized: 1 },
        month: { authorized: 37, recently_decoded: 22, in_flight: 9, charge_uncertain: 1, approval_required: 3, tenant_not_authorized: 5, daily_cap: 2 },
        status_today: { succeeded: 4, rejected: 1, rate_limited: 1 },
        status_month: { succeeded: 29, rejected: 3, rate_limited: 2, not_sent: 1, uncertain: 1, error: 1 },
      },
      latency: empty
        ? { "24h": { since: ago(t, 1440), requests: pct(0, null, null), decoded: pct(0, null, null), reused: pct(0, null, null), provider: pct(0, null, null) },
            "7d": { since: ago(t, 10080), requests: pct(0, null, null), decoded: pct(0, null, null), reused: pct(0, null, null), provider: pct(0, null, null) } }
        : { "24h": { since: ago(t, 1440), requests: pct(41, 640, 2310), decoded: pct(6, 1890, 3120), reused: pct(29, 210, 480), provider: pct(5, 1260, 2890) },
            "7d": { since: ago(t, 10080), requests: pct(212, 690, 2480), decoded: pct(37, 1940, 3380), reused: pct(151, 220, 510), provider: pct(35, 1310, 3420) } },
      provider: empty ? { available: true, "24h": { since: ago(t, 1440), total: 0, ok: 0, errors: 0, refused: 0, unrecorded: 0, by_outcome: {}, last_ok_at: null, last_error_at: null },
                          "7d": { since: ago(t, 10080), total: 0, ok: 0, errors: 0, refused: 0, unrecorded: 0, by_outcome: {}, last_ok_at: null, last_error_at: null },
                          account: { monthly_call_cap: 5000, enabled: true, month_calls: 0 } }
        : { available: true,
            "24h": { since: ago(t, 1440), total: 7, ok: 5, errors: 1, refused: 1, unrecorded: 0, by_outcome: { ok: 4, no_result: 1, refused_rate: 1, budget_denied: 1 }, last_ok_at: ago(t, 12), last_error_at: ago(t, 140) },
            "7d": { since: ago(t, 10080), total: 41, ok: 34, errors: 4, refused: 2, unrecorded: 1, by_outcome: { ok: 31, no_result: 3, refused_rate: 2, provider_error: 1, transport_error: 1, budget_denied: 2, admitted: 1 }, last_ok_at: ago(t, 12), last_error_at: ago(t, 140) },
            account: { monthly_call_cap: 5000, enabled: true, month_calls: 1844 } },
      rooftops,
      rooftops_total: rooftops.length,
      approvals: state.approvals.map((x) => ({ ...x, tenant_name: nameOf(x.tenant_id), state: approvalState(x, t) })).sort((x, y) => y.id - x.id),
      approval_requests: state.requests.map((q) => ({ ...q, tenant_name: nameOf(q.tenant_id),
        open_approval: state.approvals.some((x) => x.tenant_id === q.tenant_id && x.vin === q.vin && approvalState(x, t) === "open") })),
      recent_claims: state.recent,
      stale_pending: state.stale.length,
    };
  };

  const reconcileReport = (apply: boolean) => {
    const t = now();
    const a = state.authorization;
    const ids = state.stale.map((s) => s.claim_id);
    const staleList = state.stale.map((s) => ({ ...s, age_seconds: Math.round((t - Date.parse(s.at)) / 1000) }));
    if (apply) {
      state.audit.push({ action: "instant_vin_reconciled", details: { settled: ids.length, claim_ids: ids } });
      state.stale = [];
    }
    const month = state.rooftops.reduce((n, r) => n + r.month, 0);
    const legacy = empty ? 0 : 3;
    return {
      ok: true, applied: apply, generated_at: new Date(t).toISOString(),
      window: { timezone: "UTC" }, pending_timeout_seconds: a.pending_timeout_seconds,
      stale_pending: { count: staleList.length, claims: staleList },
      settled: apply ? ids.length : 0,
      provider_events_available: true,
      claims_without_event: empty ? { count: 0, claims: [] } : { count: 1, claims: [{ claim_id: 290, tenant_id: state.rooftops[1].tenant_id, vin: FIXTURE_VINS.ev, at: ago(t, 1500), status: "uncertain" }] },
      events_without_claim: empty ? { count: 0, events: [] } : { count: 1, events: [{ event_id: 8812, tenant_id: state.rooftops[0].tenant_id, vin: FIXTURE_VINS.gasoline, at: ago(t, 2900), outcome: "ok", legacy_pull_id: 41 }] },
      totals: {
        month: { claims: month, legacy_unlinked: legacy, legacy_linked: month, legacy_rows: month + legacy, total: month + legacy, cap: a.monthly_pull_cap, provider_events: empty ? 0 : month + legacy - 1 },
        day: { claims: state.rooftops.reduce((n, r) => n + r.day, 0), legacy_unlinked: 0, total: state.rooftops.reduce((n, r) => n + r.day, 0), cap: a.daily_pull_cap },
      },
      rooftops: state.rooftops.filter((r) => r.month > 0).map((r) => ({
        tenant_id: r.tenant_id, name: r.name,
        month: { claims: r.month, legacy: 0, total: r.month, cap: r.ledger ? Math.min(r.ledger.monthly_cap, a.per_tenant_monthly_cap) : null },
        day: { total: r.day, cap: r.ledger?.daily_cap ?? null },
        over_cap: r.ledger ? r.month > Math.min(r.ledger.monthly_cap, a.per_tenant_monthly_cap) || r.day > r.ledger.daily_cap : r.month > a.per_tenant_monthly_cap,
      })),
    };
  };

  const rpc = (fn: string, args?: Record<string, unknown>) => {
    calls.push({ fn, args });
    if (scenario === "missing") return settle({ data: null, error: { code: "PGRST202", message: `Could not find the function public.${fn} in the schema cache` } });
    if (scenario === "forbidden") return settle({ data: null, error: { code: "42501", message: "platform admin required" } });
    if (scenario === "error") return settle({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });
    const stamp = new Date(now()).toISOString();

    if (fn === "instant_vin_admin_overview") return settle({ data: overview(), error: null });
    if (fn === "instant_vin_admin_update") {
      const out = applyAuthorizationPatch(state.authorization, args?.p_patch, ADMIN_UID, stamp);
      if ("error" in out) return settle({ data: null, error: out.error });
      if (out.changed.length) state.audit.push({ action: out.action, details: { changed: out.changed } });
      state.authorization = out.after;
      return settle({ data: { ok: true, changed: out.changed, authorization: { ...out.after } }, error: null });
    }
    if (fn === "instant_vin_admin_set_rooftop") {
      const row = state.rooftops.find((r) => r.tenant_id === args?.p_tenant_id);
      if (!row) return settle({ data: null, error: { code: "22023", message: "unknown_tenant", details: String(args?.p_tenant_id) } });
      const out = applyRooftopPatch(row, args?.p_patch, ADMIN_UID, stamp);
      if ("error" in out) return settle({ data: null, error: out.error });
      const before = row.instant_vin;
      if (out.changed) {
        row.ledger = out.ledger;
        row.instant_vin = out.instantVin;
        state.audit.push({ action: "instant_vin_rooftop_changed", details: { tenant_id: row.tenant_id } });
      }
      return settle({ data: { ok: true, changed: out.changed, tenant_id: row.tenant_id, ledger: row.ledger, instant_vin: row.instant_vin, before }, error: null });
    }
    if (fn === "instant_vin_admin_set_store") {
      const row = state.rooftops.find((r) => r.tenant_id === args?.p_tenant_id);
      if (!row) return settle({ data: null, error: { code: "22023", message: "unknown_tenant", details: String(args?.p_tenant_id) } });
      const out = applyStoreChange(row, args, ADMIN_UID, stamp);
      if ("error" in out) return settle({ data: null, error: out.error });
      const before = storeList(row.instant_vin) ?? null;
      if (out.changed) {
        row.stores = row.stores.map((x) => (x.store_id === out.store.store_id ? out.store : x));
        row.instant_vin = out.instantVin;
        state.audit.push({ action: "instant_vin_store_changed", details: { tenant_id: row.tenant_id, store_id: out.store.store_id, stores_before: before, stores_after: out.stores } });
      }
      return settle({ data: { ok: true, changed: out.changed, tenant_id: row.tenant_id, store_id: out.store.store_id, store: out.ledger, stores: out.stores, stores_before: before }, error: null });
    }
    if (fn === "instant_vin_admin_approve_pull") {
      const tenant = String(args?.p_tenant_id ?? "");
      const vin = String(args?.p_vin ?? "").trim().toUpperCase();
      const minutes = args?.p_minutes;
      if (!state.rooftops.some((r) => r.tenant_id === tenant)) return settle({ data: null, error: { code: "22023", message: "unknown_tenant", details: tenant } });
      if (!VIN_RE.test(vin)) return settle({ data: null, error: { code: "22023", message: "invalid_value", details: "the VIN must be 17 characters, without I, O or Q" } });
      if (!wholeIn(minutes, 1, INSTANT_VIN_LIMITS.approvalMaxMinutes)) return settle({ data: null, error: { code: "22023", message: "invalid_value", details: "an approval lasts from 1 to 1440 minutes" } });
      const superseded = state.approvals.filter((x) => x.tenant_id === tenant && x.vin === vin && !x.consumed_at && !x.revoked_at);
      superseded.forEach((x) => { x.revoked_at = stamp; });
      const row: ApprovalRow = { id: state.nextApproval++, tenant_id: tenant, vin, granted_by: ADMIN_UID, granted_at: stamp, expires_at: ahead(now(), minutes as number),
        note: trimmed(args?.p_note), consumed_at: null, consumed_claim_id: null, revoked_at: null };
      state.approvals.push(row);
      state.audit.push({ action: "instant_vin_pull_approved", details: { approval_id: row.id, vin } });
      const mode = state.rooftops.find((r) => r.tenant_id === tenant)?.ledger?.approval_mode ?? null;
      return settle({ data: { ok: true, approval_id: row.id, tenant_id: tenant, vin, expires_at: row.expires_at, approval_mode: mode, superseded: superseded.map((x) => x.id) }, error: null });
    }
    if (fn === "instant_vin_admin_revoke_approval") {
      const row = state.approvals.find((x) => x.id === args?.p_approval_id && !x.consumed_at && !x.revoked_at);
      if (!row) return settle({ data: { ok: true, changed: false, approval_id: args?.p_approval_id }, error: null });
      row.revoked_at = stamp;
      state.audit.push({ action: "instant_vin_pull_approval_revoked", details: { approval_id: row.id } });
      return settle({ data: { ok: true, changed: true, approval_id: row.id }, error: null });
    }
    if (fn === "instant_vin_admin_reconcile") return settle({ data: reconcileReport(args?.p_apply === true), error: null });
    return settle({ data: null, error: { code: "PGRST202", message: `Could not find the function public.${fn}` } });
  };
  return Object.assign(rpc, { calls, audit: state.audit });
}
