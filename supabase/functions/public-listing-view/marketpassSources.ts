import { digest } from "../_shared/factorySticker/lib/market/hash.ts";
import { loadMarketPassInventory } from "./marketpassInventory.ts";

// deno-lint-ignore no-explicit-any
type Admin = any;
type Row = Record<string, unknown>;

export type PriceHistoryChannel = "feed" | "website";
export interface PriceObservation { captured_at: string; listing_price: number }

/**
 * One dated observation per day from ONE channel. The two channels measure
 * different things (marketcheck-sync writes a feed row only when the feed
 * price changes; the website crawl writes what the VDP showed, which can
 * carry a different fee treatment), so a line never mixes them. The feed is
 * preferred: it is still written every sync, while the website crawl has been
 * paused since 2026-10-29. Feed rows carry no store (the sync writes ""), so
 * they are read by tenant and VIN; website rows stay scoped to the selling store.
 */
export function pickPriceHistory(rows: Row[], sellingStore: string): { channel: PriceHistoryChannel | null; observations: PriceObservation[] } {
  const byChannel: Record<PriceHistoryChannel, Map<string, PriceObservation>> = { feed: new Map(), website: new Map() };
  for (const r of rows) {
    const channel = r.source_channel === "feed" ? "feed" : r.source_channel === "website" ? "website" : null;
    if (!channel) continue;
    if (channel === "website" && String(r.store_id ?? "") !== sellingStore) continue;
    const { captured_at, advertised_price } = r;
    const price = typeof advertised_price === "string" ? Number(advertised_price) : advertised_price;
    if (typeof captured_at !== "string" || !Number.isFinite(Date.parse(captured_at))
      || typeof price !== "number" || !Number.isFinite(price) || price <= 0) continue;
    const day = captured_at.slice(0, 10);
    // Rows arrive newest first: the first row seen for a day is its last observation.
    if (!byChannel[channel].has(day)) byChannel[channel].set(day, { captured_at, listing_price: price });
  }
  const series = (c: PriceHistoryChannel) => Array.from(byChannel[c].values()).reverse();
  const feed = series("feed");
  const website = series("website");
  const channel: PriceHistoryChannel | null = feed.length >= 2 ? "feed" : website.length >= 2 ? "website"
    : feed.length ? "feed" : website.length ? "website" : null;
  return { channel, observations: channel === "feed" ? feed : channel === "website" ? website : [] };
}

export async function loadMarketPassSources(db: Admin, row: Row, settings: unknown) {
  const sellingStore = String(row.owning_store_id || row.store_id || "");
  const historyRead = row.tenant_id && typeof row.vin === "string"
    ? db.from("advertised_prices").select("captured_at, advertised_price, source_channel, store_id")
      .eq("tenant_id", row.tenant_id).eq("vin", row.vin.toUpperCase())
      .in("source_channel", ["feed", "website"])
      .gt("advertised_price", 0).order("captured_at", { ascending: false }).order("id").limit(120)
    : Promise.resolve({ data: [] });

  const [history, inventory] = await Promise.all([
    Promise.resolve(historyRead).catch(() => ({ data: [] })),
    loadMarketPassInventory(db, row, settings),
  ]);
  const rows = (Array.isArray(history.data) ? history.data : []) as Row[];
  const { channel, observations } = pickPriceHistory(rows, sellingStore);

  // AutoFilm checks this before using a cached MarketPASS. The public scope,
  // inventory, photo/price permissions and dated observations all affect it.
  return { observations, historyChannel: channel, inventory, revision: digest({ observations, channel, inventory }) };
}
