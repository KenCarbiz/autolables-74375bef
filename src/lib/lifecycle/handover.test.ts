import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { handoverRefusal, recordVehicleHandover } from "./handover";

beforeEach(() => rpc.mockReset());

describe("record_vehicle_handover client", () => {
  it("never calls the server without a receipt", async () => {
    expect(await recordVehicleHandover("a1", "   ")).toEqual({ ok: false, reason: expect.stringMatching(/receipt/i) });
    expect(await recordVehicleHandover("a1", "x".repeat(201))).toMatchObject({ ok: false });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sends the trimmed receipt and reports a replay", async () => {
    rpc.mockResolvedValue({ data: { ok: true, replayed: true, delivered_at: "2026-12-17T09:00:00Z" }, error: null });
    expect(await recordVehicleHandover("a1", " DR-1 ")).toEqual({ ok: true, replayed: true, deliveredAt: "2026-12-17T09:00:00Z" });
    expect(rpc).toHaveBeenCalledWith("record_vehicle_handover", { p_addendum_id: "a1", p_receipt_ref: "DR-1" });
  });

  it("turns each server refusal into the reason staff see", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "clearance_not_met" } });
    expect(await recordVehicleHandover("a1", "DR-1")).toEqual({ ok: false, reason: expect.stringMatching(/not cleared for delivery/) });
    expect(handoverRefusal("reconsent_required")).toMatch(/re-sign the current version/);
    expect(handoverRefusal("not_permitted")).toMatch(/role cannot/);
    expect(handoverRefusal("episode_closed")).toMatch(/earlier stay/);
    expect(handoverRefusal("network down")).toBe("The handover could not be recorded. Nothing was changed.");
  });

  it("never reports success on an unexpected answer", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await recordVehicleHandover("a1", "DR-1")).toMatchObject({ ok: false });
  });
});
