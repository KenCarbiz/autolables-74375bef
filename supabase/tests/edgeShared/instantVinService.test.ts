// Executes the real request flow and the real renderer on synthetic fixtures.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as pdfLib from "pdf-lib";
import { pullAuthorized, runInstantVin, type DecodeOutcome, type InstantVinCore, type InstantVinDeps } from "../../functions/instant-vin/service.ts";
import { INSTANT_VIN_FIXTURES } from "../../functions/instant-vin/fixtures.ts";
import { vinVerdict, type InventoryVerdict } from "../../functions/instant-vin/contract.ts";
import { runRenderPipeline } from "../../../src/lib/factorySticker/render/contract";
import type { PdfLibModule } from "../../../src/lib/factorySticker/render/toPdf";

const QX60 = "5N1DL1FS7TC000017";
const NO_BUILD = "JN1BJ1CW0LW000029";

interface Calls { inventory: number; decode: number; epa: number; nhtsa: number; render: number }
const deps = (over: Partial<InstantVinDeps> = {}, calls: Calls = { inventory: 0, decode: 0, epa: 0, nhtsa: 0, render: 0 }) => {
  const d: InstantVinDeps = {
    now: () => "2026-12-22T00:00:00.000Z",
    authorize: async () => ({ tenantId: "t1", via: "member" }),
    switches: async () => ({ master: true, rooftop: true, automaticMiss: true }),
    inventory: async () => { calls.inventory++; return "confirmed_miss"; },
    decode: async (_t, vin): Promise<DecodeOutcome> => {
      calls.decode++;
      const payload = INSTANT_VIN_FIXTURES[vin];
      return payload ? { ok: true, payload, fixture: true } : { ok: false, reason: "provider_unsupported" };
    },
    epa: async () => { calls.epa++; return { error: "no_option_match" }; },
    nhtsa: async () => { calls.nhtsa++; return null; },
    render: async (data, theme) => { calls.render++; return runRenderPipeline(data, theme, pdfLib as unknown as PdfLibModule); },
    inflight: new Map<string, Promise<InstantVinCore>>(),
    log: () => {},
    ...over,
  };
  return { d, calls };
};

describe("fixture VINs", () => {
  it("are valid VINs", () => {
    for (const vin of Object.keys(INSTANT_VIN_FIXTURES)) expect(vinVerdict(vin).ok).toBe(true);
  });
});

describe("runInstantVin refuses before any spend", () => {
  const cases: Array<[string, Partial<InstantVinDeps>, { vin: string; entryKind?: string }, string]> = [
    ["an invalid VIN", {}, { vin: "5N1DL1FS5TC000017" }, "candidate"],
    ["a stock entry", {}, { vin: QX60, entryKind: "stock" }, "confirmed_miss"],
    ["an unauthorized caller", { authorize: async () => null }, { vin: QX60 }, "unauthorized"],
    ["the master switch off", { switches: async () => ({ master: false, rooftop: true, automaticMiss: true }) }, { vin: QX60 }, "disabled"],
    ["the rooftop switch off", { switches: async () => ({ master: true, rooftop: false, automaticMiss: true }) }, { vin: QX60 }, "disabled"],
    ["automatic miss off", { switches: async () => ({ master: true, rooftop: true, automaticMiss: false }) }, { vin: QX60 }, "disabled"],
  ];
  for (const [name, over, req, state] of cases) {
    it(`${name}: ${state}, no inventory read and no decode`, async () => {
      const { d, calls } = deps(over);
      const out = await runInstantVin(req, d);
      expect(out.body.state).toBe(state);
      expect(calls).toMatchObject({ inventory: 0, decode: 0, render: 0 });
    });
  }
  const inv: Array<[InventoryVerdict, string]> = [["match", "match"], ["ambiguous_match", "ambiguous_match"], ["lookup_failure", "lookup_failure"], ["not_checked", "lookup_failure"]];
  for (const [verdict, state] of inv) {
    it(`inventory ${verdict}: ${state}, no decode`, async () => {
      const { d, calls } = deps({ inventory: async () => verdict });
      const out = await runInstantVin({ vin: QX60 }, d);
      expect(out.body.state).toBe(state);
      expect(calls.decode).toBe(0);
    });
  }
});

