// ──────────────────────────────────────────────────────────────────────
// One row shape for every "here is the whole lot" answer.
//
// autofilm-feed named its fields one by one. It therefore shipped 140
// vehicles with no `make`, because nothing named `make` — and AutoFilm's
// inventory screens filter on `make IS NOT NULL`, so every one of those cars
// synced successfully and was then invisible and uncounted on every screen.
// The sync reported 140 written and every log looked clean. That is the exact
// failure mode a hand-picked projection produces: a field the feed forgot is
// indistinguishable from a vehicle that has no value for it.
//
// That lesson is kept: identity fields are set explicitly below and counted when
// missing. But the row itself is no longer allow-by-default. It goes out through
// the explicit allowlist in publicListingProjection.ts, because the same
// default shipped dealer-only market intelligence (price percentile, price-cut
// counts, fee internals, ref_price) to every consumer. LOT_FEED_DENY is kept as
// the record of what must never ship; the allowlist is what enforces it.
// ──────────────────────────────────────────────────────────────────────

// deno-lint-ignore-file no-explicit-any

import {
  deriveRecallView,
  type RecallRowInput,
} from "./factorySticker/lib/vehicleTruth/recallView.ts";
import { projectPublicListing } from "./publicListingProjection.ts";
import { applyPriceProof, resolvePriceMismatchPolicy } from "./priceProof.ts";

/** Never leaves the building. Everything else does. */
export const LOT_FEED_DENY = new Set([
  // Credential.
  "install_token",
  // Internal actors and operational notes — not a sister app's business and
  // never a customer's.
  "created_by", "assigned_agent_id",
  "recall_override_by", "recall_override_at", "recall_override_notes",
  "price_parse_notes",
  // Licensed or bulky provider payloads. Black Book is paid valuation data;
  // redistributing it to another product is a licensing question, and nothing
  // downstream renders any of these.
  //
  // recall_payload and history_payload are deliberately NOT here. They were,
  // and that was too strict: "no open recalls" and "one owner, no accidents
  // reported" are the most load-bearing things a salesperson says about a used
  // car, and the summary columns alone cannot support the claim. history_payload
  // is scrubbed rather than withheld — see scrubHistory.
  "blackbook", "mc_raw", "market_payload", "comparables",
]);

// ── The anonymous shopper's view of the same denylist ─────────────────
//
// public-listing-view answers /v/:slug for anyone on the internet off the same
// `SELECT *` row, and until now it deleted about fifteen fields it happened to
// think of. install_token was not one of them — the sole credential for the
// anon `install_proofs_upload` storage policy and for record_install_proof() —
// so every published and archived listing handed a working capability to
// whoever loaded the page. The same allow-by-default hazard the comment at the
// top of this file describes, pointed the other way: a column nobody
// remembered is indistinguishable from a column nobody needed to hide.
//
// So the public view derives its denylist from LOT_FEED_DENY rather than
// keeping a second one. A field added above is denied to the shopper too,
// with nothing to remember.

/**
 * The LOT_FEED_DENY members public-listing-view SANITIZES instead of dropping.
 *
 * These three are withheld from a sister app because redistributing a paid
 * valuation feed and a bulk provider payload is a licensing question — not
 * because they are secret. The customer passport is the surface they were
 * bought for: Market Intelligence and Market Comparison render the market
 * position, the price band and the comparable set, and those modules are part
 * of the locked /v/:slug spec. public-listing-view already reduces each one to
 * a shopper-safe projection before it ships (competitor identity, wholesale
 * numbers and cheaper-car counts stripped), so dropping them outright here
 * would blank approved modules to fix a leak that is not in them.
 *
 * Anything NOT named here is denied. Exempting a field is the deliberate act.
 */
const PUBLIC_VIEW_SANITIZED = new Set([
  "blackbook", "market_payload", "comparables",
]);

/** What must never reach an anonymous shopper. Derived, never hand-listed. */
export const PUBLIC_VIEW_DENY = new Set(
  [...LOT_FEED_DENY].filter((k) => !PUBLIC_VIEW_SANITIZED.has(k)),
);

