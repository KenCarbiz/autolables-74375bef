// @vitest-environment node
// marketcheck-specs, run for real against an in-memory database and a stubbed
// fetch. No request leaves the process: every provider URL is answered by the
// stub from the synthetic fixtures.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeAdmin } from "./__fixtures__/fakeAdmin.ts";
import { FACTS_ONLY, PACKAGES_AND_EDGE_PRICES, QX80_PARTIAL_BUILD_SPECS } from "../../../supabase/functions/_shared/__fixtures__/neovinResponses.ts";
import { LISTING_ID, QX80_OLD_SHEET, QX80_SNAPSHOT_CA, QX80_SNAPSHOT_US, QX80_VIN, TENANT } from "./__fixtures__/neovinRecovery.ts";
import { NEOVIN_PARSER_VERSION } from "../../../supabase/functions/_shared/neovinExtract.ts";

const SECRET = "MCKEY-SECRET-123";
const state = vi.hoisted(() => ({
  admin: null as unknown,
  handler: null as null | ((req: Request) => Promise<Response>),
}));

vi.mock("../../../supabase/functions/_shared/supabase.ts", () => ({ adminClient: () => state.admin, SERVICE_KEY: "svc-key", SUPABASE_URL: "https://p.supabase.co" }));
vi.mock("../../../supabase/functions/_shared/providerBudget.ts", () => ({
  admitProviderCall: async () => ({ admitted: true, eventId: "evt-1" }),
  recordProviderCall: async () => undefined,
}));
vi.mock("../../../supabase/functions/_shared/stickerScope.ts", () => ({ loadInventoryScope: async () => ({ primary: true, scope: "tenant_inventory", storeId: null }) }));

type Row = Record<string, unknown>;
type Answer = { status: number; body?: unknown };

beforeAll(async () => {
  (globalThis as unknown as { Deno: unknown }).Deno = {
    env: { get: (k: string) => (k === "MARKETCHECK_API_KEY_1" ? SECRET : undefined) },
    serve: (h: (req: Request) => Promise<Response>) => { state.handler = h; },
  };
  // A computed specifier keeps the Deno entry point out of the app typecheck.
  const entry = "../../../supabase/functions/marketcheck-specs/index.ts";
  await import(/* @vite-ignore */ entry);
});

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const tierOf = (url: string) => url.includes("/neovin/") ? (url.includes("include_generic=true") ? "generic" : "strict") : url.includes("/specs") ? "basic_specs" : "basic";

