// Reads the facts that decide whether a listing is primary inventory, the
// only inventory automatic factory-sticker generation may buy a decode for.
// The rule itself is pure (factorySticker/lib/autoGeneration.ts). Any read
// error answers "not primary": an undecidable read must never become spend.
import { decideInventoryScope, type InventoryScope } from "./factorySticker/lib/autoGeneration.ts";

// deno-lint-ignore no-explicit-any
type Admin = any;

interface StoreRow { id: string; is_primary_inventory_store?: boolean | null; status?: string | null }

const asStore = (s: StoreRow | null | undefined) =>
  s?.id ? { id: s.id, isPrimary: s.is_primary_inventory_store === true, active: String(s.status ?? "active") === "active" } : null;

export async function loadInventoryScope(
  admin: Admin, tenantId: string,
  listing: { vin?: string | null; owning_store_id?: string | null; archived_at?: string | null; status?: string | null },
): Promise<InventoryScope> {
  const unreadable: InventoryScope = { primary: false, scope: "inactive_store", storeId: null };
  try {
    let owningStore = null;
    if (listing.owning_store_id) {
      const { data, error } = await admin.from("dealer_stores")
        .select("id, is_primary_inventory_store, status").eq("id", listing.owning_store_id).maybeSingle();
      if (error) return unreadable;
      owningStore = asStore(data as StoreRow | null) ?? { id: listing.owning_store_id, isPrimary: false, active: false };
    }
    let feedStore = null;
    const vin = String(listing.vin ?? "").toUpperCase().trim();
    if (!owningStore && vin) {
      const { data, error } = await admin.from("store_inventory")
        .select("store_id, presence, dealer_stores!inner(id, is_primary_inventory_store, status, tenant_id)")
        .eq("vin", vin).eq("dealer_stores.tenant_id", tenantId)
        .not("presence", "in", '("retired","transferred")').limit(5);
      if (error) return unreadable;
      const stores = ((data || []) as Array<{ dealer_stores?: StoreRow | null }>).map((r) => asStore(r.dealer_stores)).filter(Boolean);
      // A VIN any non-primary store carries is that store's car, not ours to pay for.
      feedStore = stores.find((s) => s && !s.isPrimary) ?? stores[0] ?? null;
    }
    return decideInventoryScope({
      listingArchived: !!listing.archived_at || listing.status === "archived",
      owningStore, feedStore,
    });
  } catch {
    return unreadable;
  }
}
