import { describe, expect, it, vi } from "vitest";
import { publicMarketPassPilot } from "../../../supabase/functions/public-listing-view/marketpassPilot";
import { loadMarketPassSources, pickPriceHistory } from "../../../supabase/functions/public-listing-view/marketpassSources";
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

  it("reads dated feed price changes first, one per day, and invalidates cached offers on revocation", async () => {
    const newest = { captured_at: "2026-11-22T13:20:00Z", advertised_price: 29000, source_channel: "feed", store_id: "" };
    const previous = { captured_at: "2026-11-21T14:30:00Z", advertised_price: 30000, source_channel: "feed", store_id: "" };
    const website = { captured_at: "2026-10-20T10:00:00Z", advertised_price: 31895, source_channel: "website", store_id: "store" };
    const query = { select: vi.fn(), eq: vi.fn(), in: vi.fn(), gt: vi.fn(), order: vi.fn(), limit: vi.fn() };
    Object.values(query).forEach((fn) => fn.mockReturnValue(query));
    query.limit.mockResolvedValue({ data: [newest, { ...newest, captured_at: "2026-11-22T05:00:00Z", advertised_price: 30000 }, previous, website] });
    const db = { from: vi.fn().mockReturnValue(query) };
    const inventory = { count: 1, items: [], emptyHeadline: null, emptyBody: null };
    vi.mocked(loadMarketPassInventory).mockResolvedValue(inventory);

    const first = await loadMarketPassSources(db, vehicle, {});
    expect(query.eq).toHaveBeenCalledWith("tenant_id", "tenant");
    expect(query.eq).toHaveBeenCalledWith("vin", vehicle.vin);
    expect(query.in).toHaveBeenCalledWith("source_channel", ["feed", "website"]);
    expect(first.historyChannel).toBe("feed");
    // The website row is a different measurement and never joins the feed line.
    expect(first.observations).toEqual([
      { captured_at: previous.captured_at, listing_price: 30000 },
      { captured_at: newest.captured_at, listing_price: 29000 },
    ]);
    expect((await loadMarketPassSources(db, vehicle, {})).revision).toBe(first.revision);
    vi.mocked(loadMarketPassInventory).mockResolvedValue({ ...inventory, count: 0 });
    expect((await loadMarketPassSources(db, vehicle, {})).revision).not.toBe(first.revision);
  });
});

describe("price history channel choice", () => {
  const row = (at: string, price: number, channel: string, store = "") => ({ captured_at: at, advertised_price: price, source_channel: channel, store_id: store });
  it("falls back to the selling store's website checks only when the feed has fewer than two days", () => {
    const rows = [row("2026-10-29T07:00:00Z", 41000, "website", "store"), row("2026-10-20T07:00:00Z", 41500, "website", "store"),
      row("2026-10-25T07:00:00Z", 39000, "website", "other-store"), row("2026-11-13T04:00:00Z", 40105, "feed")];
    const h = pickPriceHistory(rows, "store");
    expect(h.channel).toBe("website");
    expect(h.observations.map((o) => o.listing_price)).toEqual([41500, 41000]);
  });
  it("never invents a point: one observation stays one point, none stays empty", () => {
    expect(pickPriceHistory([row("2026-11-13T04:00:00Z", 40105, "feed")], "store")).toEqual({ channel: "feed", observations: [{ captured_at: "2026-11-13T04:00:00Z", listing_price: 40105 }] });
    expect(pickPriceHistory([], "store")).toEqual({ channel: null, observations: [] });
    expect(pickPriceHistory([row("bad", 1, "feed"), row("2026-11-13T04:00:00Z", 0, "feed"), row("2026-11-14T04:00:00Z", 100, "crawl")], "s").observations).toEqual([]);
  });
  it("every chart point is a dated observation from the live 2026 QX60 feed rows", () => {
    const live = [row("2026-11-22T03:08:11Z", 52894, "feed"), row("2026-11-13T05:08:17Z", 54894, "feed"),
      row("2026-10-27T22:49:58Z", 59999, "website", "s"), row("2026-09-09T01:02:49Z", 56894, "feed")];
    const h = pickPriceHistory(live, "s");
    expect(h.observations).toEqual([
      { captured_at: "2026-09-09T01:02:49Z", listing_price: 56894 },
      { captured_at: "2026-11-13T05:08:17Z", listing_price: 54894 },
      { captured_at: "2026-11-22T03:08:11Z", listing_price: 52894 },
    ]);
  });
});
