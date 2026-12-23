// @vitest-environment node
// Phase 2b server hardening of instant-vin, executed: the employee capability
// (SEC-02), the sister-app entitlement (SEC-04), one tenant spelling (SEC-05),
// CORS (SEC-07), the body and session caps (SEC-08), constant-time secrets
// (SEC-09), fixed error codes (SEC-13), gate outages answered unavailable
// (COR-07), network errors apart from timeouts (COR-10/SEC-14), provider
// bodies released (COR-12), the missing claims function remembered (PERF-7),
// one request deadline (PERF-1/AF-2), the PDF in the one paid answer when
// sessions are off, settled duplicate request ids, the renderer's own templates
// revision (AF-6) and the reference health in System Controls. Real compose,
// real renderer, real liveDecode; fakes only for the database and the network.
import { INSTANT_VIN_TEMPLATES_REVISION } from "../../functions/instant-vin/contract.ts";
import { describe, expect, it, vi } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { resolve } from "node:path";
import * as pdfLib from "pdf-lib";
import {
  authorizeCaller, canonicalUuid, claimDecision, claimsProbe, duplicateOutcome, gateDown, liveDecode, readJsonObject, roleMayDecode,
  roleMayRepurchase, runInstantVin, INSTANT_VIN_DECODE_ROLES, INSTANT_VIN_REPURCHASE_ROLES, MIN_DECODE_WINDOW_MS,
  RENDER_RESERVE_MS, REQUEST_BODY_MAX_BYTES, REQUEST_DEADLINE_MS, TEMPLATES_REVISION,
  type AuthorizeDb, type DecodeContext, type DecodeOutcome, type InstantVinDeps, type LiveDecodeDeps, type ProviderAnswer,
} from "../../functions/instant-vin/service.ts";
import { openSession, sealSession, sessionKey, SESSION_MAX_CHARS } from "../../functions/instant-vin/session.ts";
import { templatesRevisionFrom } from "../../functions/instant-vin/revision.ts";
import { adminSummary, referenceReport } from "../../functions/instant-vin/admin.ts";
import { INSTANT_VIN_FIXTURES } from "../../functions/instant-vin/fixtures.ts";
import type { EpaInput, NhtsaInput } from "../../functions/instant-vin/contract.ts";
import { cors } from "../../functions/_shared/http.ts";
import { buildRenderLayout, runRenderPipeline } from "../../functions/_shared/factorySticker/lib/render/contract.ts";
import { layoutToSvg } from "../../functions/_shared/factorySticker/lib/render/previewSvg.ts";
import type { PdfLibModule } from "../../functions/_shared/factorySticker/lib/render/toPdf.ts";
import { NHTSA_SAFETY_VERSION, type NhtsaSafetyRecord } from "../../functions/_shared/nhtsaSafety.ts";
import type { EpaRecord } from "../../functions/_shared/epaLookup.ts";
import { dealerRoleCapabilityMap, hasDealerCapability } from "../../../src/lib/permissions/dealerRoleCapabilities";
import { RENDERER_VERSION } from "../../../src/lib/factorySticker/render/contract";
import { INFINITI_QX_REFERENCES } from "../../../src/lib/factorySticker/__acceptance__/infinitiQx/references";

const QX60 = "5N1DL1FS7TC000017";
const NOW = "2026-12-22T00:00:00.000Z";
const LIB = pdfLib as unknown as PdfLibModule;
const KEY = await sessionKey("hardening-session-key-0123456789abcdef0123");
const TENANT = "aaaaaaaa-0000-4000-8000-00000000000a";

const EPA: EpaRecord = {
  vehicleId: 49001, matchedOption: "2026 INFINITI QX60 AWD", city: 22, highway: 28, combined: 24, annualFuelCost: 2450,
  co2TailpipeGpm: 368, ghgScore: 5, rangeMiles: null, fuelType: "Premium Gasoline", atvType: null,
  matchBasis: { matcher_version: "epa-match-v8", powertrain: "gas", record_powertrain: "gas", drive: "4", liters: "2.0", candidates: 1 },
  matcherVersion: "epa-match-v8", source: "fueleconomy.gov", checkedAt: NOW,
};
const NHTSA: NhtsaSafetyRecord = {
  source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, checkedAt: NOW, status: "verified",
  ratings: { overall: 5, frontalDriver: 4, frontalPassenger: 5, sideFront: 5, sideRear: 5, rollover: 4 },
  safetyConcerns: [], vehicleIds: [20417], vehicleDescriptions: ["2026 INFINITI QX60 SUV AWD"], matchEvidence: "single_variant",
};

interface Calls { inventory: number; decode: number; epa: number; nhtsa: number; preview: number; pdf: number; open: number }
const fresh = (): Calls => ({ inventory: 0, decode: 0, epa: 0, nhtsa: 0, preview: 0, pdf: 0, open: 0 });
const deps = (over: Partial<InstantVinDeps> = {}, calls: Calls = fresh()): InstantVinDeps => ({
  now: () => NOW,
  authorize: async () => ({ tenantId: TENANT, via: "member", mayRepurchase: false }),
  switches: async () => ({ master: true, rooftop: true, automaticMiss: true }),
  inventory: async () => { calls.inventory++; return "confirmed_miss"; },
  decode: async (_t, vin): Promise<DecodeOutcome> => {
    calls.decode++;
    const payload = INSTANT_VIN_FIXTURES[vin];
    return payload ? { ok: true, payload, fixture: true } : { ok: false, reason: "provider_unsupported" };
  },
  epa: async () => { calls.epa++; return EPA; },
  nhtsa: async () => { calls.nhtsa++; return NHTSA; },
  renderPreview: async (data, theme) => {
    calls.preview++;
    const m = buildRenderLayout(data, theme);
    return { previewSvg: m.fit.ok ? layoutToSvg(m) : "", pages: m.pages.length, fitOk: m.fit.ok };
  },
  render: async (data, theme) => { calls.pdf++; return runRenderPipeline(data, theme, LIB); },
  sessionKey: KEY,
  sessionTtlMs: 30 * 60 * 1000,
  enrichBudgetMs: 1500,
  enrichFullBudgetMs: 8000,
  inflight: new Map<string, Promise<DecodeOutcome>>(),
  log: () => {},
  ...over,
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const never = <T,>() => new Promise<T>(() => {});

describe("SEC-02: only roles that may create documents buy a decode or present a session", () => {
  const roles = [...Object.keys(dealerRoleCapabilityMap), "staff", "sales", "viewer", "", "unknown_role", "OWNER", " Sales_Manager "];
  it("the server's list is the client's can_create_documents, legacy aliases included", () => {
    for (const r of roles) expect(roleMayDecode(r), r).toBe(hasDealerCapability(r, "can_create_documents"));
    for (const r of ["readonly", "third_party_vendor", "service_manager", "service_advisor", "detail", "biller", "viewer"]) expect(roleMayDecode(r), r).toBe(false);
    expect(roleMayDecode(null)).toBe(false);
    expect(roleMayDecode(undefined)).toBe(false);
  });
  it("only manager roles (the document creators who approve prints) may confirm buying a VIN again", () => {
    for (const r of roles) {
      expect(roleMayRepurchase(r), r).toBe(hasDealerCapability(r, "can_create_documents") && hasDealerCapability(r, "can_approve_print"));
    }
    for (const r of INSTANT_VIN_REPURCHASE_ROLES) expect(INSTANT_VIN_DECODE_ROLES).toContain(r);
    for (const r of ["salesperson", "staff", "sales", "office", "finance", "compliance"]) expect(roleMayRepurchase(r), r).toBe(false);
  });

  const db = (role: unknown, over: Partial<AuthorizeDb> = {}, seen: string[] = []): AuthorizeDb => ({
    sisterSecret: "sister-secret-0123456789",
    equals: async (a, b) => { seen.push("equals"); return a === b; },
    entitled: async (tid) => { seen.push(`entitled:${tid}`); return true; },
    userId: async (token) => { seen.push("userId"); return token === "jwt" ? "user-1" : null; },
    membership: async (_u, tid) => { seen.push(`membership:${tid}`); return role === undefined ? null : { role }; },
    ...over,
  });
  const member = { tenantId: TENANT, secret: "", bearer: "jwt" };
  it("readonly, third_party_vendor and the service roles are refused with a fixed reason; creators are callers", async () => {
    for (const r of ["readonly", "third_party_vendor", "service_advisor", "biller", "viewer", null]) {
      expect(await authorizeCaller(member, db(r))).toEqual({ refused: "role_not_permitted" });
    }
    expect(await authorizeCaller(member, db("salesperson"))).toEqual({ tenantId: TENANT, via: "member", mayRepurchase: false });
    expect(await authorizeCaller(member, db("sales_manager"))).toEqual({ tenantId: TENANT, via: "member", mayRepurchase: true });
    expect(await authorizeCaller(member, db("staff"))).toEqual({ tenantId: TENANT, via: "member", mayRepurchase: false });
  });
  it("no membership, no entitlement, a bad token or no token is unauthorized; no token is never sent to auth", async () => {
    expect(await authorizeCaller(member, db(undefined))).toBeNull();
    expect(await authorizeCaller(member, db("owner", { entitled: async () => false }))).toBeNull();
    expect(await authorizeCaller({ ...member, bearer: "forged" }, db("owner"))).toBeNull();
    const seen: string[] = [];
    expect(await authorizeCaller({ ...member, bearer: "" }, db("owner", {}, seen))).toBeNull();
    expect(seen).toEqual([]);
  });
  it("a refused role costs nothing: no switches read, no session opened, no inventory, no decode", async () => {
    const calls = fresh();
    const first = await runInstantVin({ vin: QX60 }, deps());
    let switched = 0;
    const d = deps({ authorize: async () => ({ refused: "role_not_permitted" }), switches: async () => { switched++; return { master: true, rooftop: true, automaticMiss: true }; } }, calls);
    for (const req of [{ vin: QX60 }, { vin: QX60, want: "pdf", session: first.body.session }]) {
      const out = await runInstantVin(req, d);
      expect(out).toEqual({ status: 403, body: { contract: "instant-vin/1", state: "unauthorized", reason: "role_not_permitted" } });
    }
    expect(switched).toBe(0);
    expect(calls).toMatchObject({ inventory: 0, decode: 0, preview: 0, pdf: 0 });
  });
  it("confirm_repurchase from a non-manager is refused before inventory; a manager's reaches the gate; a session ignores it", async () => {
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60, confirmRepurchase: true }, deps({}, calls));
    expect(out).toEqual({ status: 403, body: { contract: "instant-vin/1", state: "unauthorized", reason: "repurchase_not_permitted" } });
    expect(calls).toMatchObject({ inventory: 0, decode: 0 });
    let seen: DecodeContext | null = null;
    const manager = deps({ authorize: async () => ({ tenantId: TENANT, via: "member", mayRepurchase: true }), decode: async (_t, vin, ctx) => { seen = ctx; return { ok: true, payload: INSTANT_VIN_FIXTURES[vin], fixture: true }; } });
    const bought = await runInstantVin({ vin: QX60, confirmRepurchase: true }, manager);
    expect(bought.body.state).toBe("complete");
    expect(seen!.confirmRepurchase).toBe(true);
    const viaSession = await runInstantVin({ vin: QX60, want: "pdf", session: bought.body.session, confirmRepurchase: true }, deps());
    expect(viaSession.body.session_reuse).toBe("reused");
  });
});

