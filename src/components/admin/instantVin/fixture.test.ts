import { describe, expect, it } from "vitest";
import { parseOverview, parseReconcile } from "@/lib/instantVinAdmin";
import { applyAuthorizationPatch, createFixtureRpc, type AuthorizationRow } from "./fixture";

const GROUP = "5a000000-0000-4000-8000-000000000006";
const PILOT_STORE = "5b000000-0000-4000-8000-000000000061";
const NISSAN = "5b000000-0000-4000-8000-000000000062";
const HONDA = "5b000000-0000-4000-8000-000000000063";
const CLOSED = "5b000000-0000-4000-8000-000000000067";

// The fixture must refuse exactly what the SQL refuses, so a screenshot never
// shows a change the server would not accept. The cases and codes below are
// the ones supabase/tests/instant_vin_admin_controls/10_behaviour.sql proves
// against instant_vin_admin_update and instant_vin_admin_set_rooftop.
const ROW: AuthorizationRow = {
  id: 1, enabled: true, monthly_pull_cap: 100, per_tenant_monthly_cap: 100, daily_pull_cap: 20, reuse_window_seconds: 1800, pending_timeout_seconds: 30,
  product_autolabels: true, product_autofilm: true, emergency_stop: false, emergency_note: null, emergency_at: null, note: null,
  updated_at: "2026-12-22T00:00:00Z", updated_by: null,
};
const code = (before: AuthorizationRow, patch: unknown) => {
  const r = applyAuthorizationPatch(before, patch, "admin", "2026-12-23T00:00:00Z");
  return "error" in r ? r.error.message : "ok";
};

describe("fixture update mirrors the SQL refusals (10_behaviour B, E)", () => {
  it.each([
    [[], "invalid_patch"],
    [null, "invalid_patch"],
    [{}, "invalid_patch"],
    [{ reason: "only a reason" }, "invalid_patch"],
    [{ monthly_cap: 5 }, "unknown_key"],
    [{ duplicate_window_minutes: 60 }, "unknown_key"],
    [{ enabled: "false", reason: "string bool" }, "invalid_value"],
    [{ monthly_pull_cap: -1 }, "invalid_value"],
    [{ monthly_pull_cap: 1.5 }, "invalid_value"],
    [{ monthly_pull_cap: null }, "invalid_value"],
    [{ daily_pull_cap: "10" }, "invalid_value"],
    [{ monthly_pull_cap: 100001 }, "invalid_value"],
    [{ reuse_window_seconds: 86401 }, "invalid_value"],
    [{ pending_timeout_seconds: 4 }, "invalid_value"],
    [{ per_tenant_monthly_cap: 101 }, "invalid_caps"],
    [{ daily_pull_cap: 101 }, "invalid_caps"],
    [{ note: 42 }, "invalid_value"],
    [{ emergency_note: "no stop here" }, "emergency_note_requires_stop"],
    [{ enabled: false }, "reason_required"],
    [{ enabled: false, reason: "no" }, "reason_required"],
    [{ emergency_stop: true }, "emergency_note_required"],
    [{ emergency_stop: true, emergency_note: "abc" }, "emergency_note_required"],
    [{ emergency_stop: true, emergency_note: "stop and start", enabled: true }, "invalid_patch"],
  ])("%j is refused %s", (patch, expected) => {
    expect(code(ROW, patch)).toBe(expected);
  });

  it("a stop turns pulls off; a release leaves them off and cannot reopen them in the same patch", () => {
    const stop = applyAuthorizationPatch(ROW, { emergency_stop: true, emergency_note: "  provider billing anomaly " }, "admin", "t");
    if ("error" in stop) throw new Error(stop.error.message);
    expect(stop.changed).toEqual(["emergency_note", "emergency_stop", "enabled"]);
    expect(stop.action).toBe("instant_vin_emergency_stop_engaged");
    const stopped = stop.after;
    expect(code(stopped, { enabled: true, reason: "reopen while stopped" })).toBe("emergency_stop_engaged");
    expect(code(stopped, { emergency_stop: false })).toBe("reason_required");
    expect(code(stopped, { emergency_stop: false, enabled: true, reason: "release and enable together" })).toBe("invalid_patch");
    const release = applyAuthorizationPatch(stopped, { emergency_stop: false, reason: "provider confirmed the fix" }, "admin", "t");
    if ("error" in release) throw new Error(release.error.message);
    expect(release.changed).toEqual(["emergency_note", "emergency_stop"]);
    expect(release.after.enabled).toBe(false);
  });

  it("an unchanged value changes nothing", () => {
    const r = applyAuthorizationPatch(ROW, { monthly_pull_cap: 100 }, "admin", "t");
    expect("error" in r ? r.error : r.changed).toEqual([]);
  });
});

