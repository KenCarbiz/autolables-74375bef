// @vitest-environment node
// The pull ledger as the edge function uses it: v2 first, v1 while v2 is not
// installed, the provider's answer recorded once, and the paid request made
// only after every gate said yes. Every client here is a fake; nothing leaves
// the process.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { authorizePull, finishPull, functionMissing, productFor, pullOutcome, type LedgerClient, type RpcAnswer } from "../../functions/instant-vin/ledger.ts";
import { liveDecode, type LiveDecodeEnv } from "../../functions/instant-vin/liveDecode.ts";

const TENANT = "11111111-1111-1111-1111-111111111111";
const VIN = "5N1DL1FS7TC000017";

type Call = { fn: string; args: Record<string, unknown> };
const client = (answers: Record<string, RpcAnswer | (() => RpcAnswer) | Error>, calls: Call[] = []): LedgerClient & { calls: Call[] } => ({
  calls,
  rpc(fn, args) {
    calls.push({ fn, args });
    const a = answers[fn];
    if (a instanceof Error) return Promise.reject(a);
    if (!a) return Promise.resolve({ data: null, error: { code: "PGRST202", message: `no ${fn}` } });
    return Promise.resolve(typeof a === "function" ? a() : a);
  },
});
const MISSING = { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
const v2Row = (row: Record<string, unknown>): RpcAnswer => ({ data: [row], error: null });

describe("authorizePull", () => {
  const args = { tenantId: TENANT, vin: VIN, via: "member" as const, product: "autolabels" as const, requestId: "rid-1" };

  it("asks v2 with the product and a request id, and returns the pull id", async () => {
    const c = client({ instant_vin_authorize_pull_v2: v2Row({ authorized: true, reason: null, pull_id: 42 }) });
    expect(await authorizePull(c, args)).toEqual({ ok: true, pullId: 42, version: 2 });
    expect(c.calls).toEqual([{ fn: "instant_vin_authorize_pull_v2", args: { p_tenant_id: TENANT, p_vin: VIN, p_via: "member", p_product: "autolabels", p_request_id: "rid-1" } }]);
  });

  for (const code of ["PGRST202", "42883"]) {
    it(`falls back to v1 exactly as before when v2 is missing (${code})`, async () => {
      const c = client({
        instant_vin_authorize_pull_v2: { data: null, error: { code } },
        instant_vin_authorize_pull: { data: [{ authorized: true, reason: null, month_pulls: 1, monthly_pull_cap: 100 }], error: null },
      });
      expect(await authorizePull(c, args)).toEqual({ ok: true, pullId: null, version: 1 });
      expect(c.calls[1]).toEqual({ fn: "instant_vin_authorize_pull", args: { p_tenant_id: TENANT, p_vin: VIN, p_via: "member" } });
    });
  }

  it("v1's refusals read as they did", async () => {
    const c = client({ instant_vin_authorize_pull_v2: MISSING, instant_vin_authorize_pull: v2Row({ authorized: false, reason: "monthly_cap" }) });
    expect(await authorizePull(c, args)).toEqual({ ok: false, reason: "pull_monthly_cap", retryAfterSeconds: null, version: 1 });
  });

  it("refuses when neither version is installed", async () => {
    expect(await authorizePull(client({}), args)).toMatchObject({ ok: false, reason: "pull_gate_unavailable", version: 1 });
  });

  it("does not fall back on any other error, and asks v1 nothing", async () => {
    const c = client({ instant_vin_authorize_pull_v2: { data: null, error: { code: "57014", message: "statement timeout" } } });
    expect(await authorizePull(c, args)).toEqual({ ok: false, reason: "pull_gate_unavailable", retryAfterSeconds: null, version: 2 });
    expect(c.calls.map((x) => x.fn)).toEqual(["instant_vin_authorize_pull_v2"]);
  });

  it("refuses a thrown call and an unreadable row", async () => {
    expect((await authorizePull(client({ instant_vin_authorize_pull_v2: new Error("network") }), args)).ok).toBe(false);
    for (const data of [null, [], "yes", 1, [null]]) {
      expect(await authorizePull(client({ instant_vin_authorize_pull_v2: { data, error: null } }), args)).toMatchObject({ ok: false, reason: "pull_gate_unavailable" });
    }
    expect((await authorizePull(client({ instant_vin_authorize_pull_v2: v2Row({ authorized: "true", pull_id: 1 }) }), args)).ok).toBe(false);
  });

  const reasons = ["invalid_request", "emergency_stop", "not_authorized", "product_disabled", "in_flight", "duplicate_recent_pull",
    "daily_cap", "tenant_daily_cap", "monthly_cap", "tenant_monthly_cap"];
  for (const reason of reasons) {
    it(`carries v2's ${reason} and its retry hint`, async () => {
      const retry = reason === "in_flight" ? 87 : reason === "duplicate_recent_pull" ? 2999 : null;
      const c = client({ instant_vin_authorize_pull_v2: v2Row({ authorized: false, reason, pull_id: null, retry_after_seconds: retry }) });
      expect(await authorizePull(c, args)).toEqual({ ok: false, reason: `pull_${reason}`, retryAfterSeconds: retry, version: 2 });
    });
  }
});

describe("functionMissing, productFor, pullOutcome", () => {
  it("knows a missing function only by its codes", () => {
    expect(functionMissing({ code: "PGRST202" })).toBe(true);
    expect(functionMissing({ code: "42883" })).toBe(true);
    for (const e of [{ code: "42501" }, { message: "PGRST202" }, null, "PGRST202"]) expect(functionMissing(e)).toBe(false);
  });
  it("names the product by how the caller proved itself", () => {
    expect(productFor("member")).toBe("autolabels");
    expect(productFor("sister_app")).toBe("autofilm");
  });
  it("maps the provider's answer", () => {
    const o = (status: number | null, ok: boolean, payload = true, thrown: "timeout" | "error" | null = null) => pullOutcome({ status, ok, payload, thrown });
    expect(o(200, true)).toBe("ok");
    expect(o(200, true, false)).toBe("error");
    expect(o(404, false)).toBe("unsupported");
    expect(o(422, false)).toBe("unsupported");
    expect(o(429, false)).toBe("rate_limited");
    expect(o(500, false)).toBe("error");
    expect(o(401, false)).toBe("error");
    expect(o(null, false, false, "timeout")).toBe("timeout");
    expect(o(null, false, false, "error")).toBe("error");
  });
  it("finishPull is true only on the database's yes", async () => {
    expect(await finishPull(client({ instant_vin_finish_pull: { data: true, error: null } }), 1, "ok", 200, 5)).toBe(true);
    expect(await finishPull(client({ instant_vin_finish_pull: { data: false, error: null } }), 1, "ok", 200, 5)).toBe(false);
    expect(await finishPull(client({ instant_vin_finish_pull: new Error("down") }), 1, "ok", 200, 5)).toBe(false);
  });
});

describe("liveDecode", () => {
  type Answer = { status: number; body?: unknown } | Error;
  const setup = (over: { v2?: RpcAnswer; admitted?: boolean; answer?: Answer; finish?: RpcAnswer } = {}) => {
    const order: string[] = [];
    const calls: Call[] = [];
    const urls: string[] = [];
    let t = 0;
    let rid = 0;
    const answers: Record<string, RpcAnswer> = {
      instant_vin_authorize_pull_v2: over.v2 ?? v2Row({ authorized: true, reason: null, pull_id: 7 }),
      instant_vin_authorize_pull: v2Row({ authorized: true }),
      instant_vin_finish_pull: over.finish ?? { data: true, error: null },
    };
    const c: LedgerClient = {
      rpc(fn, args) { order.push(fn); calls.push({ fn, args }); return Promise.resolve(answers[fn] ?? MISSING); },
    };
    const admits: Array<Record<string, unknown>> = [];
    const records: Array<[number | null, number | null, string | null]> = [];
    const env: LiveDecodeEnv = {
      client: c, apiKey: "k3y", baseUrl: "https://provider.invalid/v2", timeoutMs: 4000,
      async fetch(url) {
        order.push("fetch");
        urls.push(url);
        t += 120;
        const a = over.answer ?? { status: 200, body: { vin: VIN, year: "2026" } };
        if (a instanceof Error) throw a;
        return {
          ok: a.status >= 200 && a.status < 300, status: a.status, headers: { get: () => null },
          json: async () => { if (a.body === undefined) throw new Error("bad json"); return a.body; },
        };
      },
      async admit(a) { order.push("admit"); admits.push(a); return { admitted: over.admitted ?? true, eventId: 99, reason: over.admitted === false ? "call_policy" : null }; },
      async record(id, status, bodyText) { order.push("record"); records.push([id, status, bodyText]); },
      clock: () => t,
      requestId: () => `rid-${++rid}`,
    };
    return { env, order, calls, urls, admits, records };
  };

  it("authorizes, passes the gate, calls the provider, then settles both ledgers", async () => {
    const s = setup();
    const out = await liveDecode(s.env, TENANT, VIN, "sister_app");
    await out.settle;
    expect(out).toMatchObject({ ok: true, fixture: false, payload: { vin: VIN } });
    expect(s.order).toEqual(["instant_vin_authorize_pull_v2", "admit", "fetch", "record", "instant_vin_finish_pull"]);
    expect(s.calls[0].args).toMatchObject({ p_product: "autofilm", p_via: "sister_app", p_request_id: "rid-1" });
    expect(s.calls[1]).toEqual({ fn: "instant_vin_finish_pull", args: { p_pull_id: 7, p_outcome: "ok", p_http_status: 200, p_latency_ms: 120 } });
    expect(s.records).toEqual([[99, 200, null]]);
    expect(s.urls).toEqual([`https://provider.invalid/v2/decode/car/neovin/${VIN}/specs?api_key=k3y`]);
    expect(JSON.stringify(s.admits)).not.toContain("k3y");
    expect(out.timings).toEqual({ pull_gate: 0, provider: 120 });
  });

  it("uses a fresh request id for every pull", async () => {
    const s = setup();
    await liveDecode(s.env, TENANT, VIN, "member");
    await liveDecode(s.env, TENANT, VIN, "member");
    const ids = s.calls.filter((c) => c.fn === "instant_vin_authorize_pull_v2").map((c) => c.args.p_request_id);
    expect(ids).toEqual(["rid-1", "rid-2"]);
    expect(s.calls[0].args.p_product).toBe("autolabels");
  });

  const refusals: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
    ["in_flight", { reason: "in_flight", retry_after_seconds: 87 }, { reason: "in_flight", retryAfterSeconds: 87 }],
    ["duplicate_recent_pull", { reason: "duplicate_recent_pull", retry_after_seconds: 2999 }, { reason: "duplicate_recent_pull", retryAfterSeconds: 2999 }],
    ["emergency_stop", { reason: "emergency_stop" }, { reason: "budget_refused", detail: "pull_emergency_stop" }],
    ["product_disabled", { reason: "product_disabled" }, { reason: "budget_refused", detail: "pull_product_disabled" }],
    ["daily_cap", { reason: "daily_cap" }, { reason: "budget_refused", detail: "pull_daily_cap" }],
    ["tenant_monthly_cap", { reason: "tenant_monthly_cap" }, { reason: "budget_refused", detail: "pull_tenant_monthly_cap" }],
  ];
  for (const [name, row, expected] of refusals) {
    it(`a ${name} refusal reaches neither the gate nor the provider`, async () => {
      const s = setup({ v2: v2Row({ authorized: false, pull_id: null, ...row }) });
      const out = await liveDecode(s.env, TENANT, VIN, "member");
      expect(out).toMatchObject({ ok: false, ...expected });
      expect(s.order).toEqual(["instant_vin_authorize_pull_v2"]);
    });
  }

  it("a pull the shared gate refuses is closed as an error and never fetched", async () => {
    const s = setup({ admitted: false });
    const out = await liveDecode(s.env, TENANT, VIN, "member");
    await out.settle;
    expect(out).toMatchObject({ ok: false, reason: "budget_refused", detail: "call_policy" });
    expect(s.order).toEqual(["instant_vin_authorize_pull_v2", "admit", "instant_vin_finish_pull"]);
    expect(s.calls[1].args).toEqual({ p_pull_id: 7, p_outcome: "error", p_http_status: null, p_latency_ms: null });
  });

  it("on v1 there is no pull id, so nothing is finished", async () => {
    const s = setup({ v2: MISSING });
    const out = await liveDecode(s.env, TENANT, VIN, "member");
    await out.settle;
    expect(out.ok).toBe(true);
    expect(s.order).toEqual(["instant_vin_authorize_pull_v2", "instant_vin_authorize_pull", "admit", "fetch", "record"]);
  });

  const answers: Array<[string, Answer, string, string, number | null]> = [
    ["404", { status: 404 }, "provider_unsupported", "unsupported", 404],
    ["422", { status: 422 }, "provider_unsupported", "unsupported", 422],
    ["429", { status: 429 }, "provider_rate_limited", "rate_limited", 429],
    ["500", { status: 500 }, "provider_error", "error", 500],
    ["200 without a body", { status: 200 }, "provider_error", "error", 200],
    ["200 with a non-object body", { status: 200, body: "ok" }, "provider_error", "error", 200],
    ["a timeout", Object.assign(new Error("t"), { name: "TimeoutError" }), "provider_timeout", "timeout", null],
    ["an abort", Object.assign(new Error("a"), { name: "AbortError" }), "provider_timeout", "timeout", null],
    ["a network failure", new TypeError("fetch failed"), "provider_timeout", "error", null],
  ];
  for (const [name, answer, reason, outcome, status] of answers) {
    it(`${name}: ${reason}, pull finished ${outcome}`, async () => {
      const s = setup({ answer });
      const out = await liveDecode(s.env, TENANT, VIN, "member");
      await out.settle;
      expect(out).toMatchObject({ ok: false, reason });
      const finish = s.calls.find((c) => c.fn === "instant_vin_finish_pull");
      expect(finish?.args).toMatchObject({ p_pull_id: 7, p_outcome: outcome, p_http_status: status });
      expect(s.records[0][1]).toBe(status);
      if (status === 429) expect(s.records[0][2]).toBe("rate limited");
    });
  }

  it("a ledger that fails to settle never fails the decode", async () => {
    const s = setup({ finish: { data: null, error: { message: "down" } } });
    s.env.record = async () => { throw new Error("ledger down"); };
    const out = await liveDecode(s.env, TENANT, VIN, "member");
    await expect(out.settle).resolves.toBeDefined();
    expect(out.ok).toBe(true);
  });
});

