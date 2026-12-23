// @vitest-environment node
// Independent security certification of instant-vin at bc3c667e (cert2). Regression tests for the
// sister-app secret, tenant and store binding, member roles, sealed sessions, the body cap and
// fixed error codes. The certifier's two reported defects are fixed and pinned here: a metric row for
// callers that were never authorized (MET-01) and exception text written to the function log when
// compose throws (LOG-01); so is the shared provider gate's log (SEC2-07). Fakes only for the
// database and the network.
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const flags = vi.hoisted(() => ({ composeThrows: null as string | null }));
vi.mock("../../functions/instant-vin/contract.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../functions/instant-vin/contract.ts")>();
  return {
    ...real,
    composeInstantVin: (input: Parameters<typeof real.composeInstantVin>[0]) => {
      if (flags.composeThrows) throw new TypeError(flags.composeThrows);
      return real.composeInstantVin(input);
    },
  };
});

import {
  authorizeCaller, canonicalUuid, liveDecode, readJsonObject, resolveStore, roleMayDecode, roleMayRepurchase, runInstantVin,
  INSTANT_VIN_DECODE_ROLES, INSTANT_VIN_REPURCHASE_ROLES, REQUEST_BODY_MAX_BYTES,
  type AuthorizeDb, type DecodeOutcome, type InstantVinDeps, type InstantVinMetric, type LiveDecodeDeps,
} from "../../functions/instant-vin/service.ts";
import { openSession, sealSession, sessionKey, SESSION_MAX_CHARS, type DecodeSession } from "../../functions/instant-vin/session.ts";
import { INSTANT_VIN_FIXTURES } from "../../functions/instant-vin/fixtures.ts";
import { constantTimeEquals } from "../../functions/_shared/functionAuth.ts";
import { admitProviderCall } from "../../functions/_shared/providerBudget.ts";
import { cors } from "../../functions/_shared/http.ts";
import { dealerRoleCapabilityMap, hasDealerCapability } from "../../../src/lib/permissions/dealerRoleCapabilities";

const ROOT = resolve(__dirname, "../../..");
const INDEX = readFileSync(resolve(ROOT, "supabase/functions/instant-vin/index.ts"), "utf8");
const QX60 = "5N1DL1FS7TC000017";
const NOW = "2026-12-23T12:00:00.000Z";
const TA = "aaaaaaaa-0000-4000-8000-00000000000a";
const TB = "bbbbbbbb-0000-4000-8000-00000000000b";
const S1 = "51515151-0000-4000-8000-000000000001";
const S2 = "52525252-0000-4000-8000-000000000002";
const S_OTHER = "53535353-0000-4000-8000-000000000003";
const KEY = await sessionKey("cert2-security-session-key-0123456789abcdef");
const SECRET = "cert2-dedicated-sister-secret-7c41";

interface Seen { authorize: number; switches: number; stores: number; inventory: number; decode: number; logs: Array<[string, Record<string, unknown>]>; metrics: InstantVinMetric[] }
const seen = (): Seen => ({ authorize: 0, switches: 0, stores: 0, inventory: 0, decode: 0, logs: [], metrics: [] });

function deps(s: Seen, over: Partial<InstantVinDeps> = {}): InstantVinDeps {
  return {
    now: () => NOW,
    authorize: async () => { s.authorize++; return { tenantId: TA, via: "sister_app", mayRepurchase: true }; },
    switches: async () => { s.switches++; return { master: true, rooftop: true, automaticMiss: true, autofilm: true, stores: [S1] }; },
    stores: async () => { s.stores++; return [S1, S2]; },
    inventory: async () => { s.inventory++; return "confirmed_miss"; },
    decode: async (_t, vin): Promise<DecodeOutcome> => { s.decode++; return { ok: true, payload: INSTANT_VIN_FIXTURES[vin], fixture: true, claimId: null }; },
    epa: async () => ({ error: "timeout_or_network" }),
    nhtsa: async () => null,
    renderPreview: async () => ({ previewSvg: "<svg/>", pages: 1, fitOk: true }),
    render: async () => { throw new Error("render not expected"); },
    sessionKey: KEY,
    sessionTtlMs: 30 * 60 * 1000,
    enrichBudgetMs: 0,
    enrichFullBudgetMs: 0,
    inflight: new Map(),
    log: (event, fields) => { s.logs.push([event, fields]); },
    metric: (m) => { s.metrics.push(m); },
    ...over,
  };
}
const nothingBought = (s: Seen) => { expect(s.inventory).toBe(0); expect(s.decode).toBe(0); };
const session = (o: Partial<DecodeSession> = {}): DecodeSession => ({
  v: 1, tenant_id: TA, store_id: S1, vin: QX60, claim_id: null, decoded_at: NOW, expires_at: "2026-12-23T12:30:00.000Z",
  fixture: true, payload: INSTANT_VIN_FIXTURES[QX60], epa: null, nhtsa: null, enrichment: { epa: "unavailable", nhtsa: "unavailable" }, ...o,
});