describe("runInstantVin on a confirmed miss", () => {
  it("decodes once and draws the sticker on the existing renderer", async () => {
    const { d, calls } = deps();
    const out = await runInstantVin({ vin: QX60 }, d);
    expect(calls).toMatchObject({ inventory: 1, decode: 1, epa: 1, nhtsa: 1, render: 1 });
    expect(out.body.result?.vin).toBe(QX60);
    expect(out.body.result?.pricing).toMatchObject({ base_msrp_cents: 5865000, options_total_cents: 159500, destination_cents: 139500, stated_total_cents: 6164000, calculated_total_cents: 6164000 });
    expect(out.body.result?.template.status).toBe("selected");
    expect(out.body.sticker?.preview_svg).toContain(QX60);
    expect(out.body.sticker?.pdf_base64).toBeUndefined();
    expect(out.body.result?.epa).toEqual({ status: "missing", reason: "no_option_match" });
    expect(out.body.state).toBe("partial");
  });

  it("returns the PDF only when asked", async () => {
    const { d } = deps();
    const out = await runInstantVin({ vin: QX60, want: "pdf" }, d);
    expect(atob(out.body.sticker!.pdf_base64!).slice(0, 5)).toBe("%PDF-");
  });

  it("buys one decode for two concurrent scans of the same VIN", async () => {
    const { d, calls } = deps();
    const [a, b] = await Promise.all([runInstantVin({ vin: QX60 }, d), runInstantVin({ vin: QX60 }, d)]);
    expect(calls.decode).toBe(1);
    expect(a.body.state).toBe(b.body.state);
    expect(d.inflight.size).toBe(0);
  });

  it("keeps one tenant's in-flight decode away from another tenant", async () => {
    const calls: Calls = { inventory: 0, decode: 0, epa: 0, nhtsa: 0, render: 0 };
    const inflight = new Map<string, Promise<InstantVinCore>>();
    const a = deps({ inflight }, calls).d;
    const b = deps({ inflight, authorize: async () => ({ tenantId: "t2", via: "member" }) }, calls).d;
    await Promise.all([runInstantVin({ vin: QX60 }, a), runInstantVin({ vin: QX60 }, b)]);
    expect(calls.decode).toBe(2);
  });

  const failures: Array<[DecodeOutcome & { ok: false }, string]> = [
    [{ ok: false, reason: "provider_timeout" }, "unavailable"],
    [{ ok: false, reason: "provider_rate_limited" }, "unavailable"],
    [{ ok: false, reason: "provider_unsupported" }, "unsupported"],
    [{ ok: false, reason: "budget_refused" }, "disabled"],
    [{ ok: false, reason: "not_configured" }, "disabled"],
  ];
  for (const [outcome, state] of failures) {
    it(`${outcome.reason}: ${state}, with no result and no sticker`, async () => {
      const { d, calls } = deps({ decode: async () => outcome });
      const out = await runInstantVin({ vin: QX60 }, d);
      expect(out.body).toMatchObject({ state, reason: outcome.reason });
      expect(out.body.result).toBeUndefined();
      expect(calls.render).toBe(0);
    });
  }

  it("names the pull ledger's refusal in detail and keeps every other detail out of the body", async () => {
    const ledger = await runInstantVin({ vin: QX60 }, deps({ decode: async () => ({ ok: false, reason: "budget_refused", detail: "pull_emergency_stop" }) }).d);
    expect(ledger.body).toMatchObject({ state: "disabled", reason: "budget_refused", detail: "pull_emergency_stop" });
    const gate = await runInstantVin({ vin: QX60 }, deps({ decode: async () => ({ ok: false, reason: "budget_refused", detail: "call_policy" }) }).d);
    expect(gate.body.detail).toBeUndefined();
    const other = await runInstantVin({ vin: QX60 }, deps({ decode: async () => ({ ok: false, reason: "provider_unsupported", detail: "pull_daily_cap" }) }).d);
    expect(other.body.detail).toBeUndefined();
  });

  it("answers a decode with no build data without a sticker or a price", async () => {
    const { d } = deps();
    const out = await runInstantVin({ vin: NO_BUILD }, d);
    expect(["unsupported", "unavailable"]).toContain(out.body.state);
    expect(out.body.sticker ?? null).toBeNull();
    expect(out.body.result?.pricing.base_msrp_cents ?? null).toBeNull();
  });

  it("still answers when EPA or NHTSA throws", async () => {
    const { d } = deps({ epa: async () => { throw new Error("x"); }, nhtsa: async () => { throw new Error("y"); } });
    const out = await runInstantVin({ vin: QX60 }, d);
    expect(out.body.result?.epa.status).toBe("source_unavailable");
    expect(out.body.result?.nhtsa.status).toBe("source_unavailable");
    expect(out.body.sticker).not.toBeNull();
  });
});

