// NeoVIN decode response → canonical record.
//
// One pure reading of the provider response that every consumer shares: the
// build sheet saved on the listing, the saved-response recovery, the payload
// monitor and the sticker. It keeps what the provider said and where it said
// it, and never fills a gap with a guess:
//
//   * an installed item keeps its code, name, provider type, MSRP and the
//     separately supplied sale price, its verification (true, false or
//     unknown), confidence, identification rule and the JSON paths it came
//     from. Unknown stays null; an explicit $0 stays 0; a credit stays negative.
//   * every installed collection is read, not the first non-empty one. Items
//     merge by code; code-less items merge by their normalized name. When two
//     collections disagree the first value is kept and the disagreement is
//     recorded, never resolved by picking whichever number fits.
//   * `options_packages` is the provider's comma-separated list of installed
//     codes. A listed code with no detail row is a completeness gap: no name
//     or price is invented for it.
//   * feature maps are keyed by option/package code ("STANDARD" for standard
//     equipment). The outer key is a group, not a display category; each
//     feature keeps its own category. Package features are never filed as
//     standard equipment.
//   * available options are kept apart and are never treated as installed.
//
// Field shapes were confirmed against the saved production responses
// (417 snapshots, read 2026-12-01): `options_packages` is a string in every
// response that carries it; item `type` is "O", "P", "B", "Paint" or
// "Interior"; `verified` is true, false or null; prices are strings, sometimes
// "", "0" or negative; warranty terms are `{ duration, distance }`.

export const NEOVIN_PARSER_ID = "neovin-sheet";
/** Bump whenever extraction output changes; saved sheets from an older
 *  version are rebuilt from their saved response, never re-bought. */
export const NEOVIN_PARSER_VERSION = 2;

export type ItemKind = "package" | "option" | "paint" | "interior" | "credit" | "other";
export type PriceState = "priced" | "zero" | "credit" | "unknown";

export interface CanonicalFeature {
  description: string;
  category: string | null;
  feature_type: string | null;
  /** Outer map key the feature was listed under ("STANDARD" or an option/package code). */
  group: string;
}

export interface CanonicalConflict {
  field: string;
  values: unknown[];
  sources: string[];
}

export interface CanonicalItem {
  /** Merge key: the code, or `name:<normalized name>` when the provider sent no code. */
  key: string;
  code: string | null;
  name: string | null;
  provider_type: string | null;
  kind: ItemKind;
  /** Original MSRP as supplied. null = not supplied. */
  msrp: number | null;
  msrp_state: PriceState;
  /** Sale price as separately supplied; never substituted for msrp. */
  sale_price: number | null;
  verified: boolean | null;
  confidence: string | null;
  rule: string | null;
  ref_msrp: number | null;
  flags: { dealer_installed?: true; on_sticker_unpriced?: true; ref_adopted?: true };
  /** Listed in the provider's `options_packages` code list. */
  in_options_packages: boolean;
  /** Features the provider lists under this item's code. */
  contents: CanonicalFeature[];
  /** Legacy nested package contents (older shapes only). */
  legacy_contents: string[];
  sources: string[];
  conflicts: CanonicalConflict[];
}

export interface WarrantyTerm {
  type: string;
  months?: number;
  miles?: number;
  /** distance carried the provider's 9999999 sentinel. */
  unlimited_miles?: true;
  text?: string;
  source_path: string;
}

export interface CanonicalWarranty {
  basis: "original_factory";
  source: "neovin";
  terms: WarrantyTerm[];
}

export interface CanonicalPricing {
  base_msrp: number | null;
  destination_charge: number | null;
  combined_msrp: number | null;
  installed_options_msrp: number | null;
  /** Every other top-level *msrp* figure, labelled by the provider's own key. */
  variants: Record<string, number>;
  msrp_label: string | null;
  /** Top-level discount and tax figures, labelled by key, exactly as sent. */
  discounts: Record<string, number>;
  taxes: Record<string, number>;
}

