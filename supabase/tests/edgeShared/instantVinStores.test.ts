// Store-level (rooftop) activation in the instant-vin request flow: store_id,
// the store checks before inventory, the ledger or the provider, sessions
// sealed with their store, and the claim ledger's own store decisions.
import { describe, expect, it } from "vitest";
import * as pdfLib from "pdf-lib";
import {
  claimDecision, claimsProbe, liveDecode, resolveStore, runInstantVin,
  type DecodeContext, type DecodeOutcome, type InstantVinDeps, type InstantVinSwitches, type LiveDecodeDeps, type ProviderAnswer,
} from "../../functions/instant-vin/service.ts";
import { openSession, sealSession, sessionKey } from "../../functions/instant-vin/session.ts";
import { INSTANT_VIN_FIXTURES } from "../../functions/instant-vin/fixtures.ts";
import { runRenderPipeline, buildRenderLayout } from "../../../src/lib/factorySticker/render/contract";
import { layoutToSvg } from "../../../src/lib/factorySticker/render/previewSvg";
import type { PdfLibModule } from "../../../src/lib/factorySticker/render/toPdf";

const QX60 = "5N1DL1FS7TC000017";
const TENANT = "3f0f97f5-4151-4e32-88ef-e2d6fc5a3142";
// A group shaped like the pilot's: six active stores. The pilot store is the first.
const PILOT = "45cdc1e0-7e88-4b44-9d07-27369d74ab21";
const GROUP = [PILOT, "e400e636-0909-4b36-822e-caa2b5ae7381", "0a000000-0000-4000-8000-000000000003", "0a000000-0000-4000-8000-000000000004",
  "0a000000-0000-4000-8000-000000000005", "0a000000-0000-4000-8000-000000000006"];
const OTHER_TENANT_STORE = "c48510eb-28ce-43aa-99cf-38f58cee9e95";

interface Calls { stores: number; inventory: number; decode: number; ctx: DecodeContext[]; keys: string[] }
const KEY = await sessionKey("store-test-session-key-0123456789abcdef01");
const ON: InstantVinSwitches = { master: true, rooftop: true, automaticMiss: true, autofilm: true };

function deps(over: Partial<InstantVinDeps> & { active?: readonly unknown[] | null; list?: readonly string[] } = {}) {
  const calls: Calls = { stores: 0, inventory: 0, decode: 0, ctx: [], keys: [] };
  const { active = GROUP, list, ...rest } = over;
  class Watched extends Map<string, Promise<DecodeOutcome>> {
    override set(k: string, v: Promise<DecodeOutcome>) { calls.keys.push(k); return super.set(k, v); }
  }
  const watched = new Watched();
  const d: InstantVinDeps = {
    now: () => "2026-12-23T00:00:00.000Z",
    authorize: async () => ({ tenantId: TENANT, via: "member", mayRepurchase: true }),
    switches: async () => ({ ...ON, ...(list !== undefined ? { stores: list } : {}) }),
    stores: async () => { calls.stores++; return active; },
    inventory: async () => { calls.inventory++; return "confirmed_miss"; },
    decode: async (_t, vin, ctx): Promise<DecodeOutcome> => {
      calls.decode++;
      calls.ctx.push(ctx);
      return { ok: true, payload: INSTANT_VIN_FIXTURES[vin], fixture: true, claimId: 7 };
    },
    epa: async () => ({ error: "no_option_match" }),
    nhtsa: async () => null,
    render: (data, theme) => runRenderPipeline(data, theme, pdfLib as unknown as PdfLibModule),
    renderPreview: async (data, theme) => {
      const m = buildRenderLayout(data, theme);
      return { previewSvg: m.fit.ok ? layoutToSvg(m) : "", pages: m.pages.length, fitOk: m.fit.ok };
    },
    sessionKey: KEY,
    sessionTtlMs: 30 * 60 * 1000,
    enrichBudgetMs: 50,
    enrichFullBudgetMs: 200,
    inflight: watched,
    log: () => {},
    ...rest,
  };
  return { d, calls };
}

