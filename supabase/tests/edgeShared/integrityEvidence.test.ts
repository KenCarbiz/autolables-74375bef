// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  handler, KNOWN_EVENT_TYPES, KNOWN_SURFACES, type Deps, type Scope,
} from "../../functions/integrity-evidence/handler";

const SECRET = "test-shared-secret";
const NOW = new Date("2026-12-30T12:00:00.000Z");
const TENANT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TENANT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STORE_1 = "11111111-1111-4111-8111-111111111111";
const STORE_2 = "22222222-2222-4222-8222-222222222222";

const PLANTED = ["visitor_PLANTED123", "1HGCM82633A004352", "2024-honda-accord-planted", "shopper@planted.example", "203.0.113.77"];

interface Row {
  tenant: string; store: string; type: string; surface: string; session: string; at: string;
  referrer?: string; visitor: string; vin: string; slug: string; email: string; ip: string;
}
const row = (over: Partial<Row>): Row => ({
  tenant: TENANT_A, store: STORE_1, type: "passport_opened", surface: "vehicle_passport", session: "s1",
  at: "2026-12-20T10:00:00.000Z", visitor: PLANTED[0], vin: PLANTED[1], slug: PLANTED[2], email: PLANTED[3], ip: PLANTED[4],
  ...over,
});

const countBy = (rows: Row[], key: "type" | "surface") =>
  rows.reduce<Record<string, number>>((m, r) => ({ ...m, [r[key]]: (m[r[key]] ?? 0) + 1 }), {});

/** A fake database that honours the scope it is handed, and records every call. */
function fake(rows: Row[], over: Partial<Deps> = {}) {
  const calls: string[] = [];
  const scopes: Scope[] = [];
  const inScope = (s: Scope) => rows.filter((r) =>
    r.tenant === s.tenantId && (s.storeId === null || r.store === s.storeId) && r.at >= s.since && r.at < s.until);
  const deps: Deps = {
    secret: SECRET,
    now: () => NOW,
    tenantExists: async (t) => { calls.push("tenant"); return t === TENANT_A || t === TENANT_B; },
    readEvents: async (s) => {
      calls.push("events"); scopes.push(s);
      const hit = inScope(s);
      return {
        total: hit.length, by_type: countBy(hit, "type"), by_surface: countBy(hit, "surface"),
        sessions: new Set(hit.map((r) => r.session)).size,
        last_event_at: hit.length ? hit.map((r) => r.at).sort().at(-1) : null,
        autofilm_referred: hit.filter((r) => r.referrer === "https://autofilm.io").length,
        // Anything extra a read returns must not reach the reply.
        rows: hit,
      };
    },
    readDwell: async (s) => {
      calls.push("dwell"); scopes.push(s);
      const hit = inScope(s);
      return { sessions: new Set(hit.map((r) => r.session)).size, seconds: hit.length * 10, last_at: hit.length ? hit[0].at : null, unattributed: 0, rows: hit };
    },
    ...over,
  };
  return { deps, calls, scopes };
}

const BODY = { contract: 1, tenant_id: TENANT_A, since: "2026-12-01T00:00:00Z", until: "2026-12-30T00:00:00Z" };
const request = (body: unknown = BODY, headers: Record<string, string> = { "x-lookup-secret": SECRET }, method = "POST") =>
  new Request("https://example.test/functions/v1/integrity-evidence", {
    method, headers, ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });

const run = async (req: Request, deps: Deps) => {
  const res = await handler(req, deps);
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) };
};

const ROWS = [
  row({}),
  row({ type: "document_opened", surface: "document_viewer", session: "s1" }),
  row({ session: "s2", at: "2026-12-21T10:00:00.000Z", referrer: "https://autofilm.io" }),
  row({ store: STORE_2, session: "s3" }),
  row({ tenant: TENANT_B, store: STORE_2, session: "other", type: "lead_submitted", surface: "lead_form", at: "2026-12-25T10:00:00.000Z" }),
];