function db(over: Partial<AuthorizeDb> = {}, calls: string[] = []): AuthorizeDb {
  return {
    sisterSecret: SECRET,
    equals: async (a, b) => { calls.push("equals"); return constantTimeEquals(a, b); },
    entitled: async (t) => { calls.push(`entitled:${t}`); return t === TA; },
    userId: async (tok) => { calls.push("userId"); return tok === "jwt-ok" ? "user-1" : null; },
    membership: async (_u, t) => { calls.push(`membership:${t}`); return t === TA ? { role: "salesperson" } : null; },
    ...over,
  };
}

describe("sister-app secret", () => {
  it("is compared in constant time with a digest, never by length or prefix", async () => {
    expect(await constantTimeEquals(SECRET, SECRET)).toBe(true);
    for (const v of [SECRET.slice(0, -1), `${SECRET}x`, SECRET.toUpperCase(), "", " "]) expect(await constantTimeEquals(v, SECRET), v).toBe(false);
    expect(await constantTimeEquals("", "")).toBe(false);
    expect(INDEX).toMatch(/import \{ constantTimeEquals \} from "\.\.\/_shared\/functionAuth\.ts"/);
    expect(INDEX).toMatch(/equals: constantTimeEquals/);
    expect(INDEX).toMatch(/!await constantTimeEquals\(presented, SISTER_SECRET\)/);
  });

  it("refuses every presented secret before any read when none is configured", async () => {
    const calls: string[] = [];
    for (const sisterSecret of ["", undefined as unknown as string]) {
      expect(await authorizeCaller({ tenantId: TA, secret: "anything", bearer: "jwt-ok" }, db({ sisterSecret }, calls))).toBeNull();
    }
    expect(calls).toEqual([]);
  });

  it("never falls back to the member JWT when a wrong secret is presented", async () => {
    const calls: string[] = [];
    expect(await authorizeCaller({ tenantId: TA, secret: "wrong", bearer: "jwt-ok" }, db({}, calls))).toBeNull();
    expect(calls).toEqual(["equals"]);
  });

  it("needs the tenant's AutoLabels entitlement and reads the tenant in one spelling", async () => {
    expect(await authorizeCaller({ tenantId: TB, secret: SECRET, bearer: "" }, db())).toBeNull();
    expect(await authorizeCaller({ tenantId: `  ${TA.toUpperCase()} `, secret: SECRET, bearer: "" }, db())).toEqual({ tenantId: TA, via: "sister_app", mayRepurchase: true });
    for (const bad of ["", "not-a-uuid", TA.replace(/-/g, ""), `{${TA}}`, [TA], { id: TA }, 42, null]) {
      const calls: string[] = [];
      expect(await authorizeCaller({ tenantId: bad, secret: SECRET, bearer: "" }, db({}, calls))).toBeNull();
      expect(calls).toEqual([]);
    }
  });

  it("reads INSTANT_VIN_SISTER_SECRET first, the shared secret only when it is unset", () => {
    expect(INDEX).toMatch(/const SISTER_SECRET = Deno\.env\.get\("INSTANT_VIN_SISTER_SECRET"\) \|\| Deno\.env\.get\("AUTOLABELS_LOOKUP_SECRET"\) \|\| "";/);
  });

  it("does not offer x-lookup-secret to browsers", () => {
    expect(cors["Access-Control-Allow-Headers"].toLowerCase()).not.toContain("x-lookup-secret");
    expect(INDEX).toMatch(/const headers = \{ \.\.\.cors \};/);
    expect(INDEX).not.toMatch(/Allow-Headers"\]\}, x-lookup-secret/);
  });
});

describe("member path", () => {
  it("refuses readonly, third_party_vendor, service_advisor and every role without can_create_documents", async () => {
    for (const role of ["readonly", "third_party_vendor", "service_advisor", "service_manager", "detail", "biller", "viewer", null, "", "superuser"]) {
      const r = await authorizeCaller({ tenantId: TA, secret: "", bearer: "jwt-ok" }, db({ membership: async () => ({ role }) }));
      expect(r, String(role)).toEqual({ refused: "role_not_permitted" });
    }
  });

  it("decodes only for roles that hold can_create_documents (plus the staff and sales aliases)", () => {
    for (const r of INSTANT_VIN_DECODE_ROLES) expect(hasDealerCapability(r, "can_create_documents") || r === "staff" || r === "sales", r).toBe(true);
    for (const r of Object.keys(dealerRoleCapabilityMap)) expect(roleMayDecode(r), r).toBe(hasDealerCapability(r, "can_create_documents"));
  });

  it("lets only manager roles confirm a repurchase", async () => {
    for (const r of INSTANT_VIN_REPURCHASE_ROLES) expect(hasDealerCapability(r, "can_approve_print"), r).toBe(true);
    for (const r of ["salesperson", "sales", "staff", "office", "finance", "compliance"]) expect(roleMayRepurchase(r), r).toBe(false);
    const sales = await authorizeCaller({ tenantId: TA, secret: "", bearer: "jwt-ok" }, db());
    expect(sales).toEqual({ tenantId: TA, via: "member", mayRepurchase: false });
    const s = seen();
    const out = await runInstantVin({ vin: QX60, storeId: S1, confirmRepurchase: true }, deps(s, { authorize: async () => sales }));
    expect(out.body.reason).toBe("repurchase_not_permitted");
    nothingBought(s);
  });

  it("refuses an unaccepted or foreign membership, a missing entitlement and an empty bearer", async () => {
    expect(await authorizeCaller({ tenantId: TB, secret: "", bearer: "jwt-ok" }, db())).toBeNull();
    expect(await authorizeCaller({ tenantId: TA, secret: "", bearer: "jwt-ok" }, db({ entitled: async () => false }))).toBeNull();
    const calls: string[] = [];
    expect(await authorizeCaller({ tenantId: TA, secret: "", bearer: "" }, db({}, calls))).toBeNull();
    expect(calls).toEqual([]);
    expect(INDEX).toMatch(/\.not\("accepted_at", "is", null\)/);
  });

  it("answers a refused role before the switches, the stores, inventory or a decode", async () => {
    const s = seen();
    const out = await runInstantVin({ vin: QX60, storeId: S1 }, deps(s, { authorize: async () => ({ refused: "role_not_permitted" }) }));
    expect([out.status, out.body.reason]).toEqual([403, "role_not_permitted"]);
    expect([s.switches, s.stores]).toEqual([0, 0]);
    nothingBought(s);
  });
});

describe("tenant and store binding", () => {
  it("refuses a sister call for a tenant that has not bound AutoFilm, before a session opens or anything is bought", async () => {
    for (const autofilm of [false, undefined, "true" as unknown as boolean, 1 as unknown as boolean]) {
      const s = seen();
      const tok = await sealSession(KEY!, session());
      for (const extra of [{}, { session: tok }]) {
        const out = await runInstantVin({ vin: QX60, storeId: S1, ...extra }, deps(s, { switches: async () => ({ master: true, rooftop: true, automaticMiss: true, autofilm }) }));
        expect([out.status, out.body.reason], String(autofilm)).toEqual([403, "sister_app_not_enabled"]);
        expect(out.body.result).toBeUndefined();
      }
      nothingBought(s);
    }
  });

  it("refuses a store that is malformed, another tenant's, inactive, unlisted or missing on a multi-store tenant", async () => {
    const cases: Array<[unknown, number, string]> = [
      [undefined, 400, "store_required"], ["store-1", 403, "store_not_in_tenant"], [12, 403, "store_not_in_tenant"], [{ id: S1 }, 403, "store_not_in_tenant"],
      [S_OTHER, 403, "store_not_in_tenant"], [S2, 403, "store_not_enabled"],
    ];
    for (const [storeId, status, reason] of cases) {
      for (const presented of [false, true]) {
        const s = seen();
        const extra = presented ? { session: await sealSession(KEY!, session({ store_id: S2 })) } : {};
        const out = await runInstantVin({ vin: QX60, storeId, ...extra }, deps(s));
        expect([out.status, out.body.reason], `${String(storeId)} session=${presented}`).toEqual([status, reason]);
        nothingBought(s);
      }
    }
  });

  it("answers gate_unavailable, never a purchase, when the store registry cannot be read", async () => {
    const s = seen();
    const out = await runInstantVin({ vin: QX60, storeId: S1 }, deps(s, { stores: async () => { throw new Error("statement timeout at 10.0.0.1"); } }));
    expect([out.status, out.body.reason, out.body.detail]).toEqual([200, "gate_unavailable", "store_gate_unavailable"]);
    expect(JSON.stringify(out.body)).not.toContain("10.0.0.1");
    nothingBought(s);
  });

  it("canonicalizes store ids on both sides", () => {
    expect(resolveStore(` ${S1.toUpperCase()} `, [S1, S2], [S1])).toEqual({ ok: true, storeId: S1 });
    expect(canonicalUuid(S1.toUpperCase())).toBe(S1);
    expect(resolveStore(S1, null, [S1])).toEqual({ ok: false, reason: "store_gate_unavailable" });
    expect(resolveStore(undefined, [], [])).toEqual({ ok: false, reason: "store_not_enabled" });
  });

  it("pins the contract default the certifier flags (SCOPE-01): an absent allow-list admits every active store of a multi-store tenant", () => {
    expect(resolveStore(S2, [S1, S2], undefined)).toEqual({ ok: true, storeId: S2 });
    expect(resolveStore(S2, [S1, S2], [S1])).toEqual({ ok: false, reason: "store_not_enabled" });
  });
});

describe("decode sessions", () => {
  it("fail authentication on any flipped byte, another key or another tenant", async () => {
    const tok = await sealSession(KEY!, session());
    const ct = tok.split(".")[2];
    // The last two base64url characters can carry padding bits only, so they are left out.
    for (let i = 0; i < ct.length - 2; i += 97) {
      const flipped = tok.replace(/\.[^.]+$/, "." + ct.slice(0, i) + (ct[i] === "A" ? "B" : "A") + ct.slice(i + 1));
      const r = await openSession(KEY, flipped, { tenantId: TA, vin: QX60, now: NOW, storeId: S1 });
      expect(r.ok, `byte ${i}`).toBe(false);
    }
    const other = await sessionKey("another-cert2-session-key-0123456789abcdef");
    expect(await openSession(other, tok, { tenantId: TA, vin: QX60, now: NOW, storeId: S1 })).toEqual({ ok: false, reason: "session_invalid" });
    expect(await openSession(KEY, tok, { tenantId: TB, vin: QX60, now: NOW, storeId: S1 })).toEqual({ ok: false, reason: "session_invalid" });
  });

  it("open only for their store, their VIN and before expiry; legacy sessions only for a storeless tenant", async () => {
    const tok = await sealSession(KEY!, session());
    expect(await openSession(KEY, tok, { tenantId: TA, vin: QX60, now: NOW, storeId: S2 })).toEqual({ ok: false, reason: "session_wrong_store" });
    expect(await openSession(KEY, tok, { tenantId: TA, vin: QX60, now: NOW, storeId: null })).toEqual({ ok: false, reason: "session_wrong_store" });
    expect(await openSession(KEY, tok, { tenantId: TA, vin: "5N1DL1FS9TC000018", now: NOW, storeId: S1 })).toEqual({ ok: false, reason: "session_wrong_vin" });
    expect(await openSession(KEY, tok, { tenantId: TA, vin: QX60, now: "2026-12-23T12:30:00.000Z", storeId: S1 })).toEqual({ ok: false, reason: "session_expired" });
    const legacy = await sealSession(KEY!, session({ store_id: undefined }));
    expect((await openSession(KEY, legacy, { tenantId: TA, vin: QX60, now: NOW, storeId: S1 })).ok).toBe(false);
    expect((await openSession(KEY, legacy, { tenantId: TA, vin: QX60, now: NOW, storeId: null })).ok).toBe(true);
    expect(await openSession(KEY, await sealSession(KEY!, { ...session(), v: 2 as 1 }), { tenantId: TA, vin: QX60, now: NOW, storeId: S1 })).toEqual({ ok: false, reason: "session_invalid" });
  });

  it("refuse an oversized token unread, refuse a short key, and fit inside the body cap", async () => {
    expect(SESSION_MAX_CHARS).toBeLessThan(REQUEST_BODY_MAX_BYTES);
    expect(await openSession(KEY, `ivs1.AAAAAAAAAAAAAAAA.${"A".repeat(SESSION_MAX_CHARS)}`, { tenantId: TA, vin: QX60, now: NOW })).toEqual({ ok: false, reason: "session_malformed" });
    expect(await sessionKey("x".repeat(31))).toBeNull();
    expect(await openSession(null, "ivs1.x.y", { tenantId: TA, vin: QX60, now: NOW })).toEqual({ ok: false, reason: "session_unconfigured" });
  });

  it("never fall through to a purchase when a presented session is bad", async () => {
    for (const bad of ["ivs1.bad", "junk", (await sealSession(KEY!, session())).slice(0, -4)]) {
      const s = seen();
      const out = await runInstantVin({ vin: QX60, storeId: S1, session: bad }, deps(s));
      expect(out.body.result).toBeUndefined();
      nothingBought(s);
    }
  });
});

describe("request body cap", () => {
  const req = (body: BodyInit, headers: Record<string, string> = {}) => new Request("http://x.invalid/", { method: "POST", body, headers, duplex: "half" } as RequestInit);
  it("refuses a declared length over the cap without reading", async () => {
    expect(await readJsonObject(req("{}", { "content-length": String(REQUEST_BODY_MAX_BYTES + 1) }))).toEqual({ ok: false });
  });
  it("stops reading a stream at the cap", async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({ pull(c) { if (pulled >= 8 * 1024 * 1024) { c.close(); return; } pulled += 65536; c.enqueue(new Uint8Array(65536).fill(32)); } });
    expect(await readJsonObject(req(stream))).toEqual({ ok: false });
    expect(pulled).toBeLessThanOrEqual(REQUEST_BODY_MAX_BYTES + 3 * 65536);
  });
  it("reads a body of exactly the cap and reads a non-object as {}", async () => {
    const base = JSON.stringify({ pad: "" });
    const exact = base.replace('""', `"${"x".repeat(REQUEST_BODY_MAX_BYTES - base.length)}"`);
    const r = await readJsonObject(req(exact));
    expect(r.ok && typeof r.body.pad === "string").toBe(true);
    expect(await readJsonObject(req("[1,2]"))).toEqual({ ok: true, body: {} });
    expect(await readJsonObject(req("{nope"))).toEqual({ ok: true, body: {} });
  });
});