describe("SEC-04 / SEC-09: the sister path needs the sister secret, compared in constant time, and an AutoLabels entitlement", () => {
  const db = (entitled: boolean, seen: string[] = []): AuthorizeDb => ({
    sisterSecret: "sister-secret-0123456789",
    equals: async (a, b) => { seen.push("equals"); return a === b; },
    entitled: async () => { seen.push("entitled"); return entitled; },
    userId: async () => { seen.push("userId"); return "u"; },
    membership: async () => ({ role: "owner" }),
  });
  it("a bound rooftop with no active or trial AutoLabels plan is refused", async () => {
    expect(await authorizeCaller({ tenantId: TENANT, secret: "sister-secret-0123456789", bearer: "" }, db(false))).toBeNull();
    expect(await authorizeCaller({ tenantId: TENANT, secret: "sister-secret-0123456789", bearer: "" }, db(true))).toEqual({ tenantId: TENANT, via: "sister_app", mayRepurchase: true });
  });
  it("a wrong secret is refused before the entitlement is read, and an unset secret refuses everyone", async () => {
    const seen: string[] = [];
    expect(await authorizeCaller({ tenantId: TENANT, secret: "guess", bearer: "jwt" }, db(true, seen))).toBeNull();
    expect(seen).toEqual(["equals"]);
    expect(await authorizeCaller({ tenantId: TENANT, secret: "x", bearer: "" }, { ...db(true), sisterSecret: "" })).toBeNull();
  });
  it("instant-vin prefers its dedicated secret; vehicle-lookup compares in constant time", () => {
    const index = readFileSync(resolve("supabase/functions/instant-vin/index.ts"), "utf8");
    expect(index).toMatch(/const SISTER_SECRET = Deno\.env\.get\("INSTANT_VIN_SISTER_SECRET"\) \|\| Deno\.env\.get\("AUTOLABELS_LOOKUP_SECRET"\) \|\| ""/);
    expect(index).toMatch(/equals: constantTimeEquals/);
    const lookup = readFileSync(resolve("supabase/functions/vehicle-lookup/index.ts"), "utf8");
    expect(lookup).toMatch(/import \{ constantTimeEquals \} from "\.\.\/_shared\/functionAuth\.ts"/);
    expect(lookup).toMatch(/!\(await constantTimeEquals\(provided, secret\)\)/);
    expect(lookup).not.toMatch(/provided !== secret|secret !== provided|provided === secret/);
  });
});

describe("SEC-05: one spelling of the tenant", () => {
  it("only a well-formed uuid is a tenant, in lower case", () => {
    expect(canonicalUuid(" AAAAAAAA-0000-4000-8000-00000000000A ")).toBe(TENANT);
    for (const v of ["aaaa-aaaa0000-40008000-0000-0000000a", "aaaaaaaa00004000800000000000000a", "{aaaaaaaa-0000-4000-8000-00000000000a}", "", 7, null]) expect(canonicalUuid(v)).toBeNull();
  });
  it("authorizeCaller reads the database with the canonical id", async () => {
    const seen: string[] = [];
    const out = await authorizeCaller({ tenantId: TENANT.toUpperCase(), secret: "", bearer: "jwt" }, {
      sisterSecret: "", equals: async () => false,
      entitled: async (t) => { seen.push(t); return true; }, userId: async () => "u",
      membership: async (_u, t) => { seen.push(t); return { role: "owner" }; },
    });
    expect(out).toMatchObject({ tenantId: TENANT });
    expect(seen).toEqual([TENANT, TENANT]);
  });
  it("case variants share one in-isolate decode and open each other's sessions", async () => {
    const calls = fresh();
    const inflight = new Map<string, Promise<DecodeOutcome>>();
    const slow = async (_t: string, vin: string): Promise<DecodeOutcome> => { calls.decode++; await sleep(20); return { ok: true, payload: INSTANT_VIN_FIXTURES[vin], fixture: true }; };
    const upper = deps({ inflight, decode: slow, authorize: async () => ({ tenantId: TENANT.toUpperCase(), via: "member" }) }, calls);
    const lower = deps({ inflight, decode: slow }, calls);
    const [a, b] = await Promise.all([runInstantVin({ vin: QX60 }, upper), runInstantVin({ vin: QX60 }, lower)]);
    expect(calls.decode).toBe(1);
    expect(inflight.size).toBe(0);
    const reopened = await runInstantVin({ vin: QX60, want: "pdf", session: a.body.session }, lower);
    expect(reopened.body.session_reuse).toBe("reused");
    const opened = await openSession(KEY, b.body.session, { tenantId: TENANT, vin: QX60, now: NOW });
    expect(opened.ok && opened.session.tenant_id).toBe(TENANT);
  });
});

describe("SEC-07: the sister secret is not offered to browsers", () => {
  it("neither the shared CORS headers nor instant-vin's add x-lookup-secret", () => {
    expect(cors["Access-Control-Allow-Headers"]).not.toMatch(/x-lookup-secret/i);
    const index = readFileSync(resolve("supabase/functions/instant-vin/index.ts"), "utf8");
    expect(index).toMatch(/const headers = \{ \.\.\.cors \};/);
    expect(index).not.toMatch(/Allow-Headers/);
  });
});

