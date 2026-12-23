// Executes the real request flow and the real renderer on synthetic fixtures.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as pdfLib from "pdf-lib";
import { claimDecision, pullAuthorized, runInstantVin, type DecodeOutcome, type InstantVinDeps } from "../../functions/instant-vin/service.ts";
import { sessionKey } from "../../functions/instant-vin/session.ts";
import { INSTANT_VIN_FIXTURES } from "../../functions/instant-vin/fixtures.ts";
import { vinVerdict, type InventoryVerdict } from "../../functions/instant-vin/contract.ts";
import { runRenderPipeline, buildRenderLayout } from "../../../src/lib/factorySticker/render/contract";
import { layoutToSvg } from "../../../src/lib/factorySticker/render/previewSvg";
import type { PdfLibModule } from "../../../src/lib/factorySticker/render/toPdf";

const QX60 = "5N1DL1FS7TC000017";
const NO_BUILD = "JN1BJ1CW0LW000029";

interface Calls { inventory: number; decode: number; epa: number; nhtsa: number; render: number; preview: number }
const KEY = await sessionKey("test-session-key-0123456789abcdef0123456789");
const deps = (over: Partial<InstantVinDeps> = {}, calls: Calls = { inventory: 0, decode: 0, epa: 0, nhtsa: 0, render: 0, preview: 0 }) => {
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
    renderPreview: async (data, theme) => {
      calls.preview++;
      const m = buildRenderLayout(data, theme);
      return { previewSvg: m.fit.ok ? layoutToSvg(m) : "", pages: m.pages.length, fitOk: m.fit.ok };
    },
    sessionKey: KEY,
    sessionTtlMs: 30 * 60 * 1000,
    enrichBudgetMs: 200,
    enrichFullBudgetMs: 1000,
    inflight: new Map<string, Promise<DecodeOutcome>>(),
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
      expect(calls).toMatchObject({ inventory: 0, decode: 0, render: 0, preview: 0 });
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
    expect(calls).toMatchObject({ inventory: 1, decode: 1, epa: 1, nhtsa: 1, render: 0, preview: 1 });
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
    const calls: Calls = { inventory: 0, decode: 0, epa: 0, nhtsa: 0, render: 0, preview: 0 };
    const inflight = new Map<string, Promise<DecodeOutcome>>();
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
      expect(calls.render + calls.preview).toBe(0);
    });
  }

  it("names the ledger's refusal in detail and keeps every other detail out of the body", async () => {
    const live = await runInstantVin({ vin: QX60 }, deps({ decode: async () => ({ ok: false, reason: "budget_refused", detail: "pull_monthly_cap" }) }).d);
    expect(live.body).toMatchObject({ state: "disabled", reason: "budget_refused", detail: "pull_monthly_cap" });
    const claim = await runInstantVin({ vin: QX60 }, deps({ decode: async () => ({ ok: false, reason: "budget_refused", detail: "claim_rooftop_mismatch" }) }).d);
    expect(claim.body).toMatchObject({ state: "disabled", reason: "budget_refused", detail: "claim_rooftop_mismatch" });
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
    expect(files.sort()).toEqual(["admin.ts", "contract.ts", "epaIndex.ts", "fixtures.ts", "index.ts", "normalize.ts", "oemLabelCopy.ts", "revision.ts", "service.ts", "session.ts"]);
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

  it("the function binds the one decode to the claim ledger, the live gate, the provider gate and one provider request", () => {
    const decode = index.slice(index.indexOf("decode(tid, vin, ctx"), index.indexOf("epa: ({ ymm"));
    expect(decode).toMatch(/return liveDecode\(\{/);
    expect(decode).toMatch(/fixtures: FIXTURES_ON/);
    expect(decode).toMatch(/claim: async \(args\) => await admin\.rpc\("instant_vin_claim_decode", args\)/);
    expect(decode).toMatch(/pull: async \(args\) => await admin\.rpc\("instant_vin_authorize_pull", args\)/);
    expect(decode).toMatch(/settle: async \(args\) => await admin\.rpc\("instant_vin_settle_claim", args\)/);
    expect(decode).toMatch(/admit: \(o\) => admitProviderCall\(admin, \{ url, caller: "instant-vin", [^}]*repeatConfirmed: o\?\.repeatConfirmed === true \}\)/);
    expect(decode).toMatch(/request: \(signal\) => fetch\(`\$\{url\}\?api_key=\$\{encodeURIComponent\(MC_KEY\)\}`, \{ signal \}\)/);
    // An admission whose request is never sent is closed as no call and its account reservation given back.
    expect(decode).toMatch(/release: \(eventId\) => Promise\.all\(eventId === null \? \[\] : \[/);
    expect(decode).toMatch(/admin\.rpc\("provider_call_record", \{ p_event_id: eventId, p_http_status: null, p_outcome: "budget_denied", p_note: "instant-vin: deadline, not sent" \}\)/);
    expect(decode).toMatch(/admin\.rpc\("provider_settle_event", \{ p_event_id: eventId, p_outcome: "released" \}\)/);
    // The order itself (fixtures, key, claim or live gate, provider gate, request) is executed in instantVinHardening.test.ts.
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

// Phase 2: one paid decode per (tenant, VIN), whatever the employee asks for next.
describe("decode sessions: preview, enrichment, PDF, print and share share one decode", () => {
  it("the preview carries a session; the PDF from it never decodes again", async () => {
    const { d, calls } = deps();
    const first = await runInstantVin({ vin: QX60 }, d);
    expect(first.body.session_reuse).toBe("issued");
    expect(first.body.session).toMatch(/^ivs1\./);
    expect(first.body.sticker?.pdf_base64).toBeUndefined();
    const pdf = await runInstantVin({ vin: QX60, want: "pdf", session: first.body.session }, d);
    expect(atob(pdf.body.sticker!.pdf_base64!).slice(0, 5)).toBe("%PDF-");
    expect(pdf.body.session_reuse).toBe("reused");
    // print and share are the same PDF again
    await runInstantVin({ vin: QX60, want: "pdf", session: first.body.session }, d);
    await runInstantVin({ vin: QX60, want: "pdf", session: first.body.session }, d);
    expect(calls).toMatchObject({ decode: 1, inventory: 1, render: 3 });
  });

  it("concurrent preview and PDF for one VIN share one decode", async () => {
    const { d, calls } = deps();
    const [a, b] = await Promise.all([runInstantVin({ vin: QX60 }, d), runInstantVin({ vin: QX60, want: "pdf" }, d)]);
    expect(calls.decode).toBe(1);
    expect(a.body.sticker?.pdf_base64).toBeUndefined();
    expect(b.body.sticker?.pdf_base64).toBeTruthy();
    expect(d.inflight.size).toBe(0);
  });

  it("slow enrichment never holds the preview past its budget, and enrich fills it from the same session", async () => {
    let releaseEpa: (v: unknown) => void = () => {};
    const slowEpa = new Promise((r) => { releaseEpa = r; });
    const { d, calls } = deps({
      enrichBudgetMs: 50,
      epa: async () => { calls.epa++; return slowEpa as never; },
    });
    const t = Date.now();
    const first = await runInstantVin({ vin: QX60 }, d);
    expect(Date.now() - t).toBeLessThan(1000);
    expect(first.body.enrichment).toEqual({ epa: "deferred", nhtsa: "complete" });
    expect(first.body.sticker?.preview_svg).toContain(QX60);
    releaseEpa({ error: "no_option_match" });
    const later = await runInstantVin({ vin: QX60, want: "enrich", session: first.body.session }, d);
    expect(later.body.enrichment).toEqual({ epa: "complete", nhtsa: "complete" });
    expect(later.body.session).not.toBe(first.body.session);
    expect(later.body.session_expires_at).toBe(first.body.session_expires_at);
    // NHTSA was final the first time and is not asked again.
    expect(calls).toMatchObject({ decode: 1, nhtsa: 1, epa: 2 });
  });

  it("an EPA outage is reported unavailable, not guessed, and the preview still renders", async () => {
    const { d } = deps({ epa: async () => ({ error: "timeout_or_network" }) });
    const out = await runInstantVin({ vin: QX60 }, d);
    expect(out.body.enrichment?.epa).toBe("unavailable");
    expect(out.body.result?.epa.status).toBe("source_unavailable");
    expect(out.body.sticker?.preview_svg).toBeTruthy();
  });

  const bad: Array<[string, (tok: string) => Promise<{ tok: string; over?: Partial<InstantVinDeps>; vin?: string }>, string]> = [
    ["a tampered session", async (tok) => ({ tok: tok.slice(0, -4) + (tok.endsWith("AAAA") ? "BBBB" : "AAAA") }), "session_invalid"],
    ["another tenant's session", async (tok) => ({ tok, over: { authorize: async () => ({ tenantId: "t2", via: "member" }) } }), "session_invalid"],
    ["a session for another VIN", async (tok) => ({ tok, vin: "1HGCM82633A004352" }), "session_wrong_vin"],
    ["an expired session", async (tok) => ({ tok, over: { now: () => "2026-12-22T01:00:00.000Z" } }), "session_expired"],
    ["a session under a different key", async (tok) => ({ tok, over: { sessionKey: await sessionKey("another-key-0123456789abcdef0123456789") } }), "session_invalid"],
    ["garbage", async () => ({ tok: "not-a-session" }), "session_malformed"],
  ];
  for (const [name, mutate, reason] of bad) {
    it(`${name} is refused and never buys a decode`, async () => {
      const { d } = deps();
      const first = await runInstantVin({ vin: QX60 }, d);
      const m = await mutate(first.body.session!);
      const second = deps(m.over ?? {});
      const out = await runInstantVin({ vin: m.vin ?? QX60, want: "pdf", session: m.tok }, second.d);
      expect(out.body).toMatchObject({ state: "unavailable", reason });
      expect(second.calls).toMatchObject({ decode: 0, inventory: 0, render: 0 });
    });
  }

  it("enrich without a session is refused without a decode", async () => {
    const { d, calls } = deps();
    const out = await runInstantVin({ vin: QX60, want: "enrich" }, d);
    expect(out.body.reason).toBe("session_missing");
    expect(calls.decode + calls.inventory).toBe(0);
  });

  it("the emergency stop also stops session reuse", async () => {
    const { d } = deps();
    const first = await runInstantVin({ vin: QX60 }, d);
    const off = deps({ switches: async () => ({ master: false, rooftop: true, automaticMiss: true }) });
    const out = await runInstantVin({ vin: QX60, want: "pdf", session: first.body.session }, off.d);
    expect(out.body.state).toBe("disabled");
    expect(off.calls.render).toBe(0);
  });

  it("without a configured key no session is issued and none opens", async () => {
    const { d } = deps({ sessionKey: null });
    const out = await runInstantVin({ vin: QX60 }, d);
    expect(out.body).toMatchObject({ session: null, session_reuse: "unconfigured" });
  });

  it("the provider answer for a different VIN is a fixed code, not an exception message", async () => {
    const { d } = deps({ decode: async () => ({ ok: true, payload: { ...(INSTANT_VIN_FIXTURES[QX60] as object), vin: "1HGCM82633A004352" }, fixture: true }) });
    const out = await runInstantVin({ vin: QX60 }, d);
    expect(out.body).toMatchObject({ state: "unavailable", reason: "decoded_vin_mismatch" });
  });

  it("passes the employee, rooftop, request id and repurchase confirmation to the decode gate", async () => {
    let seen: unknown = null;
    const { d } = deps({ decode: async (_t, vin, ctx) => { seen = ctx; return { ok: true, payload: INSTANT_VIN_FIXTURES[vin], fixture: true }; } });
    const rep = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", roof = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", rid = "cccccccc-cccc-cccc-cccc-cccccccccccc";
    const plain = () => { const { remainingMs, ...rest } = seen as Record<string, unknown>; expect(typeof remainingMs).toBe("function"); return rest; };
    await runInstantVin({ vin: QX60, actor: { rep_id: rep, rooftop_id: roof }, requestId: rid, confirmRepurchase: true }, d);
    expect(plain()).toEqual({ via: "member", confirmRepurchase: true, requestId: rid, actor: { repId: rep, rooftopId: roof }, storeId: null });
    await runInstantVin({ vin: QX60, actor: { rep_id: "x' or 1=1" }, requestId: "nope", confirmRepurchase: "true" }, d);
    expect(plain()).toEqual({ via: "member", confirmRepurchase: false, requestId: null, actor: { repId: null, rooftopId: null }, storeId: null });
  });

  const gate: Array<[DecodeOutcome & { ok: false }, Record<string, unknown>]> = [
    [{ ok: false, reason: "decode_in_flight", retryAfterMs: 1500 }, { state: "provider_pending", retry_after_ms: 1500 }],
    [{ ok: false, reason: "recently_decoded" }, { state: "unavailable", repurchase_requires_confirmation: true }],
    [{ ok: false, reason: "charge_uncertain" }, { state: "unavailable", repurchase_requires_confirmation: true }],
  ];
  for (const [outcome, expected] of gate) {
    it(`a cross-isolate ${outcome.reason} answer buys nothing and says what to do`, async () => {
      const { d, calls } = deps({ decode: async () => outcome });
      const out = await runInstantVin({ vin: QX60 }, d);
      expect(out.body).toMatchObject({ reason: outcome.reason, ...expected });
      expect(calls.render + calls.preview).toBe(0);
    });
  }

  it("an in-flight claim says when to ask again, in milliseconds and in seconds, and names the decision", async () => {
    const { d } = deps({ decode: async () => ({ ok: false, reason: "decode_in_flight", detail: "claim_in_flight", retryAfterMs: 1500 }) });
    const out = await runInstantVin({ vin: QX60 }, d);
    expect(out).toEqual({ status: 200, body: { contract: "instant-vin/1", state: "provider_pending", reason: "decode_in_flight", detail: "claim_in_flight", retry_after_ms: 1500, retry_after_seconds: 2 } });
  });

  it("refuses an unknown mode, and render mode without a session, before anything is read", async () => {
    const { d, calls } = deps();
    for (const mode of ["preview", "data", 1]) {
      const out = await runInstantVin({ vin: QX60, mode, want: "pdf" }, d);
      expect(out).toEqual({ status: 400, body: { contract: "instant-vin/1", state: "unavailable", reason: "invalid_mode", want: "pdf" } });
    }
    for (const session of [undefined, null, ""]) {
      const out = await runInstantVin({ vin: QX60, mode: "render", want: "pdf", session }, d);
      expect(out).toEqual({ status: 400, body: { contract: "instant-vin/1", state: "unavailable", reason: "session_missing", want: "pdf" } });
    }
    expect(calls).toMatchObject({ inventory: 0, decode: 0, render: 0, preview: 0 });
    const first = await runInstantVin({ vin: QX60, mode: "lookup" }, d);
    expect(first.body.state).toBe("partial");
    const pdf = await runInstantVin({ vin: QX60, mode: "render", want: "pdf", session: first.body.session }, d);
    expect(pdf.body).toMatchObject({ session_reuse: "reused", want: "pdf" });
    expect(calls).toMatchObject({ decode: 1, inventory: 1, render: 1 });
  });

  it("reports one latency metric per request", async () => {
    const seen: unknown[] = [];
    const { d } = deps({ metric: (m) => { seen.push(m); } });
    const first = await runInstantVin({ vin: QX60 }, d);
    await runInstantVin({ vin: QX60, want: "pdf", session: first.body.session }, d);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toMatchObject({ want: "preview", decoded: true, reused_session: false });
    expect(seen[1]).toMatchObject({ want: "pdf", decoded: false, reused_session: true });
  });
});

describe("the claim ledger's answer", () => {
  it("only a positive integer claim id authorizes", () => {
    expect(claimDecision({ data: [{ decision: "authorized", claim_id: 7 }], error: null })).toEqual({ kind: "authorized", claimId: 7 });
    expect(claimDecision({ data: [{ decision: "authorized", claim_id: null }], error: null }).kind).toBe("refused");
    expect(claimDecision({ data: [{ decision: "authorized", claim_id: "7" }], error: null }).kind).toBe("refused");
  });
  it("a missing function falls back to the live gate; any other error refuses", () => {
    expect(claimDecision({ data: null, error: { code: "PGRST202" } })).toEqual({ kind: "missing" });
    expect(claimDecision({ data: null, error: { code: "57014" } }).kind).toBe("refused");
    for (const data of [null, [], "x"]) expect(claimDecision({ data, error: null }).kind).toBe("refused");
  });
  it("maps each refusal", () => {
    const r = (decision: string) => { const a = claimDecision({ data: [{ decision, claim_id: null, reason: decision }], error: null }); return a.kind === "refused" ? a.outcome : null; };
    expect(r("in_flight")).toMatchObject({ reason: "decode_in_flight" });
    expect(r("recently_decoded")).toMatchObject({ reason: "recently_decoded" });
    expect(r("charge_uncertain")).toMatchObject({ reason: "charge_uncertain" });
    expect(r("monthly_cap")).toMatchObject({ reason: "budget_refused", detail: "claim_monthly_cap" });
    expect(r("rooftop_mismatch")).toMatchObject({ reason: "budget_refused", detail: "claim_rooftop_mismatch" });
  });
  it("names the ledger's decision, not a duplicate request's reason, and reads 42883 as missing", () => {
    expect(claimDecision({ data: [{ decision: "monthly_cap", claim_id: null, reason: "duplicate_request", retry_after_ms: null }], error: null }))
      .toEqual({ kind: "refused", outcome: { ok: false, reason: "budget_refused", detail: "claim_monthly_cap" } });
    expect(claimDecision({ data: [{ decision: "in_flight", claim_id: null, reason: "in_flight", retry_after_ms: 1500 }], error: null }))
      .toEqual({ kind: "refused", outcome: { ok: false, reason: "decode_in_flight", detail: "claim_in_flight", retryAfterMs: 1500 } });
    expect(claimDecision({ data: [{ decision: "recently_decoded", claim_id: null, reason: "recently_decoded", retry_after_ms: null }], error: null }))
      .toEqual({ kind: "refused", outcome: { ok: false, reason: "recently_decoded", detail: "claim_recently_decoded" } });
    expect(claimDecision({ data: null, error: { code: "42883" } })).toEqual({ kind: "missing" });
  });
});

describe("the edge function's wiring", () => {
  const index = readFileSync(resolve("supabase/functions/instant-vin/index.ts"), "utf8");
  const claims = readFileSync(resolve("supabase/proposed/instant_vin_decode_claims.sql"), "utf8");
  it("keeps the sister secret out of the browser CORS allow-list", () => {
    expect(index).not.toMatch(/Allow-Headers[^\n]*x-lookup-secret/);
  });
  it("authorizes through authorizeCaller, which checks the AutoLabels entitlement on the sister path too", () => {
    expect(index).toMatch(/authorize: \(\) => authorizeCaller\(\{/);
    expect(index).toMatch(/entitled,\n/);
    expect(index).toMatch(/select\("tenant_id, role"\)/);
  });
  it("never logs or returns a provider exception", () => {
    expect(index).not.toMatch(/catch \((e|err)\)[^}]*console/);
    expect(index).not.toMatch(/\.message/);
  });
  it("the preview path never realizes a PDF", () => {
    const preview = index.slice(index.indexOf("renderPreview:"), index.indexOf("render: (data"));
    expect(preview).not.toMatch(/renderFactorySticker|realizePdf|toPdf/);
  });
  it("the claims proposal adds and never alters the live gate or provider ledgers", () => {
    const code = claims.replace(/^--.*$/gm, "");
    expect(code).not.toMatch(/provider_call_|marketcheck_|DROP TABLE|DELETE FROM|UPDATE public\.(?!instant_vin_claims\b|instant_vin_pull_approvals\b)/);
    expect(code).not.toMatch(/FUNCTION public\.instant_vin_authorize_pull/);
    expect(code).toMatch(/ON DELETE RESTRICT/);
    expect(code).not.toMatch(/ON DELETE CASCADE/);
    expect(code).toMatch(/date_trunc\('month', now\(\) AT TIME ZONE 'UTC'\) AT TIME ZONE 'UTC'/);
    // One lock shared with the live v1 gate, so v1 and claim callers stay atomic together during rollout.
    expect(code).toMatch(/pg_advisory_xact_lock\(hashtext\('instant_vin_authorize_pull'\)\)/);
    expect(code).not.toMatch(/hashtext\('claim_decode'\)/);
    expect(code).toMatch(/p_via IS NULL OR p_via NOT IN/);
  });
});

describe("the read-only System Controls summary", async () => {
  const { adminSummary, ADMIN_CONTRACT } = await import("../../functions/instant-vin/admin.ts");
  const tpl = { renderer_version: "1.7.1", registry_makes: 2, makes: ["INFINITI", "NISSAN"] };
  const base = {
    now: () => "2026-12-23T05:00:00.000Z",
    summary: async () => ({ data: { duplicates_prevented: 4 }, error: null }),
    legacyAuthorization: async () => ({ data: { enabled: true, monthly_pull_cap: 100, per_tenant_monthly_cap: 100 }, error: null }),
    legacyPullsSince: async () => ({ count: 0, error: null }),
    templates: () => tpl,
  };
  it("returns the ledger summary when the function exists", async () => {
    const out = await adminSummary(7, base);
    expect(out).toMatchObject({ contract: ADMIN_CONTRACT, available: true, window_days: 7, summary: { duplicates_prevented: 4 }, templates: tpl });
  });
  it("without the proposed SQL it says so and reports the live gate, never an empty summary", async () => {
    let since = "";
    const out = await adminSummary(undefined, { ...base, summary: async () => ({ data: null, error: { code: "PGRST202" } }), legacyPullsSince: async (iso: string) => { since = iso; return { count: 0, error: null }; } });
    expect(out).toMatchObject({ available: false, reason: "summary_function_missing", window_days: 30, legacy: { authorization: { enabled: true, monthly_pull_cap: 100 }, pulls_this_month: 0 } });
    expect(out).not.toHaveProperty("summary");
    expect(since).toBe("2026-12-01T00:00:00.000Z");
  });
  it("a failed legacy read is null, not zero", async () => {
    const out = await adminSummary(30, { ...base, summary: async () => ({ data: null, error: { code: "PGRST202" } }), legacyPullsSince: async () => ({ count: null, error: { code: "x" } }), legacyAuthorization: async () => ({ data: null, error: { code: "x" } }) });
    expect(out).toMatchObject({ legacy: { authorization: null, pulls_this_month: null } });
  });
  it("any other failure is unavailable with nothing else", async () => {
    for (const r of [{ data: null, error: { code: "57014" } }, { data: null, error: null }, { data: [], error: null }]) {
      expect(await adminSummary(30, { ...base, summary: async () => r })).toEqual({ contract: ADMIN_CONTRACT, available: false, reason: "unavailable" });
    }
  });
  it("clamps the window", async () => {
    for (const d of [0, 367, 1.5, "30", -1]) expect((await adminSummary(d, base)).window_days).toBe(30);
  });
  it("the function answers the summary only to the sister secret, before any tenant work, and writes nothing", () => {
    const index = readFileSync(resolve("supabase/functions/instant-vin/index.ts"), "utf8");
    const block = index.slice(index.indexOf('body.admin === "summary"'), index.indexOf("const deps: InstantVinDeps"));
    expect(block).toMatch(/constantTimeEquals\(presented, SISTER_SECRET\)/);
    expect(block).toMatch(/return reply\(401/);
    expect(block).not.toMatch(/\.(insert|update|upsert|delete)\(/);
    expect(index.indexOf('body.admin === "summary"')).toBeLessThan(index.indexOf("const deps: InstantVinDeps"));
  });
});
