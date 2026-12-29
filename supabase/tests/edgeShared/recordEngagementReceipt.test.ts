import { describe, expect, it } from "vitest";
import {
  cleanEventId, ingestKey, resolveVehicle, summarizeBatch, type EventResult, type ResolvedListing,
} from "../../functions/record-engagement/receipt";

const L = (id: string, tenant: string, store: string | null, vin = "1HGCM82633A004352"): ResolvedListing =>
  ({ id, tenant_id: tenant, store_id: store, vin, stock_number: null });

describe("resolveVehicle", () => {
  const a = L("id-a", "t1", "s1");
  const b = L("id-b", "t2", "s2");
  const byId = new Map([[a.id, a], [b.id, b]]);
  const byVin = new Map([["1HGCM82633A004352", [a, b]]]);

  it("never picks one rooftop for a VIN that two rooftops carry", () => {
    expect(resolveVehicle({ vin: a.vin }, byId, byVin)).toEqual({ ok: false, reason: "ambiguous_vehicle" });
  });
  it("accepts a VIN when the client's own store claim leaves exactly one rooftop", () => {
    expect(resolveVehicle({ vin: a.vin, store_id: "s2" }, byId, byVin)).toEqual({ ok: true, listing: b });
  });
  it("uses the vehicle id and does not fall back to a VIN when the id is unknown", () => {
    expect(resolveVehicle({ vehicle_id: "nope", vin: a.vin }, byId, byVin)).toEqual({ ok: false, reason: "vehicle_not_resolved" });
  });
  it("refuses an id whose VIN disagrees", () => {
    expect(resolveVehicle({ vehicle_id: "id-a", vin: "2HGCM82633A004353" }, byId, byVin)).toEqual({ ok: false, reason: "vehicle_mismatch" });
  });
  it("resolves a unique VIN", () => {
    const only = new Map([["1HGCM82633A004352", [a]]]);
    expect(resolveVehicle({ vin: a.vin }, byId, only)).toEqual({ ok: true, listing: a });
  });
});

describe("ingestKey", () => {
  it("is scoped by tenant and vehicle from the listing, not the client", () => {
    const k1 = ingestKey(L("v", "t1", null), "sess", "evt-12345678");
    const k2 = ingestKey(L("v", "t2", null), "sess", "evt-12345678");
    expect(k1).not.toBe(k2);
    expect(ingestKey(L("v", "t1", null), "sess", "evt-12345678")).toBe(k1);
  });
  it("rejects malformed event ids", () => {
    expect(cleanEventId("short")).toBeNull();
    expect(cleanEventId("a b c d e f g h")).toBeNull();
    expect(cleanEventId("3f2b8c1e-5d4a-4e6f-9a1b-7c8d9e0f1a2b")).not.toBeNull();
  });
});

describe("summarizeBatch", () => {
  const s: EventResult = { eventId: "a", outcome: "stored" };
  const d: EventResult = { eventId: "b", outcome: "duplicate_confirmed" };
  const x: EventResult = { eventId: "c", outcome: "rejected", reason: "vehicle_not_resolved" };
  const p: EventResult = { eventId: "d", outcome: "suppressed_by_policy" };

  it("says stored only when every event is kept", () => {
    expect(summarizeBatch([s]).body).toMatchObject({ outcome: "stored", event_stored: true });
    expect(summarizeBatch([s, d]).body).toMatchObject({ outcome: "stored", event_stored: true });
  });
  it("reports a verified duplicate as such", () => {
    expect(summarizeBatch([d]).body).toMatchObject({ outcome: "duplicate_confirmed", duplicate: true, event_stored: true });
  });
  it("reports a mixed batch as partial and not stored", () => {
    const r = summarizeBatch([s, x]);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ outcome: "partial", event_stored: false });
  });
  it("refuses a batch with nothing keepable with 422", () => {
    expect(summarizeBatch([x]).status).toBe(422);
    expect(summarizeBatch([]).status).toBe(422);
  });
  it("reports suppression without claiming storage", () => {
    expect(summarizeBatch([p]).body).toMatchObject({ outcome: "suppressed_by_policy", suppressed: true, event_stored: false });
  });
  it("never leaks why a vehicle was refused beyond a generic reason", () => {
    expect(JSON.stringify(summarizeBatch([x]).body)).not.toContain("ambiguous");
  });
});
