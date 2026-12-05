import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveFactoryData, type DecodeAnswer } from "../../../supabase/functions/_shared/factoryDataResolver";
import { fakeAdmin as strictAdmin } from "./__fixtures__/fakeAdmin";
import { NEOVIN_PARSER_VERSION } from "../../../supabase/functions/_shared/neovinExtract";
import { QX80_PARTIAL_BUILD_SPECS, FACTS_ONLY } from "../../../supabase/functions/_shared/__fixtures__/neovinResponses";
import {
  LISTING_ID, OTHER_TENANT, QX80_OLD_SHEET, QX80_SNAPSHOT_CA, QX80_SNAPSHOT_US, QX80_VIN, TENANT,
} from "./__fixtures__/neovinRecovery";

const SHEET = { packages: [{ name: "Essential Package", contents: [] }], options: [], key_features: {}, standard: {}, generic: false, pricing: { base_msrp: 41000 } };
// A saved response is only ever rebuilt onto a listing whose VIN it names.
const SNAP_PAYLOAD = { vin: "JN1EV7AR9JM433665", options_packages: [{ name: "Sensory Package", msrp: 2000, options: ["Bose audio"] }], msrp: 41000, base_msrp: 39000, year: 2018, make: "INFINITI", model: "Q50" };
const NOW = Date.parse("2026-12-01T12:00:00Z");

type Row = Record<string, unknown>;
interface World {
  listing: Row;
  snapshots?: Row[];
  stores?: Row[];
  storeInventory?: Row[];
  failListingWrite?: boolean;
  dropListingWrite?: boolean;
}

function fakeAdmin(w: World) {
  const writes: Row[] = [];
  const admin = {
    writes,
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let pendingUpdate: Row | null = null;
      const rows = (): Row[] => {
        if (table === "vehicle_listings") return [w.listing];
        if (table === "neovin_snapshots") return w.snapshots ?? [];
        if (table === "dealer_stores") return w.stores ?? [];
        if (table === "store_inventory") return w.storeInventory ?? [];
        return [];
      };
      const run = () => {
        if (pendingUpdate) {
          writes.push(pendingUpdate);
          if (w.failListingWrite) return { data: null, error: { message: "write refused" } };
          if (!w.dropListingWrite) Object.assign(w.listing, pendingUpdate);
          return { data: null, error: null };
        }
        const matched = rows().filter((r) => filters.every(([k, v]) => k.includes(".") || r[k] === undefined || r[k] === v));
        return { data: matched, error: null };
      };
      const q: Record<string, unknown> = {
        select: () => q, order: () => q, limit: () => q, not: () => q,
        eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
        update: (patch: Row) => { pendingUpdate = patch; return q; },
        maybeSingle: async () => { const r = run(); return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error }; },
        then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
      };
      return q;
    },
  };
  return admin;
}

const listing = (mc: Row = {}, extra: Row = {}): Row => ({ id: "l1", tenant_id: "t1", vin: "JN1EV7AR9JM433665", mc_attributes: mc, owning_store_id: null, archived_at: null, ...extra });
const answer = (data: unknown): DecodeAnswer => ({ ok: true, status: 200, data });
const input = (w: World, mode: "manual" | "auto" | "none", fetchDecode = vi.fn(async () => answer({ ok: false, error: "budget_denied", retryable: true }))) =>
  ({ tenantId: "t1", vehicleId: "l1", vin: "JN1EV7AR9JM433665", listing: { ...w.listing }, mode, fetchDecode, nowMs: NOW });

