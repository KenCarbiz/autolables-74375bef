export interface StockSources {
  fileStock?: string | null;
  listingStock?: string | null;
  marketStock?: string | null;
}

const clean = (s: unknown) => (typeof s === "string" ? s.trim() : "");

// Inventory shows the rooftop's vehicle file stock first, so every print path
// must resolve the same order or one surface says "no stock" while another shows it.
export function canonicalStockNumber(src: StockSources): string | null {
  return clean(src.fileStock) || clean(src.listingStock) || clean(src.marketStock) || null;
}

export function stockMissingReason(stock: string | null, vin: string | null): string | null {
  if (!clean(vin)) return "This vehicle has no VIN, so a stock label cannot be printed.";
  if (!stock) return "No stock number is recorded for this VIN at this rooftop. Add it on the vehicle file, then print by stock.";
  return null;
}