describe("SEC-08: request body and session caps", () => {
  const streamed = (chunks: number, size: number, pulled: { n: number }) => new Request("http://x/", {
    method: "POST",
    body: new ReadableStream<Uint8Array>({
      pull(c) { if (pulled.n >= chunks) { c.close(); return; } pulled.n++; c.enqueue(new Uint8Array(size).fill(0x20)); },
    }),
    duplex: "half",
  } as RequestInit);
  it("refuses a declared length over the cap without reading", async () => {
    const req = new Request("http://x/", { method: "POST", body: "{}", headers: { "content-length": String(REQUEST_BODY_MAX_BYTES + 1) } });
    expect(await readJsonObject(req)).toEqual({ ok: false });
  });
  it("stops reading a chunked body at the cap", async () => {
    const pulled = { n: 0 };
    expect(await readJsonObject(streamed(1000, 64 * 1024, pulled))).toEqual({ ok: false });
    expect(pulled.n).toBeLessThanOrEqual(6);
  });
  it("reads an object body under the cap; anything else is {}", async () => {
    const big = JSON.stringify({ vin: QX60, session: "x".repeat(SESSION_MAX_CHARS) });
    expect(big.length).toBeLessThan(REQUEST_BODY_MAX_BYTES);
    expect(await readJsonObject(new Request("http://x/", { method: "POST", body: big }))).toMatchObject({ ok: true, body: { vin: QX60 } });
    for (const body of ["[1,2]", "\"s\"", "nope", "null", ""]) expect(await readJsonObject(new Request("http://x/", { method: "POST", body }))).toEqual({ ok: true, body: {} });
  });
  it("the session cap is about nine times the largest real session and refuses longer tokens unread", async () => {
    const payloads = JSON.parse(gunzipSync(readFileSync(resolve("src/lib/factorySticker/__acceptance__/infinitiQx/neovin.json.gz"))).toString("utf8")) as Record<string, Record<string, unknown>>;
    let largest = 0;
    for (const ref of INFINITI_QX_REFERENCES) {
      const out = await runInstantVin({ vin: ref.vin }, deps({ decode: async () => ({ ok: true, payload: payloads[ref.vin], fixture: true }) }));
      largest = Math.max(largest, out.body.session?.length ?? 0);
    }
    expect(largest).toBeGreaterThan(15_000);
    expect(SESSION_MAX_CHARS / largest).toBeGreaterThan(8);
    expect(await openSession(KEY, `ivs1.${"A".repeat(16)}.${"A".repeat(SESSION_MAX_CHARS)}`, { tenantId: TENANT, vin: QX60, now: NOW })).toEqual({ ok: false, reason: "session_malformed" });
  }, 60_000);
  it("a session that would exceed the cap is not issued; that answer carries the PDF instead", async () => {
    const noise = Array.from({ length: 160_000 }, (_, i) => ((i * 2654435761) >>> 0).toString(36)).join("");
    const payload = { ...INSTANT_VIN_FIXTURES[QX60], provider_trace: noise };
    const sealed = await sealSession(KEY!, { v: 1, tenant_id: TENANT, vin: QX60, claim_id: null, decoded_at: NOW, expires_at: NOW, fixture: true, payload, epa: null, nhtsa: null, enrichment: { epa: "complete", nhtsa: "complete" } });
    expect(sealed.length).toBeGreaterThan(SESSION_MAX_CHARS);
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60 }, deps({ decode: async () => ({ ok: true, payload, fixture: true }) }, calls));
    expect(out.body).toMatchObject({ session: null, session_reuse: "unconfigured", want: "preview" });
    expect(Buffer.from(out.body.sticker!.pdf_base64!, "base64").subarray(0, 5).toString()).toBe("%PDF-");
  }, 30_000);
});

describe("SEC-13: no exception text in any answer", () => {
  const throwing = () => {
    const p = { ...INSTANT_VIN_FIXTURES[QX60] } as Record<string, unknown>;
    Object.defineProperty(p, "msrp", { enumerable: true, get() { throw new TypeError("Cannot read properties of undefined (reading 'secret_internal_path')"); } });
    return p;
  };
  it("a compose that throws answers compose_failed; a throw anywhere else answers internal_error (500)", async () => {
    const composed = await runInstantVin({ vin: QX60 }, deps({ sessionKey: null, decode: async () => ({ ok: true, payload: throwing(), fixture: true }) }));
    expect(composed).toEqual({ status: 200, body: { contract: "instant-vin/1", state: "unavailable", reason: "compose_failed", want: "preview" } });
    const sealing = await runInstantVin({ vin: QX60 }, deps({ decode: async () => ({ ok: true, payload: throwing(), fixture: true }) }));
    expect(sealing).toEqual({ status: 500, body: { contract: "instant-vin/1", state: "unavailable", reason: "internal_error" } });
    const switches = await runInstantVin({ vin: QX60 }, deps({ switches: async () => { throw new Error("relation dealer_profiles secret detail"); } }));
    expect(switches.status).toBe(500);
    expect(JSON.stringify([composed, sealing, switches])).not.toMatch(/secret|Cannot read|relation/);
  });
});

// A fake of the edge binding: the ledger, the gates and the provider, recording what was asked.
interface Live { asked: string[]; settled: string[]; recorded: Array<string | null>; cancelled: number }
const live = (over: Partial<LiveDecodeDeps> = {}, log: Live = { asked: [], settled: [], recorded: [], cancelled: 0 }): { d: LiveDecodeDeps; log: Live } => ({
  log,
  d: {
    fixtures: false, fixture: () => undefined, configured: true, timeoutMs: 4000,
    claims: claimsProbe(60_000),
    claim: async () => { log.asked.push("claim"); return { data: [{ decision: "authorized", claim_id: 9, reason: "authorized", retry_after_ms: null }], error: null }; },
    claimRow: async () => { log.asked.push("claimRow"); return { data: null, error: null }; },
    pull: async () => { log.asked.push("pull"); return { data: [{ authorized: true }], error: null }; },
    settle: async (a) => { log.asked.push("settle"); log.settled.push(a.p_outcome); return { data: true, error: null }; },
    admit: async () => { log.asked.push("admit"); return { admitted: true, eventId: 11 }; },
    record: async (_e, status, _b, note) => { log.asked.push("record"); log.recorded.push(note ?? String(status)); },
    request: async () => { log.asked.push("request"); return new Response(JSON.stringify(INSTANT_VIN_FIXTURES[QX60]), { status: 200 }) as unknown as ProviderAnswer; },
    ...over,
  },
});
const CTX: DecodeContext = { via: "member", confirmRepurchase: false, requestId: null, actor: { repId: null, rooftopId: null } };
const body = (status: number, log: Live) => new Response(new ReadableStream<Uint8Array>({
  pull(c) { c.enqueue(new TextEncoder().encode("{\"error\":\"x\"}")); },
  cancel() { log.cancelled++; },
}), { status }) as unknown as ProviderAnswer;

