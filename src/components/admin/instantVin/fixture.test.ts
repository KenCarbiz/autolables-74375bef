import { describe, expect, it } from "vitest";
import { applyAuthorizationPatch, createFixtureRpc, type AuthorizationRow } from "./fixture";

// The fixture must refuse exactly what instant_vin_admin_update refuses, so a
// screenshot never shows a change the server would not accept. The cases and
// codes below are the ones supabase/tests/instant_vin_admin_controls/10_behaviour.sql
// proves against the SQL.
const ROW: AuthorizationRow = {
  id: 1, enabled: true, monthly_pull_cap: 100, per_tenant_monthly_cap: 100, note: null, updated_at: "2026-12-22T00:00:00Z",
  emergency_stop: false, emergency_note: null, daily_pull_cap: null, per_tenant_daily_cap: null, duplicate_window_minutes: 60,
  product_autolabels: true, product_autofilm: true, updated_by: null,
};
const code = (before: AuthorizationRow, patch: unknown) => {
  const r = applyAuthorizationPatch(before, patch, "admin", "2026-12-23T00:00:00Z");
  return "error" in r ? r.error.message : "ok";
};

describe("fixture update mirrors the SQL refusals", () => {
  it.each([
    [[], "invalid_patch"],
    [null, "invalid_patch"],
    [{}, "invalid_patch"],
    [{ reason: "only a reason here" }, "invalid_patch"],
    [{ enabled: false, monthly_cap: 5 }, "unknown_key"],
    [{ id: 2 }, "unknown_key"],
    [{ enabled: "false", reason: "string boolean" }, "invalid_value"],
    [{ enabled: false }, "reason_required"],
    [{ enabled: false, reason: "no" }, "reason_required"],
    [{ product_autolabels: 1 }, "invalid_value"],
    [{ emergency_stop: "yes", emergency_note: "string stop" }, "invalid_value"],
    [{ monthly_pull_cap: -1 }, "invalid_value"],
    [{ monthly_pull_cap: 1.5 }, "invalid_value"],
    [{ monthly_pull_cap: "100" }, "invalid_value"],
    [{ monthly_pull_cap: null }, "invalid_value"],
    [{ monthly_pull_cap: 100001 }, "invalid_value"],
    [{ per_tenant_monthly_cap: 101 }, "invalid_caps"],
    [{ daily_pull_cap: 101 }, "invalid_caps"],
    [{ per_tenant_daily_cap: 101 }, "invalid_caps"],
    [{ daily_pull_cap: 10, per_tenant_daily_cap: 20 }, "invalid_caps"],
    [{ duplicate_window_minutes: 10081 }, "invalid_value"],
    [{ duplicate_window_minutes: null }, "invalid_value"],
    [{ note: 42 }, "invalid_value"],
    [{ note: "x".repeat(501) }, "invalid_value"],
    [{ emergency_note: "a note without a stop" }, "emergency_note_requires_stop"],
    [{ emergency_stop: false, emergency_note: "a note with a release" }, "emergency_note_requires_stop"],
    [{ emergency_stop: true }, "emergency_note_required"],
    [{ emergency_stop: true, emergency_note: "abc" }, "emergency_note_required"],
    [{ emergency_stop: true, emergency_note: "stop and start", enabled: true }, "invalid_patch"],
  ])("%j is refused with %s", (patch, expected) => {
    expect(code(ROW, patch)).toBe(expected);
  });

  it("a stop turns pull authorization off, and pulls cannot be reopened while it holds", () => {
    const r = applyAuthorizationPatch(ROW, { emergency_stop: true, emergency_note: "  provider billing anomaly " }, "admin", "now");
    if ("error" in r) throw new Error(r.error.message);
    expect(r.changed).toEqual(["emergency_note", "emergency_stop", "enabled"]);
    expect(r.after).toMatchObject({ emergency_stop: true, emergency_note: "provider billing anomaly", enabled: false, updated_by: "admin" });
    expect(code(r.after, { enabled: true, reason: "trying to reopen early" })).toBe("emergency_stop_engaged");
    expect(code(r.after, { emergency_stop: false })).toBe("reason_required");
    const released = applyAuthorizationPatch(r.after, { emergency_stop: false, enabled: true, reason: "drill finished, reopening" }, "admin", "later");
    if ("error" in released) throw new Error(released.error.message);
    expect(released.after).toMatchObject({ emergency_stop: false, emergency_note: null, enabled: true });
  });

  it("a stop is not blocked by an inconsistent old budget, and an unchanged patch changes nothing", () => {
    expect(code({ ...ROW, per_tenant_monthly_cap: 500 }, { emergency_stop: true, emergency_note: "incident response" })).toBe("ok");
    const same = applyAuthorizationPatch(ROW, { monthly_pull_cap: 100 }, "admin", "now");
    expect("error" in same ? same.error.message : same.changed).toEqual([]);
  });
});

describe("createFixtureRpc", () => {
  it("answers the overview in the SQL shape and applies an update", async () => {
    const rpc = createFixtureRpc("live", { now: () => Date.parse("2026-12-22T15:00:00Z") });
    const first = await rpc("instant_vin_admin_overview");
    expect(first.error).toBeNull();
    expect((first.data as { schema: number }).schema).toBe(1);
    const upd = await rpc("instant_vin_admin_update", { p_patch: { monthly_pull_cap: 150 } });
    expect(upd.data).toMatchObject({ ok: true, changed: ["monthly_pull_cap"] });
    const after = await rpc("instant_vin_admin_overview");
    expect((after.data as { authorization: { monthly_pull_cap: number } }).authorization.monthly_pull_cap).toBe(150);
  });

  it("set_rooftop keeps other instant_vin keys", async () => {
    const rpc = createFixtureRpc("live");
    const r = await rpc("instant_vin_admin_set_rooftop", { p_tenant_id: "5a000000-0000-4000-8000-000000000001", p_enabled: false, p_automatic_miss: null, p_autofilm: null });
    expect(r.data).toMatchObject({ changed: true, instant_vin: { enabled: false, automatic_miss: true, sister_apps: { autofilm: true } } });
  });

  it("missing and forbidden scenarios answer like PostgREST", async () => {
    expect((await createFixtureRpc("missing")("instant_vin_admin_overview")).error?.code).toBe("PGRST202");
    expect((await createFixtureRpc("forbidden")("instant_vin_admin_overview")).error?.code).toBe("42501");
  });
});
