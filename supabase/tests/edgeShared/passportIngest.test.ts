// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Runs the real record-engagement and lead-alert against a database that knows
// only the columns in the generated types, and refuses any other name the way
// PostgREST does. A column that did not exist stopped both functions.
const ROOT = path.resolve(__dirname, "../../..");
const TYPES = readFileSync(path.join(ROOT, "src/integrations/supabase/types.ts"), "utf8");
const columns = (table: string) =>
  new Set([...(new RegExp(`\\n      ${table}: \\{\\n        Row: \\{([\\s\\S]*?)\\n        \\}`).exec(TYPES)?.[1] ?? "").matchAll(/\n {10}(\w+):/g)].map((m) => m[1]));

type Row = Record<string, unknown>;
type Result = { data: Row[] | null; error: { message: string } | null; count?: number };
const db: { rows: Record<string, Row[]>; fail: Set<string> } = { rows: {}, fail: new Set() };

function from(table: string) {
  const known = columns(table);
  const filters: ((r: Row) => boolean)[] = [];
  let bad = known.size ? "" : table, op = "select", payload: Row[] = [], picked = "*";
  const need = (c: string) => { if (!known.has(c)) bad ||= `column ${table}.${c} does not exist`; };
  const run = (): Result => {
    if (bad) return { data: null, error: { message: bad } };
    if (db.fail.has(`${table}.${op}`)) return { data: null, error: { message: "refused" } };
    const all = (db.rows[table] ??= []);
    if (op === "insert") {
      if (table === "leads" && payload.some((r) => ["name", "email", "phone", "notes", "vehicle_vin"].some((c) => r[c] == null))) return { data: null, error: { message: "null value violates not-null constraint" } };
      all.push(...payload.map((r) => ({ created_at: new Date().toISOString(), ...r })));
      return { data: null, error: null };
    }
    const hit = all.filter((r) => filters.every((f) => f(r)));
    if (op === "update") { hit.forEach((r) => Object.assign(r, payload[0])); return { data: null, error: null }; }
    const cols = picked === "*" ? null : picked.split(",").map((c) => c.trim());
    return { data: hit.map((r) => cols ? Object.fromEntries(cols.map((c) => [c, r[c] ?? null])) : r), error: null, count: hit.length };
  };
  const q: Record<string, unknown> = {
    select: (c = "*") => { picked = c; if (c !== "*") c.split(",").forEach((x) => need(x.trim())); return q; },
    insert: (r: Row | Row[]) => { op = "insert"; payload = Array.isArray(r) ? r : [r]; payload.forEach((x) => Object.keys(x).forEach(need)); return q; },
    update: (r: Row) => { op = "update"; payload = [r]; return q; },
    eq: (c: string, v: unknown) => { need(c); filters.push((r) => r[c] === v); return q; },
    in: (c: string, v: unknown[]) => { need(c); filters.push((r) => v.includes(r[c])); return q; },
    gte: (c: string, v: string) => { need(c); filters.push((r) => String(r[c]) >= v); return q; },
    not: () => q, order: () => q, limit: () => q,
    maybeSingle: async () => { const r = run(); return { ...r, data: r.data?.[0] ?? null }; },
    then: (ok: (r: Result) => unknown, no?: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, no),
  };
  return q;
}

async function load(name: string): Promise<(req: Request) => Promise<Response>> {
  const out = await build({
    entryPoints: [path.join(ROOT, `supabase/functions/${name}/index.ts`)], bundle: true, write: false, format: "esm", platform: "neutral",
    plugins: [{ name: "urls", setup(b) {
      b.onResolve({ filter: /^https:/ }, (a) => ({ path: a.path, namespace: "url" }));
      b.onLoad({ filter: /.*/, namespace: "url" }, () => ({ contents: "export const createClient = () => ({ from: globalThis.__from }); export const serve = (h) => Deno.serve(h);" }));
    } }],
  });
  let handler: ((req: Request) => Promise<Response>) | null = null;
  vi.stubGlobal("__from", from);
  vi.stubGlobal("Deno", { env: { get: () => "test" }, serve: (h: typeof handler) => { handler = h; } });
  await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}#${name}`);
  return handler!;
}

