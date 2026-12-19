import { toCents, type Cents } from "./fiMath";

export interface SnapshotProduct {
  id: string;
  name: string;
  badge_type?: string | null;
  price?: number | null;
  price_in_advertised?: boolean;
}

export type ProductClass = "included" | "optional" | "added_to_price" | "mandatory_charge";

export interface ClassifiedProduct {
  id: string;
  name: string;
  priceCents: Cents;
  cls: ProductClass;
}

export const PRODUCT_CLASS_LABEL: Record<ProductClass, string> = {
  included: "Included in advertised price",
  optional: "Optional, customer elects",
  added_to_price: "Installed, charged separately, customer elects",
  mandatory_charge: "Mandatory charge",
};

// Same test as deal_item_is_doc_fee on the server.
export const isDocFee = (name: string) => /(doc|conveyance|processing fee|documentation)/i.test(name);

export function classifyProducts(products: SnapshotProduct[] | null | undefined): ClassifiedProduct[] {
  return (products || []).map((p) => {
    const priceCents = toCents(p.price ?? 0) ?? 0;
    let cls: ProductClass;
    if (isDocFee(p.name)) cls = "mandatory_charge";
    else if (p.badge_type === "optional") cls = "optional";
    else if (p.badge_type === "installed" && p.price_in_advertised === false) cls = "added_to_price";
    else cls = "included";
    return { id: String(p.id), name: p.name, priceCents, cls };
  });
}

export interface ElectionEvent {
  item_id: string;
  signer_type: "customer" | "cobuyer";
  decision: "accept" | "decline";
  decided_at: string;
}

/** Latest decision per item and signer; undecided when there is none. */
export function latestElections(events: ElectionEvent[] | null | undefined) {
  const out = new Map<string, { customer?: ElectionEvent; cobuyer?: ElectionEvent }>();
  for (const e of [...(events || [])].sort((a, b) => a.decided_at.localeCompare(b.decided_at))) {
    const cur = out.get(e.item_id) || {};
    cur[e.signer_type] = e;
    out.set(e.item_id, cur);
  }
  return out;
}