describe("liveDecode: one purchase, every outcome settled", () => {
  it("asks fixtures, key, claim, provider gate, then the provider once, and settles succeeded", async () => {
    const { d, log } = live();
    const out = await liveDecode(d, TENANT, QX60, CTX);
    expect(out).toMatchObject({ ok: true, fixture: false, claimId: 9 });
    expect(log.asked).toEqual(["claim", "admit", "request", "record", "settle"]);
    expect(log.settled).toEqual(["succeeded"]);
    const fx = live({ fixtures: true, fixture: (v) => INSTANT_VIN_FIXTURES[v] });
    expect(await liveDecode(fx.d, TENANT, QX60, CTX)).toMatchObject({ ok: true, fixture: true });
    expect(fx.log.asked).toEqual([]);
    const nokey = live({ configured: false });
    expect(await liveDecode(nokey.d, TENANT, QX60, CTX)).toEqual({ ok: false, reason: "not_configured" });
    expect(nokey.log.asked).toEqual([]);
  });

  it("with defer, the decode is returned before the ledger is written, and the ledger is still written in full", async () => {
    let releaseLedger: () => void = () => {};
    const ledgerOpen = new Promise<void>((r) => { releaseLedger = r; });
    const deferred: Promise<unknown>[] = [];
    let clock = 1000;
    let settledMs: number | null = null;
    const base = live();
    const { d, log } = live({
      nowMs: () => clock,
      request: async () => { clock += 120; return base.d.request(new AbortController().signal); },
      record: async (e, status, b, note, h) => { await ledgerOpen; await base.d.record(e, status, b, note, h); },
      settle: async (a) => { await ledgerOpen; settledMs = a.p_latency_ms; return base.d.settle(a); },
      defer: (work) => { deferred.push(work); },
    }, base.log);
    // Without defer this would hang on the gated ledger; with it the answer is already here.
    const out = await liveDecode(d, TENANT, QX60, CTX);
    expect(out).toMatchObject({ ok: true, claimId: 9 });
    expect(deferred).toHaveLength(1);
    expect(log.settled).toEqual([]);
    expect(log.recorded).toEqual([]);
    // The ledger runs afterwards and records the provider's time, not the time it waited.
    clock += 5000;
    releaseLedger();
    await deferred[0];
    expect(log.settled).toEqual(["succeeded"]);
    expect(log.recorded).toEqual(["200"]);
    expect(settledMs).toBe(120);
  });

  it("with defer, a failed or slow provider is still settled, and a ledger that throws never surfaces", async () => {
    const deferred: Promise<unknown>[] = [];
    const net = live({ defer: (w) => { deferred.push(w); }, request: async () => { throw new TypeError("network"); } });
    expect(await liveDecode(net.d, TENANT, QX60, CTX)).toEqual({ ok: false, reason: "provider_error", detail: "network" });
    await Promise.all(deferred);
    expect(net.log.settled).toEqual(["error"]);
    const broken = live({ defer: (w) => { deferred.push(w); }, settle: async () => { throw new Error("db down"); }, record: async () => { throw new Error("db down"); } });
    expect(await liveDecode(broken.d, TENANT, QX60, CTX)).toMatchObject({ ok: true });
    await expect(Promise.all(deferred)).resolves.toBeDefined();
  });

  it("a claim the provider gate refuses is settled not_sent before the refusal is returned, deferred or not", async () => {
    const deferred: Promise<unknown>[] = [];
    const { d, log } = live({ defer: (w) => { deferred.push(w); }, admit: async () => ({ admitted: false, eventId: null, reason: "budget" }) });
    const out = await liveDecode(d, TENANT, QX60, CTX);
    expect(out).toMatchObject({ ok: false, reason: "budget_refused" });
    expect(log.settled).toEqual(["not_sent"]);
    expect(deferred).toHaveLength(0);
  });

  it("COR-10 / SEC-14: a request that fails without an answer is provider_error, settled error; a timeout is provider_timeout, settled uncertain", async () => {
    const net = live({ request: async () => { throw new TypeError("error sending request for url (https://api.marketcheck.com/v2/x?api_key=SECRET): connection refused"); } });
    const n = await liveDecode(net.d, TENANT, QX60, CTX);
    expect(n).toEqual({ ok: false, reason: "provider_error", detail: "network" });
    expect(net.log.settled).toEqual(["error"]);
    expect(net.log.recorded).toEqual(["network_error"]);
    const slow = live({ timeoutMs: 40, request: (signal) => new Promise((_r, reject) => signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))) });
    const s = await liveDecode(slow.d, TENANT, QX60, CTX);
    expect(s).toEqual({ ok: false, reason: "provider_timeout" });
    expect(slow.log.settled).toEqual(["uncertain"]);
    expect(slow.log.recorded).toEqual(["timeout"]);
    const unreadable = live({ request: async () => new Response("<html>", { status: 200 }) as unknown as ProviderAnswer });
    expect(await liveDecode(unreadable.d, TENANT, QX60, CTX)).toEqual({ ok: false, reason: "provider_error", detail: "unreadable" });
    expect(unreadable.log.settled).toEqual(["uncertain"]);
    const out = await runInstantVin({ vin: QX60 }, deps({ decode: (t, v, c) => liveDecode(net.d, t, v, c) }));
    expect(out.body).toEqual({ contract: "instant-vin/1", state: "unavailable", reason: "provider_error" });
    expect(JSON.stringify(out)).not.toMatch(/SECRET|marketcheck/);
  });

  it("COR-12: every non-OK provider body is released unread", async () => {
    for (const [status, reason, settled] of [[404, "provider_unsupported", "rejected"], [422, "provider_unsupported", "rejected"], [429, "provider_rate_limited", "rate_limited"], [500, "provider_error", "error"], [401, "provider_error", "error"]] as const) {
      const log: Live = { asked: [], settled: [], recorded: [], cancelled: 0 };
      const { d } = live({ request: async () => body(status, log) }, log);
      expect(await liveDecode(d, TENANT, QX60, CTX)).toMatchObject({ ok: false, reason });
      expect(log.cancelled, String(status)).toBe(1);
      expect(log.settled).toEqual([settled]);
    }
  });

  it("COR-07: a ledger or provider gate that is down answers unavailable, never a budget", async () => {
    const cases: Array<[Partial<LiveDecodeDeps>, string]> = [
      [{ claim: async () => ({ data: null, error: { code: "57014" } }) }, "claim_gate_unavailable"],
      [{ claim: async () => { throw new Error("socket"); } }, "claim_gate_unavailable"],
      [{ claim: async () => ({ data: [], error: null }) }, "claim_gate_unavailable"],
      [{ claim: async () => ({ data: null, error: { code: "PGRST202" } }), pull: async () => ({ data: null, error: { code: "57014" } }) }, "pull_gate_unavailable"],
      [{ admit: async () => ({ admitted: false, eventId: null, reason: "gate_unavailable" }) }, "provider_gate_unavailable"],
      [{ admit: async () => { throw new Error("x"); } }, "provider_gate_unavailable"],
      [{ admit: async () => ({ admitted: false, eventId: null, reason: "call_policy", policyReason: "policy_unavailable" }) }, "provider_gate_unavailable"],
      [{ admit: async () => ({ admitted: false, eventId: null, reason: "store_policy", policyReason: "store_gate_not_installed" }) }, "provider_gate_unavailable"],
      [{ admit: async () => ({ admitted: false, eventId: null, reason: "account_quota", accountReason: "coordinator_unavailable" }) }, "provider_gate_unavailable"],
    ];
    for (const [over, detail] of cases) {
      const { d, log } = live(over);
      const out = await runInstantVin({ vin: QX60 }, deps({ decode: (t, v, c) => liveDecode(d, t, v, c) }));
      expect(out.body, detail).toEqual({ contract: "instant-vin/1", state: "unavailable", reason: "gate_unavailable", detail });
      expect(log.asked).not.toContain("request");
    }
    const settledNotSent = live({ admit: async () => ({ admitted: false, eventId: null, reason: "gate_unavailable" }) });
    await liveDecode(settledNotSent.d, TENANT, QX60, CTX);
    expect(settledNotSent.log.settled).toEqual(["not_sent"]);
  });

  it("a real budget answer is still budget_refused (disabled), with the ledger's detail and never the gate's", async () => {
    for (const g of [{ reason: "call_policy", policyReason: "monthly_limit" }, { reason: "budget_exhausted" }, { reason: "account_quota", accountReason: "reserve" }, { reason: "launch_gate" }]) {
      expect(gateDown({ admitted: false, eventId: null, ...g }), JSON.stringify(g)).toBe(false);
      const { d } = live({ admit: async () => ({ admitted: false, eventId: null, ...g }) });
      const out = await runInstantVin({ vin: QX60 }, deps({ decode: (t, v, c) => liveDecode(d, t, v, c) }));
      expect(out.body).toEqual({ contract: "instant-vin/1", state: "disabled", reason: "budget_refused" });
    }
    const { d } = live({ claim: async () => ({ data: [{ decision: "tenant_daily_cap", claim_id: null, reason: "tenant_daily_cap" }], error: null }) });
    expect((await runInstantVin({ vin: QX60 }, deps({ decode: (t, v, c) => liveDecode(d, t, v, c) }))).body).toMatchObject({ state: "disabled", reason: "budget_refused", detail: "claim_tenant_daily_cap" });
  });

  it("a VIN the provider policy will not sell again yet answers already_decoded (unavailable), never disabled, offers the confirmed repurchase and buys nothing", async () => {
    const told: unknown[] = [];
    const { d, log } = live({ admit: async (o) => { told.push(o); return { admitted: false, eventId: null, reason: "call_policy", policyReason: "vin_repeat_window" }; } });
    const out = await runInstantVin({ vin: QX60 }, deps({ decode: (t, v, c) => liveDecode(d, t, v, c) }));
    expect(out.body).toEqual({ contract: "instant-vin/1", state: "unavailable", reason: "already_decoded", repurchase_requires_confirmation: true });
    expect(told).toEqual([{ repeatConfirmed: false }]);
    expect(log.settled).toEqual(["not_sent"]);
    expect(log.asked).not.toContain("request");
  });

  it("a confirmed repurchase tells the provider gate so, and the VIN inside the repeat window is bought once", async () => {
    // The gate as the call policy decides it: the repeat window refuses unless a person confirmed the purchase.
    const told: unknown[] = [];
    const { d, log } = live({
      admit: async (o) => {
        told.push(o);
        return o?.repeatConfirmed ? { admitted: true, eventId: 11 } : { admitted: false, eventId: null, reason: "call_policy", policyReason: "vin_repeat_window" };
      },
    });
    const manager = () => deps({ authorize: async () => ({ tenantId: TENANT, via: "member", mayRepurchase: true }), decode: (t, v, c) => liveDecode(d, t, v, c) });
    const first = await runInstantVin({ vin: QX60 }, manager());
    expect(first.body).toMatchObject({ state: "unavailable", reason: "already_decoded", repurchase_requires_confirmation: true });
    expect(log.asked).not.toContain("request");
    const bought = await runInstantVin({ vin: QX60, confirmRepurchase: true }, manager());
    expect(bought.body.state).toBe("complete");
    expect(told).toEqual([{ repeatConfirmed: false }, { repeatConfirmed: true }]);
    expect(log.settled).toEqual(["not_sent", "succeeded"]);
    expect(log.asked.filter((a) => a === "request")).toHaveLength(1);
  });

  it("a confirmation lifts the repeat window only: a gate that still refuses is still budget_refused, and nothing is bought", async () => {
    const { d, log } = live({ admit: async () => ({ admitted: false, eventId: null, reason: "call_policy", policyReason: "monthly_limit" }) });
    const out = await runInstantVin({ vin: QX60, confirmRepurchase: true }, deps({ authorize: async () => ({ tenantId: TENANT, via: "member", mayRepurchase: true }), decode: (t, v, c) => liveDecode(d, t, v, c) }));
    expect(out.body).toEqual({ contract: "instant-vin/1", state: "disabled", reason: "budget_refused" });
    expect(log.asked).not.toContain("request");
  });

  it("PERF-7: a missing claims function is remembered per isolate and asked again after the re-check interval", async () => {
    let clock = 0;
    const probe = claimsProbe(60_000, () => clock);
    const log: Live = { asked: [], settled: [], recorded: [], cancelled: 0 };
    const { d } = live({ claims: probe, claim: async () => { log.asked.push("claim"); return { data: null, error: { code: "PGRST202" } }; } }, log);
    for (let i = 0; i < 3; i++) expect(await liveDecode(d, TENANT, QX60, CTX)).toMatchObject({ ok: true });
    expect(log.asked.filter((x) => x === "claim")).toHaveLength(1);
    expect(log.asked.filter((x) => x === "pull")).toHaveLength(3);
    clock = 60_001;
    await liveDecode(d, TENANT, QX60, CTX);
    expect(log.asked.filter((x) => x === "claim")).toHaveLength(2);
    // Once it answers, it is asked every time.
    const present = claimsProbe(60_000, () => clock);
    present.missing();
    present.present();
    expect(present.skip()).toBe(false);
  });

  it("COR-13 / SEC2-03: once the claims function has answered in this isolate, its absence is an outage and the live gate is never used", async () => {
    const authorized = { data: [{ decision: "authorized", claim_id: 9, reason: "authorized", retry_after_ms: null }], error: null };
    const refused = { data: [{ decision: "recently_decoded", claim_id: null, reason: "recently_decoded", retry_after_ms: null }], error: null };
    for (const first of [authorized, refused]) {
      for (const code of ["PGRST202", "42883"]) {
        let n = 0;
        const { d, log } = live({ claim: async () => { log.asked.push("claim"); return ++n === 1 ? first : { data: null, error: { code } }; } });
        await liveDecode(d, TENANT, QX60, CTX);
        log.asked.length = 0;
        for (let i = 0; i < 2; i++) {
          expect(await liveDecode(d, TENANT, QX60, CTX), code).toEqual({ ok: false, reason: "gate_unavailable", detail: "claim_gate_unavailable" });
        }
        // Asked again each time, so it recovers by itself; the v1 gate, the provider gate and the provider are never reached.
        expect(log.asked).toEqual(["claim", "claim"]);
        n = 0;
        expect(await liveDecode(d, TENANT, QX60, CTX)).toEqual(first === authorized ? expect.objectContaining({ ok: true, claimId: 9 }) : expect.objectContaining({ reason: "recently_decoded" }));
        const out = await runInstantVin({ vin: QX60 }, deps({ decode: (t, v, c) => liveDecode(d, t, v, c) }));
        expect(out.body).toEqual({ contract: "instant-vin/1", state: "unavailable", reason: "gate_unavailable", detail: "claim_gate_unavailable" });
      }
    }
  });

  it("an error or a thrown claim call is not an answer: a function never seen may still be missing", async () => {
    for (const failure of [async () => ({ data: null, error: { code: "57014" } }), async () => { throw new Error("socket"); }]) {
      let n = 0;
      const { d, log } = live({ claim: async () => { log.asked.push("claim"); return ++n === 1 ? failure() : { data: null, error: { code: "PGRST202" } }; } });
      expect(await liveDecode(d, TENANT, QX60, CTX)).toEqual({ ok: false, reason: "gate_unavailable", detail: "claim_gate_unavailable" });
      expect(d.claims.seen?.()).toBe(false);
      expect(await liveDecode(d, TENANT, QX60, CTX)).toMatchObject({ ok: true, claimId: null });
      expect(log.asked).toEqual(["claim", "claim", "pull", "admit", "request", "record"]);
    }
  });

  it("the in-flight entry is cleared after every outcome and a failure is never served to the next request", async () => {
    let n = 0;
    const d = deps({ decode: async (): Promise<DecodeOutcome> => (++n === 1 ? { ok: false, reason: "provider_timeout" } : { ok: true, payload: INSTANT_VIN_FIXTURES[QX60], fixture: true }) });
    expect((await runInstantVin({ vin: QX60 }, d)).body.reason).toBe("provider_timeout");
    expect(d.inflight.size).toBe(0);
    expect((await runInstantVin({ vin: QX60 }, d)).body.state).toBe("complete");
    expect(n).toBe(2);
    const thrown = deps({ decode: async () => { throw new Error("x"); } });
    await runInstantVin({ vin: QX60 }, thrown);
    expect(thrown.inflight.size).toBe(0);
  });
});

