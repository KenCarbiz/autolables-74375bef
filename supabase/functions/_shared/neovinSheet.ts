// NeoVIN payload → our structured build sheet.
//
// Extracted from marketcheck-specs so the sticker orchestrator can rehydrate a
// build sheet from the raw response we already stored in neovin_snapshots,
// instead of re-buying a decode we have already paid for — and so this logic
// can finally be unit-tested. It previously lived behind a Deno.serve() and
// was never executed by any test in the repo.

import {
  extractNeovin, featureCategoryMap, neovinBody, readWarranty, type CanonicalItem,
} from "./neovinExtract.ts";

// Flatten a feed value (string | {name|label|description|...}) to a clean name.
// NeoVIN shapes: InstalledOption/AvailableOption use `name`; Feature/
// HighValueFeature use `description`; InstalledEquipment uses `item`.
// deno-lint-ignore no-explicit-any
export const flat = (x: any): string =>
  typeof x === "string" ? x.trim()
  : x && typeof x === "object" ? String(x.name ?? x.label ?? x.item ?? x.description ?? x.value ?? x.code ?? "").trim()
  : "";

// ── Fields NeoVIN sends that nothing read ────────────────────────────────────
//
// 391 of 393 stored decodes carry `warranty`, `installed_options_msrp`, five
// further MSRP variants, dimensions, weight, `country`, five provider
// confidence figures and a taxonomy identity, and every one of them stopped at
// neovin_snapshots. This lifts them, additively and without interpretation:
//
//   * warranty terms are the ORIGINAL factory terms. "Remaining" needs an
//     in-service date and a mileage the decoder does not have, so no remaining
//     figure is derived here and the basis says so.
//   * provider confidence is recorded as the provider sent it (number or
//     label). It feeds Data Confidence and exact-match eligibility, never a
//     vehicle-quality score.
//   * dimensions carry no unit claim, because the contract that states the
//     unit cannot be read from this environment; they are raw numbers under a
//     key that says so.
//   * MSRP variants stay labelled by the provider's own names so a consumer
//     chooses one on purpose instead of receiving a merged "msrp".

export interface NeovinWarrantyTerm {
  type: string;
  months?: number;
  miles?: number;
  /** The provider's distance sentinel for no mileage limit. */
  unlimited_miles?: true;
  text?: string;
}

export interface NeovinPromotion {
  warranty?: { basis: "original_factory"; source: "neovin"; terms: NeovinWarrantyTerm[] };
  installed_options_msrp?: number;
  msrp_variants?: Record<string, number>;
  msrp_label?: string;
  confidence?: Record<string, number | string>;
  dimensions_raw?: Record<string, number>;
  country?: string;
  electric_range?: number;
  taxonomy?: Record<string, string>;
}

const MSRP_VARIANT_KEYS = ["mc_msrp", "original_msrp", "build_specs_msrp", "oem_msrp"] as const;
const CONFIDENCE_KEYS = ["record_confidence", "listing_confidence", "trim_confidence", "version_confidence", "transmission_confidence"] as const;
const DIMENSION_KEYS = ["height", "length", "width", "weight"] as const;
const TAXONOMY_KEYS = ["squish_vin", "manufacturer_code", "decode_version", "record_source"] as const;

const numOrUndefined = (v: unknown): number | undefined => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v.replace(/[,$\s]/g, "")) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

const strOrUndefined = (v: unknown): string | undefined => {
  const s = typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";
  return s || undefined;
};

// deno-lint-ignore no-explicit-any
export function promoteNeovinExtras(payload: any): NeovinPromotion {
  const src = payload || {};
  const out: NeovinPromotion = {};

  // Documented { duration (months), distance (miles) } and the legacy
  // { months|years, miles|mileage } / string forms, read in one place.
  const read = readWarranty(src.warranty);
  const terms: NeovinWarrantyTerm[] = (read?.terms ?? []).map(({ source_path: _p, ...t }) => t);
  if (terms.length) out.warranty = { basis: "original_factory", source: "neovin", terms };

  const optionsMsrp = numOrUndefined(src.installed_options_msrp);
  if (optionsMsrp != null) out.installed_options_msrp = optionsMsrp;

  const variants: Record<string, number> = {};
  for (const k of MSRP_VARIANT_KEYS) {
    const n = numOrUndefined(src[k]);
    if (n != null) variants[k] = n;
  }
  if (Object.keys(variants).length) out.msrp_variants = variants;
  const label = strOrUndefined(src.msrp_label);
  if (label) out.msrp_label = label;

  const confidence: Record<string, number | string> = {};
  for (const k of CONFIDENCE_KEYS) {
    const v = src[k];
    if (typeof v === "number" && Number.isFinite(v)) confidence[k] = v;
    else if (typeof v === "string" && v.trim()) confidence[k] = v.trim();
  }
  if (Object.keys(confidence).length) out.confidence = confidence;

  const dims: Record<string, number> = {};
  for (const k of DIMENSION_KEYS) {
    const n = numOrUndefined(src[k]);
    if (n != null) dims[k] = n;
  }
  if (Object.keys(dims).length) out.dimensions_raw = dims;

  const country = strOrUndefined(src.country);
  if (country) out.country = country;
  const range = numOrUndefined(src.electric_range);
  if (range != null) out.electric_range = range;

  const taxonomy: Record<string, string> = {};
  for (const k of TAXONOMY_KEYS) {
    const s = strOrUndefined(src[k]);
    if (s) taxonomy[k] = s;
  }
  if (Object.keys(taxonomy).length) out.taxonomy = taxonomy;

  return out;
}

