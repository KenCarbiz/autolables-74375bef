import type { AutospyTransport } from "../provider.ts";

// Contract-faithful local stand-in for GET /v2/dealerships/inventory, shaped
// like the provider's documented listing envelope (num_found + listings). No
// network. Used by tests and the local simulation only.

export interface MockListing { mc_rooftop_id: string; vin: string; price: number | null; msrp: number | null; model: string; trim: string; drivetrain?: string; last_seen_at: string; id?: string; inventory_type?: string }

export const mockVin = (tag: string, n: number) => {
  const alphabet = "ABCDEFGHJKLMNPRSTUVWXYZ0123456789";
  const t = [...tag.toUpperCase()].map((c) => (alphabet.includes(c) ? c : "X")).join("").slice(-6).padStart(6, "X");
  return `${t}${String(n).padStart(11, "0")}`;
};

export function fleet(rooftopProviderId: string, count: number, opts: { model?: string; trim?: string; price?: number; msrp?: number; seenAt?: string } = {}): MockListing[] {
  return Array.from({ length: count }, (_, i) => ({
    mc_rooftop_id: rooftopProviderId, vin: mockVin(`R${rooftopProviderId}`, i + 1), price: opts.price ?? 55000 + i, msrp: opts.msrp ?? 60000,
    model: opts.model ?? "QX60", trim: opts.trim ?? "LUXE", drivetrain: "AWD", last_seen_at: opts.seenAt ?? "2027-01-12T09:00:00.000Z",
  }));
}

export interface MockInventoryTransport extends AutospyTransport {
  calls: { path: string; params: Record<string, string> }[];
}

export function mockInventoryTransport(listings: MockListing[], behaviour: { failOnCall?: number; throwOnCall?: number; status?: number; totalDrift?: number } = {}): MockInventoryTransport {
  const calls: { path: string; params: Record<string, string> }[] = [];
  return {
    calls,
    async get(path, params) {
      calls.push({ path, params });
      if (behaviour.throwOnCall === calls.length) throw new Error("timeout");
      if (behaviour.failOnCall === calls.length) return { status: behaviour.status ?? 503, body: { message: "unavailable" } };
      const ids = (params.mc_rooftop_id ?? "").split(",");
      const all = listings.filter((l) => ids.includes(l.mc_rooftop_id));
      const start = Number(params.start), rows = Number(params.rows);
      const page = all.slice(start, start + rows).map((l) => ({
        id: l.id ?? `L-${l.mc_rooftop_id}-${l.vin}`, vin: l.vin, inventory_type: l.inventory_type ?? "new", mc_rooftop_id: l.mc_rooftop_id,
        price: l.price, msrp: l.msrp, last_seen_at: l.last_seen_at,
        build: { year: 2027, make: "INFINITI", model: l.model, trim: l.trim, drivetrain: l.drivetrain ?? "AWD" },
      }));
      const drift = calls.length > 1 ? behaviour.totalDrift ?? 0 : 0;
      return { status: 200, body: { num_found: all.length + drift, listings: page } };
    },
  };
}