describe("a repeated request_id whose first claim was authorized never loops on in_flight", () => {
  const RID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const dup = { data: [{ decision: "in_flight", claim_id: null, reason: "duplicate_request", retry_after_ms: 1500 }], error: null };
  it("the ledger's duplicate answer is resolved from how that claim settled", () => {
    expect(claimDecision(dup)).toEqual({ kind: "duplicate" });
    const now = Date.parse(NOW);
    const ago = (ms: number) => new Date(now - ms).toISOString();
    const row = (status: string, at = ago(1000)) => ({ data: { status, at }, error: null });
    expect(duplicateOutcome(row("succeeded"), now)).toEqual({ ok: false, reason: "recently_decoded", detail: "claim_recently_decoded" });
    expect(duplicateOutcome(row("uncertain"), now)).toEqual({ ok: false, reason: "charge_uncertain", detail: "claim_charge_uncertain" });
    expect(duplicateOutcome(row("pending", ago(31_000)), now)).toEqual({ ok: false, reason: "charge_uncertain", detail: "claim_charge_uncertain" });
    expect(duplicateOutcome(row("pending", ago(2000)), now)).toEqual({ ok: false, reason: "decode_in_flight", detail: "claim_in_flight", retryAfterMs: 1500 });
    for (const s of ["rejected", "error", "rate_limited", "not_sent", "prevented"]) expect(duplicateOutcome(row(s), now)).toEqual({ ok: false, reason: "duplicate_request", detail: "claim_duplicate_request" });
    expect(duplicateOutcome({ data: null, error: { code: "x" } }, now)).toEqual({ ok: false, reason: "gate_unavailable", detail: "claim_gate_unavailable" });
    // The proposed SQL answers the settled state itself; the edge reads it the same way.
    expect(claimDecision({ data: [{ decision: "recently_decoded", claim_id: null, reason: "duplicate_request", retry_after_ms: null }], error: null }))
      .toEqual({ kind: "refused", outcome: { ok: false, reason: "recently_decoded", detail: "claim_recently_decoded" } });
    expect(claimDecision({ data: [{ decision: "duplicate_request", claim_id: null, reason: "duplicate_request", retry_after_ms: null }], error: null }))
      .toEqual({ kind: "refused", outcome: { ok: false, reason: "duplicate_request", detail: "claim_duplicate_request" } });
  });
  it("end to end: a retry after the first decode succeeded answers recently_decoded with no retry hint and nothing bought", async () => {
    const seen: string[] = [];
    const log: Live = { asked: [], settled: [], recorded: [], cancelled: 0 };
    const { d } = live({
      claim: async () => { log.asked.push("claim"); return dup; },
      claimRow: async (rid) => { log.asked.push("claimRow"); seen.push(rid); return { data: { status: "succeeded", at: new Date(Date.now() - 5000).toISOString() }, error: null }; },
    }, log);
    const out = await runInstantVin({ vin: QX60, requestId: RID.toUpperCase() }, deps({ decode: (t, v, c) => liveDecode(d, t, v, c) }));
    expect(out.body).toEqual({ contract: "instant-vin/1", state: "unavailable", reason: "recently_decoded", detail: "claim_recently_decoded", repurchase_requires_confirmation: true });
    expect(seen).toEqual([RID]);
    expect(log.asked).toEqual(["claim", "claimRow"]);
    const failed = live({ claim: async () => dup, claimRow: async () => ({ data: { status: "error", at: NOW }, error: null }) });
    expect((await runInstantVin({ vin: QX60, requestId: RID }, deps({ decode: (t, v, c) => liveDecode(failed.d, t, v, c) }))).body)
      .toEqual({ contract: "instant-vin/1", state: "unavailable", reason: "duplicate_request", detail: "claim_duplicate_request" });
  });
});

