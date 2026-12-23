import { describe, expect, it } from "vitest";
import {
  approvalProblems, budgetDraftFrom, budgetPatch, capUse, classifyAdminError, datasetHealth, duplicatesPrevented, latencyVerdict, loadOverview,
  parseOverview, parseReconcile, providerVerdict, pullState, reasonProblem, reconcile, rooftopDraftFrom, rooftopPatch, rooftopVerdict, servesLabel,
  setRooftop, setStore, approvePull, revokeApproval, updateAuthorization, storeCapUse, storeDraftFrom, storePatch, storeVerdict,
  type AdminRpc, type PullAuthorization, type RooftopRow, type StoreRow,
} from "./instantVinAdmin";

// The overview exactly as instant_vin_admin_overview() builds it (schema 2),
// trimmed to one rooftop of each kind.
const RAW = {
  schema: 2,
  generated_at: "2026-12-23T15:00:00+00:00",
  window: { timezone: "UTC", session_timezone: "America/New_York", month_start: "2026-12-01T00:00:00+00:00", day_start: "2026-12-23T00:00:00+00:00" },
  authorization: {
    id: 1, enabled: true, monthly_pull_cap: 100, per_tenant_monthly_cap: 100, note: "pilot", updated_at: "2026-12-23T12:00:00+00:00",
    daily_pull_cap: 20, reuse_window_seconds: 1800, pending_timeout_seconds: 30, product_autolabels: true, product_autofilm: false,
    emergency_stop: false, emergency_note: null, emergency_at: null, updated_by: "aaaaaaaa-0000-4000-8000-000000000001",
  },
  functions: { claim_decode: true, settle_claim: true, authorize_pull_v1: true, admin_summary: true, settings_guard: false },
  spend: { month: { claims: 6, legacy: 3, total: 9, cap: 100, per_tenant_cap: 100, by_product: { autolabels: 7, autofilm: 2 } }, day: { claims: 6, legacy: 2, total: 8, cap: 20 } },
  decisions: { today: { authorized: 7, recently_decoded: 2, in_flight: 1, rooftop_mismatch: 1 }, month: { authorized: 7, charge_uncertain: 1 }, status_today: { succeeded: 1, not_sent: 1 }, status_month: {} },
  latency: {
    "24h": { since: "x", requests: { n: 20, p50: 1050, p95: 1905 }, decoded: { n: 10, p50: 550, p95: 955 }, reused: { n: 10, p50: 1550, p95: 1955 }, provider: { n: 5, p50: 1150, p95: 1375 } },
    "7d": { since: "y", requests: { n: 0, p50: null, p95: null }, decoded: { n: 0, p50: null, p95: null }, reused: { n: 0, p50: null, p95: null }, provider: { n: 0, p50: null, p95: null } },
  },
  provider: {
    available: true,
    "24h": { since: "x", total: 3, ok: 1, errors: 1, refused: 1, unrecorded: 0, by_outcome: { ok: 1, provider_error: 1, budget_denied: 1 }, last_ok_at: "a", last_error_at: "b" },
    "7d": { since: "y", total: 4, ok: 1, errors: 2, refused: 1, unrecorded: 0, by_outcome: {}, last_ok_at: null, last_error_at: null },
    account: { monthly_call_cap: 5000, enabled: true, month_calls: 12 },
  },
  rooftops: [
    {
      tenant_id: "11111111-1111-4111-8111-111111111111", name: "North", is_active: true, autolabels_status: "active",
      ledger: { enabled: true, monthly_cap: 60, daily_cap: 10, per_employee_daily_cap: 2, autofilm_enabled: true, autofilm_rooftop_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", approval_mode: "automatic", note: null, updated_at: "t", updated_by: "u" },
      settings: { present: true, valid: true, enabled: true, automatic_miss: true, autofilm: true },
      in_sync: true,
      spend: { month: 7, day: 7, employee_max_day: 0, month_cap: 60, day_cap: 10, employee_day_cap: 2, last_at: "z" },
      last_claim: { at: "2026-12-23T14:00:00+00:00", decision: "authorized" }, open_approvals: 0, awaiting_approval: 0,
      stores: [
        { store_id: "a7000000-0000-4000-8000-000000000001", name: "North INFINITI", status: "active", listed: true, in_sync: true,
          ledger: { enabled: true, monthly_cap: 3, daily_cap: 0, autofilm_enabled: true, note: "Pilot store", updated_at: "t", updated_by: "u" },
          spend: { month: 3, day: 1, last_at: "z", month_cap: 3, day_cap: 0 } },
        { store_id: "a7000000-0000-4000-8000-000000000002", name: "North Nissan", status: "active", listed: false, in_sync: true, ledger: null,
          spend: { month: 0, day: 0, last_at: null, month_cap: null, day_cap: null } },
        { store_id: "a7000000-0000-4000-8000-000000000007", name: "North Closed", status: "inactive", listed: false, in_sync: true, ledger: null,
          spend: { month: 0, day: 0, last_at: null, month_cap: null, day_cap: null } },
      ],
      active_stores: 2, enabled_stores: 1, store_required: true, store_list: { present: true, valid: true },
    },
    {
      tenant_id: "55555555-5555-4555-8555-555555555555", name: "Pilot", is_active: true, autolabels_status: "active", ledger: null,
      settings: { present: true, valid: true, enabled: true, automatic_miss: true, autofilm: false }, in_sync: false,
      spend: { month: 0, day: 0, employee_max_day: 0, month_cap: null, day_cap: null, employee_day_cap: null, last_at: null },
      last_claim: null, open_approvals: 0, awaiting_approval: 0,
    },
  ],
  rooftops_total: 2,
  approvals: [{ id: 3, tenant_id: "2", tenant_name: "South", vin: "1FTFW1E50000004AB", granted_by: "u", granted_at: "g", expires_at: "e", note: null, consumed_at: null, consumed_claim_id: null, revoked_at: null, state: "open" }],
  approval_requests: [{ tenant_id: "2", tenant_name: "South", vin: "1FTFW1E50000004AC", attempts: 2, last_at: "l", open_approval: false }],
  recent_claims: [{ id: 9, at: "c", tenant_id: "1", tenant_name: "North", vin: "V", requested_via: "sister_app", decision: "authorized", status: "pending", repurchase_confirmed: false, http_status: null, latency_ms: null, settled_at: null, settled_by: null }],
  stale_pending: 1,
};

const auth = (over: Partial<PullAuthorization> = {}): PullAuthorization => ({ ...parseOverview(RAW)!.authorization!, ...over });

describe("parseOverview", () => {
  it("reads schema 2 into the screen's model", () => {
    const o = parseOverview(RAW)!;
    expect(o.window).toEqual({ timezone: "UTC", monthStart: "2026-12-01T00:00:00+00:00", dayStart: "2026-12-23T00:00:00+00:00" });
    expect(o.authorization).toMatchObject({ enabled: true, dailyPullCap: 20, reuseWindowSeconds: 1800, pendingTimeoutSeconds: 30, productAutofilm: false });
    expect(o.functions).toEqual({ claimDecode: true, settleClaim: true, authorizePullV1: true, adminSummary: true, settingsGuard: false });
    expect(o.spend.month).toEqual({ claims: 6, legacy: 3, total: 9, cap: 100, perTenantCap: 100, byProduct: { autolabels: 7, autofilm: 2 } });
    expect(o.latency.day.provider).toEqual({ n: 5, p50: 1150, p95: 1375 });
    expect(o.latency.week.decoded).toEqual({ n: 0, p50: null, p95: null });
    expect(o.provider.account).toEqual({ monthlyCallCap: 5000, enabled: true, monthCalls: 12 });
    expect(o.rooftops[0].ledger).toMatchObject({ autofilmRooftopId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", approvalMode: "automatic", perEmployeeDailyCap: 2 });
    expect(o.rooftops[1]).toMatchObject({ ledger: null, inSync: false, spend: { monthCap: null } });
    expect(o.approvals[0].state).toBe("open");
    expect(o.approvalRequests[0]).toMatchObject({ attempts: 2, openApproval: false });
    expect(o.recentClaims[0]).toMatchObject({ requestedVia: "sister_app", status: "pending" });
    expect(o.stalePending).toBe(1);
  });

  it("refuses any other schema and degrades bad fields to safe values", () => {
    expect(parseOverview({ ...RAW, schema: 1 })).toBeNull();
    expect(parseOverview(null)).toBeNull();
    expect(parseOverview([])).toBeNull();
    const o = parseOverview({ schema: 2, rooftops: [{ tenant_id: "x", ledger: { approval_mode: "sometimes" }, spend: "no" }, "junk"], approvals: [{ state: "weird" }] })!;
    expect(o.authorization).toBeNull();
    expect(o.rooftops).toHaveLength(1);
    expect(o.rooftops[0].ledger?.approvalMode).toBe("automatic");
    expect(o.rooftops[0].spend.month).toBe(0);
    expect(o.approvals[0].state).toBe("expired");
    expect(o.provider.available).toBe(false);
  });
});

describe("parseOverview stores", () => {
  it("reads every store of a group under its rooftop", () => {
    const north = parseOverview(RAW)!.rooftops[0];
    expect(north).toMatchObject({ activeStores: 2, enabledStores: 1, storeRequired: true, storeList: { present: true, valid: true } });
    expect(north.stores).toHaveLength(3);
    expect(north.stores[0]).toEqual({
      storeId: "a7000000-0000-4000-8000-000000000001", name: "North INFINITI", status: "active", listed: true, inSync: true,
      ledger: { enabled: true, monthlyCap: 3, dailyCap: 0, autofilmEnabled: true, note: "Pilot store", updatedAt: "t", updatedBy: "u" },
      spend: { month: 3, day: 1, lastAt: "z", monthCap: 3, dayCap: 0 },
    });
    expect(north.stores[2]).toMatchObject({ status: "inactive", ledger: null });
  });
  it("a rooftop from an older overview reads as having no stores", () => {
    const pilot = parseOverview(RAW)!.rooftops[1];
    expect(pilot).toMatchObject({ stores: [], activeStores: 0, enabledStores: 0, storeRequired: false, storeList: { present: false, valid: true } });
  });
});

describe("parseReconcile", () => {
  const raw = {
    ok: true, applied: false, generated_at: "g", pending_timeout_seconds: 5,
    stale_pending: { count: 1, claims: [{ claim_id: 16, tenant_id: "1", vin: "V", at: "a", age_seconds: 64 }] },
    settled: 0, provider_events_available: true,
    claims_without_event: { count: 1, claims: [{ claim_id: 9, tenant_id: "1", vin: "W", at: "a", status: "uncertain" }] },
    events_without_claim: { count: 1, events: [{ event_id: 4, tenant_id: null, vin: null, at: "a", outcome: "ok", legacy_pull_id: 7 }] },
    totals: { month: { claims: 6, legacy_unlinked: 3, legacy_linked: 7, legacy_rows: 10, total: 9, cap: 100, provider_events: 4 }, day: { claims: 6, legacy_unlinked: 2, total: 8, cap: 20 } },
    rooftops: [{ tenant_id: "1", name: "North", month: { claims: 6, legacy: 1, total: 7, cap: 60 }, day: { total: 7, cap: 10 }, over_cap: false }],
  };
  it("reads a dry run", () => {
    const r = parseReconcile(raw)!;
    expect(r.applied).toBe(false);
    expect(r.stale.claims[0]).toEqual({ claimId: 16, tenantId: "1", vin: "V", at: "a", ageSeconds: 64 });
    expect(r.eventsWithoutClaim?.events[0]).toMatchObject({ eventId: 4, legacyPullId: 7 });
    expect(r.totals.month).toEqual({ claims: 6, legacyUnlinked: 3, legacyLinked: 7, legacyRows: 10, total: 9, cap: 100, providerEvents: 4 });
    expect(r.rooftops[0].month.cap).toBe(60);
  });
  it("keeps a missing provider ledger distinct from zero events", () => {
    expect(parseReconcile({ ...raw, events_without_claim: null, provider_events_available: false })!.eventsWithoutClaim).toBeNull();
    expect(parseReconcile({ ok: false })).toBeNull();
  });
});

describe("classifyAdminError", () => {
  it("maps the server's codes", () => {
    expect(classifyAdminError(null)).toBeNull();
    expect(classifyAdminError({ code: "PGRST202", message: "Could not find the function" })).toEqual({ kind: "not_installed" });
    expect(classifyAdminError({ code: "42501", message: "platform admin required" })).toEqual({ kind: "forbidden" });
    expect(classifyAdminError({ code: "22023", message: "enabled_required", details: "say whether Instant VIN is on or off for it" }))
      .toEqual({ kind: "invalid", code: "enabled_required", message: "Say whether Instant VIN is on for this rooftop: Say whether Instant VIN is on or off for it." });
    expect(classifyAdminError({ code: "57014", message: "canceling statement due to statement timeout" })).toEqual({ kind: "failed", message: "canceling statement due to statement timeout" });
  });
});

describe("RPC calls send exactly the SQL signatures", () => {
  const recorder = (data: unknown) => {
    const calls: Array<{ fn: string; args?: Record<string, unknown> }> = [];
    const rpc: AdminRpc = (fn, args) => { calls.push({ fn, args }); return Promise.resolve({ data, error: null }); };
    return { rpc, calls };
  };
  it("overview, update, set_rooftop, approve, revoke and reconcile", async () => {
    const r = recorder(RAW);
    expect((await loadOverview(r.rpc)).ok).toBe(true);
    await updateAuthorization(r.rpc, { daily_pull_cap: 5 });
    await setRooftop(r.rpc, "t1", { enabled: true, reason: "pilot start" });
    await approvePull(r.rpc, "t1", "1FTFW1E50000004AB", 15, null);
    await revokeApproval(r.rpc, 3, "left");
    expect(r.calls).toEqual([
      { fn: "instant_vin_admin_overview", args: undefined },
      { fn: "instant_vin_admin_update", args: { p_patch: { daily_pull_cap: 5 } } },
      { fn: "instant_vin_admin_set_rooftop", args: { p_tenant_id: "t1", p_patch: { enabled: true, reason: "pilot start" } } },
      { fn: "instant_vin_admin_approve_pull", args: { p_tenant_id: "t1", p_vin: "1FTFW1E50000004AB", p_minutes: 15, p_note: null } },
      { fn: "instant_vin_admin_revoke_approval", args: { p_approval_id: 3, p_reason: "left" } },
    ]);
    const q = recorder({ ok: true, applied: true, totals: {} });
    expect((await reconcile(q.rpc, true)).ok).toBe(true);
    expect(q.calls).toEqual([{ fn: "instant_vin_admin_reconcile", args: { p_apply: true } }]);
  });
  it("set_store sends the seven arguments of instant_vin_admin_set_store", async () => {
    const r = recorder({ ok: true, changed: true, stores: ["a7000000-0000-4000-8000-000000000001", 5] });
    const out = await setStore(r.rpc, "t1", "a7000000-0000-4000-8000-000000000001", { enabled: true, monthlyCap: 30, dailyCap: 5, autofilmEnabled: false, note: "Pilot store" });
    expect(out).toEqual({ ok: true, value: { changed: true, stores: ["a7000000-0000-4000-8000-000000000001"] } });
    expect(r.calls).toEqual([{ fn: "instant_vin_admin_set_store", args: {
      p_tenant_id: "t1", p_store_id: "a7000000-0000-4000-8000-000000000001", p_enabled: true, p_monthly_cap: 30, p_daily_cap: 5, p_autofilm_enabled: false, p_note: "Pilot store",
    } }]);
    expect(classifyAdminError({ code: "22023", message: "store_not_in_tenant", details: "store x is not a store of tenant y" }))
      .toEqual({ kind: "invalid", code: "store_not_in_tenant", message: "That store is not a store of this dealership: Store x is not a store of tenant y." });
  });
  it("a thrown client error is a failure, not a crash", async () => {
    const r = await loadOverview(() => Promise.reject(new Error("offline")));
    expect(r).toEqual({ ok: false, failure: { kind: "failed", message: "offline" } });
  });
});

describe("budgetPatch", () => {
  it("sends only what changed, with the reuse window in seconds", () => {
    const a = auth();
    const d = budgetDraftFrom(a);
    expect(d.reuseWindowMinutes).toBe("30");
    expect(budgetPatch(a, d)).toEqual({ patch: {}, errors: {} });
    expect(budgetPatch(a, { ...d, dailyPullCap: "25", reuseWindowMinutes: "60", pendingTimeoutSeconds: "45", note: "  " }).patch)
      .toEqual({ daily_pull_cap: 25, reuse_window_seconds: 3600, pending_timeout_seconds: 45, note: null });
  });
  it("refuses what the server refuses", () => {
    const a = auth();
    const d = budgetDraftFrom(a);
    expect(budgetPatch(a, { ...d, perTenantMonthlyCap: "101" }).errors.perTenantMonthlyCap).toMatch(/cannot be above monthly/);
    expect(budgetPatch(a, { ...d, dailyPullCap: "101" }).errors.dailyPullCap).toMatch(/cannot be above monthly/);
    expect(budgetPatch(a, { ...d, monthlyPullCap: "1.5" }).errors.monthlyPullCap).toMatch(/whole number/);
    expect(budgetPatch(a, { ...d, reuseWindowMinutes: "1441" }).errors.reuseWindowMinutes).toMatch(/0 to 1,440/);
    expect(budgetPatch(a, { ...d, pendingTimeoutSeconds: "4" }).errors.pendingTimeoutSeconds).toMatch(/5 to 600/);
    expect(budgetPatch(a, { ...d, note: "x".repeat(501) }).errors.note).toMatch(/500/);
    expect(budgetPatch(a, { ...d, dailyPullCap: "-1" }).patch).toEqual({});
  });
  it("leaves an untouched reuse window that is not whole minutes alone", () => {
    const a = auth({ reuseWindowSeconds: 90 });
    const d = budgetDraftFrom(a);
    expect(d.reuseWindowMinutes).toBe("1.5");
    expect(budgetPatch(a, d)).toEqual({ patch: {}, errors: {} });
  });
});

describe("rooftopPatch", () => {
  const o = parseOverview(RAW)!;
  const north = o.rooftops[0];
  const pilot = o.rooftops[1];
  it("activates a rooftop with no ledger row by saying it is on, with a reason required", () => {
    const d = { ...rooftopDraftFrom(pilot), enabled: true, monthlyCap: "100", dailyCap: "20" };
    const r = rooftopPatch(pilot, d);
    expect(r.patch).toEqual({ enabled: true, monthly_cap: 100, daily_cap: 20 });
    expect(r.needsReason).toBe(true);
  });
  it("a rooftop with no ledger row that stays off sends nothing, or says off when something else changes", () => {
    expect(rooftopPatch(pilot, rooftopDraftFrom(pilot)).patch).toEqual({});
    expect(rooftopPatch(pilot, { ...rooftopDraftFrom(pilot), monthlyCap: "5" }).patch).toEqual({ enabled: false, monthly_cap: 5 });
  });
  it("binds AutoFilm only to a rooftop id, and switching it on needs the id and a reason", () => {
    const off = { ...north, ledger: { ...north.ledger!, autofilmEnabled: false, autofilmRooftopId: null } } as RooftopRow;
    expect(rooftopPatch(off, { ...rooftopDraftFrom(off), autofilm: true }).errors.autofilmRooftopId).toMatch(/Bind AutoFilm/);
    const ok = rooftopPatch(off, { ...rooftopDraftFrom(off), autofilm: true, autofilmRooftopId: "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB" });
    expect(ok.patch).toEqual({ autofilm: true, autofilm_rooftop_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" });
    expect(ok.needsReason).toBe(true);
    expect(rooftopPatch(off, { ...rooftopDraftFrom(off), autofilmRooftopId: "not-a-uuid" }).errors.autofilmRooftopId).toMatch(/UUID/);
  });
  it("switching off, changing caps or the approval mode needs no reason", () => {
    const r = rooftopPatch(north, { ...rooftopDraftFrom(north), enabled: false, approvalMode: "approval_required", perEmployeeDailyCap: "0" });
    expect(r.patch).toEqual({ enabled: false, approval_mode: "approval_required", per_employee_daily_cap: 0 });
    expect(r.needsReason).toBe(false);
  });
  it("refuses caps that do not fit together", () => {
    expect(rooftopPatch(north, { ...rooftopDraftFrom(north), dailyCap: "61" }).errors.dailyCap).toMatch(/cannot be above monthly/);
    expect(rooftopPatch(north, { ...rooftopDraftFrom(north), perEmployeeDailyCap: "11" }).errors.perEmployeeDailyCap).toMatch(/cannot be above daily/);
  });
});

describe("approvalProblems and reasons", () => {
  it("checks the VIN, the minutes and the note like the SQL", () => {
    expect(approvalProblems("1ftfw1e5 0000004ab", "15", "")).toEqual({});
    expect(approvalProblems("IOQ12345678901234", "15", "").vin).toMatch(/without I, O or Q/);
    expect(approvalProblems("1FTFW1E50000004AB", "0", "").minutes).toMatch(/1 to 1,440/);
    expect(approvalProblems("1FTFW1E50000004AB", "1441", "").minutes).toBeDefined();
    expect(reasonProblem("abc")).toMatch(/at least 5/);
    expect(reasonProblem("  long enough  ")).toBeNull();
  });
});

describe("verdicts", () => {
  it("pullState, most restrictive first", () => {
    expect(pullState(null).label).toBe("No authorization row");
    expect(pullState(auth({ emergencyStop: true, emergencyNote: "billing" })).detail).toMatch(/billing/);
    expect(pullState(auth({ enabled: false })).label).toBe("Off");
    expect(pullState(auth({ dailyPullCap: 0 })).label).toBe("On, no budget");
    expect(pullState(auth({ productAutolabels: false, productAutofilm: false })).label).toBe("On, no product");
    expect(pullState(auth()).label).toBe("On");
  });
  it("rooftopVerdict says why a rooftop would not buy", () => {
    const o = parseOverview(RAW)!;
    expect(rooftopVerdict(o.rooftops[1], o.authorization).label).toBe("Not activated");
    expect(rooftopVerdict(o.rooftops[0], o.authorization).label).toBe("On");
    expect(rooftopVerdict({ ...o.rooftops[0], inSync: false }, o.authorization).label).toBe("Out of sync");
    expect(rooftopVerdict({ ...o.rooftops[0], spend: { ...o.rooftops[0].spend, day: 10 } }, o.authorization).label).toBe("Day used up");
    expect(rooftopVerdict(o.rooftops[0], auth({ emergencyStop: true })).label).toBe("On, held");
    expect(rooftopVerdict({ ...o.rooftops[0], ledger: { ...o.rooftops[0].ledger!, approvalMode: "approval_required" } }, o.authorization).label).toBe("On, approval");
  });
  it("capUse, provider, latency and duplicates", () => {
    expect(capUse(8, 20)).toEqual({ percent: 40, tone: "success", label: "8 of 20" });
    expect(capUse(20, 20).tone).toBe("danger");
    expect(capUse(0, 0).tone).toBe("warning");
    const o = parseOverview(RAW)!;
    expect(providerVerdict(o.provider, o.provider.day).label).toBe("Failing");
    expect(providerVerdict({ ...o.provider, available: false }, o.provider.day).label).toBe("Not available");
    expect(latencyVerdict({ n: 5, p50: 1000, p95: 4600 }).label).toBe("At the timeout");
    expect(latencyVerdict({ n: 5, p50: 1000, p95: 3500 }).label).toBe("Slow");
    expect(latencyVerdict({ n: 0, p50: null, p95: null }).label).toBe("Not measured");
    expect(duplicatesPrevented(o.decisions.today)).toBe(3);
  });
});

describe("datasetHealth and servesLabel", () => {
  it("reads the manifest's active and pending revisions", () => {
    const h = datasetHealth({ schema: 1, datasets: {
      epa_vehicles: { active: null, revisions: { "epa-1": { status: "pending_download" } } },
      nhtsa_ncap: { active: "ncap-1", revisions: { "ncap-1": { status: "active", rows: 17313, validation: { ok: true, checks: [{ name: "rows", ok: true }] } } } },
    } });
    expect(h.map((d) => d.verdict.label)).toEqual(["Download pending", "Active"]);
    expect(datasetHealth(null).map((d) => d.verdict.label)).toEqual(["No dataset", "No dataset"]);
  });
  it("does not repeat a model its trim already names", () => {
    expect(servesLabel({ modelYear: 2026, model: "Spectre", trim: "Spectre" })).toBe("2026 Spectre");
    expect(servesLabel({ modelYear: 2019, model: "GLA", trim: "GLA 250" })).toBe("2019 GLA 250");
    expect(servesLabel({ modelYear: 2026, model: "Giulia", trim: "Veloce" })).toBe("2026 Giulia Veloce");
  });
});

describe("storePatch", () => {
  const north = () => parseOverview(RAW)!.rooftops[0];
  const store = (i: number): StoreRow => north().stores[i];
  it("activates a store with no row only with a note, and sends every value", () => {
    const s = store(1);
    const d = { ...storeDraftFrom(s), enabled: true };
    expect(storePatch(s, d)).toMatchObject({ value: null, changes: ["enabled"], needsNote: true, errors: { note: expect.stringMatching(/at least 5/) } });
    expect(storePatch(s, { ...d, note: "  Nissan joins " })).toEqual({
      value: { enabled: true, monthlyCap: 0, dailyCap: 0, autofilmEnabled: false, note: "Nissan joins" }, changes: ["enabled", "note"], errors: {}, needsNote: true,
    });
  });
  it("a store with no row that stays off sends nothing", () => {
    expect(storePatch(store(1), storeDraftFrom(store(1)))).toMatchObject({ value: null, changes: [] });
  });
  it("switching off, or changing caps, needs no note; turning AutoFilm on does", () => {
    const s = store(0);
    expect(storePatch(s, { ...storeDraftFrom(s), enabled: false })).toMatchObject({ changes: ["enabled"], needsNote: false, value: { enabled: false, note: "Pilot store" } });
    expect(storePatch(s, { ...storeDraftFrom(s), monthlyCap: "10", dailyCap: "2" })).toMatchObject({ changes: ["monthlyCap", "dailyCap"], value: { monthlyCap: 10, dailyCap: 2 } });
    const autofilmOff = { ...s, ledger: { ...s.ledger!, autofilmEnabled: false } };
    expect(storePatch(autofilmOff, { ...storeDraftFrom(autofilmOff), autofilm: true, note: "" })).toMatchObject({ needsNote: true, value: null });
  });
  it("refuses what the server refuses", () => {
    const s = store(0);
    expect(storePatch(s, { ...storeDraftFrom(s), monthlyCap: "-1" }).errors.monthlyCap).toMatch(/0 to 100,000/);
    expect(storePatch(s, { ...storeDraftFrom(s), dailyCap: "100001" }).errors.dailyCap).toMatch(/0 to 100,000/);
    expect(storePatch(s, { ...storeDraftFrom(s), monthlyCap: "5", dailyCap: "6" }).errors.dailyCap).toMatch(/above this store's monthly/);
    expect(storePatch(s, { ...storeDraftFrom(s), monthlyCap: "0", dailyCap: "6" }).errors).toEqual({});
    expect(storePatch(s, { ...storeDraftFrom(s), note: "x".repeat(501) }).errors.note).toMatch(/longer than 500/);
    const closed = store(2);
    expect(storePatch(closed, { ...storeDraftFrom(closed), enabled: true, note: "closed store on" }).errors.enabled).toMatch(/inactive store/);
  });
  it("a store out of sync with the stores list is a change by itself", () => {
    const s = { ...store(0), inSync: false };
    expect(storePatch(s, storeDraftFrom(s))).toMatchObject({ changes: ["list"], value: { enabled: true, monthlyCap: 3 } });
    const unlisted = { ...store(1), listed: null, inSync: false };
    expect(storePatch(unlisted, storeDraftFrom(unlisted))).toMatchObject({ changes: ["enabled"], value: { enabled: false } });
  });
});

describe("storeVerdict", () => {
  const o = () => parseOverview(RAW)!;
  it("from the store row, the group's row and the global row", () => {
    const r = o().rooftops[0];
    expect(storeVerdict(r.stores[0], r, o().authorization).label).toBe("Month used up");
    const fresh = { ...r.stores[0], spend: { ...r.stores[0].spend, month: 1 } };
    expect(storeVerdict(fresh, r, o().authorization)).toMatchObject({ tone: "success", label: "On" });
    expect(storeVerdict(fresh, { ...r, ledger: { ...r.ledger!, enabled: false } }, o().authorization).label).toBe("On, group off");
    expect(storeVerdict(fresh, r, { ...o().authorization!, emergencyStop: true }).label).toBe("On, held");
    expect(storeVerdict(r.stores[1], r, o().authorization)).toMatchObject({ tone: "neutral", label: "Off" });
    expect(storeVerdict({ ...r.stores[1], listed: null, inSync: false }, r, o().authorization)).toMatchObject({ tone: "warning", label: "Not activated" });
    expect(storeVerdict({ ...fresh, inSync: false }, r, o().authorization).label).toBe("Out of sync");
    expect(storeVerdict(r.stores[2], r, o().authorization).label).toBe("Inactive");
  });
  it("a cap of 0 is no cap of the store's own", () => {
    expect(storeCapUse(4, 0)).toEqual({ percent: null, tone: "neutral", label: "4, no own cap" });
    expect(storeCapUse(3, 3)).toMatchObject({ percent: 100, tone: "danger", label: "3 of 3" });
  });
});