export type CoverageBasis = "build_specs" | "build_oem" | "listing" | "unknown";

export interface CanonicalCompleteness {
  /** Codes the provider says are installed (options_packages ∪ item codes). */
  installed_codes_supplied: string[];
  /** options_packages codes with no detail row. */
  codes_without_detail: string[];
  /** Installed items whose MSRP was not supplied. */
  unpriced_items: string[];
  conflicts: number;
  /** Reason codes for anything incomplete; empty when nothing was found missing. */
  gaps: string[];
}

export interface CanonicalNeovin {
  parser: string;
  parser_version: number;
  vin: string | null;
  installed: CanonicalItem[];
  available: CanonicalItem[];
  options_packages_codes: string[];
  standard_features: CanonicalFeature[];
  /** Features listed under an option/package code, keyed by that code. */
  item_features: Record<string, CanonicalFeature[]>;
  high_value: CanonicalFeature[];
  warranty: CanonicalWarranty | null;
  pricing: CanonicalPricing;
  colors: {
    exterior: Record<string, unknown> | null;
    interior: Record<string, unknown> | null;
  };
  assembly: { plant: string | null; city: string | null; country: string | null };
  /** The decode record's market (e.g. "USA", "CA"); not the assembly country. */
  record_country: string | null;
  ratings: { source: "neovin"; system: "provider_reported"; raw: unknown } | null;
  dimensions_raw: Record<string, number>;
  confidence: Record<string, number | string>;
  identity: Record<string, string>;
  coverage: { record_source: string | null; basis: CoverageBasis; partial: boolean };
  generic: boolean;
  completeness: CanonicalCompleteness;
  /** Something worth keeping was sent (equipment, pricing, warranty, colors, ratings…). */
  useful_facts: boolean;
  /** Enough to print a factory sticker: equipment or factory pricing, not generic. */
  sticker_sufficient: boolean;
}

// ── Parsing helpers ─────────────────────────────────────────────────────

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

const text = (v: unknown): string | null => {
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
};