describe("factory data resolves in the owner's order and is verified on the listing", () => {
  it("reuses a saved sheet on the exact listing without asking MarketCheck", async () => {
    const w: World = { listing: listing({ build_sheet: SHEET }) };
    const inp = input(w, "auto");
    const r = await resolveFactoryData(fakeAdmin(w), inp);
    expect(r).toMatchObject({ source: "listing", fetched: false, blocker: null });
    expect(inp.fetchDecode).not.toHaveBeenCalled();
  });

  it("recovers from the saved NeoVIN snapshot before buying a decode", async () => {
    const w: World = {
      listing: listing({ build_sheet: { ...SHEET, generic: true } }),
      snapshots: [{ tenant_id: "t1", vin: "JN1EV7AR9JM433665", endpoint: "/v2/decode/car/neovin/JN1EV7AR9JM433665/specs", payload: SNAP_PAYLOAD }],
    };
    const inp = input(w, "auto");
    const r = await resolveFactoryData(fakeAdmin(w), inp);
    expect(inp.fetchDecode).not.toHaveBeenCalled();
    expect(r).toMatchObject({ source: "snapshot", blocker: null, fetched: false });
    expect((w.listing.mc_attributes as Row).specs_source).toBe("neovin");
  });

  it("a snapshot that cannot be written to the listing is a failed persistence, not success", async () => {
    const w: World = {
      listing: listing({}),
      snapshots: [{ endpoint: "/v2/decode/car/neovin/X/specs", payload: SNAP_PAYLOAD }],
      failListingWrite: true,
    };
    const r = await resolveFactoryData(fakeAdmin(w), input(w, "none"));
    expect(r).toMatchObject({ source: null, sheet: null, blocker: { code: "persist_failed" } });
    expect(r.blocker?.detail).toMatch(/write refused/);
  });

  it("saved-data-only mode never buys and names the missing data", async () => {
    const w: World = { listing: listing({}) };
    const inp = input(w, "none");
    const r = await resolveFactoryData(fakeAdmin(w), inp);
    expect(inp.fetchDecode).not.toHaveBeenCalled();
    expect(r.blocker?.code).toBe("missing_factory_data");
  });
});