describe("fixture set_rooftop mirrors the SQL refusals (10_behaviour C)", () => {
  const roof = async (tenant: string, patch: unknown) => {
    const rpc = createFixtureRpc("live", { now: () => Date.parse("2026-12-23T15:00:00Z") });
    const r = await rpc("instant_vin_admin_set_rooftop", { p_tenant_id: tenant, p_patch: patch });
    return r.error ? r.error.message : "ok";
  };
  const EAST = "5a000000-0000-4000-8000-000000000003";
  const NORTH = "5a000000-0000-4000-8000-000000000001";
  it.each([
    [EAST, { monthly_cap: 10 }, "enabled_required"],
    [EAST, { enabled: true }, "reason_required"],
    ["99999999-9999-4999-8999-999999999999", { enabled: false }, "unknown_tenant"],
    [NORTH, { enabled: true, mode: "x" }, "unknown_key"],
    [NORTH, { autofilm_rooftop_id: "not-a-uuid" }, "invalid_value"],
    [NORTH, { approval_mode: "sometimes" }, "invalid_value"],
    [NORTH, { monthly_cap: 5, daily_cap: 6 }, "invalid_caps"],
    [NORTH, { daily_cap: 2, per_employee_daily_cap: 3 }, "invalid_caps"],
    [NORTH, {}, "invalid_patch"],
  ])("%s %j is refused %s", async (tenant, patch, expected) => {
    expect(await roof(tenant, patch)).toBe(expected);
  });

  it("activation writes the ledger and mirrors it into the settings, keeping unknown keys", async () => {
    const rpc = createFixtureRpc("live");
    const r = await rpc("instant_vin_admin_set_rooftop", { p_tenant_id: "5a000000-0000-4000-8000-000000000005", p_patch: { enabled: true, monthly_cap: 40, daily_cap: 8, reason: "pilot start, owner approved" } });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ changed: true, instant_vin: { enabled: true, automatic_miss: true, sister_apps: { autofilm: false } }, ledger: { enabled: true, monthly_cap: 40 } });
    const o = parseOverview((await rpc("instant_vin_admin_overview")).data)!;
    expect(o.rooftops.find((x) => x.tenantId === "5a000000-0000-4000-8000-000000000005")).toMatchObject({ inSync: true, ledger: { enabled: true } });
    expect(rpc.audit.map((a) => a.action)).toEqual(["instant_vin_rooftop_changed"]);
  });
});

describe("fixture overview, approvals and reconciliation", () => {
  it.each(["live", "stopped", "empty"] as const)("%s answers the schema the console reads", async (scenario) => {
    const rpc = createFixtureRpc(scenario);
    const o = parseOverview((await rpc("instant_vin_admin_overview")).data);
    expect(o).not.toBeNull();
    expect(o!.authorization!.emergencyStop).toBe(scenario === "stopped");
  });

  it("an approval replaces the open one for the same rooftop and VIN, and a revoke ends it once", async () => {
    const rpc = createFixtureRpc("live");
    const SOUTH = "5a000000-0000-4000-8000-000000000002";
    const vin = "1FTFW1E50000004AB";
    expect((await rpc("instant_vin_admin_approve_pull", { p_tenant_id: SOUTH, p_vin: vin, p_minutes: 0, p_note: null })).error?.message).toBe("invalid_value");
    expect((await rpc("instant_vin_admin_approve_pull", { p_tenant_id: SOUTH, p_vin: "IOQ12345678901234", p_minutes: 10, p_note: null })).error?.message).toBe("invalid_value");
    const first = await rpc("instant_vin_admin_approve_pull", { p_tenant_id: SOUTH, p_vin: vin.toLowerCase(), p_minutes: 10, p_note: null });
    const second = await rpc("instant_vin_admin_approve_pull", { p_tenant_id: SOUTH, p_vin: vin, p_minutes: 20, p_note: null });
    expect((second.data as { superseded: number[] }).superseded).toEqual([(first.data as { approval_id: number }).approval_id]);
    const id = (second.data as { approval_id: number }).approval_id;
    expect((await rpc("instant_vin_admin_revoke_approval", { p_approval_id: id, p_reason: null })).data).toMatchObject({ changed: true });
    expect((await rpc("instant_vin_admin_revoke_approval", { p_approval_id: id, p_reason: null })).data).toMatchObject({ changed: false });
  });

  it("a dry run changes nothing; apply settles the stale claims and writes one audit row", async () => {
    const rpc = createFixtureRpc("live");
    const dry = parseReconcile((await rpc("instant_vin_admin_reconcile", { p_apply: false })).data)!;
    expect(dry).toMatchObject({ applied: false, settled: 0, stale: { count: 1 } });
    expect(rpc.audit).toEqual([]);
    const applied = parseReconcile((await rpc("instant_vin_admin_reconcile", { p_apply: true })).data)!;
    expect(applied).toMatchObject({ applied: true, settled: 1 });
    expect(rpc.audit.map((a) => a.action)).toEqual(["instant_vin_reconciled"]);
    expect(parseOverview((await rpc("instant_vin_admin_overview")).data)!.stalePending).toBe(0);
  });

  it("degraded scenarios answer like the server", async () => {
    expect((await createFixtureRpc("missing")("instant_vin_admin_overview")).error?.code).toBe("PGRST202");
    expect((await createFixtureRpc("forbidden")("instant_vin_admin_overview")).error?.code).toBe("42501");
    expect((await createFixtureRpc("error")("instant_vin_admin_overview")).error?.code).toBe("57014");
  });
});

