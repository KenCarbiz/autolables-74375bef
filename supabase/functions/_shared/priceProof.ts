// What a shopper may be told about where the advertised price came from, and
// whether a price may be printed at all when the last check disagreed.
//
// "verified" means a dated check of the dealer's own advertised listing matched
// the stored price (price_parse_status 'ok' with price_last_verified_at). A
// mismatch ('warning') is never shown as verified. Whether a mismatched price is
// still printed is the rooftop's policy: "show" keeps today's behaviour and
// labels the price unverified; "withhold" removes every price figure here, at
// the server, so the page falls into the existing Contact Dealer for Price path
// and no chart, comparison, payment or share card can rebuild the number.

type Bag = Record<string, unknown>;

export type PriceProofState = "verified" | "unverified" | "conflict" | "hidden";
export type PriceMismatchPolicy = "show" | "withhold";

export interface PublicPriceProof {
  state: PriceProofState;
  source_label: string | null;
  checked_at: string | null;
}

export const PRICE_PROOF_FIELD = "price_proof";

export const DEFAULT_PRICE_MISMATCH_POLICY: PriceMismatchPolicy = "show";

/** Row fields a withheld price must not leave the server with. */
export const WITHHELD_PRICE_FIELDS = [
  "price",
  "advertised_price_before_doc",
  "website_sale_price",
  "dealer_discount",
  "retail_cash",
  "value_history",
  "payment_estimate",
] as const;

export const PRICE_SOURCE_DEALER_LISTING = "Dealer's advertised price";
export const PRICE_SOURCE_INVENTORY_RECORD = "Dealer inventory record";

const positive = (v: unknown): boolean => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0;
};

const isoOrNull = (v: unknown): string | null =>
  typeof v === "string" && v.trim() && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : null;

const asPolicy = (v: unknown): PriceMismatchPolicy | null => (v === "show" || v === "withhold" ? v : null);

/**
 * The rooftop's effective mismatch policy. A per-store entry wins over the
 * tenant-wide value; anything unrecognised falls back to the default.
 */
export function resolvePriceMismatchPolicy(settings: unknown, storeId: unknown): PriceMismatchPolicy {
  const s = (settings && typeof settings === "object" ? settings : {}) as Bag;
  const byStore = s.price_mismatch_policy_by_store;
  if (byStore && typeof byStore === "object" && !Array.isArray(byStore) && typeof storeId === "string" && storeId) {
    const own = asPolicy((byStore as Bag)[storeId]);
    if (own) return own;
  }
  return asPolicy(s.price_mismatch_policy) ?? DEFAULT_PRICE_MISMATCH_POLICY;
}

function hasPublishablePrice(row: Bag): boolean {
  return positive(row.price) || positive(row.website_sale_price) || positive(row.advertised_price_before_doc);
}

/** The proof for a row, before any withholding. Pure; reads only the row. */
export function derivePriceProof(row: Bag, policy: PriceMismatchPolicy): PublicPriceProof {
  if (!hasPublishablePrice(row)) return { state: "hidden", source_label: null, checked_at: null };
  const status = typeof row.price_parse_status === "string" ? row.price_parse_status : null;
  const fromListing = typeof row.price_source_url === "string" && row.price_source_url.trim() !== "";
  const source = fromListing ? PRICE_SOURCE_DEALER_LISTING : PRICE_SOURCE_INVENTORY_RECORD;
  if (status === "warning") {
    return policy === "withhold"
      ? { state: "conflict", source_label: null, checked_at: null }
      : { state: "unverified", source_label: source, checked_at: null };
  }
  const checkedAt = isoOrNull(row.price_last_verified_at);
  if (status === "ok" && checkedAt && fromListing) return { state: "verified", source_label: source, checked_at: checkedAt };
  return { state: "unverified", source_label: source, checked_at: null };
}

/**
 * Attach the proof to the row and, when the policy withholds a mismatched
 * price, remove every price figure. Mutates and returns the row.
 */
export function applyPriceProof(row: Bag, policy: PriceMismatchPolicy): Bag {
  const proof = derivePriceProof(row, policy);
  if (proof.state === "conflict") {
    for (const k of WITHHELD_PRICE_FIELDS) delete row[k];
    if (row.payment_estimator && typeof row.payment_estimator === "object") row.payment_estimator = { enabled: false };
  }
  row[PRICE_PROOF_FIELD] = proof;
  return row;
}

/** Narrow a shipped value back to the public shape; anything else is null. */
export function readPriceProof(v: unknown): PublicPriceProof | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const b = v as Bag;
  const state = b.state;
  if (state !== "verified" && state !== "unverified" && state !== "conflict" && state !== "hidden") return null;
  const source = typeof b.source_label === "string" && b.source_label ? b.source_label : null;
  const checked = state === "verified" ? isoOrNull(b.checked_at) : null;
  if (state === "verified" && !checked) return { state: "unverified", source_label: source, checked_at: null };
  return { state, source_label: state === "conflict" || state === "hidden" ? null : source, checked_at: checked };
}