describe("integrity-evidence: who may ask", () => {
  it.each([
    ["no secret", {}],
    ["wrong secret", { "x-lookup-secret": "test-shared-secreT" }],
    ["prefix of the secret", { "x-lookup-secret": "test-shared" }],
    ["secret in the wrong header", { authorization: `Bearer ${SECRET}` }],
  ])("answers 401 with %s and reads nothing", async (_name, headers) => {
    const f = fake(ROWS);
    const r = await run(request(BODY, headers as Record<string, string>), f.deps);
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ ok: false, error: "unauthorized" });
    expect(f.calls).toEqual([]);
  });

  it.each([undefined, "", "   "])("answers 503 when the server secret is %j, whatever is sent", async (secret) => {
    for (const headers of [{}, { "x-lookup-secret": "" }, { "x-lookup-secret": SECRET }]) {
      const f = fake(ROWS, { secret });
      const r = await run(request(BODY, headers), f.deps);
      expect(r.status).toBe(503);
      expect(r.body).toEqual({ ok: false, error: "not_configured" });
      expect(f.calls).toEqual([]);
    }
  });

  it.each(["GET", "PUT", "DELETE", "OPTIONS"])("answers 405 to %s", async (method) => {
    const f = fake(ROWS);
    const res = await handler(request(BODY, { "x-lookup-secret": SECRET }, method), f.deps);
    expect(res.status).toBe(405);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(f.calls).toEqual([]);
  });
});

describe("integrity-evidence: input", () => {
  it.each<[string, unknown, string]>([
    ["not JSON", "{", "body"],
    ["an array", [], "body"],
    ["tenant missing", { ...BODY, tenant_id: undefined }, "tenant_id"],
    ["tenant not a uuid", { ...BODY, tenant_id: "x,or(1)" }, "tenant_id"],
    ["store not a uuid", { ...BODY, store_id: "main" }, "store_id"],
    ["since missing", { ...BODY, since: undefined }, "since"],
    ["since with no zone", { ...BODY, since: "2026-12-01T00:00:00" }, "since"],
    ["since on a day that does not exist", { ...BODY, since: "2026-11-31T00:00:00Z" }, "since"],
    ["until not a date", { ...BODY, until: "yesterday" }, "until"],
    ["since equal to until", { ...BODY, since: BODY.until }, "until"],
    ["since after until", { ...BODY, since: "2026-12-30T01:00:00Z" }, "until"],
    ["until too far ahead", { ...BODY, until: "2026-12-30T12:05:01Z" }, "until"],
    ["window over 31 days", { ...BODY, since: "2026-11-28T23:59:59Z" }, "since"],
  ])("refuses %s", async (_name, body, field) => {
    const f = fake(ROWS);
    const r = await run(request(body), f.deps);
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ ok: false, error: "bad_input", field });
    expect(f.calls).toEqual([]);
  });

  it.each([undefined, 2, "1"])("refuses contract %j", async (contract) => {
    const f = fake(ROWS);
    const r = await run(request({ ...BODY, contract }), f.deps);
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ ok: false, error: "unsupported_contract" });
    expect(f.calls).toEqual([]);
  });

  it("accepts exactly 31 days and an until five minutes ahead", async () => {
    const r = await run(request({ ...BODY, since: "2026-11-29T12:05:00Z", until: "2026-12-30T12:05:00Z" }), fake(ROWS).deps);
    expect(r.status).toBe(200);
  });

  it("answers 404 for a tenant that does not exist, without counting anything", async () => {
    const f = fake(ROWS);
    const r = await run(request({ ...BODY, tenant_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }), f.deps);
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ ok: false, error: "unknown_tenant" });
    expect(f.calls).toEqual(["tenant"]);
  });

  it("answers 503, not a quiet dealership, when the tenant cannot be read", async () => {
    const f = fake(ROWS, { tenantExists: async () => { throw new Error("down"); } });
    const r = await run(request(), f.deps);
    expect(r.status).toBe(503);
    expect(r.body).toEqual({ ok: false, error: "read_failed" });
    expect(f.calls).toEqual([]);
  });
});