describe("PERF-1 / AF-2: one request deadline", () => {
  it(`NeoVIN taking its full 4 s and NHTSA hanging still answers under ${REQUEST_DEADLINE_MS} ms, with a session enrich can fill later`, async () => {
    let nhtsaAnswers = false;
    // Answers just inside its own 4 s timeout, as fetch would: aborted, it rejects.
    const provider = live({
      request: (signal) => new Promise<ProviderAnswer>((res, rej) => {
        const t = setTimeout(() => res(new Response(JSON.stringify(INSTANT_VIN_FIXTURES[QX60]), { status: 200 }) as unknown as ProviderAnswer), 3950);
        signal.addEventListener("abort", () => { clearTimeout(t); rej(new DOMException("aborted", "AbortError")); });
      }),
    });
    const slowDb = async <T,>(v: T) => { await sleep(150); return v; };
    const d = deps({
      authorize: () => slowDb({ tenantId: TENANT, via: "member" as const }),
      switches: () => slowDb({ master: true, rooftop: true, automaticMiss: true }),
      inventory: () => slowDb("confirmed_miss" as const),
      decode: (t, v, c) => liveDecode(provider.d, t, v, c),
      nhtsa: () => (nhtsaAnswers ? Promise.resolve(NHTSA) : never<NhtsaInput>()),
      epa: () => never<EpaInput>(),
    });
    const t0 = performance.now();
    const [preview, pdf] = await Promise.all([runInstantVin({ vin: QX60 }, d), runInstantVin({ vin: QX60, want: "pdf" }, { ...d, inflight: new Map() })]);
    const took = performance.now() - t0;
    expect(took).toBeLessThan(REQUEST_DEADLINE_MS);
    for (const out of [preview, pdf]) {
      expect(out.body.enrichment).toEqual({ epa: "deferred", nhtsa: "deferred" });
      expect(out.body.sticker?.preview_svg).toContain(QX60);
      expect(out.body.session).toMatch(/^ivs1\./);
      expect(out.body.timings_ms!.total).toBeLessThan(REQUEST_DEADLINE_MS);
    }
    expect(pdf.body.sticker?.pdf_base64).toBeTruthy();
    expect(provider.log.settled).toEqual(["succeeded", "succeeded"]);
    nhtsaAnswers = true;
    const later = await runInstantVin({ vin: QX60, want: "enrich", session: preview.body.session }, deps({ epa: async () => EPA }));
    expect(later.body.enrichment).toEqual({ epa: "complete", nhtsa: "complete" });
    expect(later.body.result?.nhtsa).toMatchObject({ status: "rated" });
  }, 20_000);

  it("a slow start leaves too little for a purchase: deadline_exceeded, nothing claimed or bought", async () => {
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60 }, deps({ deadlineMs: 3400, authorize: async () => { await sleep(10); return { tenantId: TENANT, via: "member" }; } }, calls));
    expect(out.body).toEqual({ contract: "instant-vin/1", state: "unavailable", reason: "deadline_exceeded" });
    expect(calls.decode).toBe(0);
  });

  it("PERF2-1: once the deadline has passed nothing is sent; the admission is released and the claim settled not_sent", async () => {
    const released: Array<number | null> = [];
    const deferred: Array<Promise<unknown>> = [];
    const { d, log } = live({ release: async (id) => { log.asked.push("release"); released.push(id); }, defer: (w) => { deferred.push(w); } });
    for (const left of [0, -1500]) {
      log.asked.length = 0;
      expect(await liveDecode(d, TENANT, QX60, { ...CTX, remainingMs: () => left })).toEqual({ ok: false, reason: "deadline_exceeded" });
      // Written before the refusal is returned, deferred or not, so a retry finds the claim settled.
      expect(log.asked).toEqual(["claim", "admit", "release", "settle"]);
    }
    expect(released).toEqual([11, 11]);
    expect(log.settled).toEqual(["not_sent", "not_sent"]);
    expect(deferred).toHaveLength(0);
    // Any time left is enough to send: the provider answers in a fraction of a second.
    const sent = live();
    expect(await liveDecode(sent.d, TENANT, QX60, { ...CTX, remainingMs: () => 1 })).toMatchObject({ ok: true });
    // A release that throws or is not bound never fails the answer.
    for (const release of [undefined, async () => { throw new Error("x"); }]) {
      const quiet = live({ release });
      expect(await liveDecode(quiet.d, TENANT, QX60, { ...CTX, remainingMs: () => 0 })).toEqual({ ok: false, reason: "deadline_exceeded" });
      expect(quiet.log.asked).not.toContain("request");
      expect(quiet.log.settled).toEqual(["not_sent"]);
    }
  });

  it("PERF2-1: end to end, gates that use up the deadline answer deadline_exceeded with nothing sent", async () => {
    let now = 0;
    const { d, log } = live({
      admit: async () => { now += REQUEST_DEADLINE_MS; log.asked.push("admit"); return { admitted: true, eventId: 11 }; },
      release: async () => { log.asked.push("release"); },
    });
    const out = await runInstantVin({ vin: QX60 }, deps({ clock: () => now, decode: (t, v, c) => liveDecode(d, t, v, c) }));
    expect(out.body).toEqual({ contract: "instant-vin/1", state: "unavailable", reason: "deadline_exceeded" });
    expect(log.asked).toEqual(["claim", "admit", "release", "settle"]);
    expect(log.settled).toEqual(["not_sent"]);
    // Gates that leave any of the deadline still buy: nothing here is sized for a slow provider.
    now = 0;
    const late = live({ admit: async () => { now += REQUEST_DEADLINE_MS - RENDER_RESERVE_MS.preview - 50; return { admitted: true, eventId: 11 }; } });
    const bought = await runInstantVin({ vin: QX60 }, deps({ clock: () => now, decode: (t, v, c) => liveDecode(late.d, t, v, c) }));
    expect(bought.body).toMatchObject({ state: "complete", session_reuse: "issued" });
    expect(late.log.settled).toEqual(["succeeded"]);
  });

  it("AF2-09: once sent, the provider keeps its whole timeout however little of the deadline is left", async () => {
    const answer: ProviderAnswer = { ok: true, status: 200, json: async () => INSTANT_VIN_FIXTURES[QX60] };
    vi.useFakeTimers();
    try {
      // 100 ms of the deadline left and an answer at 3900 ms: the old cut (2500 ms) would have aborted a paid decode.
      const slow = live({ request: (signal) => new Promise((res, rej) => { setTimeout(() => res(answer), 3900); signal.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))); }) });
      const paid = liveDecode(slow.d, TENANT, QX60, { ...CTX, remainingMs: () => 100 });
      await vi.advanceTimersByTimeAsync(3899);
      expect(slow.log.settled).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(await paid).toMatchObject({ ok: true, claimId: 9 });
      expect(slow.log.settled).toEqual(["succeeded"]);
      // A provider that never answers is cut at its own timeout, not before.
      let abortedAt = -1;
      const t0 = Date.now();
      const hung = live({ request: (signal) => new Promise((_res, rej) => signal.addEventListener("abort", () => { abortedAt = Date.now() - t0; rej(new DOMException("aborted", "AbortError")); })) });
      const lost = liveDecode(hung.d, TENANT, QX60, { ...CTX, remainingMs: () => 100 });
      await vi.advanceTimersByTimeAsync(4000);
      expect(await lost).toEqual({ ok: false, reason: "provider_timeout" });
      expect(abortedAt).toBe(4000);
      expect(hung.log.settled).toEqual(["uncertain"]);
    } finally { vi.useRealTimers(); }
  });

  // One lookup through the real runInstantVin and liveDecode, with every database call and the provider on a timer.
  // The ledger writes after the provider's answer are deferred, as the edge function defers them.
  interface Model {
    name: string; sessionKey: CryptoKey | null;
    /** Milliseconds each step takes; null never answers. */
    authorize: number; switches: number; inventory: number; claim: number; admit: number; provider: number | null; ledger: number | null;
    /** EPA's answer; absent, it never answers. */
    epa?: EpaInput; nhtsaHangs?: boolean; breaker?: boolean;
  }
  const TIMEOUT = 4000;
  const measure = async (m: Model) => {
    const slow = async <T,>(ms: number | null, v: T) => { if (ms === null) return never<T>(); await sleep(ms); return v; };
    const provider: ReturnType<typeof live> = live({
      timeoutMs: TIMEOUT, defer: () => {},
      claim: () => slow(m.claim, { data: [{ decision: "authorized", claim_id: 9, reason: "authorized", retry_after_ms: null }], error: null }),
      admit: () => slow(m.admit, { admitted: true, eventId: 11 }),
      record: () => slow(m.ledger === null ? null : 2 * m.ledger, null),
      settle: (a) => { provider.log.settled.push(a.p_outcome); return slow(m.ledger, { data: true, error: null }); },
      release: () => slow(m.ledger, null),
    });
    const epaBreaker = claimsProbe(120_000);
    if (m.breaker) epaBreaker.missing();
    let sentAt: number | null = null;
    const t0 = performance.now();
    provider.d.request = (signal) => new Promise<ProviderAnswer>((res, rej) => {
      sentAt = performance.now() - t0;
      const t = m.provider === null ? undefined : setTimeout(() => res(new Response(JSON.stringify(INSTANT_VIN_FIXTURES[QX60]), { status: 200 }) as unknown as ProviderAnswer), m.provider);
      signal.addEventListener("abort", () => { clearTimeout(t); rej(new DOMException("aborted", "AbortError")); });
    });
    const out = await runInstantVin({ vin: QX60 }, deps({
      sessionKey: m.sessionKey, epaBreaker, enrichBudgetMs: 300,
      authorize: () => slow(m.authorize, { tenantId: TENANT, via: "member" as const }),
      switches: () => slow(m.switches, { master: true, rooftop: true, automaticMiss: true }),
      inventory: () => slow(m.inventory, "confirmed_miss" as const),
      decode: (t, v, c) => liveDecode(provider.d, t, v, c),
      epa: () => (m.epa === undefined ? never<EpaInput>() : Promise.resolve(m.epa)),
      nhtsa: () => (m.nhtsaHangs ? never<NhtsaInput>() : Promise.resolve(NHTSA)),
    }));
    return { name: m.name, total_ms: Math.round(performance.now() - t0), sent_at_ms: sentAt === null ? null : Math.round(sentAt), settled: provider.log.settled, out };
  };
  const report = (file: string, rows: Array<Awaited<ReturnType<typeof measure>>>) => writeFileSync(file, `${JSON.stringify(rows.map(({ out, ...r }) => ({
    ...r, state: out.body.state, reason: out.body.reason ?? null, enrichment: out.body.enrichment ?? null, timings_ms: out.body.timings_ms ?? null,
  })), null, 2)}\n`);

  // The slowest answers the deadline rules allow: the gates use up nearly all of the deadline before the
  // send, the provider then uses its whole timeout, the ledger never answers, EPA and NHTSA hang. The three
  // run together here, so one's drawing can hold another's timers: the bounds carry 500 ms for that.
  // INSTANT_VIN_DEADLINE_OUT=/path/file.json runs them one at a time, holds them to the exact bounds and writes the totals.
  it("worst cases stay bounded: a paid answer is delivered past the deadline, never lost and never unbounded", async () => {
    const spare = 150;
    const worst = (name: string, sessionKey: CryptoKey | null, provider: number | null): Model => {
      const reserve = sessionKey ? RENDER_RESERVE_MS.preview : RENDER_RESERVE_MS.pdf;
      // The purchase starts with `spare` over the decode window, and the gates inside it leave about twice that at the send.
      const third = Math.floor((REQUEST_DEADLINE_MS - reserve - MIN_DECODE_WINDOW_MS - spare) / 3);
      const half = Math.floor((MIN_DECODE_WINDOW_MS - spare) / 2);
      return { name, sessionKey, authorize: third, switches: third, inventory: third, claim: half, admit: half, provider, ledger: null, nhtsaHangs: true };
    };
    const cases = [
      worst("preview, session issued, provider answers at 3950 ms", KEY, 3950),
      worst("no session key (PDF in the answer), provider answers at 3950 ms", null, 3950),
      worst("preview, provider never answers", KEY, null),
    ];
    const file = process.env.INSTANT_VIN_DEADLINE_OUT;
    const results: Array<Awaited<ReturnType<typeof measure>>> = [];
    if (file) for (const c of cases) results.push(await measure(c));
    else results.push(...await Promise.all(cases.map(measure)));
    if (file) report(file, results);
    const [preview, inline, lost] = results;
    const slack = file ? 0 : 500;
    expect(preview.sent_at_ms).toBeLessThanOrEqual(REQUEST_DEADLINE_MS - RENDER_RESERVE_MS.preview);
    expect(inline.sent_at_ms).toBeLessThanOrEqual(REQUEST_DEADLINE_MS - RENDER_RESERVE_MS.pdf);
    // Sent, so answered in full: the sticker and the session (or the PDF) of a decode that was paid for.
    expect(preview.out.body).toMatchObject({ state: "partial", session_reuse: "issued", enrichment: { epa: "deferred", nhtsa: "deferred" } });
    expect(preview.out.body.sticker?.preview_svg).toContain(QX60);
    expect(inline.out.body).toMatchObject({ state: "partial", session: null, session_reuse: "unconfigured" });
    expect(Buffer.from(inline.out.body.sticker!.pdf_base64!, "base64").subarray(0, 5).toString()).toBe("%PDF-");
    expect(lost.out.body).toEqual({ contract: "instant-vin/1", state: "unavailable", reason: "provider_timeout" });
    // Past the deadline, and inside the deadline plus the provider timeout: the last send, the timeout, the render reserve.
    for (const r of [preview, inline]) expect(r.total_ms, r.name).toBeGreaterThan(REQUEST_DEADLINE_MS);
    const bound = REQUEST_DEADLINE_MS + TIMEOUT;
    expect(bound).toBe(10500);
    expect(preview.total_ms).toBeLessThan(bound + slack);
    expect(inline.total_ms).toBeLessThan(bound + slack);
    // A refusal draws nothing, so the render reserve is not used.
    expect(lost.total_ms).toBeLessThan(bound - RENDER_RESERVE_MS.preview + 100 + slack);
  }, 60_000);

  // Modelled database latency, one lookup at a time. Skipped unless INSTANT_VIN_LATENCY_OUT=/path/file.json.
  it.skipIf(!process.env.INSTANT_VIN_LATENCY_OUT)("measured: a database at 350, 700, 900 and 1000 ms per call around a provider that answers in 100 ms", async () => {
    // Sequential round trips of a sister-app lookup: entitlement; switches and stores; inventory; claim; four in the
    // provider gate (its policy reads are asked together). NHTSA answers at once, as the bundled index does.
    const db = (name: string, ms: number, provider: number | null, over: Partial<Model> = {}): Model => ({
      name, sessionKey: KEY, authorize: ms, switches: ms, inventory: ms, claim: ms, admit: 4 * ms, provider, ledger: ms, ...over,
    });
    const failing: EpaInput = { error: "timeout_or_network", detail: "fueleconomy_503" };
    const rows = [];
    for (const m of [
      db("350 ms per call, provider 100 ms, EPA hangs", 350, 100),
      db("350 ms per call, provider 100 ms, EPA failed earlier in this isolate (breaker open)", 350, 100, { epa: failing, breaker: true }),
      db("350 ms per call, provider never answers", 350, null),
      db("700 ms per call, provider 100 ms, EPA hangs", 700, 100),
      db("900 ms per call, provider 100 ms, EPA hangs", 900, 100),
      db("1000 ms per call, provider 100 ms, EPA hangs", 1000, 100),
    ]) rows.push(await measure(m));
    report(process.env.INSTANT_VIN_LATENCY_OUT!, rows);
    expect(rows.map((r) => r.out.body.reason ?? r.out.body.state)).toEqual(["partial", "partial", "provider_timeout", "partial", "deadline_exceeded", "deadline_exceeded"]);
    expect(rows[4]).toMatchObject({ sent_at_ms: null, settled: ["not_sent"] });
    expect(rows[5]).toMatchObject({ sent_at_ms: null, settled: [] });
  }, 120_000);
});