describe("fixture set_store mirrors the SQL refusals (15_stores S1, S2, S9)", () => {
  const set = (args: Record<string, unknown>) => {
    const rpc = createFixtureRpc("live", { now: () => Date.parse("2026-12-23T15:00:00Z") });
    return { rpc, call: rpc("instant_vin_admin_set_store", { p_tenant_id: GROUP, p_store_id: HONDA, p_enabled: false, p_monthly_cap: 0, p_daily_cap: 0, p_autofilm_enabled: false, p_note: null, ...args }) };
  };
  it.each([
    [{ p_tenant_id: "99999999-9999-4999-8999-999999999999" }, "unknown_tenant"],
    [{ p_store_id: "5b000000-0000-4000-8000-000000000011" }, "store_not_in_tenant"],
    [{ p_enabled: null }, "invalid_value"],
    [{ p_monthly_cap: -1 }, "invalid_value"],
    [{ p_daily_cap: 100001 }, "invalid_value"],
    [{ p_monthly_cap: 5, p_daily_cap: 6 }, "invalid_caps"],
    [{ p_note: "x".repeat(501) }, "invalid_value"],
    [{ p_store_id: CLOSED, p_enabled: true, p_note: "closed store on" }, "store_inactive"],
    [{ p_enabled: true }, "reason_required"],
    [{ p_enabled: true, p_note: " abc " }, "reason_required"],
    [{ p_autofilm_enabled: true }, "reason_required"],
  ])("%j is refused %s", async (args, expected) => {
    const r = await set(args).call;
    expect(r.error?.message).toBe(expected);
  });

  it("turning a store on writes its row and the group's stores list, and the overview reads both", async () => {
    const { rpc, call } = set({ p_enabled: true, p_monthly_cap: 10, p_note: "Honda joins the pilot" });
    const r = await call;
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ changed: true, stores: [PILOT_STORE, HONDA].sort(), stores_before: [PILOT_STORE] });
    const group = parseOverview((await rpc("instant_vin_admin_overview")).data)!.rooftops.find((x) => x.tenantId === GROUP)!;
    expect(group).toMatchObject({ activeStores: 6, enabledStores: 2, storeRequired: true, storeList: { present: true, valid: true } });
    expect(group.stores.find((x) => x.storeId === HONDA)).toMatchObject({ listed: true, inSync: true, ledger: { enabled: true, monthlyCap: 10, note: "Honda joins the pilot" } });
    expect(rpc.audit.map((a) => a.action)).toEqual(["instant_vin_store_changed"]);
  });

  it("the same values again change nothing; switching off needs no note and keeps the note", async () => {
    const rpc = createFixtureRpc("live");
    const same = await rpc("instant_vin_admin_set_store", { p_tenant_id: GROUP, p_store_id: PILOT_STORE, p_enabled: true, p_monthly_cap: 30, p_daily_cap: 5, p_autofilm_enabled: true, p_note: null });
    expect(same.data).toMatchObject({ changed: false });
    const off = await rpc("instant_vin_admin_set_store", { p_tenant_id: GROUP, p_store_id: PILOT_STORE, p_enabled: false, p_monthly_cap: 30, p_daily_cap: 5, p_autofilm_enabled: true, p_note: null });
    expect(off.data).toMatchObject({ changed: true, stores: [], store: { enabled: false, note: "Sample: the one pilot store." } });
    expect(rpc.audit).toHaveLength(1);
  });

  it("a group with no stores list shows every active store out of sync until one is saved", async () => {
    const rpc = createFixtureRpc("live");
    const o = parseOverview((await rpc("instant_vin_admin_overview")).data)!;
    const pilotGroup = o.rooftops.find((x) => x.tenantId === "5a000000-0000-4000-8000-000000000005")!;
    expect(pilotGroup.storeList.present).toBe(false);
    expect(pilotGroup.stores.every((x) => x.listed === null && !x.inSync)).toBe(true);
    const nissan = o.rooftops.find((x) => x.tenantId === GROUP)!.stores.find((x) => x.storeId === NISSAN)!;
    expect(nissan).toMatchObject({ listed: false, inSync: true, ledger: { enabled: false } });
  });
});
