import { describe, expect, it, vi } from "vitest";
import {
  budgetDraftFrom, budgetPatch, capUse, classifyAdminError, datasetHealth, latencyVerdict, loadOverview, parseOverview,
  providerVerdict, pullState, reasonProblem, setRooftop, updateAuthorization,
  type AdminRpc, type HealthWindow, type PullAuthorization,
} from "./instantVinAdmin";

// The answer instant_vin_admin_overview() gave on the scratch PostgreSQL 16
// (00_stub.sql + the proposed migration, two pulls inserted), note text replaced.
const SQL_OVERVIEW = {
  pulls: { day: 0, month: 2, month_by_product: { autofilm: 1, autolabels: 1 } },
  health: {
    "7d": {
      since: "2026-12-16T00:10:54.745412+00:00", total: 2, finished: 2, in_flight: 0, by_outcome: { ok: 1, rate_limited: 1 },
      last_ok_at: "2026-12-22T10:00:00+00:00", latency_ms: { p50: 750, p95: 1155, samples: 2 }, unrecorded: 0,
      last_error_at: "2026-12-22T11:00:00+00:00", by_http_status: { "200": 1, "429": 1 },
    },
    "24h": {
      since: "2026-12-22T00:10:54.745412+00:00", total: 2, finished: 2, in_flight: 0, by_outcome: { ok: 1, rate_limited: 1 },
      last_ok_at: "2026-12-22T10:00:00+00:00", latency_ms: { p50: 750, p95: 1155, samples: 2 }, unrecorded: 0,
      last_error_at: "2026-12-22T11:00:00+00:00", by_http_status: { "200": 1, "429": 1 },
    },
  },
  limits: { max_cap: 100000, note_max: 500, note_min: 5, max_duplicate_window_minutes: 10080 },
  schema: 1,
  window: { timezone: "Etc/UTC", day_start: "2026-12-23T00:00:00+00:00", month_start: "2026-12-01T00:00:00+00:00" },
  rooftops: [{
    name: "Sample Rooftop North", enabled: true, autofilm: false, day_pulls: 0, is_active: true, tenant_id: "11111111-1111-4111-8111-111111111111",
    month_pulls: 2, last_pull_at: "2026-12-22T11:00:00+00:00", automatic_miss: true, settings_valid: true, settings_present: true, autolabels_status: "active",
  }],
  functions: { finish_pull: false, authorize_pull_v1: true, authorize_pull_v2: false },
  generated_at: "2026-12-23T00:10:54.745412+00:00",
  recent_pulls: [
    { at: "2026-12-22T11:00:00+00:00", id: 2, vin: "5N1DL1FS0TC330815", outcome: "rate_limited", product: "autofilm", tenant_id: "11111111-1111-4111-8111-111111111111",
      latency_ms: 300, finished_at: "2026-12-22T11:00:00.3+00:00", http_status: 429, tenant_name: "Sample Rooftop North", requested_via: "sister_app" },
    { at: "2026-12-22T10:00:00+00:00", id: 1, vin: "5N1DL1FS0TC330815", outcome: "ok", product: "autolabels", tenant_id: "11111111-1111-4111-8111-111111111111",
      latency_ms: 1200, finished_at: "2026-12-22T10:00:01.2+00:00", http_status: 200, tenant_name: "Sample Rooftop North", requested_via: "member" },
  ],
  authorization: {
    id: 1, note: "Sample note.", enabled: true, updated_at: "2026-12-23T00:10:54.689384+00:00", updated_by: null, daily_pull_cap: null,
    emergency_note: null, emergency_stop: false, monthly_pull_cap: 100, product_autofilm: true, product_autolabels: true,
    per_tenant_daily_cap: null, per_tenant_monthly_cap: 100, duplicate_window_minutes: 60,
  },
  rooftops_total: 1,
};

const AUTH: PullAuthorization = {
  enabled: true, monthlyPullCap: 100, perTenantMonthlyCap: 100, dailyPullCap: null, perTenantDailyCap: null, duplicateWindowMinutes: 60,
  productAutolabels: true, productAutofilm: true, emergencyStop: false, emergencyNote: null, note: null, updatedAt: null, updatedBy: null,
};

const windowOf = (over: Partial<HealthWindow>): HealthWindow => ({
  since: null, total: 0, finished: 0, inFlight: 0, unrecorded: 0, byOutcome: {}, byHttpStatus: {}, lastErrorAt: null, lastOkAt: null,
  latency: { samples: 0, p50: null, p95: null }, ...over,
});