describe("integrity-evidence: the reply", () => {
  it("reports the counts in the contract shape", async () => {
    const r = await run(request(), fake(ROWS).deps);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      ok: true, contract: 1, tenant_id: TENANT_A, store_id: null,
      since: "2026-12-01T00:00:00.000Z", until: "2026-12-30T00:00:00.000Z",
      generated_at: NOW.toISOString(), complete: true,
      events: {
        total: 4,
        by_type: { passport_opened: 3, document_opened: 1 },
        by_surface: { vehicle_passport: 3, document_viewer: 1 },
        sessions: 3,
        last_event_at: "2026-12-21T10:00:00.000Z",
      },
      passport: { opened: 3, rendered_confirmed: null },
      dwell: { sessions: 3, seconds: 40, last_at: "2026-12-20T10:00:00.000Z" },
      autofilm_linked: { events: 1, basis: "customer_engagement_events.referrer (autofilm.io origin; lower bound)", kind: "referrer_lower_bound" },
      not_recorded: expect.any(Array),
      unreadable: [],
    });
    expect(r.body.not_recorded.map((n: { field: string }) => n.field)).toEqual([
      "passport.rendered_confirmed", "suppressed.preview", "suppressed.bot",
    ]);
    expect(r.body).not.toHaveProperty("suppressed");
  });

  it("carries no visitor, VIN, slug, email or IP from the rows", async () => {
    const r = await run(request(), fake(ROWS).deps);
    for (const value of PLANTED) expect(r.text).not.toContain(value);
  });

  it("counts a name outside the known lists as other and does not repeat it", async () => {
    const f = fake([
      row({ type: "shopper@planted.example", surface: "203.0.113.77" }),
      row({ type: "visitor_PLANTED123", surface: "vehicle_passport" }),
      row({}),
    ]);
    const r = await run(request(), f.deps);
    expect(r.body.events.by_type).toEqual({ other: 2, passport_opened: 1 });
    expect(r.body.events.by_surface).toEqual({ other: 1, vehicle_passport: 2 });
    for (const value of PLANTED) expect(r.text).not.toContain(value);
  });

  it("gives true zeros for a readable empty window, and no AutoFilm zero", async () => {
    const r = await run(request(), fake([]).deps);
    expect(r.body.complete).toBe(true);
    expect(r.body.events).toEqual({ total: 0, by_type: {}, by_surface: {}, sessions: 0, last_event_at: null });
    expect(r.body.passport.opened).toBe(0);
    expect(r.body.dwell).toEqual({ sessions: 0, seconds: 0, last_at: null });
    expect(r.body.autofilm_linked).toEqual({ events: null, basis: null, kind: null });
    expect(r.body.not_recorded.map((n: { field: string }) => n.field)).toContain("autofilm_linked.events");
  });

  const fails = async () => { throw new Error("relation shopper@planted.example does not exist"); };

  it.each<[string, Deps["readEvents"]]>([
    ["throws", fails],
    ["returns nothing", async () => null],
    ["returns a count that is missing", async () => ({ by_type: {}, by_surface: {}, sessions: 0, last_event_at: null, autofilm_referred: 0 })],
    ["returns a count as text", async () => ({ total: "4", by_type: {}, by_surface: {}, sessions: 0, last_event_at: null, autofilm_referred: 0 })],
  ])("reports null, never 0, when the events read %s", async (_name, readEvents) => {
    const logs: string[] = [];
    const r = await run(request(), fake(ROWS, { readEvents, log: (m) => logs.push(m) }).deps);
    expect(r.status).toBe(200);
    expect(r.body.complete).toBe(false);
    expect(r.body.events).toEqual({ total: null, by_type: null, by_surface: null, sessions: null, last_event_at: null });
    expect(r.body.passport.opened).toBeNull();
    expect(r.body.autofilm_linked).toEqual({ events: null, basis: null, kind: null });
    expect(r.body.unreadable.map((u: { field: string }) => u.field)).toEqual([
      "events.total", "events.by_type", "events.by_surface", "events.sessions", "events.last_event_at",
      "passport.opened", "autofilm_linked.events",
    ]);
    expect(r.body.dwell.seconds).toBe(40);
    expect(r.text + logs.join()).not.toContain("planted");
  });

  it("reports null, never 0, when the dwell read fails", async () => {
    const r = await run(request(), fake(ROWS, { readDwell: fails }).deps);
    expect(r.body.complete).toBe(false);
    expect(r.body.dwell).toEqual({ sessions: null, seconds: null, last_at: null });
    expect(r.body.unreadable).toEqual(["dwell.sessions", "dwell.seconds", "dwell.last_at"].map((field) => ({ field, why: "read failed" })));
    expect(r.body.events.total).toBe(4);
  });

  it("withholds one store's dwell when some rows cannot be matched to a store", async () => {
    const readDwell = async () => ({ sessions: 1, seconds: 5, last_at: null, unattributed: 2 });
    const one = await run(request({ ...BODY, store_id: STORE_1 }), fake(ROWS, { readDwell }).deps);
    expect(one.body.dwell).toEqual({ sessions: null, seconds: null, last_at: null });
    expect(one.body.not_recorded.map((n: { field: string }) => n.field)).toContain("dwell.seconds");
    const all = await run(request(), fake(ROWS, { readDwell }).deps);
    expect(all.body.dwell.seconds).toBe(5);
  });
});