describe("resolveStore", () => {
  it("names, implies or refuses the store, then applies the runtime list", () => {
    expect(resolveStore(PILOT, GROUP, undefined)).toEqual({ ok: true, storeId: PILOT });
    expect(resolveStore(`  ${PILOT.toUpperCase()} `, GROUP, undefined)).toEqual({ ok: true, storeId: PILOT });
    expect(resolveStore(undefined, GROUP, undefined)).toEqual({ ok: false, reason: "store_required" });
    expect(resolveStore(null, GROUP, undefined)).toEqual({ ok: false, reason: "store_required" });
    expect(resolveStore("", GROUP, undefined)).toEqual({ ok: false, reason: "store_required" });
    expect(resolveStore(OTHER_TENANT_STORE, GROUP, undefined)).toEqual({ ok: false, reason: "store_not_in_tenant" });
    expect(resolveStore("not-a-store", GROUP, undefined)).toEqual({ ok: false, reason: "store_not_in_tenant" });
    expect(resolveStore(42, GROUP, undefined)).toEqual({ ok: false, reason: "store_not_in_tenant" });
    expect(resolveStore(undefined, [PILOT], undefined)).toEqual({ ok: true, storeId: PILOT });
    expect(resolveStore(undefined, [], undefined)).toEqual({ ok: true, storeId: null });
    expect(resolveStore(PILOT, [], undefined)).toEqual({ ok: false, reason: "store_not_in_tenant" });
    expect(resolveStore(PILOT, null, undefined)).toEqual({ ok: false, reason: "store_gate_unavailable" });
    expect(resolveStore("bad", null, undefined)).toEqual({ ok: false, reason: "store_not_in_tenant" });
    expect(resolveStore(GROUP[1], GROUP, [PILOT])).toEqual({ ok: false, reason: "store_not_enabled" });
    expect(resolveStore(PILOT, GROUP, [PILOT])).toEqual({ ok: true, storeId: PILOT });
    expect(resolveStore(undefined, [], [])).toEqual({ ok: false, reason: "store_not_enabled" });
    expect(resolveStore(undefined, [PILOT], [])).toEqual({ ok: false, reason: "store_not_enabled" });
  });
});

describe("store checks come before inventory, the ledger and the provider", () => {
  const cases: Array<[string, Record<string, unknown>, Parameters<typeof deps>[0], number, string, string]> = [
    ["a group with six active stores and no store_id", {}, {}, 400, "unavailable", "store_required"],
    ["another tenant's store", { storeId: OTHER_TENANT_STORE }, {}, 403, "unauthorized", "store_not_in_tenant"],
    ["a closed store (not in the active list)", { storeId: "0a000000-0000-4000-8000-000000000007" }, {}, 403, "unauthorized", "store_not_in_tenant"],
    ["a store_id that is not a uuid", { storeId: "45cdc1e0" }, {}, 403, "unauthorized", "store_not_in_tenant"],
    ["an active store missing from the runtime list", { storeId: GROUP[1] }, { list: [PILOT] }, 403, "disabled", "store_not_enabled"],
    ["a runtime list that is present and empty", { storeId: PILOT }, { list: [] }, 403, "disabled", "store_not_enabled"],
  ];
  for (const [name, req, over, status, state, reason] of cases) {
    for (const via of ["member", "sister_app"] as const) {
      it(`${name} (${via}): ${status} ${reason}, nothing read or bought`, async () => {
        const { d, calls } = deps({ ...over, authorize: async () => ({ tenantId: TENANT, via, mayRepurchase: true }) });
        const out = await runInstantVin({ vin: QX60, ...req }, d);
        // AF2-12: only store_not_enabled names the store, which is then an active store of the tenant.
        const echo = reason === "store_not_enabled" ? { store_id: req.storeId } : {};
        expect(out).toEqual({ status, body: { contract: "instant-vin/1", state, reason, ...echo } });
        expect(calls).toMatchObject({ inventory: 0, decode: 0 });
      });
    }
  }

  it("AF2-12: store_not_enabled echoes the validated store in one spelling, named or implied, and nothing when there is none", async () => {
    const named = await runInstantVin({ vin: QX60, storeId: `  ${GROUP[1].toUpperCase()} ` }, deps({ list: [PILOT] }).d);
    expect(named).toEqual({ status: 403, body: { contract: "instant-vin/1", state: "disabled", reason: "store_not_enabled", store_id: GROUP[1] } });
    const implied = await runInstantVin({ vin: QX60 }, deps({ active: [GROUP[1]], list: [PILOT] }).d);
    expect(implied.body).toEqual({ contract: "instant-vin/1", state: "disabled", reason: "store_not_enabled", store_id: GROUP[1] });
    const storeless = await runInstantVin({ vin: QX60 }, deps({ active: [], list: [PILOT] }).d);
    expect(storeless.body).toEqual({ contract: "instant-vin/1", state: "disabled", reason: "store_not_enabled" });
    const session = await runInstantVin({ vin: QX60, want: "pdf", session: "ivs1.x.y", storeId: GROUP[1] }, deps({ list: [PILOT] }).d);
    expect(session.body).toMatchObject({ reason: "store_not_enabled", store_id: GROUP[1] });
    for (const storeId of [OTHER_TENANT_STORE, "45cdc1e0", undefined]) {
      expect((await runInstantVin({ vin: QX60, storeId }, deps({ list: [PILOT] }).d)).body).not.toHaveProperty("store_id");
    }
  });

  it("a store registry that cannot be read is gate_unavailable, nothing bought", async () => {
    for (const active of [null] as const) {
      const { d, calls } = deps({ active });
      expect(await runInstantVin({ vin: QX60, storeId: PILOT }, d)).toEqual({
        status: 200, body: { contract: "instant-vin/1", state: "unavailable", reason: "gate_unavailable", detail: "store_gate_unavailable" },
      });
      expect(calls).toMatchObject({ inventory: 0, decode: 0 });
    }
    const thrown = deps({ stores: async () => { throw new Error("relation dealer_stores secret"); } });
    const out = await runInstantVin({ vin: QX60, storeId: PILOT }, thrown.d);
    expect(out.body).toMatchObject({ reason: "gate_unavailable", detail: "store_gate_unavailable" });
    expect(JSON.stringify(out)).not.toMatch(/secret|relation/);
    expect(thrown.calls.decode).toBe(0);
  });

  it("the checks before the store answer first: role, sister binding and switches", async () => {
    const role = deps({ authorize: async () => ({ refused: "role_not_permitted" }) });
    expect((await runInstantVin({ vin: QX60 }, role.d)).body.reason).toBe("role_not_permitted");
    const sister = deps({ authorize: async () => ({ tenantId: TENANT, via: "sister_app" }), switches: async () => ({ ...ON, autofilm: false }) });
    expect((await runInstantVin({ vin: QX60 }, sister.d)).body.reason).toBe("sister_app_not_enabled");
    const off = deps({ switches: async () => ({ ...ON, rooftop: false, stores: [PILOT] }) });
    expect(await runInstantVin({ vin: QX60, storeId: GROUP[1] }, off.d)).toMatchObject({ status: 403, body: { state: "disabled", reason: "disabled" } });
  });

  it("a session request is checked for its store before the session opens", async () => {
    const { d, calls } = deps();
    const out = await runInstantVin({ vin: QX60, want: "pdf", session: "ivs1.not-even-a-session" }, d);
    expect(out).toMatchObject({ status: 400, body: { reason: "store_required" } });
    const wrong = await runInstantVin({ vin: QX60, want: "enrich", session: "ivs1.x.y", storeId: GROUP[1] }, deps({ list: [PILOT] }).d);
    expect(wrong).toMatchObject({ status: 403, body: { reason: "store_not_enabled" } });
    expect(calls).toMatchObject({ inventory: 0, decode: 0 });
  });
});