describe("parseOverview", () => {
  it("reads the SQL answer field for field", () => {
    const o = parseOverview(SQL_OVERVIEW)!;
    expect(o.authorization).toEqual({ ...AUTH, note: "Sample note.", updatedAt: "2026-12-23T00:10:54.689384+00:00" });
    expect(o.pulls).toEqual({ month: 2, day: 0, monthByProduct: { autolabels: 1, autofilm: 1 } });
    expect(o.window).toEqual({ timezone: "Etc/UTC", monthStart: "2026-12-01T00:00:00+00:00", dayStart: "2026-12-23T00:00:00+00:00" });
    expect(o.functions).toEqual({ authorizePullV1: true, authorizePullV2: false, finishPull: false });
    expect(o.health.day.latency).toEqual({ samples: 2, p50: 750, p95: 1155 });
    expect(o.health.week.byHttpStatus).toEqual({ "200": 1, "429": 1 });
    expect(o.health.day.lastErrorAt).toBe("2026-12-22T11:00:00+00:00");
    expect(o.rooftops[0]).toMatchObject({ name: "Sample Rooftop North", enabled: true, automaticMiss: true, autofilm: false, monthPulls: 2, autolabelsStatus: "active" });
    expect(o.recentPulls.map((p) => [p.id, p.outcome, p.httpStatus, p.latencyMs])).toEqual([[2, "rate_limited", 429, 300], [1, "ok", 200, 1200]]);
  });

  it("refuses anything but schema 1 and never invents a switch", () => {
    expect(parseOverview(null)).toBeNull();
    expect(parseOverview({ ...SQL_OVERVIEW, schema: 2 })).toBeNull();
    const o = parseOverview({ schema: 1, authorization: { enabled: "true", emergency_stop: "yes" }, rooftops: [{ enabled: 1 }] })!;
    expect(o.authorization?.enabled).toBe(false);
    expect(o.authorization?.emergencyStop).toBe(false);
    expect(o.rooftops[0].enabled).toBe(false);
    expect(o.health.day.total).toBe(0);
  });

  it("reads a missing authorization row as null, not as defaults", () => {
    expect(parseOverview({ ...SQL_OVERVIEW, authorization: null })!.authorization).toBeNull();
  });
});

describe("classifyAdminError", () => {
  it("reads a missing function as the migration not installed", () => {
    expect(classifyAdminError({ code: "PGRST202", message: "Could not find the function public.instant_vin_admin_overview without parameters in the schema cache" })).toEqual({ kind: "not_installed" });
    expect(classifyAdminError({ code: "42883", message: "function public.instant_vin_admin_overview() does not exist" })).toEqual({ kind: "not_installed" });
  });
  it("reads 42501 as forbidden", () => {
    expect(classifyAdminError({ code: "42501", message: "platform admin required" })).toEqual({ kind: "forbidden" });
  });
  it("turns a validation refusal into a sentence with the server's detail", () => {
    expect(classifyAdminError({ code: "22023", message: "emergency_note_required", details: "say why pulls are being stopped, at least 5 characters" }))
      .toEqual({ kind: "invalid", code: "emergency_note_required", message: "A reason is required to stop pulls: Say why pulls are being stopped, at least 5 characters." });
    expect(classifyAdminError({ code: "22023", message: "unknown_key", details: "monthly_cap" })).toMatchObject({ message: "Unknown setting: Monthly_cap." });
  });
  it("keeps any other failure as failed with its message", () => {
    expect(classifyAdminError({ code: "57014", message: "canceling statement due to statement timeout" })).toEqual({ kind: "failed", message: "canceling statement due to statement timeout" });
    expect(classifyAdminError(null)).toBeNull();
  });
});

