import { describe, expect, it, vi } from "vitest";
import { publicMarketPassPilot } from "../../../supabase/functions/public-listing-view/marketpassPilot";
import { loadMarketPassSources } from "../../../supabase/functions/public-listing-view/marketpassSources";
import { loadMarketPassInventory } from "../../../supabase/functions/public-listing-view/marketpassInventory";

vi.mock("../../../supabase/functions/public-listing-view/marketpassInventory", () => ({
  loadMarketPassInventory: vi.fn(),
}));
const vehicle = { vin: "3PCAJ5FB9PF120639", status: "published", tenant_id: "tenant", store_id: "store" };

describe("MarketPASS rollout", () => {
  const pilot = { marketpass_public_pilot: { vin: vehicle.vin.toLowerCase(), layout: "04-scenic", theme: "dark" } };
  it("only enables the selected published VIN and honors the kill switch", () => {
    expect(publicMarketPassPilot(pilot, vehicle)).toEqual({ layout: "04-scenic", theme: "dark" });
    expect(publicMarketPassPilot({}, vehicle)).toBeNull();
    expect(publicMarketPassPilot(pilot, { ...vehicle, vin: "3PCAJ5FB9PF120640" })).toBeNull();
    expect(publicMarketPassPilot(pilot, { ...vehicle, status: "draft" })).toBeNull();
    expect(publicMarketPassPilot(pilot, { ...vehicle, archived_at: "2026-12-01" })).toBeNull();
    expect(publicMarketPassPilot({ ...pilot, passport_kill_switch: true }, vehicle)).toBeNull();
  });

  it("uses the selling store's last dated observation per day and invalidates cached offers on revocation", async () => {
    const newest = { captured_at: "2026-11-22T13:20:00Z", advertised_price: 29000 };
    const previous = { captured_at: "2026-11-21T14:30:00Z", advertised_price: 30000 };
    const query = { select: vi.fn(), eq: vi.fn(), gt: vi.fn(), order: vi.fn(), limit: vi.fn() };
    Object.values(query).forEach((fn) => fn.mockReturnValue(query));
    query.limit.mockResolvedValue({ data: [newest, { ...newest, captured_at: "2026-11-22T05:00:00Z", advertised_price: 30000 }, previous] });
    const db = { from: vi.fn().mockReturnValue(query) };
    const inventory = { count: 1, items: [], emptyHeadline: null, emptyBody: null };
    vi.mocked(loadMarketPassInventory).mockResolvedValue(inventory);

    const first = await loadMarketPassSources(db, vehicle, {});
    expect(query.eq).toHaveBeenCalledWith("tenant_id", "tenant");
    expect(query.eq).toHaveBeenCalledWith("store_id", "store");
    expect(query.eq).toHaveBeenCalledWith("vin", vehicle.vin);
    expect(query.eq).toHaveBeenCalledWith("source_channel", "website");
    expect(first.observations).toEqual([
      { captured_at: previous.captured_at, listing_price: 30000 },
      { captured_at: newest.captured_at, listing_price: 29000 },
    ]);
    expect((await loadMarketPassSources(db, vehicle, {})).revision).toBe(first.revision);
    vi.mocked(loadMarketPassInventory).mockResolvedValue({ ...inventory, count: 0 });
    expect((await loadMarketPassSources(db, vehicle, {})).revision).not.toBe(first.revision);
  });
});