describe("no second purchase when sessions are not configured", () => {
  it("the one paid preview answer carries the PDF, from the same layout as its SVG", async () => {
    const calls = fresh();
    const out = await runInstantVin({ vin: QX60 }, deps({ sessionKey: null }, calls));
    expect(out.body).toMatchObject({ want: "preview", session: null, session_expires_at: null, session_reuse: "unconfigured", state: "complete" });
    expect(Buffer.from(out.body.sticker!.pdf_base64!, "base64").subarray(0, 5).toString()).toBe("%PDF-");
    expect(calls).toMatchObject({ decode: 1, pdf: 1, preview: 0 });
    const keyed = await runInstantVin({ vin: QX60, want: "pdf" }, deps());
    expect(out.body.sticker?.preview_svg).toBe(keyed.body.sticker?.preview_svg);
    expect(out.body.sticker?.pdf_base64).toBe(keyed.body.sticker?.pdf_base64);
  });
});

describe("AF-6: data_revision.templates is the renderer's, and one data revision draws one sticker", () => {
  it("is the renderer's own revision export when it has one, else its version", () => {
    expect(TEMPLATES_REVISION).toBe(INSTANT_VIN_TEMPLATES_REVISION);
    expect(TEMPLATES_REVISION).toMatch(/^\d+\.\d+\.\d+\+[0-9a-f]{12}$/);
    expect(TEMPLATES_REVISION.startsWith(RENDERER_VERSION)).toBe(true);
    expect(templatesRevisionFrom([{}, { FACTORY_STICKER_TEMPLATES_REVISION: "1.7.1+catalog.0123abcd" }], "1.7.1")).toBe("1.7.1+catalog.0123abcd");
    expect(templatesRevisionFrom([{ TEMPLATES_REVISION: "1.8.0+9f" }], "1.7.1")).toBe("1.8.0+9f");
    expect(templatesRevisionFrom([{ TEMPLATES_REVISION: "<script>" }, { TEMPLATES_REVISION: 7 }, null], "1.7.1")).toBe("1.7.1");
    const index = readFileSync(resolve("supabase/functions/instant-vin/index.ts"), "utf8");
    expect(index).toMatch(/templatesRevisionFrom\(\[\{ TEMPLATES_REVISION: INSTANT_VIN_TEMPLATES_REVISION \}, RenderBinding, RenderContract\], FACTORY_STICKER_RENDERER_VERSION\)/);
    expect(index).toMatch(/templatesRevision: TEMPLATES_REVISION/);
  });

  const payloads = JSON.parse(gunzipSync(readFileSync(resolve("src/lib/factorySticker/__acceptance__/infinitiQx/neovin.json.gz"))).toString("utf8")) as Record<string, Record<string, unknown>>;
  const subjects = [{ vin: QX60, payload: INSTANT_VIN_FIXTURES[QX60] }, { vin: INFINITI_QX_REFERENCES[0].vin, payload: payloads[INFINITI_QX_REFERENCES[0].vin] }];
  for (const s of subjects) {
    it(`${s.vin}: a fresh decode and its session give byte-identical SVG and PDF under one data revision`, async () => {
      const d = () => deps({ decode: async () => ({ ok: true, payload: s.payload, fixture: true }) });
      const direct = await runInstantVin({ vin: s.vin, want: "pdf" }, d());
      const preview = await runInstantVin({ vin: s.vin }, d());
      const fromSession = await runInstantVin({ vin: s.vin, want: "pdf", session: preview.body.session }, deps({ decode: async () => { throw new Error("never asked"); } }));
      expect(direct.body.data_revision).toEqual(preview.body.data_revision);
      expect(fromSession.body.data_revision).toEqual(direct.body.data_revision);
      expect(direct.body.data_revision?.templates).toBe(TEMPLATES_REVISION);
      expect(fromSession.body.sticker?.preview_svg).toBe(direct.body.sticker?.preview_svg);
      expect(preview.body.sticker?.preview_svg).toBe(direct.body.sticker?.preview_svg);
      expect(fromSession.body.sticker?.pdf_base64).toBe(direct.body.sticker?.pdf_base64);
      expect(fromSession.body.sticker?.pdf_base64?.length).toBeGreaterThan(1000);
    }, 30_000);
  }
});