describe("RPC calls", () => {
  it("loads the overview and reports a bad shape as a failure", async () => {
    const ok: AdminRpc = vi.fn(async () => ({ data: SQL_OVERVIEW, error: null }));
    expect((await loadOverview(ok)).ok).toBe(true);
    expect(ok).toHaveBeenCalledWith("instant_vin_admin_overview", undefined);
    const bad: AdminRpc = async () => ({ data: { schema: 9 }, error: null });
    expect(await loadOverview(bad)).toMatchObject({ ok: false, failure: { kind: "failed" } });
    const thrown: AdminRpc = async () => { throw new Error("network down"); };
    expect(await loadOverview(thrown)).toEqual({ ok: false, failure: { kind: "failed", message: "network down" } });
  });

  it("sends the patch as p_patch and returns the changed keys", async () => {
    const rpc = vi.fn(async () => ({ data: { ok: true, changed: ["emergency_note", "emergency_stop", "enabled"] }, error: null }));
    const r = await updateAuthorization(rpc, { emergency_stop: true, emergency_note: "provider incident" });
    expect(rpc).toHaveBeenCalledWith("instant_vin_admin_update", { p_patch: { emergency_stop: true, emergency_note: "provider incident" } });
    expect(r).toEqual({ ok: true, value: { changed: ["emergency_note", "emergency_stop", "enabled"] } });
  });

  it("sends null for every rooftop switch not being changed", async () => {
    const rpc = vi.fn(async () => ({ data: { ok: true, changed: true }, error: null }));
    await setRooftop(rpc, { tenantId: "t1", autofilm: true });
    expect(rpc).toHaveBeenCalledWith("instant_vin_admin_set_rooftop", { p_tenant_id: "t1", p_enabled: null, p_automatic_miss: null, p_autofilm: true });
  });
});

describe("budgetPatch", () => {
  const draft = budgetDraftFrom(AUTH);
  it("sends nothing when nothing changed", () => {
    expect(budgetPatch(AUTH, draft)).toEqual({ patch: {}, errors: {} });
  });
  it("sends only the changed keys, blank daily caps as null", () => {
    const withDaily = { ...AUTH, dailyPullCap: 20 };
    expect(budgetPatch(withDaily, { ...budgetDraftFrom(withDaily), monthlyPullCap: "1,500", perTenantMonthlyCap: "60", dailyPullCap: " ", note: "  pilot  " }).patch)
      .toEqual({ monthly_pull_cap: 1500, per_tenant_monthly_cap: 60, daily_pull_cap: null, note: "pilot" });
  });
  it("refuses what the server refuses", () => {
    expect(budgetPatch(AUTH, { ...draft, monthlyPullCap: "-1" }).errors.monthlyPullCap).toMatch(/whole number from 0 to 100,000/);
    expect(budgetPatch(AUTH, { ...draft, monthlyPullCap: "1.5" }).errors.monthlyPullCap).toBeDefined();
    expect(budgetPatch(AUTH, { ...draft, monthlyPullCap: "100001" }).errors.monthlyPullCap).toBeDefined();
    expect(budgetPatch(AUTH, { ...draft, duplicateWindowMinutes: "10081" }).errors.duplicateWindowMinutes).toBeDefined();
    expect(budgetPatch(AUTH, { ...draft, duplicateWindowMinutes: "" }).errors.duplicateWindowMinutes).toBeDefined();
    expect(budgetPatch(AUTH, { ...draft, perTenantMonthlyCap: "101" }).errors.perTenantMonthlyCap).toMatch(/cannot be above monthly pulls/);
    expect(budgetPatch(AUTH, { ...draft, dailyPullCap: "101" }).errors.dailyPullCap).toMatch(/cannot be above monthly pulls/);
    expect(budgetPatch(AUTH, { ...draft, perTenantDailyCap: "101" }).errors.perTenantDailyCap).toMatch(/per rooftop/);
    expect(budgetPatch(AUTH, { ...draft, dailyPullCap: "10", perTenantDailyCap: "20" }).errors.perTenantDailyCap).toMatch(/above daily pulls/);
    expect(budgetPatch(AUTH, { ...draft, note: "x".repeat(501) }).errors.note).toBeDefined();
    expect(budgetPatch(AUTH, { ...draft, monthlyPullCap: "-1" }).patch).toEqual({});
  });
});

describe("reasonProblem", () => {
  it("needs 5 to 500 trimmed characters", () => {
    expect(reasonProblem("  abc  ")).toMatch(/at least 5/);
    expect(reasonProblem("abcde")).toBeNull();
    expect(reasonProblem("x".repeat(501))).toMatch(/under 500/);
  });
});