/**
 * Listing history, minus other dealers' addresses.
 *
 * The payload is this VIN's own listing history, which for a used car includes
 * the stores that listed it before. The price and mileage timeline is exactly
 * what a talking point is made of; a live link to a competitor's VDP is not,
 * and putting one on a customer-facing page is an own goal. The dealer name
 * stays — it is provenance, and the timeline is meaningless without knowing a
 * change of hands happened.
 */
/**
 * The dealer's NMVTIS title attestation, minus who signed it.
 *
 * `vehicle_listings.title_verification` is a dealership business record and
 * the shopper is meant to see it: the passport's title check reads status and
 * the verified date off this object. What the shopper is not meant to see is
 * `verified_by`, the internal auth.users id of the employee who attested.
 *
 * This is an ALLOW-list on purpose. Every other payload on this row is
 * filtered by naming what to remove, which is why a column added later
 * arrives at an anonymous shopper by default. The attestation shape is fixed
 * by the migration that defines it, so here the safe direction is the other
 * one: a key nobody has thought about does not ship.
 */
const TITLE_VERIFICATION_PUBLIC = [
  "status",
  "verified_at",
  "source",
  "report_generated_at",
  "report_expires_at",
  "brand_note",
] as const;

// deno-lint-ignore no-explicit-any
export function scrubTitleVerification(payload: any): any {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const out: Record<string, unknown> = {};
  for (const k of TITLE_VERIFICATION_PUBLIC) {
    const v = (payload as Record<string, unknown>)[k];
    if (v !== undefined && v !== null) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

export function scrubHistory(payload: any, cap = 40): any {
  if (!payload || typeof payload !== "object") return null;
  const entries = Array.isArray(payload.entries) ? payload.entries : null;
  if (!entries) return payload;
  return {
    ...payload,
    entries: entries.slice(0, cap).map((e: any) => {
      if (!e || typeof e !== "object") return e;
      const { vdp_url: _dropped, ...rest } = e as Record<string, unknown>;
      return rest;
    }),
    entries_truncated: entries.length > cap ? entries.length - cap : 0,
  };
}

export const PASSPORT_BASE = "https://autolabels.io/v";

/** A page renders in a browser, so an http URL is a mixed-content block.
 *  Dropped rather than upgraded — guessing that a host serves TLS trades a
 *  blocked image for a broken one. */
export const httpsOnly = (u: unknown): string | null =>
  typeof u === "string" && /^https:\/\//i.test(u.trim()) ? u.trim() : null;

/** The row on vehicle_files that carries the discrete identity and the DMS
 *  stock number. vehicle_listings has neither as columns. */
export interface LotFeedFile {
  year?: string | number | null;
  make?: string | null;
  model?: string | null;
  trim?: string | null;
  stock_number?: string | null;
}

const str = (v: unknown): string | null => {
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
};

const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
};

/**
 * Discrete year / make / model — read, never parsed.
 *
 * marketcheck-sync composes `ymm` as [b.year, b.make, b.model].join(" ") from
 * the provider's build object, and writes those same three discretely to
 * vehicle_files and into mc_attributes. Both sources are real; the display
 * string is not one.
 *
 * Splitting `ymm` back apart is explicitly NOT done here. "2019 Acura TLX"
 * happens to split cleanly and "2026 Land Rover Range Rover Sport" does not,
 * and a make of "Land" is worse than a make of null: null is a gap a consumer
 * can see and count, while "Land" is a wrong answer it will act on.
 */
export function lotIdentity(row: any, file?: LotFeedFile | null) {
  const mc = (row?.mc_attributes || {}) as Record<string, unknown>;
  return {
    year: num(mc.year) ?? num(file?.year) ?? null,
    make: str(mc.make) ?? str(file?.make) ?? null,
    model: str(mc.model) ?? str(file?.model) ?? null,
  };
}

/** True when no source carries a discrete make. Counted in the response rather
 *  than left to be discovered as an empty screen. */
export const identityIncomplete = (row: any, file?: LotFeedFile | null): boolean =>
  !lotIdentity(row, file).make;

/**
 * A stable address for this vehicle's filed factory sticker.
 *
 * NOT the signed URL itself. The PDF lives in a private bucket and every
 * signature expires; storing one is what made published vehicles serve dead
 * links once it aged out. This address is permanent and resolves to a freshly
 * signed object on each visit, and public-document-asset re-checks on every
 * call that the document is still published.
 */
export const stickerResolverUrl = (supabaseUrl: string, slug: unknown): string | null => {
  if (!supabaseUrl || typeof slug !== "string" || !slug) return null;
  return `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/public-document-asset`
    + `?slug=${encodeURIComponent(slug)}&document_type=factory_sticker&asset_type=pdf&redirect=1`;
};

/** What the window sticker actually IS. A regenerated build record is not an
 *  original OEM-issued Monroney label and must never be labelled as one, so the
 *  kind travels with the URL rather than leaving the consumer to guess. */
export type WindowStickerKind = "oem" | "reproduction";

/**
 * The window sticker a consumer may link, and what it is.
 *
 * The OEM document wins when there is one: it is the genuine Monroney and its
 * URL is signed for five years. Otherwise, when this vehicle has a published
 * factory build record on file, the stable resolver above — 102 of Harte's 140
 * live vehicles have one filed, while the oem_sticker_url column is empty on
 * every single row, so reading that column alone reported "no window sticker"
 * for three quarters of the lot that has one.
 */
export function windowSticker(
  row: any,
  opts?: { supabaseUrl?: string; hasFactorySticker?: boolean },
): { url: string | null; kind: WindowStickerKind | null } {
  const oem = httpsOnly(row?.oem_sticker_url);
  if (oem) return { url: oem, kind: "oem" };
  if (opts?.hasFactorySticker) {
    const url = stickerResolverUrl(opts.supabaseUrl ?? "", row?.slug);
    if (url) return { url, kind: "reproduction" };
  }
  return { url: null, kind: null };
}

export const documentsUrl = (slug: unknown): string | null =>
  typeof slug === "string" && slug ? `${PASSPORT_BASE}/${slug}/documents` : null;

export const passportUrl = (slug: unknown): string | null =>
  typeof slug === "string" && slug ? `${PASSPORT_BASE}/${slug}` : null;

/** Photos are stored either as bare URL strings or as { url } objects. */
export const normalizePhotos = (photos: unknown): string[] =>
  Array.isArray(photos)
    ? photos
      .map((p: any) => (typeof p === "string" ? p : p?.url))
      .filter((u: unknown): u is string => typeof u === "string" && u.length > 0)
    : [];

/**
 * The listing row as it goes out: everything it has, minus the denylist, plus
 * the fields that are derived from a real source rather than invented.
 */
const SPEC_FIELDS = [
  "body_type", "vehicle_type", "doors", "std_seating",
  "engine", "engine_block", "engine_size", "cylinders", "powertrain_type",
  "fuel_type", "transmission", "drivetrain",
  "city_mpg", "highway_mpg",
  "overall_length", "overall_width", "overall_height",
  "made_in", "version",
] as const;

/** The provider's normalized manufacturing spec. Absent fields are omitted
 *  rather than sent as null, so a consumer can tell "not decoded" from
 *  "decoded as empty".
 *
 *  Read from mc_attributes first, which the sync spreads the whole build
 *  object into and rebuilds from the decode every night. mc_raw.build holds
 *  the same values but is not a durable home for them: the market-pricing job
 *  replaces that column outright with a price prediction, so on any given
 *  night whichever cars it wrote last have no build left. It is kept as a
 *  fallback per field, not as the source. */
export function specifications(row: any): Record<string, unknown> | null {
  const attrs = (row?.mc_attributes || {}) as Record<string, unknown>;
  const build = ((row?.mc_raw as Record<string, unknown> | undefined)?.build
    || {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const f of SPEC_FIELDS) {
    const v = attrs[f] ?? build[f];
    if (v === null || v === undefined || v === "") continue;
    out[f] = v;
  }
  return Object.keys(out).length ? out : null;
}

// ── Recall: two scopes on the wire, never one ─────────────────────────
//
// Both consumers of this module receive the listing row essentially as it is,
// so `recall_status = 'clear'` and `open_recall_count = 0` used to leave the
// building as facts about the car. They are neither: every recall answer in
// this database came from NHTSA's recallsByVehicle, which answers for a
// year/make/model, and on 74 of the pilot tenant's 130 active vehicles that
// answer was an unanswered HTTP 400 with a zero sitting beside it.
//
// A sister app and an anonymous shopper cannot see any of that, so the
// projection resolves it here: the two summary columns carry only what a
// VIN-level check actually established, and the full two-scope truth ships
// beside them under `recall`, with the model line's campaign context labelled
// as exactly that.
export function applyRecallProjection<T extends Record<string, unknown>>(row: T): T {
  const view = deriveRecallView(row as RecallRowInput);
  const out = row as Record<string, unknown>;
  out.recall = {
    vin: {
      state: view.vin.state,
      open_recall_count: view.vin.openCount,
      check_complete: view.vin.checkComplete,
      clear_claim_allowed: view.vin.clearClaimAllowed,
      source: view.vin.source,
      checked_at: view.vin.checkedAt,
      label: view.vin.label,
      detail: view.vin.detail,
    },
    model_campaign_context: view.model
      ? {
        state: view.model.state,
        campaign_count: view.model.campaignCount,
        source: view.model.source,
        checked_at: view.model.checkedAt,
        label: view.model.label,
        detail: view.model.detail,
      }
      : null,
    do_not_drive: view.doNotDrive,
    campaigns: view.campaigns,
  };
  // An open answer is preserved whatever its scope — this correction must
  // never hide a risk — while a clear one survives only from a VIN-level
  // check that answered.
  out.recall_status = view.riskSignalled
    ? "open_recalls"
    : view.vin.clearClaimAllowed ? "clear" : null;
  out.open_recall_count = view.vin.openCount;
  return row;
}

export function shapeLotRow(
  sourceRow: any,
  file?: LotFeedFile | null,
  opts?: { supabaseUrl?: string; hasFactorySticker?: boolean; dealerSettings?: unknown },
): Record<string, unknown> {
  // Same price proof and mismatch policy as the shopper Passport, on a copy so
  // the caller's row (detail_version hashes it) is untouched.
  const row: any = sourceRow && typeof sourceRow === "object"
    ? applyPriceProof({ ...sourceRow }, resolvePriceMismatchPolicy(opts?.dealerSettings, sourceRow.store_id))
    : sourceRow;
  const mc = (row?.mc_attributes || {}) as Record<string, unknown>;
  const { year, make, model } = lotIdentity(row, file);

  // Explicit allowlist (publicListingProjection.ts), not the old row-minus-
  // denylist. A column or JSON key nobody named does not reach the consumer.
  const out: Record<string, unknown> = projectPublicListing(row, { forFeed: true });

  // Identity, discrete. `ymm` stays exactly as it is — it is the display title.
  out.year = year;
  out.make = make;
  out.model = model;
  out.trim = str(row?.trim) ?? str(file?.trim) ?? null;

  // Same derivation the Vehicle File header uses: the number lands in several
  // places depending on which path wrote it, and a reader that checks one of
  // them reports "no stock number" for a car another reader finds by it.
  out.stock_number = str(mc.stock_no) ?? str(mc.stock) ?? str(mc.stock_number)
    ?? str(file?.stock_number) ?? null;
  out.stock = out.stock_number;

  out.body_style = str(mc.body_type) ?? str(mc.body_style) ?? null;
  // The new-car reference price. There is no msrp column; the passport reads it
  // off mc_attributes and so does this, from the same place, so the two cannot
  // disagree about what a car stickered for.
  out.msrp = num(mc.msrp);
  // A provider ESTIMATE of this VIN's market value, not a sale price or an
  // appraisal. The label and our retrieval time travel with it so a consumer
  // cannot present it as fact; no provider observation time is stored.
  out.market_value = num(row?.market_value);
  out.market_value_label = "Estimated market value";
  out.market_value_retrieved_at = typeof row?.market_checked_at === "string" ? row.market_checked_at : null;
  // Stated, never computed. A savings figure derived from msrp - price would be
  // our arithmetic presented as the dealership's claim.
  out.savings = num(row?.dealer_discount);

  out.photos = normalizePhotos(row?.photos);
  out.passport_url = passportUrl(row?.slug);
  out.documents_url = documentsUrl(row?.slug);
  if (row?.history_payload) out.history_payload = scrubHistory(row.history_payload);
  if (row?.title_verification) out.title_verification = scrubTitleVerification(row.title_verification);

  // Manufacturing specification.
  //
  // The NeoVIN decode already reaches AutoFilm inside mc_attributes.build_sheet
  // — colours, packages, factory options, standard equipment. What did not was
  // the normalized spec block: fuel economy, cylinders, doors, seating,
  // dimensions and country of manufacture, ordinary vehicle detail a walkaround
  // needs and nothing a licence covers.
  //
  // mc_raw stays denied. The rest of it is listing and marketplace metadata,
  // including the dealer VDP URL that scrubHistory deliberately strips
  // elsewhere, and the contract is normalized resolved facts rather than raw
  // provider payloads.
  out.specifications = specifications(row);

  const sticker = windowSticker(row, opts);
  out.window_sticker_url = sticker.url;
  out.window_sticker_kind = sticker.kind;

  applyRecallProjection(out);

  return out;
}


// ── detail_version ────────────────────────────────────────────────────
//
// A token that changes when a vehicle's DEEP record changes and not otherwise,
// so a consumer can cache each detail response and re-fetch only when this
// moves. Without one there are two options and both are wrong: re-fetch every
// deep record on every sync, or serve equipment that quietly went stale — which
// puts a salesperson at a car describing a feature it does not have.
//
// It is a content hash, deliberately not vehicle_listings.updated_at. That
// column is touched by the nightly inventory sync whether or not anything about
// the build changed, so a version derived from it would move every night for
// every car and cache nothing.
//
// What is IN the hash: equipment and specs (mc_attributes, which carries the
// NeoVIN build sheet), photos, EPA, warranty, recalls, history, accessories,
// the OEM sticker address, condition, slug, and the truth snapshot's own
// checksum and version — so a change in the fact ledger moves it too.
//
// What is deliberately OUT: price, mileage, market value, status. Those move
// often, are carried fresh in the LIST response on every sync, and a consumer
// re-reading a whole build sheet because a price dropped $200 is exactly the
// churn this exists to prevent.
const DETAIL_VERSION_FIELDS = [
  "mc_attributes", "photos", "epa_economy", "warranty_info",
  "recall_payload", "history_payload", "key_specs", "features",
  "available_accessories", "oem_sticker_url", "slug", "condition",
] as const;

export interface DetailVersionSnapshot {
  content_checksum?: string | null;
  snapshot_version?: number | null;
}

const hex = (buf: ArrayBuffer): string =>
  Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");

export async function detailVersion(
  row: any,
  snapshot?: DetailVersionSnapshot | null,
  extra?: unknown,
): Promise<string> {
  // jsonb comes back with normalised key order, so stringify is stable for a
  // given stored value.
  const material = JSON.stringify([
    ...DETAIL_VERSION_FIELDS.map((k) => row?.[k] ?? null),
    // Hashed through its derived form rather than by adding the source columns
    // to the list above: both also carry scraped_at, dom and last_seen_at,
    // which move nightly for every car and would make the version cache
    // nothing.
    JSON.stringify(specifications(row)),
    snapshot?.content_checksum ?? null,
    snapshot?.snapshot_version ?? null,
    ...(extra === undefined ? [] : [extra]),
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(material));
  return hex(digest).slice(0, 32);
}