// ── Structured build sheet ───────────────────────────────────────────────────
// The legacy keys (packages / options / key_features / standard / pricing /
// colors / assembly / the promoted extras) keep their shapes for every reader
// of build_sheet; `canonical` carries the full extraction (neovinExtract.ts)
// with provenance. Installed packages and options come from every installed
// collection, merged by code. Features listed under an option or package code
// become that item's contents and are never filed as standard equipment, and
// the outer code is never a display category.
//
// A response with useful facts but no equipment or factory pricing is kept,
// marked sticker_sufficient: false, so warranty, colors and ratings are not
// thrown away with it. installed_equipment (engineering attribute rows) stays
// in the saved response only; it is noise on a sticker.
// deno-lint-ignore no-explicit-any
export function structuredSheet(payload: any): Record<string, unknown> | null {
  const c = extractNeovin(payload);
  if (!c.useful_facts) return null;

  const priced = (n: number | null) => (n === null ? {} : { msrp: n });
  const meta = (i: CanonicalItem) => ({
    ...(i.sale_price !== null && i.sale_price !== i.msrp ? { sale_price: i.sale_price } : {}),
    ...(i.provider_type ? { provider_type: i.provider_type } : {}),
    ...(i.verified !== null ? { verified: i.verified } : {}),
    ...(i.confidence ? { confidence: i.confidence } : {}),
    ...(i.rule ? { rule: i.rule } : {}),
    ...(i.msrp_state === "credit" ? { oem_credit: true } : {}),
    ...(i.flags.dealer_installed ? { dealer_installed: true } : {}),
  });

  const packages = c.installed.filter((i) => i.kind === "package" && i.name).map((i) => ({
    name: i.name!,
    code: i.code ?? undefined,
    ...priced(i.msrp),
    contents: [...new Set([...i.legacy_contents, ...i.contents.map((f) => f.description)])],
    ...meta(i),
  }));
  const options = c.installed.filter((i) => i.kind !== "package" && i.name).map((i) => ({
    name: i.name!,
    code: i.code ?? undefined,
    ...priced(i.msrp),
    ...(i.kind !== "option" ? { kind: i.kind } : {}),
    ...meta(i),
  }));

  const key_features = featureCategoryMap(c.high_value.filter((f) => f.group === "STANDARD"), "Key Features");
  const standard = featureCategoryMap(c.standard_features, "Standard Equipment");

  const pricing: Record<string, number> = {};
  if (c.pricing.base_msrp !== null) pricing.base_msrp = c.pricing.base_msrp;
  if (c.pricing.destination_charge !== null && c.pricing.destination_charge > 0) pricing.destination_charge = c.pricing.destination_charge;
  if (c.pricing.combined_msrp !== null) pricing.total_msrp = c.pricing.combined_msrp;

  const colors = c.colors.exterior || c.colors.interior
    ? { ...(c.colors.exterior ? { exterior: c.colors.exterior } : {}), ...(c.colors.interior ? { interior: c.colors.interior } : {}) }
    : undefined;
  const assembly = c.assembly.plant || c.assembly.city || c.assembly.country
    ? Object.fromEntries(Object.entries(c.assembly).filter(([, v]) => v)) : undefined;

  const noEquipment = !packages.length && !options.length && !Object.keys(key_features).length && !Object.keys(standard).length
    && !Object.keys(c.item_features).length;
  return {
    packages, options, key_features, standard, generic: c.generic,
    ...(noEquipment ? { equipment_absent: true } : {}),
    ...(Object.keys(pricing).length ? { pricing } : {}),
    ...(colors ? { colors } : {}),
    ...(assembly ? { assembly } : {}),
    ...promoteNeovinExtras(neovinBody(payload)),
    sticker_sufficient: c.sticker_sufficient,
    parser: c.parser,
    parser_version: c.parser_version,
    canonical: c,
    decoded_at: new Date().toISOString(),
    extracted_at: new Date().toISOString(),
    source: "neovin",
  };
}