const CAR = "11111111-1111-4111-8111-111111111111", VIN = "1HGCM82633A004352", TENANT = "22222222-2222-4222-8222-222222222222";
const mail = vi.fn(async () => new Response("{}"));
const ask = async (h: (req: Request) => Promise<Response>, body: unknown) => {
  const res = await h(new Request("https://x.test", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, ...(await res.json() as Row) };
};
const record = await load("record-engagement"), leadAlert = await load("lead-alert");

beforeEach(() => {
  db.fail.clear();
  db.rows = {
    vehicle_listings: [{ id: CAR, tenant_id: TENANT, store_id: "s1", vin: VIN, slug: "2024-honda-accord", ymm: "2024 Honda Accord", status: "published", mc_attributes: { stock_no: "H1" } }],
    dealer_profiles: [{ tenant_id: TENANT, settings: { lead_notify_email: "sales@example.test" } }],
  };
  mail.mockClear();
  vi.stubGlobal("fetch", mail);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("record-engagement", () => {
  const open = (over: Row = {}) => ({ event: { event_type: "passport_opened", session_id: "v1", vehicle_id: CAR, vin: VIN, surface: "vehicle_passport", source: "passport", ...over } });
  const stored = () => db.rows.customer_engagement_events ?? [];

  it("stores an open against the car's own dealership and store", async () => {
    expect(await ask(record, open())).toMatchObject({ status: 200, ok: true, inserted: 1 });
    expect(stored()).toHaveLength(1);
    expect(stored()[0]).toMatchObject({ event_type: "passport_opened", tenant_id: TENANT, store_id: "s1", vehicle_id: CAR, vin: VIN });
  });
  it("finds the car by VIN when the event carries no vehicle id", async () => {
    expect(await ask(record, open({ vehicle_id: null }))).toMatchObject({ inserted: 1 });
  });
  it.each(["vehicle_listings.select", "customer_engagement_events.insert"])("says not_stored when the database refuses %s", async (step) => {
    db.fail.add(step);
    expect(await ask(record, open())).toEqual({ status: 503, ok: false, error: "not_stored" });
    expect(stored()).toHaveLength(0);
  });
  it("does not count a preview's sample car, even when its VIN matches a real one", async () => {
    expect(await ask(record, open({ vehicle_id: "mock" }))).toMatchObject({ status: 200, inserted: 0 });
    expect(stored()).toHaveLength(0);
  });
  it("still refuses an event claiming another dealership", async () => {
    expect(await ask(record, open({ tenant_id: "someone-else" }))).toMatchObject({ inserted: 0 });
  });
});

describe("lead-alert", () => {
  const lead = (over: Row = {}) => ({ create_lead: true, slug: "2024-honda-accord", vin: VIN, intent: "test_drive", name: "Pat Shopper", phone: "203-555-0100", email: "pat@example.test", source: "website", sub_source: "contact", vehicle_interest: "2024 Honda Accord (Test Drive)", notes: "[intent=test_drive] Saturday", ...over });
  const leads = () => db.rows.leads ?? [];

  it("saves the lead under the car's dealership and alerts the store once", async () => {
    expect(await ask(leadAlert, lead())).toMatchObject({ status: 200, ok: true });
    expect(leads()).toHaveLength(1);
    expect(leads()[0]).toMatchObject({ tenant_id: TENANT, store_id: "s1", vehicle_vin: VIN, name: "Pat Shopper", status: "new" });
    expect(mail).toHaveBeenCalledTimes(1);
    expect(String((mail.mock.calls as unknown as [string, { body: string }][])[0][1].body)).toContain("Stock H1");
  });
  it("saves a request that has no notes", async () => {
    expect(await ask(leadAlert, lead({ notes: undefined }))).toMatchObject({ ok: true });
    expect(leads()).toHaveLength(1);
  });
  it("never says ok when the lead was not saved", async () => {
    db.fail.add("leads.insert");
    expect(await ask(leadAlert, lead())).toMatchObject({ status: 500, ok: false });
    db.fail = new Set(["vehicle_listings.select"]);
    expect(await ask(leadAlert, lead())).toMatchObject({ status: 503, ok: false });
    expect(mail).not.toHaveBeenCalled();
  });
  it("saves the lead unrouted when choosing a salesperson fails", async () => {
    (db.rows.dealer_profiles[0].settings as Row).passport_agents = [null];
    expect(await ask(leadAlert, lead())).toMatchObject({ ok: true });
    expect(leads()).toHaveLength(1);
  });
  it("still says ok when the lead is saved and the alert fails", async () => {
    db.rows.audit_log = undefined as unknown as Row[];
    mail.mockImplementationOnce(() => { throw new Error("mail down"); });
    expect(await ask(leadAlert, lead())).toMatchObject({ ok: true });
    expect(leads()).toHaveLength(1);
  });
  it("treats the same request sent twice as one, and a different one as its own", async () => {
    const paid = (at: string) => lead({ intent: "todays_price", notes: `[intent=todays_price] 60 mo\n[payment_calculation]{"calculatedAt":"${at}"}` });
    await ask(leadAlert, lead()); await ask(leadAlert, lead());
    expect(leads()).toHaveLength(1);
    await ask(leadAlert, paid("10:00")); await ask(leadAlert, paid("10:01"));
    expect(leads()).toHaveLength(2);
    await ask(leadAlert, lead({ notes: "[intent=test_drive] Sunday" }));
    expect(leads()).toHaveLength(3);
    expect(mail).toHaveBeenCalledTimes(3);
  });
  it("keeps the text-consent marker at the end of long notes", async () => {
    await ask(leadAlert, lead({ notes: `[intent=todays_price] ${"x".repeat(4000)} [sms_consent=v2]` }));
    expect(String(leads()[0].notes)).toMatch(/\[sms_consent=v2\]$/);
  });
});