/** A money amount as supplied: "" / null / absent → null (unknown); "0" → 0; "-500" → -500. */
export function amount(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.replace(/[,$\s]/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const positive = (v: unknown): number | null => {
  const n = amount(v);
  return n !== null && n > 0 ? n : null;
};

const priceState = (n: number | null): PriceState =>
  n === null ? "unknown" : n === 0 ? "zero" : n < 0 ? "credit" : "priced";

const verifiedOf = (v: unknown): boolean | null => {
  if (v === true || v === "true") return true;
  if (v === false || v === "false") return false;
  return null;
};

/** Code-less items merge on this: lowercase, punctuation and repeated spaces dropped. */
export const normalizedName = (s: string): string =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const itemName = (x: unknown): string | null =>
  typeof x === "string" ? text(x)
  : isObj(x) ? text(x.name ?? x.label ?? x.item ?? x.description ?? x.value) : null;

const itemCode = (x: unknown): string | null =>
  isObj(x) ? text(x.code ?? x.option_code) : null;

const kindOf = (providerType: string | null, msrp: number | null, hasLegacyContents: boolean): ItemKind => {
  if (msrp !== null && msrp < 0) return "credit";
  const t = (providerType ?? "").trim();
  if (t === "P" || /package/i.test(t) || hasLegacyContents) return "package";
  if (/^paint$/i.test(t)) return "paint";
  if (/^interior$/i.test(t)) return "interior";
  if (t === "O" || t === "" || /option/i.test(t)) return "option";
  return "other";
};

const featureOf = (x: unknown, group: string, fallbackCategory: string | null): CanonicalFeature | null => {
  if (typeof x === "string") {
    const d = x.trim();
    return d ? { description: d, category: fallbackCategory, feature_type: null, group } : null;
  }
  if (!isObj(x)) return null;
  const d = text(x.description ?? x.name ?? x.label ?? x.item ?? x.value);
  if (!d) return null;
  return {
    description: d,
    category: text(x.category ?? x.group) ?? fallbackCategory,
    feature_type: text(x.feature_type ?? x.type),
    group,
  };
};

/**
 * A features value in any of its three shapes:
 *   * current: `{ STANDARD: [{description, category, feature_type}], P02: [...] }`
 *     — outer keys are groups (standard or an option/package code);
 *   * legacy map: `{ Safety: ["Airbags"] }` — outer keys are categories;
 *   * legacy flat array of feature objects or strings.
 * An outer map is read as code-keyed when its values hold objects that carry
 * their own category; otherwise the outer key is the category.
 */
function readFeatures(value: unknown, fallbackCategory: string): CanonicalFeature[] {
  const out: CanonicalFeature[] = [];
  if (Array.isArray(value)) {
    for (const x of value) {
      const f = featureOf(x, "STANDARD", fallbackCategory);
      if (f) out.push(f);
    }
    return out;
  }
  if (!isObj(value)) return out;
  for (const [outer, inner] of Object.entries(value)) {
    const items = Array.isArray(inner) ? inner : [inner];
    const codeKeyed = items.some((x) => isObj(x) && (x.category !== undefined || x.feature_type !== undefined));
    for (const x of items) {
      const f = codeKeyed ? featureOf(x, outer, null) : featureOf(x, "STANDARD", outer);
      if (f) out.push(f);
    }
  }
  return out;
}

const dedupeFeatures = (list: CanonicalFeature[]): CanonicalFeature[] => {
  const seen = new Set<string>();
  return list.filter((f) => {
    const k = `${f.group}|${(f.category ?? "").toLowerCase()}|${normalizedName(f.description)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

// ── Installed items ─────────────────────────────────────────────────────

interface RawRow { raw: unknown; path: string; forceKind?: ItemKind }

const MERGED_FIELDS = ["name", "provider_type", "msrp", "sale_price", "verified", "confidence", "rule", "ref_msrp"] as const;

function toItem(row: RawRow): CanonicalItem | null {
  const x = row.raw;
  const name = itemName(x);
  const code = itemCode(x);
  if (!name && !code) return null;
  const o = isObj(x) ? x : {};
  const legacyContents = ([] as unknown[])
    .concat(o.options ?? o.contents ?? o.items ?? [])
    .map(itemName).filter((s): s is string => !!s);
  const msrp = amount(o.msrp ?? o.price);
  const providerType = text(o.type ?? o.category);
  const flags: CanonicalItem["flags"] = {};
  if (o.dio === true) flags.dealer_installed = true;
  if (o.on_sticker_unpriced === true) flags.on_sticker_unpriced = true;
  if (o.ref_adopted === true) flags.ref_adopted = true;
  return {
    key: code ?? `name:${normalizedName(name!)}`,
    code,
    name,
    provider_type: providerType,
    kind: row.forceKind ?? kindOf(providerType, msrp, legacyContents.length > 0),
    msrp,
    msrp_state: priceState(msrp),
    sale_price: amount(o.sale_price),
    verified: verifiedOf(o.verified),
    confidence: text(o.confidence),
    rule: text(o.rule),
    ref_msrp: amount(o.ref_msrp),
    flags,
    in_options_packages: false,
    contents: [],
    legacy_contents: legacyContents,
    sources: [row.path],
    conflicts: [],
  };
}

/** Merges a later sighting into the first one: fills gaps, records disagreements. */
function mergeInto(into: CanonicalItem, next: CanonicalItem): void {
  for (const f of MERGED_FIELDS) {
    const a = into[f];
    const b = next[f];
    if (b === null || b === undefined) continue;
    if (a === null || a === undefined) {
      (into as unknown as Obj)[f] = b;
      continue;
    }
    if (a !== b) {
      const existing = into.conflicts.find((c) => c.field === f);
      if (existing) {
        if (!existing.values.includes(b)) existing.values.push(b);
        existing.sources.push(next.sources[0]);
      } else {
        into.conflicts.push({ field: f, values: [a, b], sources: [into.sources[0], next.sources[0]] });
      }
    }
  }
  into.msrp_state = priceState(into.msrp);
  if (into.kind === "option" && next.kind === "package") into.kind = "package";
  into.flags = { ...next.flags, ...into.flags };
  for (const c of next.legacy_contents) if (!into.legacy_contents.includes(c)) into.legacy_contents.push(c);
  into.sources.push(...next.sources);
}

function collectItems(rows: RawRow[]): CanonicalItem[] {
  const byKey = new Map<string, CanonicalItem>();
  const order: CanonicalItem[] = [];
  for (const row of rows) {
    const item = toItem(row);
    if (!item) continue;
    // A code-less item can still be the same thing as a coded one: match by name.
    let key = item.key;
    if (!item.code && item.name) {
      const coded = order.find((i) => i.code && i.name && normalizedName(i.name) === normalizedName(item.name!));
      if (coded) key = coded.key;
    }
    const prior = byKey.get(key);
    if (prior) mergeInto(prior, item);
    else { byKey.set(key, item); order.push(item); }
  }
  return order;
}

const arrayRows = (value: unknown, path: string, forceKind?: ItemKind): RawRow[] =>
  Array.isArray(value) ? value.map((raw, i) => ({ raw, path: `${path}[${i}]`, forceKind })) : [];

// ── Warranty ────────────────────────────────────────────────────────────

/** NeoVIN's distance sentinel for "no mileage limit". */
const UNLIMITED_DISTANCE = 9_999_999;

function warrantyTerm(type: string, raw: unknown, path: string): WarrantyTerm | null {
  if (raw == null) return null;
  if (typeof raw === "string" || typeof raw === "number") {
    const t = text(raw);
    return t ? { type, text: t, source_path: path } : null;
  }
  if (!isObj(raw)) return null;
  // Documented: duration in months, distance in miles. Legacy: months|years, miles|mileage.
  const duration = positive(raw.duration);
  const years = positive(raw.years);
  const months = duration ?? positive(raw.months) ?? (years !== null ? years * 12 : null);
  const distance = positive(raw.distance ?? raw.miles ?? raw.mileage);
  const unlimited = distance !== null && distance >= UNLIMITED_DISTANCE;
  const t = text(raw.description ?? raw.text ?? raw.term ?? raw.coverage);
  if (months === null && distance === null && !t) return null;
  return {
    type,
    ...(months !== null ? { months } : {}),
    ...(distance !== null && !unlimited ? { miles: distance } : {}),
    ...(unlimited ? { unlimited_miles: true as const } : {}),
    ...(t ? { text: t } : {}),
    source_path: path,
  };
}

export function readWarranty(w: unknown): CanonicalWarranty | null {
  const terms: WarrantyTerm[] = [];
  if (Array.isArray(w)) {
    w.forEach((item, i) => {
      const type = isObj(item) ? text(item.type ?? item.name ?? item.category ?? item.kind) ?? "warranty" : "warranty";
      const t = warrantyTerm(type, item, `warranty[${i}]`);
      if (t) terms.push(t);
    });
  } else if (isObj(w)) {
    for (const [k, v] of Object.entries(w)) {
      const t = warrantyTerm(k, v, `warranty.${k}`);
      if (t) terms.push(t);
    }
  } else if (typeof w === "string" && w.trim()) {
    terms.push({ type: "warranty", text: w.trim(), source_path: "warranty" });
  }
  return terms.length ? { basis: "original_factory", source: "neovin", terms } : null;
}

// ── Everything else ─────────────────────────────────────────────────────

const PRICING_KEYS = new Set(["msrp", "delivery_charges", "combined_msrp", "installed_options_msrp"]);
const CONFIDENCE_KEYS = ["record_confidence", "listing_confidence", "trim_confidence", "version_confidence", "transmission_confidence"];
const IDENTITY_KEYS = ["squish_vin", "manufacturer_code", "decode_version", "record_source", "version"];
const DIMENSION_KEYS = ["height", "length", "width", "weight"];

const colorOf = (c: unknown): Record<string, unknown> | null => {
  if (c == null) return null;
  if (typeof c === "string") return c.trim() ? { name: c.trim() } : null;
  if (!isObj(c)) return null;
  const out: Obj = {};
  const name = text(c.name ?? c.generic_name ?? c.description);
  const code = text(c.code ?? c.color_code);
  if (name) out.name = name;
  if (code) out.code = code;
  const base = text(c.base);
  if (base) out.base = base;
  const msrp = amount(c.msrp ?? c.price);
  if (msrp !== null) out.msrp = msrp;
  const conf = text(c.confidence);
  if (conf) out.confidence = conf;
  return Object.keys(out).length ? out : null;
};

const coverageOf = (recordSource: string | null): CanonicalNeovin["coverage"] => {
  const s = (recordSource ?? "").toLowerCase();
  const basis: CoverageBasis = s.includes("build_specs") ? "build_specs"
    : s.includes("build_oem") ? "build_oem"
    : s.includes("listing") ? "listing" : "unknown";
  return { record_source: recordSource, basis, partial: s.startsWith("partial") };
};

/** Unwraps `{ build: {...} }` responses. */
export const neovinBody = (payload: unknown): Obj => {
  const p = isObj(payload) ? payload : {};
  return isObj(p.build) ? p.build as Obj : p;
};

export function extractNeovin(payload: unknown): CanonicalNeovin {
  const src = neovinBody(payload);

  // Installed collections, most specific first so its values win conflicts.
  const rows: RawRow[] = [
    ...arrayRows(src.installed_options_details, "installed_options_details"),
    ...arrayRows(src.installed_options, "installed_options"),
    ...arrayRows(src.optional_equipment, "optional_equipment"),
    ...arrayRows(Array.isArray(src.options_packages) ? src.options_packages : null, "options_packages", "package"),
    ...arrayRows(src.option_packages, "option_packages", "package"),
    ...arrayRows(src.packages, "packages", "package"),
  ];
  const installed = collectItems(rows);

  const options_packages_codes = typeof src.options_packages === "string"
    ? [...new Set(src.options_packages.split(",").map((c) => c.trim()).filter(Boolean))]
    : [];
  const byCode = new Map(installed.filter((i) => i.code).map((i) => [i.code!, i]));
  for (const code of options_packages_codes) {
    const item = byCode.get(code);
    if (item) item.in_options_packages = true;
  }
  const codes_without_detail = options_packages_codes.filter((c) => !byCode.has(c));

  const available = collectItems([
    ...arrayRows(src.available_options_details, "available_options_details"),
    ...arrayRows(src.available_options, "available_options"),
  ]);

  const features = dedupeFeatures(readFeatures(src.features, "Standard Equipment"));
  const high_value = dedupeFeatures(readFeatures(src.high_value_features, "Key Features"));
  const standard_features = features.filter((f) => f.group === "STANDARD");
  const item_features: Record<string, CanonicalFeature[]> = {};
  for (const f of features) {
    if (f.group === "STANDARD") continue;
    (item_features[f.group] ||= []).push(f);
  }
  for (const item of installed) {
    if (item.code && item_features[item.code]) item.contents = item_features[item.code];
  }

  const variants: Record<string, number> = {};
  const discounts: Record<string, number> = {};
  const taxes: Record<string, number> = {};
  for (const [k, v] of Object.entries(src)) {
    if (PRICING_KEYS.has(k)) continue;
    const n = amount(v);
    if (n === null) continue;
    if (/msrp/i.test(k)) { if (n > 0) variants[k] = n; }
    else if (/discount|rebate|incentive/i.test(k)) discounts[k] = n;
    else if (/tax|guzzler/i.test(k)) taxes[k] = n;
  }
  const pricing: CanonicalPricing = {
    base_msrp: positive(src.msrp ?? src.base_msrp ?? src.base_price),
    destination_charge: amount(src.delivery_charges ?? src.destination_charge ?? src.destination ?? src.freight_charge),
    combined_msrp: positive(src.combined_msrp ?? src.total_msrp ?? src.total_price ?? src.msrp_with_options),
    installed_options_msrp: amount(src.installed_options_msrp),
    variants,
    msrp_label: text(src.msrp_label),
    discounts,
    taxes,
  };

  const confidence: Record<string, number | string> = {};
  for (const k of CONFIDENCE_KEYS) {
    const v = src[k];
    if (typeof v === "number" && Number.isFinite(v)) confidence[k] = v;
    else if (typeof v === "string" && v.trim()) confidence[k] = v.trim();
  }
  const identity: Record<string, string> = {};
  for (const k of IDENTITY_KEYS) {
    const v = text(src[k]);
    if (v) identity[k] = v;
  }
  const dimensions_raw: Record<string, number> = {};
  for (const k of DIMENSION_KEYS) {
    const n = positive(src[k]);
    if (n !== null) dimensions_raw[k] = n;
  }

  const exterior = colorOf(src.exterior_color ?? src.base_ext_color);
  const interior = colorOf(src.interior_color ?? src.base_int_color);
  const assembly = {
    plant: text(src.plant ?? src.assembly_plant),
    city: text(src.made_in_city),
    country: text(src.made_in ?? src.assembly_country),
  };
  const ratings = src.rating !== undefined && src.rating !== null
    ? { source: "neovin" as const, system: "provider_reported" as const, raw: src.rating }
    : null;
  const warranty = readWarranty(src.warranty);
  const coverage = coverageOf(text(src.record_source));
  const generic = Boolean(src.is_generic ?? src.generic ?? /generic/i.test(String(src.decode_mode ?? src.decode ?? "")));

  const unpriced_items = installed.filter((i) => i.msrp === null).map((i) => i.code ?? i.name ?? i.key);
  const conflicts = installed.reduce((n, i) => n + i.conflicts.length, 0);
  const gaps: string[] = [];
  if (codes_without_detail.length) gaps.push("installed_code_without_detail");
  if (unpriced_items.length) gaps.push("installed_item_unpriced");
  if (conflicts) gaps.push("installed_item_conflict");
  if (coverage.partial) gaps.push("provider_record_partial");
  if (coverage.basis === "listing") gaps.push("provider_record_from_listing");
  if (generic) gaps.push("generic_trim_match");

  const hasEquipment = installed.length > 0 || features.length > 0 || high_value.length > 0;
  const hasPricing = pricing.base_msrp !== null || pricing.combined_msrp !== null;
  const useful_facts = hasEquipment || hasPricing || warranty !== null || exterior !== null || interior !== null
    || ratings !== null || Object.keys(variants).length > 0;

  return {
    parser: NEOVIN_PARSER_ID,
    parser_version: NEOVIN_PARSER_VERSION,
    vin: text(src.vin),
    installed,
    available,
    options_packages_codes,
    standard_features,
    item_features,
    high_value,
    warranty,
    pricing,
    colors: { exterior, interior },
    assembly,
    record_country: text(src.country),
    ratings,
    dimensions_raw,
    confidence,
    identity,
    coverage,
    generic,
    completeness: {
      installed_codes_supplied: [...new Set([...options_packages_codes, ...installed.map((i) => i.code).filter((c): c is string => !!c)])],
      codes_without_detail,
      unpriced_items,
      conflicts,
      gaps,
    },
    useful_facts,
    sticker_sufficient: (hasEquipment || hasPricing) && !generic,
  };
}

/** Shopper-readable category map: each feature under its own category, deduplicated by description. */
export function featureCategoryMap(features: CanonicalFeature[], fallback: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const f of features) {
    const cat = f.category ?? fallback;
    const list = (out[cat] ||= []);
    if (!list.some((d) => normalizedName(d) === normalizedName(f.description))) list.push(f.description);
  }
  return out;
}