describe("automatic decodes: primary inventory only, refusals stay retryable and uncounted", () => {
  it("HTTP 200 with ok:false is a named refusal, not an attempt", async () => {
    const w: World = { listing: listing({}) };
    const fetchDecode = vi.fn(async () => answer({ ok: false, error: "store_policy_denied", policy_reason: "feed_only", retryable: true }));
    const r = await resolveFactoryData(fakeAdmin(w), input(w, "auto", fetchDecode));
    expect(fetchDecode).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ fetched: true, sheet: null, blocker: { code: "policy_denied" }, decodeVerdict: { status: "parked" } });
    expect((w.listing.mc_attributes as Row).specs_attempts).toBeUndefined();
  });

  it("HTTP 200 with no sheet counts toward the cap and starts the cooldown", async () => {
    const w: World = { listing: listing({}) };
    const fetchDecode = vi.fn(async () => answer({ ok: true, buildSheet: null, factory_data: { usable: false, saved: false } }));
    const r = await resolveFactoryData(fakeAdmin(w), input(w, "auto", fetchDecode));
    expect(r.blocker?.code).toBe("missing_factory_data");
    expect((w.listing.mc_attributes as Row).specs_attempts).toBe(1);
    expect((w.listing.mc_attributes as Row).specs_attempted_at).toBe(new Date(NOW).toISOString());
    const again = await resolveFactoryData(fakeAdmin(w), input(w, "auto", fetchDecode));
    expect(fetchDecode).toHaveBeenCalledTimes(1);
    expect(again).toMatchObject({ fetched: false, blocker: { code: "missing_factory_data" } });
  });

  it("a decode that claims success but did not land is a failed persistence", async () => {
    const w: World = { listing: listing({}) };
    const fetchDecode = vi.fn(async () => answer({ ok: true, factory_data: { usable: true, saved: true, source: "provider" } }));
    const r = await resolveFactoryData(fakeAdmin(w), input(w, "auto", fetchDecode));
    expect(r).toMatchObject({ sheet: null, blocker: { code: "persist_failed" }, decodeVerdict: { code: "persist_failed" } });
  });

  it("a decode that lands is verified on the listing itself", async () => {
    const w: World = { listing: listing({}) };
    const fetchDecode = vi.fn(async () => {
      w.listing.mc_attributes = { ...(w.listing.mc_attributes as Row), build_sheet: SHEET };
      return answer({ ok: true, factory_data: { usable: true, saved: true, source: "provider", listing_id: "l1" } });
    });
    const r = await resolveFactoryData(fakeAdmin(w), input(w, "auto", fetchDecode));
    expect(r).toMatchObject({ source: "provider", blocker: null, decodeVerdict: { status: "succeeded" } });
  });

  it("a transient failure parks, then a later pass recovers to one sheet", async () => {
    const w: World = { listing: listing({}) };
    const timeout = vi.fn(async (): Promise<DecodeAnswer> => { throw new Error("aborted after 70s"); });
    const first = await resolveFactoryData(fakeAdmin(w), input(w, "auto", timeout));
    expect(first).toMatchObject({ blocker: { code: "timeout" }, decodeVerdict: { status: "parked" } });
    const ok = vi.fn(async () => {
      w.listing.mc_attributes = { ...(w.listing.mc_attributes as Row), build_sheet: SHEET };
      return answer({ ok: true, factory_data: { usable: true, saved: true } });
    });
    const later = await resolveFactoryData(fakeAdmin(w), { ...input(w, "auto", ok), nowMs: NOW + 25 * 3600_000 });
    expect(later.source).toBe("provider");
    const third = await resolveFactoryData(fakeAdmin(w), input(w, "auto", ok));
    expect(third.source).toBe("listing");
    expect(ok).toHaveBeenCalledTimes(1);
  });

  it("a secondary or shared store's VIN never starts the paid workflow", async () => {
    const own: World = { listing: listing({}, { owning_store_id: "s2" }), stores: [{ id: "s2", is_primary_inventory_store: false, status: "active" }] };
    const f1 = vi.fn(async () => answer({ ok: true }));
    expect(await resolveFactoryData(fakeAdmin(own), input(own, "auto", f1))).toMatchObject({ fetched: false, blocker: { code: "not_primary_inventory" } });
    const shared: World = { listing: listing({}), storeInventory: [{ vin: "JN1EV7AR9JM433665", presence: "present", dealer_stores: { id: "s3", is_primary_inventory_store: false, status: "active", tenant_id: "t1" } }] };
    expect(await resolveFactoryData(fakeAdmin(shared), input(shared, "auto", f1))).toMatchObject({ blocker: { code: "not_primary_inventory" } });
    expect(f1).not.toHaveBeenCalled();
  });

  it("a primary store's VIN may buy a decode", async () => {
    const w: World = { listing: listing({}, { owning_store_id: "p1" }), stores: [{ id: "p1", is_primary_inventory_store: true, status: "active" }] };
    const f = vi.fn(async () => answer({ ok: false, error: "budget_denied", retryable: true }));
    expect(await resolveFactoryData(fakeAdmin(w), input(w, "auto", f))).toMatchObject({ fetched: true, blocker: { code: "budget_denied" } });
  });

  it("overlapping passes: the second sees the first one's sheet and buys nothing", async () => {
    const w: World = { listing: listing({}) };
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const f = vi.fn(async () => {
      await gate;
      w.listing.mc_attributes = { ...(w.listing.mc_attributes as Row), build_sheet: SHEET };
      return answer({ ok: true, factory_data: { usable: true, saved: true } });
    });
    const a = resolveFactoryData(fakeAdmin(w), input(w, "auto", f));
    release();
    await a;
    const b = await resolveFactoryData(fakeAdmin(w), input(w, "auto", f));
    expect(b.source).toBe("listing");
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe("stale saved sheets are rebuilt from the saved response, never re-bought", () => {
  afterEach(() => vi.unstubAllGlobals());
  type R = Record<string, unknown>;
  const qx80World = (mc: R, snapshots: R[] = [QX80_SNAPSHOT_CA, QX80_SNAPSHOT_US]) => ({
    vehicle_listings: [{ id: LISTING_ID, tenant_id: TENANT, vin: QX80_VIN, owning_store_id: null, archived_at: null, mc_attributes: mc }],
    neovin_snapshots: snapshots,
  });
  const qx80Input = (db: { vehicle_listings: R[] }, mode: "manual" | "auto" | "none", fetchDecode = vi.fn(async (): Promise<DecodeAnswer> => answer({ ok: false, error: "budget_denied" }))) => ({
    tenantId: TENANT, vehicleId: LISTING_ID, vin: QX80_VIN, listing: { ...db.vehicle_listings[0] }, mode, fetchDecode, nowMs: NOW,
  });

  it("an old-parser sheet is rebuilt from the saved US response with zero fetch calls", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const db = qx80World({ build_sheet: QX80_OLD_SHEET });
    const inp = qx80Input(db, "auto");
    const r = await resolveFactoryData(strictAdmin(db), inp);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(inp.fetchDecode).not.toHaveBeenCalled();
    expect(r).toMatchObject({ source: "snapshot", fetched: false, blocker: null, evidence: { snapshot_id: "snap-us-0906", parser_version: NEOVIN_PARSER_VERSION } });
    const mc = db.vehicle_listings[0].mc_attributes as R;
    expect(mc.build_sheet).toMatchObject({ parser_version: NEOVIN_PARSER_VERSION, source_snapshot: { id: "snap-us-0906" }, pricing: { base_msrp: 94590 } });
    expect(mc.decoded_facts).toMatchObject({ source_snapshot_id: "snap-us-0906" });
    expect(r.sheet).toEqual(mc.build_sheet);
  });

  it("another tenant's response for the same VIN is never read, and every query is tenant-scoped", async () => {
    const foreign = { ...QX80_SNAPSHOT_US, id: "foreign", tenant_id: OTHER_TENANT, payload: { ...QX80_PARTIAL_BUILD_SPECS, msrp: "1" } };
    const db = qx80World({ build_sheet: QX80_OLD_SHEET }, [foreign, QX80_SNAPSHOT_CA]);
    const admin = strictAdmin(db);
    const r = await resolveFactoryData(admin, qx80Input(db, "none"));
    expect(r.evidence?.snapshot_id).not.toBe("foreign");
    expect((db.vehicle_listings[0].mc_attributes as R).build_sheet).not.toMatchObject({ pricing: { base_msrp: 1 } });
    for (const op of admin.log.filter((o) => o.table === "neovin_snapshots" || o.table === "vehicle_listings")) {
      expect(op.filters).toContainEqual(["eq", "tenant_id", TENANT]);
    }
  });

  it("keeps the usable old sheet when the rebuild cannot be written, and still buys nothing", async () => {
    const db = qx80World({ build_sheet: QX80_OLD_SHEET });
    const admin = strictAdmin(db, { update: () => ({ data: null, error: { message: "write refused" } }) });
    const inp = qx80Input(db, "auto");
    const r = await resolveFactoryData(admin, inp);
    expect(inp.fetchDecode).not.toHaveBeenCalled();
    expect(r).toMatchObject({ source: "listing", sheet: QX80_OLD_SHEET, blocker: null, evidence: { state: "persistence_failed" } });
  });

  it("carries reviewed overrides through the rebuild verbatim", async () => {
    const overrides = { reviewed_by: "u1", fields: { "options.E10.msrp": 695 } };
    const db = qx80World({ build_sheet: { ...QX80_OLD_SHEET, reviewed_overrides: overrides } });
    await resolveFactoryData(strictAdmin(db), qx80Input(db, "none"));
    expect(((db.vehicle_listings[0].mc_attributes as R).build_sheet as R).reviewed_overrides).toEqual(overrides);
  });

  it("a facts-only sheet is not a decoded build: the policy-gated decode still runs", async () => {
    const factsOnly = { ...QX80_OLD_SHEET, packages: [], options: [], key_features: {}, standard: {}, pricing: undefined, sticker_sufficient: false, parser_version: NEOVIN_PARSER_VERSION };
    const db = { vehicle_listings: [{ id: LISTING_ID, tenant_id: TENANT, vin: FACTS_ONLY.vin, owning_store_id: null, archived_at: null, mc_attributes: { build_sheet: factsOnly } }], neovin_snapshots: [] };
    const fetchDecode = vi.fn(async (): Promise<DecodeAnswer> => answer({ ok: false, error: "budget_denied", retryable: true }));
    const r = await resolveFactoryData(strictAdmin(db), { ...qx80Input(db, "manual", fetchDecode), vin: FACTS_ONLY.vin });
    expect(fetchDecode).toHaveBeenCalledTimes(1);
    expect(r.blocker?.code).toBe("budget_denied");
  });
});
