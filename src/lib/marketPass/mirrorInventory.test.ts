import { describe, expect, it, vi } from "vitest";
import { loadMarketPassInventory } from "../../../supabase/functions/public-listing-view/marketpassInventory";

const home = "00000000-0000-4000-8000-000000000001";
const sister = "00000000-0000-4000-8000-000000000002";
const tenant = "00000000-0000-4000-8000-000000000003";
const subject = { tenant_id: tenant, store_id: home, vin: "3PCAJ5FB9PF120639", slug: "qx50", ymm: "2023 INFINITI QX50", condition: "cpo" };
const localCar = { ...subject, vin: "3PCAJ5FB9PF120640", slug: "local-qx50", price: 23000 };
const sisterCar = { ...localCar, store_id: sister, vin: "3PCAJ5FB9PF120641", slug: "sister-qx50", price: 25000 };

function mockStore(local: unknown[], additional: unknown[], shared: unknown[]) {
  const query = Object.fromEntries(["select", "eq", "is", "ilike", "neq", "order", "limit"].map((method) => [method, vi.fn()]));
  for (const fn of Object.values(query)) fn.mockReturnValue(query);
  const ownRead = vi.fn().mockResolvedValue({ data: local, error: null });
  const sisterRead = vi.fn().mockResolvedValue({ data: additional, error: null });
  const rpc = vi.fn().mockResolvedValue({ data: { enabled: true, vehicles: shared } });
  const db = { from: vi.fn(() => ({ ...query, or: ownRead, in: sisterRead })), rpc };
  // Match the fluent client shape while recording where each query terminates.
  for (const fn of Object.values(query)) fn.mockReturnValue({ ...query, or: ownRead, in: sisterRead });
  return { db: db as unknown as Parameters<typeof loadMarketPassInventory>[0], rpc, sisterRead, query };
}

describe("MarketPASS inventory offers", () => {
  it("keeps a single unpriced local match ahead of all sister inventory", async () => {
    const { db, rpc, query } = mockStore([{ ...localCar, ymm: "2024 INFINITI QX50 LUXE", trim: "LUXE", condition: "used", price: null }], [sisterCar], []);
    const result = await loadMarketPassInventory(db, subject, {});
    expect(result.items).toMatchObject([{ href: "/v/local-qx50", price: null }]);
    expect(query.eq).toHaveBeenCalledWith("status", "published");
    expect(query.eq).toHaveBeenCalledWith("tenant_id", tenant);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("on zero local matches uses only public sharing results and honors a hidden sister price", async () => {
    const { db, rpc, sisterRead } = mockStore([], [sisterCar, localCar], [{
      vin: sisterCar.vin, inventory_group: "additional", owning_store: { id: sister, name: "George Harte INFINITI" },
      price_status: "hidden", photo: null,
    }]);
    const result = await loadMarketPassInventory(db, subject, {});
    expect(rpc).toHaveBeenCalledWith("customer_group_inventory", expect.objectContaining({ p_slug: subject.slug, p_channel: "customer_room" }));
    expect(sisterRead).toHaveBeenCalledWith("vin", [sisterCar.vin]);
    expect(result.items).toMatchObject([{ ref: sisterCar.slug, price: null, image: null, detailLine: "George Harte INFINITI" }]);
    expect(result.items[0].href).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain("25000");
  });
});