describe("a group with 6 active stores and stores = [one id] only buys for that one store", () => {
  it("one purchase, for the listed store; the other five are store_not_enabled; no store_id is store_required", async () => {
    const { d, calls } = deps({ list: [PILOT] });
    const answers = [];
    for (const store of GROUP) answers.push(await runInstantVin({ vin: QX60, storeId: store }, d));
    expect(answers.map((a) => a.body.reason ?? a.body.state)).toEqual(["partial", "store_not_enabled", "store_not_enabled", "store_not_enabled", "store_not_enabled", "store_not_enabled"]);
    expect(answers[0].body.store_id).toBe(PILOT);
    expect(answers.slice(1).every((a) => a.status === 403 && a.body.state === "disabled")).toBe(true);
    expect(calls.decode).toBe(1);
    expect(calls.inventory).toBe(1);
    expect(calls.ctx[0].storeId).toBe(PILOT);
    expect((await runInstantVin({ vin: QX60 }, d)).body.reason).toBe("store_required");
    expect(calls.decode).toBe(1);
  });

  it("through the live decode, the claim names the store as p_store_id, last", async () => {
    const asked: Array<Record<string, unknown>> = [];
    const live: LiveDecodeDeps = {
      fixtures: false, fixture: () => undefined, configured: true, timeoutMs: 4000, claims: claimsProbe(60_000),
      claim: async (args) => { asked.push(args); return { data: [{ decision: "authorized", claim_id: 31, reason: "authorized" }], error: null }; },
      claimRow: async () => ({ data: null, error: null }),
      pull: async () => ({ data: [{ authorized: true }], error: null }),
      settle: async () => ({ data: true, error: null }),
      admit: async () => ({ admitted: true, eventId: 5 }),
      record: async () => {},
      request: async () => new Response(JSON.stringify(INSTANT_VIN_FIXTURES[QX60]), { status: 200 }) as unknown as ProviderAnswer,
    };
    const { d } = deps({ list: [PILOT], decode: (t, v, c) => liveDecode(live, t, v, c) });
    const out = await runInstantVin({ vin: QX60, storeId: PILOT.toUpperCase() }, d);
    expect(out.body).toMatchObject({ state: "partial", store_id: PILOT });
    expect(asked).toHaveLength(1);
    expect(Object.keys(asked[0]).at(-1)).toBe("p_store_id");
    expect(asked[0]).toMatchObject({ p_tenant_id: TENANT, p_vin: QX60, p_via: "member", p_store_id: PILOT });
  });

  it("the runtime list read from settings is absent until set: every active store is allowed then", async () => {
    const { d, calls } = deps();
    for (const store of GROUP.slice(0, 3)) expect((await runInstantVin({ vin: QX60, storeId: store }, d)).body.store_id).toBe(store);
    expect(calls.decode).toBe(3);
    expect(new Set(calls.keys).size).toBe(3);
  });
});