describe("integrity-evidence: one dealership at a time", () => {
  it("hands every read the requested tenant and store, and nothing of another's is counted", async () => {
    const f = fake(ROWS);
    const r = await run(request({ ...BODY, tenant_id: TENANT_A.toUpperCase() }), f.deps);
    expect(f.scopes.map((s) => [s.tenantId, s.storeId])).toEqual([[TENANT_A, null], [TENANT_A, null]]);
    expect(r.body.events.total).toBe(4);
    expect(r.body.events.by_type).not.toHaveProperty("lead_submitted");
    expect(r.text).not.toContain(TENANT_B);

    const b = await run(request({ ...BODY, tenant_id: TENANT_B }), fake(ROWS).deps);
    expect(b.body.events.total).toBe(1);

    const store = fake(ROWS);
    const s = await run(request({ ...BODY, store_id: STORE_2 }), store.deps);
    expect(store.scopes.every((x) => x.storeId === STORE_2)).toBe(true);
    expect(s.body.events.total).toBe(1);
    expect(s.body.store_id).toBe(STORE_2);
  });
});

describe("integrity-evidence: names and wiring", () => {
  const tracker = readFileSync("src/lib/engagement/customerEngagement.ts", "utf8");
  const union = (name: string) => {
    const at = tracker.indexOf(`export type ${name} =`);
    expect(at).toBeGreaterThan(-1);
    return tracker.slice(at, tracker.indexOf(";", at));
  };
  const literals = (block: string) => [...block.replace(/\/\/.*$/gm, "").matchAll(/"([a-z_]+)"/g)].map((m) => m[1]).sort();

  it("lists exactly the event types and surfaces the tracker declares", () => {
    const registry = JSON.parse(readFileSync("src/lib/engagement/event-registry.json", "utf8"));
    expect([...KNOWN_EVENT_TYPES].sort()).toEqual(Object.keys(registry.events).sort());
    expect([...KNOWN_SURFACES].sort()).toEqual(literals(union("CustomerEngagementSurface")));
  });

  it("wires the shared secret and reads only through the aggregate function and the tenant count", () => {
    const index = readFileSync("supabase/functions/integrity-evidence/index.ts", "utf8");
    expect(index).toContain('Deno.env.get("AUTOLABELS_LOOKUP_SECRET")');
    expect([...index.matchAll(/\.from\("([a-z_]+)"\)/g)].map((m) => m[1])).toEqual(["tenants"]);
    expect([...index.matchAll(/\.rpc\("([a-z_]+)"/g)].map((m) => m[1])).toEqual(["integrity_evidence_counts"]);
    expect(index).not.toMatch(/\.(insert|update|upsert|delete)\(/);
    for (const pass of ["_tenant: scope.tenantId", "_store: scope.storeId", "_since: scope.since", "_until: scope.until", '.eq("id", tenantId)']) {
      expect(index).toContain(pass);
    }
  });
});