// Lovable uploads a function's own folder plus _shared, never another
// function's folder, and _shared is at its size ceiling. So instant-vin carries
// its own copy of the sticker normalizer, and this fails when the copy drifts.
describe("instant-vin normalizer copy", () => {
  const fn = (dir: string, file: string) => readFileSync(resolve(__dirname, "../../functions", dir, file), "utf8");
  for (const file of ["normalize.ts", "oemLabelCopy.ts"]) {
    it(`${file} is identical to factory-sticker-orchestrate's`, () => {
      expect(fn("instant-vin", file)).toBe(fn("factory-sticker-orchestrate", file));
    });
  }
  it("imports nothing from another function's folder", () => {
    const files = readdirSync(resolve(__dirname, "../../functions/instant-vin")).filter((f) => f.endsWith(".ts"));
    expect(files).toEqual(expect.arrayContaining(["index.ts", "contract.ts", "service.ts", "fixtures.ts", "normalize.ts", "oemLabelCopy.ts", "ledger.ts", "liveDecode.ts", "preview.ts", "reuse.ts", "revision.ts"]));
    for (const file of files) {
      const imports = [...fn("instant-vin", file).matchAll(/from "(\.\.?\/[^"]+)"/g)].map((m) => m[1]);
      for (const i of imports) expect(i.startsWith("./") || i.startsWith("../_shared/"), `${file}: ${i}`).toBe(true);
    }
  });
});

describe("the owner's authorization for one pull", () => {
  const sql = readFileSync(resolve("supabase/proposed/instant_vin_pull_authorization.sql"), "utf8");
  const index = readFileSync(resolve("supabase/functions/instant-vin/index.ts"), "utf8");

  it("only an explicit yes authorizes", () => {
    expect(pullAuthorized({ data: [{ authorized: true, reason: null }], error: null })).toEqual({ ok: true });
    expect(pullAuthorized({ data: { authorized: true }, error: null })).toEqual({ ok: true });
    expect(pullAuthorized({ data: [{ authorized: false, reason: "monthly_cap" }], error: null })).toEqual({ ok: false, reason: "pull_monthly_cap" });
    expect(pullAuthorized({ data: [{ authorized: false }], error: null })).toEqual({ ok: false, reason: "pull_not_authorized" });
    expect(pullAuthorized({ data: [{ authorized: "true" }], error: null }).ok).toBe(false);
    for (const data of [null, undefined, [], "yes", 1]) expect(pullAuthorized({ data, error: null })).toEqual({ ok: false, reason: "pull_gate_unavailable" });
    expect(pullAuthorized({ data: [{ authorized: true }], error: { code: "PGRST202" } })).toEqual({ ok: false, reason: "pull_gate_unavailable" });
  });

  it("the function asks for authorization before the budget gate and before the provider", () => {
    const live = readFileSync(resolve("supabase/functions/instant-vin/liveDecode.ts"), "utf8");
    const ledger = readFileSync(resolve("supabase/functions/instant-vin/ledger.ts"), "utf8");
    const auth = live.indexOf("await authorizePull(env.client");
    expect(auth).toBeGreaterThan(-1);
    expect(auth).toBeLessThan(live.indexOf("await env.admit("));
    expect(live.indexOf("await env.admit(")).toBeLessThan(live.indexOf("env.fetch(`${url}?api_key="));
    expect(ledger.indexOf('"instant_vin_authorize_pull_v2"')).toBeLessThan(ledger.indexOf('"instant_vin_authorize_pull", {'));
    expect(index.indexOf("if (FIXTURES_ON)")).toBeGreaterThan(-1);
    expect(index.indexOf("if (FIXTURES_ON)")).toBeLessThan(index.indexOf("return liveDecode("));
    expect(index).toMatch(/admit: \(a\) => admitProviderCall\(admin, a\)/);
    expect(index).not.toMatch(/api\.marketcheck\.com[^"]*\?api_key/);
  });

  it("the proposal ships off, capped at zero, and touches nothing that exists", () => {
    expect(sql).toMatch(/enabled boolean NOT NULL DEFAULT false/);
    expect(sql).toMatch(/monthly_pull_cap integer NOT NULL DEFAULT 0/);
    expect(sql).toMatch(/per_tenant_monthly_cap integer NOT NULL DEFAULT 0/);
    expect(sql).toMatch(/pg_advisory_xact_lock/);
    const code = sql.replace(/^--.*$/gm, "");
    expect(code).not.toMatch(/provider_call_|marketcheck_|ALTER TABLE public\.(?!instant_vin_)|DROP |UPDATE public|DELETE FROM/);
    expect([...code.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)/g)].map((m) => m[1])).toEqual(["instant_vin_authorize_pull"]);
    expect(code).toMatch(/REVOKE ALL ON FUNCTION public\.instant_vin_authorize_pull\(uuid, text, text\) FROM PUBLIC, anon, authenticated/);
    expect((code.match(/ENABLE ROW LEVEL SECURITY/g) || []).length).toBe(2);
    expect(code).toMatch(/GRANT SELECT, INSERT ON public\.instant_vin_pulls TO service_role/);
  });
});