describe("single-store and storeless tenants", () => {
  it("a single active store is implied, echoed and sealed", async () => {
    const { d, calls } = deps({ active: [PILOT] });
    const fresh = await runInstantVin({ vin: QX60 }, d);
    expect(fresh.body).toMatchObject({ state: "partial", store_id: PILOT, session_reuse: "issued" });
    expect(calls.ctx[0].storeId).toBe(PILOT);
    const opened = await openSession(KEY, fresh.body.session, { tenantId: TENANT, vin: QX60, now: "2026-12-23T00:00:01.000Z", storeId: PILOT });
    expect(opened.ok && opened.session.store_id).toBe(PILOT);
    const again = await runInstantVin({ vin: QX60, want: "pdf", session: fresh.body.session }, d);
    expect(again.body).toMatchObject({ session_reuse: "reused", store_id: PILOT });
    expect(calls.decode).toBe(1);
  });

  it("a tenant with no active store buys with no store until a runtime list is set", async () => {
    const none = deps({ active: [] });
    const out = await runInstantVin({ vin: QX60 }, none.d);
    expect(out.body.state).toBe("partial");
    expect(out.body).not.toHaveProperty("store_id");
    expect(none.calls.ctx[0].storeId).toBeNull();
    const listed = deps({ active: [], list: [PILOT] });
    expect(await runInstantVin({ vin: QX60 }, listed.d)).toMatchObject({ status: 403, body: { reason: "store_not_enabled" } });
    expect(listed.calls.decode).toBe(0);
  });

  it("without a store registry (the dependency absent) no store is named", async () => {
    const { d } = deps();
    delete (d as { stores?: unknown }).stores;
    expect((await runInstantVin({ vin: QX60 }, d)).body.state).toBe("partial");
    expect((await runInstantVin({ vin: QX60, storeId: PILOT }, d)).body.reason).toBe("store_not_in_tenant");
  });
});

describe("sessions are sealed with their store", () => {
  it("a session from one store is refused for another: 403 session_wrong_store, never a purchase", async () => {
    const { d, calls } = deps({ list: [PILOT, GROUP[1]] });
    const fresh = await runInstantVin({ vin: QX60, storeId: PILOT }, d);
    expect(calls.decode).toBe(1);
    for (const want of ["preview", "pdf", "enrich"] as const) {
      const out = await runInstantVin({ vin: QX60, want, session: fresh.body.session, storeId: GROUP[1] }, d);
      expect(out).toEqual({ status: 403, body: { contract: "instant-vin/1", state: "unauthorized", reason: "session_wrong_store", want, store_id: GROUP[1] } });
    }
    expect(calls).toMatchObject({ decode: 1, inventory: 1 });
    const same = await runInstantVin({ vin: QX60, want: "enrich", session: fresh.body.session, storeId: PILOT }, d);
    expect(same.body).toMatchObject({ session_reuse: "reused", store_id: PILOT });
    const reopened = await openSession(KEY, same.body.session, { tenantId: TENANT, vin: QX60, now: "2026-12-23T00:00:01.000Z", storeId: PILOT });
    expect(reopened.ok && reopened.session.store_id).toBe(PILOT);
  });

  it("a session sealed before stores, or for no store, does not open for a store", async () => {
    const legacy = await sealSession(KEY, {
      v: 1, tenant_id: TENANT, vin: QX60, claim_id: null, decoded_at: "2026-12-23T00:00:00.000Z", expires_at: "2026-12-23T00:30:00.000Z",
      fixture: true, payload: INSTANT_VIN_FIXTURES[QX60], epa: null, nhtsa: null, enrichment: { epa: "complete", nhtsa: "complete" },
    });
    expect(await openSession(KEY, legacy, { tenantId: TENANT, vin: QX60, now: "2026-12-23T00:00:01.000Z", storeId: PILOT })).toEqual({ ok: false, reason: "session_wrong_store" });
    expect((await openSession(KEY, legacy, { tenantId: TENANT, vin: QX60, now: "2026-12-23T00:00:01.000Z", storeId: null })).ok).toBe(true);
    const { d, calls } = deps({ active: [PILOT] });
    expect(await runInstantVin({ vin: QX60, want: "pdf", session: legacy }, d)).toMatchObject({ status: 403, body: { reason: "session_wrong_store" } });
    expect(calls.decode).toBe(0);
  });
});