describe("no exception text or credential leaves the function", () => {
  it("answers internal_error with a fixed log line when a dependency throws", async () => {
    const s = seen();
    const out = await runInstantVin({ vin: QX60, storeId: S1 }, deps(s, { switches: async () => { throw new Error("password=hunter2 at db.internal"); } }));
    expect([out.status, out.body.reason]).toEqual([500, "internal_error"]);
    expect(JSON.stringify([out.body, s.logs])).not.toMatch(/hunter2|db\.internal/);
  });

  it("keeps the keyed provider URL out of the outcome and the provider ledger when the request throws", async () => {
    const key = "mc-cert2-canary-key";
    const recorded: unknown[] = [];
    const d: LiveDecodeDeps = {
      fixtures: false, fixture: () => null, configured: true, timeoutMs: 4000,
      claims: { skip: () => true, missing: () => {}, present: () => {} },
      claim: async () => ({ data: null, error: null }), claimRow: async () => ({ data: null, error: null }),
      pull: async () => ({ data: [{ authorized: true }], error: null }),
      settle: async (a) => { recorded.push(a); return null; },
      admit: async () => ({ admitted: true, eventId: 7 }),
      record: async (...a) => { recorded.push(a); return null; },
      request: async () => { throw new TypeError(`error sending request for url (https://api.marketcheck.com/v2/decode/car/neovin/${QX60}/specs?api_key=${key})`); },
    };
    const out = await liveDecode(d, TA, QX60, { via: "member", confirmRepurchase: false, requestId: null, actor: { repId: null, rooftopId: null } });
    expect(out).toEqual({ ok: false, reason: "provider_error", detail: "network" });
    expect(JSON.stringify([out, recorded])).not.toContain(key);
  });

  it("answers compose failures with a fixed code", async () => {
    flags.composeThrows = "Cannot read properties of undefined (reading 'dealer_secret_field')";
    try {
      const s = seen();
      const out = await runInstantVin({ vin: QX60, storeId: S1 }, deps(s));
      expect(out.body.reason).toBe("compose_failed");
      expect(JSON.stringify(out.body)).not.toContain("dealer_secret_field");
    } finally { flags.composeThrows = null; }
  });

  // LOG-01: the converged contract (section 3, step 0) says no exception text is ever returned or logged.
  it("LOG-01 keeps compose exception text out of the function log", async () => {
    flags.composeThrows = "Cannot read properties of undefined (reading 'dealer_secret_field')";
    try {
      const s = seen();
      await runInstantVin({ vin: QX60, storeId: S1 }, deps(s));
      expect(JSON.stringify(s.logs)).not.toContain("dealer_secret_field");
      expect(s.logs).toContainEqual(["instant_vin_compose_failed", { detail: "compose_failed" }]);
    } finally { flags.composeThrows = null; }
  });

  it("LOG-01 still logs compose's own fixed codes, and nothing shaped like one that carries other text", async () => {
    for (const [thrown, logged, reason] of [
      ["instant_vin_vin_mismatch", "instant_vin_vin_mismatch", "decoded_vin_mismatch"],
      ["instant_vin_invalid_vin:check_digit", "instant_vin_invalid_vin:check_digit", "compose_failed"],
      ["instant_vin_vin_mismatch at db.internal password=hunter2", "compose_failed", "compose_failed"],
      ["instant_vin_X", "compose_failed", "compose_failed"],
    ]) {
      flags.composeThrows = thrown;
      try {
        const s = seen();
        const out = await runInstantVin({ vin: QX60, storeId: S1 }, deps(s));
        expect(out.body.reason, thrown).toBe(reason);
        expect(s.logs.filter(([event]) => event === "instant_vin_compose_failed"), thrown).toEqual([["instant_vin_compose_failed", { detail: logged }]]);
      } finally { flags.composeThrows = null; }
    }
  });

  it("SEC2-07: the shared provider gate logs a fixed code, never database error text", async () => {
    const text = "internal: could not connect to server at 10.1.2.3 (pgbouncer)";
    const gate = (answer: { data: unknown; error: unknown } | Error) => ({
      rpc: async (fn: string) => {
        if (fn !== "provider_call_admit_v2") return { data: null, error: null };
        if (answer instanceof Error) throw answer;
        return answer;
      },
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      for (const a of [{ data: null, error: { message: text, code: "57014" } }, { data: null, error: { message: text, code: text } }, { data: null, error: text }, new Error(text)]) {
        const r = await admitProviderCall(gate(a), { url: `https://api.marketcheck.com/v2/decode/car/neovin/${QX60}/specs`, caller: "instant-vin" });
        expect(r).toMatchObject({ admitted: false, reason: "gate_unavailable" });
      }
      const lines = warn.mock.calls.map((c) => String(c[0]));
      expect(lines).toEqual([
        "provider budget gate unavailable (instant-vin): refused: 57014",
        "provider budget gate unavailable (instant-vin): refused: error",
        "provider budget gate unavailable (instant-vin): refused: error",
        "provider budget gate threw (instant-vin): refused: Error",
      ]);
      expect(JSON.stringify(warn.mock.calls)).not.toMatch(/10\.1\.2\.3|pgbouncer|could not connect/);
    } finally { warn.mockRestore(); }
  });
});

describe("metrics", () => {
  // MET-01: a metric is written only for a caller that passed authorization, under the tenant it was
  // authorized for. The request body's tenant_id is never written.
  it("MET-01 records no metric for a caller that was never authorized", async () => {
    const s = seen();
    const out = await runInstantVin({ vin: QX60, storeId: S1 }, deps(s, { authorize: async () => null }));
    expect(out.body.reason).toBe("unauthorized");
    expect(s.metrics).toHaveLength(0);
  });

  it("MET-01 records none for a refused role, an unbound sister app, a request refused before authorization or an authorization that throws", async () => {
    const unauthorized: Array<[Record<string, unknown>, Partial<InstantVinDeps>, string]> = [
      [{}, { authorize: async () => ({ refused: "role_not_permitted" }) }, "role_not_permitted"],
      [{}, { switches: async () => ({ master: true, rooftop: true, automaticMiss: true, autofilm: false }) }, "sister_app_not_enabled"],
      [{}, { authorize: async () => { throw new Error("auth down"); } }, "internal_error"],
      [{ vin: "NOTAVIN" }, {}, "invalid_vin:length"],
      [{ mode: "probe" }, {}, "invalid_mode"],
      [{ entryKind: "stock" }, {}, "stock_entry"],
    ];
    for (const [req, over, reason] of unauthorized) {
      const s = seen();
      const out = await runInstantVin({ vin: QX60, storeId: S1, ...req }, deps(s, over));
      expect(out.body.reason).toBe(reason);
      expect(s.metrics, reason).toHaveLength(0);
    }
  });

  it("records one metric for an authorized caller, under the tenant it was authorized for, with the table's columns only", async () => {
    const bought = seen();
    await runInstantVin({ vin: QX60, storeId: S1 }, deps(bought));
    expect(bought.metrics).toHaveLength(1);
    expect(bought.metrics[0]).toMatchObject({ tenant_id: TA, want: "preview", state: "partial", reason: null, reused_session: false, decoded: true });
    expect(Object.keys(bought.metrics[0]).sort()).toEqual(["decode_ms", "decoded", "enrich_ms", "reason", "render_ms", "reused_session", "state", "tenant_id", "total_ms", "want"]);
    // Authorized and then refused (rooftop off, store not activated, a dependency that throws): still its own tenant's row.
    const refused: Array<[Partial<InstantVinDeps>, unknown, string]> = [
      [{ switches: async () => ({ master: true, rooftop: false, automaticMiss: true, autofilm: true }) }, S1, "disabled"],
      [{}, S2, "store_not_enabled"],
      [{ inventory: async () => { throw new Error("x"); } }, S1, "inventory_unconfirmed"],
      [{ stores: async () => { throw new Error("x"); } }, S1, "gate_unavailable"],
    ];
    for (const [over, storeId, reason] of refused) {
      const s = seen();
      const out = await runInstantVin({ vin: QX60, storeId }, deps(s, over));
      expect(out.body.reason, reason).toBe(reason);
      expect(s.metrics.map((m) => [m.tenant_id, m.reason]), reason).toEqual([[TA, reason]]);
    }
  });

  it("index.ts inserts the metric as the service hands it over and reads no tenant id from the body for it (the MET-01 binding)", () => {
    expect(INDEX).toMatch(/from\("instant_vin_request_metrics"\)\.insert\(m\)/);
    expect(INDEX).not.toMatch(/canonicalUuid/);
    expect(INDEX.match(/body\.tenant_id/g)).toEqual(["body.tenant_id"]);
    expect(INDEX).toMatch(/tenantId: body\.tenant_id,/);
  });
});
