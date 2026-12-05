import { digest } from "../_shared/factorySticker/lib/market/hash.ts";
import { loadMarketPassInventory } from "./marketpassInventory.ts";

// deno-lint-ignore no-explicit-any
type Admin = any;
type Row = Record<string, unknown>;

export async function loadMarketPassSources(db: Admin, row: Row, settings: unknown) {
  const sellingStore = row.owning_store_id || row.store_id;
  const historyRead = row.tenant_id && sellingStore && typeof row.vin === "string"
    ? db.from("advertised_prices").select("captured_at, advertised_price")
      .eq("tenant_id", row.tenant_id).eq("store_id", sellingStore)
      .eq("vin", row.vin.toUpperCase()).eq("source_channel", "website")
      .gt("advertised_price", 0).order("captured_at", { ascending: false }).order("id").limit(60)
    : Promise.resolve({ data: [] });

  const [history, inventory] = await Promise.all([
    Promise.resolve(historyRead).catch(() => ({ data: [] })),
    loadMarketPassInventory(db, row, settings),
  ]);
  const rows = (Array.isArray(history.data) ? history.data : []) as Row[];
  const historyByDay = new Map<string, { captured_at: string; listing_price: number }>();
  for (const { captured_at, advertised_price } of rows) {
    if (typeof captured_at !== "string" || !Number.isFinite(Date.parse(captured_at))
      || typeof advertised_price !== "number" || !Number.isFinite(advertised_price) || advertised_price <= 0) continue;
    const day = captured_at.slice(0, 10);
    if (!historyByDay.has(day)) historyByDay.set(day, { captured_at, listing_price: advertised_price });
  }
  const observations = Array.from(historyByDay.values()).reverse();

  // AutoFilm checks this before using a cached MarketPASS. The public scope,
  // inventory, photo/price permissions and dated observations all affect it.
  return { observations, inventory, revision: digest({ observations, inventory }) };
}