describe("one decode per tenant, store and VIN in an isolate", () => {
  it("concurrent requests for one store share a decode; another store's request is its own purchase", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const { d, calls } = deps({
      decode: async (_t, vin, ctx) => { calls.decode++; calls.ctx.push(ctx); await gate; return { ok: true, payload: INSTANT_VIN_FIXTURES[vin], fixture: true }; },
    });
    const a1 = runInstantVin({ vin: QX60, storeId: PILOT }, d);
    const a2 = runInstantVin({ vin: QX60, storeId: PILOT, want: "pdf" }, d);
    const b = runInstantVin({ vin: QX60, storeId: GROUP[1] }, d);
    await new Promise((r) => setTimeout(r, 20));
    release();
    const [x, y, z] = await Promise.all([a1, a2, b]);
    expect(calls.decode).toBe(2);
    expect(calls.ctx.map((c) => c.storeId).sort()).toEqual([PILOT, GROUP[1]].sort());
    expect([x.body.store_id, y.body.store_id, z.body.store_id]).toEqual([PILOT, PILOT, GROUP[1]]);
    expect(d.inflight.size).toBe(0);
  });
});

describe("the claim ledger's store decisions", () => {
  const row = (decision: string, reason = decision) => ({ data: [{ decision, claim_id: null, reason, retry_after_ms: null }], error: null });
  it("are read as the edge's own store answers, or as a budget for the store caps", () => {
    expect(claimDecision(row("store_required"))).toEqual({ kind: "refused", outcome: { ok: false, reason: "store_required", detail: "claim_store_required" } });
    expect(claimDecision(row("store_not_in_tenant"))).toEqual({ kind: "refused", outcome: { ok: false, reason: "store_not_in_tenant", detail: "claim_store_not_in_tenant" } });
    expect(claimDecision(row("store_not_enabled", "no_active_store"))).toEqual({ kind: "refused", outcome: { ok: false, reason: "store_not_enabled", detail: "claim_store_not_enabled" } });
    expect(claimDecision(row("store_monthly_cap"))).toEqual({ kind: "refused", outcome: { ok: false, reason: "budget_refused", detail: "claim_store_monthly_cap" } });
    expect(claimDecision(row("store_daily_cap"))).toEqual({ kind: "refused", outcome: { ok: false, reason: "budget_refused", detail: "claim_store_daily_cap" } });
    expect(claimDecision(row("sister_app_not_enabled", "store_autofilm_off"))).toEqual({ kind: "refused", outcome: { ok: false, reason: "budget_refused", detail: "claim_sister_app_not_enabled" } });
  });

  it("a store switched off after the edge checked it answers 403 store_not_enabled with the ledger's detail", async () => {
    const answers: Array<[string, number, string, string]> = [
      ["store_not_enabled", 403, "disabled", "store_not_enabled"],
      ["store_not_in_tenant", 403, "unauthorized", "store_not_in_tenant"],
      ["store_required", 400, "unavailable", "store_required"],
      ["store_monthly_cap", 200, "disabled", "budget_refused"],
      ["store_daily_cap", 200, "disabled", "budget_refused"],
    ];
    for (const [decision, status, state, reason] of answers) {
      const outcome = claimDecision(row(decision));
      if (outcome.kind !== "refused") throw new Error("expected a refusal");
      const { d } = deps({ list: [PILOT], decode: async () => outcome.outcome });
      expect(await runInstantVin({ vin: QX60, storeId: PILOT }, d)).toEqual({
        status, body: { contract: "instant-vin/1", state, reason, detail: `claim_${decision}`, store_id: PILOT },
      });
    }
  });
});