describe("System Controls reports the real reference health", () => {
  const base = {
    now: () => "2026-12-23T05:00:00.000Z",
    summary: async () => ({ data: { duplicates_prevented: 0 }, error: null }),
    legacyAuthorization: async () => ({ data: null, error: null }),
    legacyPullsSince: async () => ({ count: 0, error: null }),
    templates: () => ({ renderer_version: "1.7.1", templates_revision: "1.7.1", registry_makes: 1, makes: ["INFINITI"] }),
  };
  it("from the active revisions when the index reports no health of its own", async () => {
    expect(referenceReport(null, { mode: "local", epa: null, nhtsa: "ncap-20261222-db62cffd", loaded: 2, failed: 0 })).toEqual({
      epa_index: { status: "not_configured", revision: null },
      reference: { source: "active_revision", mode: "local", epa: { status: "not_configured", revision: null }, nhtsa: { status: "active", revision: "ncap-20261222-db62cffd" }, shards_loaded: 2, shards_failed: 0 },
    });
    expect(referenceReport(undefined, { mode: "off", epa: "epa-x", nhtsa: "ncap-y" }).epa_index).toEqual({ status: "off", revision: "epa-x" });
  });
  it("from referenceHealth() when it exists", async () => {
    const health = { epa: { status: "active", revision: "epa-20261223-aa" }, nhtsa: { status: "active", revision: "ncap-1" }, makes: 40 };
    const out = await adminSummary(7, { ...base, reference: async () => ({ health, fallback: { mode: "local", epa: null, nhtsa: "ncap-1" } }) });
    expect(out).toMatchObject({ available: true, epa_index: { status: "active", revision: "epa-20261223-aa" }, reference: { source: "reference_health", makes: 40 } });
  });
  it("a failing health read is unavailable, not a guess; without the dependency the v1 shape is unchanged", async () => {
    const out = await adminSummary(7, { ...base, reference: async () => { throw new Error("x"); } });
    expect(out.epa_index).toEqual({ status: "unavailable" });
    expect(out).not.toHaveProperty("reference");
    expect((await adminSummary(7, base)).epa_index).toEqual({ status: "not_configured" });
  });
  it("the edge binds referenceHealth by name with the active revisions as the fallback", () => {
    const index = readFileSync(resolve("supabase/functions/instant-vin/index.ts"), "utf8");
    expect(index).toMatch(/\(Reference as unknown as Record<string, unknown>\)\.referenceHealth/);
    expect(index).toMatch(/reference: readReference/);
  });
});

describe("the edge reads the body through the cap before anything else", () => {
  it("413 before parsing, and the admin path behind it too", () => {
    const index = readFileSync(resolve("supabase/functions/instant-vin/index.ts"), "utf8");
    const handle = index.slice(index.indexOf("async function handle"));
    expect(handle.indexOf("readJsonObject(req, REQUEST_BODY_MAX_BYTES)")).toBeGreaterThan(0);
    expect(handle.indexOf("readJsonObject(req")).toBeLessThan(handle.indexOf('body.admin === "summary"'));
    expect(handle).toMatch(/return reply\(413, \{ error: "payload_too_large" \}\)/);
    expect(index).not.toMatch(/req\.json\(\)/);
  });
});

describe("the first answer does not wait on bookkeeping or on a slow live source", () => {
  const index = readFileSync(resolve("supabase/functions/instant-vin/index.ts"), "utf8");
  it("the edge binding hands the post-provider ledger writes to the runtime's waitUntil", () => {
    const decode = index.slice(index.indexOf("return liveDecode({"), index.indexOf("}, tid, vin, ctx);"));
    expect(decode).toMatch(/defer: waitUntil,/);
    expect(index).toMatch(/if \(rt\?\.waitUntil\) rt\.waitUntil\(p\); else p\.catch\(\(\) => \{\}\);/);
  });
  it("the preview's enrichment budget defaults to 300 ms and stays configurable", () => {
    expect(index).toMatch(/const ENRICH_BUDGET_MS = num\("INSTANT_VIN_ENRICH_BUDGET_MS", 300, 0, 5000\);/);
  });
});