describe("the proposed pull ledger v2", () => {
  const sql = readFileSync(resolve("supabase/proposed/20261223090000_instant_vin_pull_ledger_v2.sql"), "utf8");
  const rollback = readFileSync(resolve("supabase/proposed/20261223090000_instant_vin_pull_ledger_v2.rollback.sql"), "utf8");
  const code = sql.replace(/^\s*--.*$/gm, "");

  it("leaves v1 and every other object alone", () => {
    expect([...code.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)/g)].map((m) => m[1])).toEqual(["instant_vin_authorize_pull_v2", "instant_vin_finish_pull"]);
    expect(code).not.toMatch(/FUNCTION public\.instant_vin_authorize_pull\(/);
    expect(code).not.toMatch(/provider_call_|marketcheck_|DROP |DELETE FROM|UPDATE public\.(?!instant_vin_pulls)/);
    expect([...code.matchAll(/ALTER TABLE public\.(\w+)/g)].map((m) => m[1])).toEqual(["instant_vin_authorization", "instant_vin_pulls"]);
  });

  it("uses v1's advisory lock and grants execute to service_role only", () => {
    expect(code).toMatch(/pg_advisory_xact_lock\(hashtext\('instant_vin_authorize_pull'\)\)/);
    for (const sig of ["instant_vin_authorize_pull_v2(uuid, text, text, text, uuid)", "instant_vin_finish_pull(bigint, text, integer, integer)"]) {
      expect(code).toContain(`REVOKE ALL ON FUNCTION public.${sig} FROM PUBLIC, anon, authenticated;`);
      expect(code).toContain(`GRANT EXECUTE ON FUNCTION public.${sig} TO service_role;`);
    }
    expect((code.match(/SECURITY DEFINER SET search_path = pg_catalog, public/g) || []).length).toBe(2);
  });

  it("checks the refusals in the agreed order", () => {
    const order = ["invalid_request", "emergency_stop", "not_authorized", "product_disabled", "in_flight", "duplicate_recent_pull",
      "daily_cap", "tenant_daily_cap", "monthly_cap", "tenant_monthly_cap"].map((r) => code.indexOf(`'${r}'::text`));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("the rollback removes only what v2 added", () => {
    const rb = rollback.replace(/^\s*--.*$/gm, "");
    expect(rb).not.toMatch(/instant_vin_authorize_pull\(|DROP TABLE/);
    expect(rb).toContain("DROP FUNCTION IF EXISTS public.instant_vin_authorize_pull_v2(uuid, text, text, text, uuid);");
    expect(rb).toContain("DROP FUNCTION IF EXISTS public.instant_vin_finish_pull(bigint, text, integer, integer);");
    for (const col of ["product", "request_id", "outcome", "http_status", "latency_ms", "finished_at", "emergency_stop", "emergency_note",
      "daily_pull_cap", "per_tenant_daily_cap", "duplicate_window_minutes", "product_autolabels", "product_autofilm", "updated_by"]) {
      expect(rb).toContain(`DROP COLUMN IF EXISTS ${col}`);
      expect(code).toContain(`ADD COLUMN IF NOT EXISTS ${col} `);
    }
  });
});