describe("verdicts", () => {
  it("pullState takes the most restrictive state first", () => {
    expect(pullState(null).label).toBe("No authorization row");
    expect(pullState({ ...AUTH, emergencyStop: true, emergencyNote: "incident" })).toMatchObject({ tone: "danger", label: "Emergency stop" });
    expect(pullState({ ...AUTH, enabled: false }).label).toBe("Off");
    expect(pullState({ ...AUTH, monthlyPullCap: 0 }).label).toBe("On, no budget");
    expect(pullState({ ...AUTH, productAutolabels: false, productAutofilm: false }).label).toBe("On, no product");
    expect(pullState(AUTH)).toMatchObject({ tone: "success", label: "On" });
  });

  it("capUse", () => {
    expect(capUse(5, null)).toMatchObject({ percent: null, label: "5 used, no cap" });
    expect(capUse(0, 0)).toMatchObject({ percent: 100, tone: "warning" });
    expect(capUse(79, 100).tone).toBe("success");
    expect(capUse(80, 100).tone).toBe("warning");
    expect(capUse(100, 100)).toMatchObject({ tone: "danger", label: "100 of 100" });
  });

  it("providerVerdict never calls unrecorded pulls healthy", () => {
    expect(providerVerdict(windowOf({})).label).toBe("No pulls");
    expect(providerVerdict(windowOf({ total: 3, unrecorded: 3 })).label).toBe("Not recorded");
    expect(providerVerdict(windowOf({ total: 4, finished: 4, byOutcome: { ok: 3, unsupported: 1 } })).label).toBe("Operational");
    expect(providerVerdict(windowOf({ total: 4, finished: 4, byOutcome: { ok: 3, timeout: 1 } }))).toMatchObject({ tone: "warning", label: "Errors seen" });
    expect(providerVerdict(windowOf({ total: 4, finished: 4, byOutcome: { ok: 2, rate_limited: 1, error: 1 } }))).toMatchObject({ tone: "danger", label: "Failing" });
  });

  it("latencyVerdict measures p95 against the 4 s decode timeout", () => {
    expect(latencyVerdict(windowOf({})).label).toBe("Not measured");
    expect(latencyVerdict(windowOf({ latency: { samples: 5, p50: 900, p95: 2000 } })).label).toBe("Within timeout");
    expect(latencyVerdict(windowOf({ latency: { samples: 5, p50: 900, p95: 3100 } })).label).toBe("Slow");
    expect(latencyVerdict(windowOf({ latency: { samples: 5, p50: 900, p95: 4000 } })).label).toBe("At the timeout");
  });
});

describe("datasetHealth (D6 manifest)", () => {
  const rev = (status: string, ok = true) => ({
    source_url: "https://static.nhtsa.gov/nhtsa/downloads/Safercar/Safercar_data.csv", retrieved_at: "2026-12-22T00:00:00Z",
    sha256: "db62cffdad8cf8007c51448700802132ec4ecab7724f6f16e0bc54cf8238a89d", rows: 17560, model_years: [2011, 2027],
    validation: { ok, checks: [{ name: "rows", ok, detail: "17560" }] }, status,
  });
  it("says No dataset when the manifest is absent", () => {
    expect(datasetHealth(undefined).map((d) => [d.key, d.verdict.label])).toEqual([["epa_vehicles", "No dataset"], ["nhtsa_ncap", "No dataset"]]);
    expect(datasetHealth({ schema: 2, datasets: {} }).every((d) => d.verdict.label === "No dataset")).toBe(true);
  });
  it("reads an active, validated revision", () => {
    const [epa, nhtsa] = datasetHealth({ schema: 1, datasets: {
      epa_vehicles: { active: null, previous: null, revisions: { "epa-2026-12": rev("pending_download") } },
      nhtsa_ncap: { active: "ncap-2026-12-22", previous: null, revisions: { "ncap-2026-12-22": rev("active") } },
    } });
    expect(epa.verdict.label).toBe("Download pending");
    expect(nhtsa.verdict).toMatchObject({ tone: "success", label: "Active" });
    expect(nhtsa.active).toMatchObject({ revision: "ncap-2026-12-22", rows: 17560, modelYears: [2011, 2027], validationOk: true });
  });
  it("flags a failed validation and a broken active pointer", () => {
    const [epa, nhtsa] = datasetHealth({ schema: 1, datasets: {
      epa_vehicles: { active: "x", previous: null, revisions: {} },
      nhtsa_ncap: { active: "r1", previous: null, revisions: { r1: rev("active", false) } },
    } });
    expect(epa.verdict.label).toBe("Manifest broken");
    expect(nhtsa.verdict).toMatchObject({ tone: "danger", label: "Validation failed" });
  });
});