function setup(opts: {
  vin?: string;
  mc?: Row;
  snapshots?: Row[];
  answers: Partial<Record<"strict" | "generic" | "basic_specs" | "basic", Answer>>;
  hooks?: Parameters<typeof fakeAdmin>[1];
}) {
  const events: string[] = [];
  const vin = opts.vin ?? QX80_VIN;
  const db: Record<string, Row[]> = {
    vehicle_listings: [{
      id: LISTING_ID, tenant_id: TENANT, vin, mc_attributes: opts.mc ?? {}, archived_at: null,
      updated_at: "2026-12-01T00:00:00Z", status: "published", owning_store_id: null, dealer_snapshot: {},
    }],
    neovin_snapshots: opts.snapshots ?? [],
  };
  const admin = fakeAdmin(db, opts.hooks ?? {}, events);
  state.admin = admin;
  const fetchSpy = vi.fn(async (url: string) => {
    const tier = tierOf(String(url));
    events.push(`fetch:${tier}`);
    const a = opts.answers[tier] ?? { status: 404, body: { error: "not found" } };
    return new Response(JSON.stringify(a.body ?? {}), { status: a.status, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchSpy);
  return { db, admin, events, fetchSpy, vin };
}

async function call(vin: string, extra: Row = {}) {
  const res = await state.handler!(new Request("https://x.test/functions/v1/marketcheck-specs", {
    method: "POST",
    headers: { Authorization: "Bearer svc-key", "Content-Type": "application/json" },
    body: JSON.stringify({ vin, tenant_id: TENANT, vehicle_id: LISTING_ID, ...extra }),
  }));
  return { status: res.status, body: await res.json() as Row };
}

const mcOf = (db: Record<string, Row[]>) => db.vehicle_listings[0].mc_attributes as Row;

describe("marketcheck-specs raw capture", () => {
  it("archives the response, saves the sheet with its source and reports it persisted", async () => {
    const w = setup({ answers: { strict: { status: 200, body: QX80_PARTIAL_BUILD_SPECS } } });
    const { body } = await call(w.vin);
    const snap = w.db.neovin_snapshots[0];
    expect(w.db.neovin_snapshots).toHaveLength(1);
    expect(snap).toMatchObject({ tenant_id: TENANT, vin: QX80_VIN, request_tier: "neovin_strict", http_status: 200 });
    expect(String(snap.endpoint)).not.toMatch(/api_key/);
    expect(body.capture).toMatchObject({ status: "stored", snapshot_id: snap.id, payload_hash: snap.payload_hash, request_tier: "neovin_strict" });
    expect(body.factory_data).toMatchObject({ usable: true, saved: true, persisted: true, capture_status: "stored" });
    const mc = mcOf(w.db);
    expect(mc.build_sheet).toMatchObject({
      parser_version: NEOVIN_PARSER_VERSION, sticker_sufficient: true, request_tier: "neovin_strict",
      source_snapshot: { id: snap.id, payload_hash: snap.payload_hash, capture_status: "stored", request_tier: "neovin_strict" },
    });
    expect(mc.decoded_facts).toMatchObject({ source: "neovin", source_snapshot_id: snap.id, parser_version: NEOVIN_PARSER_VERSION });
    expect(mc.specs_last_outcome).toMatchObject({ code: "ok" });
    expect(mc.msrp_variants).toMatchObject({ build_specs_msrp: 101505 });
    expect(JSON.stringify([body, w.db])).not.toContain(SECRET);
  });

  it("archives every successful fallback response before the next request and before selection", async () => {
    const specsOnly = { vin: QX80_VIN, year: "2027", make: "INFINITI", model: "QX80", engine: "3.5L V6" };
    const w = setup({ answers: { strict: { status: 200, body: specsOnly }, generic: { status: 200, body: QX80_PARTIAL_BUILD_SPECS } } });
    const { body } = await call(w.vin);
    expect(w.db.neovin_snapshots.map((s) => s.request_tier)).toEqual(["neovin_strict", "neovin_include_generic"]);
    const captures = body.captures as Row[];
    expect(captures.map((c) => [c.status, c.request_tier])).toEqual([["stored", "neovin_strict"], ["stored", "neovin_include_generic"]]);
    const order = w.events.filter((e) => e.startsWith("fetch:") || e === "insert:neovin_snapshots" || e === "update:vehicle_listings" || e.startsWith("rpc:"));
    expect(order).toEqual([
      "fetch:strict", "insert:neovin_snapshots", "fetch:generic", "insert:neovin_snapshots",
      "rpc:record_provider_payload_shape", "update:vehicle_listings",
    ]);
    expect((mcOf(w.db).build_sheet as Row).source_snapshot).toMatchObject({ id: w.db.neovin_snapshots[1].id, request_tier: "neovin_include_generic" });
    expect(w.fetchSpy).toHaveBeenCalledTimes(2);
  });

  for (const [name, hook] of [
    ["an error returned by the database", () => ({ data: null, error: { code: "42703", message: `column "request_tier" does not exist; url https://api.marketcheck.com/v2/decode?api_key=${SECRET}` } })],
    ["a thrown client error", () => { throw new Error(`network down calling ?api_key=${SECRET}&token=T0K`); }],
  ] as const) {
    it(`${name}: the capture fails visibly and the decode is never reported persisted`, async () => {
      const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const warns = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const w = setup({
        answers: { strict: { status: 200, body: QX80_PARTIAL_BUILD_SPECS } },
        hooks: { insert: (table) => (table === "neovin_snapshots" ? hook() : undefined) },
      });
      const { body } = await call(w.vin);
      expect(body.capture).toMatchObject({ status: "failed", snapshot_id: null });
      expect(body.factory_data).toMatchObject({ persisted: false, capture_status: "failed" });
      const mc = mcOf(w.db);
      expect(mc.specs_last_outcome).toMatchObject({ code: "capture_failed" });
      expect((mc.build_sheet as Row).source_snapshot).toMatchObject({ id: null, capture_status: "failed" });
      expect(w.db.vehicle_exceptions).toHaveLength(1);
      expect(w.db.vehicle_exceptions[0]).toMatchObject({ exception_type: "neovin_capture_failed", tenant_id: TENANT, vin: QX80_VIN, status: "open" });
      expect(errors).toHaveBeenCalled();
      const everything = JSON.stringify([body, w.db, errors.mock.calls, warns.mock.calls]);
      expect(everything).not.toContain(SECRET);
      expect(everything).not.toContain("T0K");
    });
  }

  it("passes partial-extraction findings to the shape ledger as reason codes, paths and counts only", async () => {
    const w = setup({ vin: PACKAGES_AND_EDGE_PRICES.vin, answers: { strict: { status: 200, body: PACKAGES_AND_EDGE_PRICES } } });
    await call(w.vin);
    const rpc = w.admin.log.find((o) => o.op === "rpc")!;
    expect(rpc.args!._findings).toEqual([{ kind: "partial_extraction_loss", reason: "installed_code_without_detail", path: "options_packages", count: 1 }]);
    expect(JSON.stringify(rpc.args!._findings)).not.toContain("ZZ9");
    expect(w.db.vehicle_exceptions ?? []).toHaveLength(0);
  });

  it("a facts-only answer is saved as facts_only, is not usable, and never replaces a usable sheet", async () => {
    const usable = { packages: [{ name: "Essential Package", contents: [] }], options: [], key_features: {}, standard: {}, generic: false, pricing: { base_msrp: 41000 } };
    const w = setup({ vin: FACTS_ONLY.vin, mc: { build_sheet: usable }, answers: { strict: { status: 200, body: FACTS_ONLY } } });
    const { body } = await call(w.vin);
    expect(body.factory_data).toMatchObject({ usable: false, saved: false, persisted: false, reason: "facts_only" });
    const mc = mcOf(w.db);
    expect(mc.specs_last_outcome).toMatchObject({ code: "facts_only" });
    expect(mc.build_sheet).toEqual(usable);

    const empty = setup({ vin: FACTS_ONLY.vin, answers: { strict: { status: 200, body: FACTS_ONLY } } });
    await call(empty.vin);
    expect(mcOf(empty.db).build_sheet).toMatchObject({ sticker_sufficient: false, source_snapshot: { capture_status: "stored" } });
  });

  it("reuse_saved rebuilds a stale sheet from the best saved response with no provider call", async () => {
    const w = setup({ mc: { build_sheet: QX80_OLD_SHEET }, snapshots: [QX80_SNAPSHOT_CA, QX80_SNAPSHOT_US], answers: {} });
    const { body } = await call(w.vin, { reuse_saved: true });
    expect(w.fetchSpy).not.toHaveBeenCalled();
    expect(body).toMatchObject({ ok: true, reused: "snapshot", factory_data: { usable: true, saved: true, persisted: true, source: "snapshot" } });
    expect((mcOf(w.db).build_sheet as Row).source_snapshot).toMatchObject({ id: "snap-us-0906", capture_status: "legacy_unknown" });
  });
});
