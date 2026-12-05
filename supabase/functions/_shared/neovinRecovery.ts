// Rebuilding build sheets from saved NeoVIN responses.
//
// A sheet extracted by an older parser, or one that does not name the saved
// response it came from, is rebuilt from neovin_snapshots instead of being
// re-bought. Everything here except recoverListingFromSnapshots is pure: the
// planner, the dry run and the apply tool share the same selection, rebuild
// and diff logic, and none of it makes a network call.
//
// Reviewed overrides: no mechanism in this repository edits or locks a
// listing's build sheet. The overrides that exist live elsewhere and a rebuild
// never touches them: factory_sticker_records.qa_metadata.template_override
// (template choice), warranty_overrides (per-VIN warranty fields), the truth
// layer's dealer corrections, description_fact_overrides, and the per-template
// printed-equipment curation in render/catalogCuration.ts. A rebuild carries
// build_sheet.reviewed_overrides verbatim so a future review mechanism has a
// reserved place that survives every rebuild.

import { extractNeovin, neovinBody, NEOVIN_PARSER_VERSION, normalizedName } from "./neovinExtract.ts";
import { structuredSheet } from "./neovinSheet.ts";
import { describeShape, detectDrift } from "./payloadShape.ts";
import { redactSecrets, requestTierOf, sanitizeEndpoint, type RequestTier } from "./neovinCapture.ts";
import { isUsableBuildSheet } from "./factorySticker/lib/autoGeneration.ts";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

export type SourceCaptureStatus = "stored" | "deduplicated" | "failed" | "legacy_unknown";

export interface SourceSnapshot {
  id: string | null;
  payload_hash: string | null;
  endpoint: string | null;
  request_tier: RequestTier | null;
  fetched_at: string | null;
  capture_status: SourceCaptureStatus;
}

/** A neovin_snapshots row as read by the recovery (tenant and VIN already filtered by the query). */
export interface SnapshotRow {
  id: string | null;
  tenant_id?: string | null;
  vehicle_id?: string | null;
  vin?: string | null;
  endpoint?: string | null;
  payload?: unknown;
  payload_hash?: string | null;
  http_status?: number | null;
  fetched_at?: string | null;
  /** Set by the verified capture path; null on rows saved before it. */
  request_tier?: string | null;
}

export const SNAPSHOT_COLUMNS = "id, tenant_id, vehicle_id, vin, endpoint, payload, payload_hash, http_status, fetched_at, request_tier";
const LEGACY_SNAPSHOT_COLUMNS = "id, tenant_id, vehicle_id, vin, endpoint, payload, payload_hash, http_status, fetched_at";

export type RecoveryState =
  | "ok"
  | "raw_absent"
  | "raw_unreadable"
  | "extraction_failed"
  | "provider_coverage_incomplete"
  | "persistence_failed";

// ── Decoded facts and lifted fields ─────────────────────────────────────

export const DECODED_FACT_KEYS = [
  "engine", "engine_size", "cylinders", "transmission", "drivetrain", "fuel_type", "body_type",
  "doors", "seating_capacity", "std_seating", "city_mpg", "highway_mpg", "combined_mpg",
] as const;

export type DecodedFacts = Record<(typeof DECODED_FACT_KEYS)[number], string | number | null> & {
  source: "neovin";
  source_snapshot_id: string | null;
  parser_version: number;
  decoded_at: string | null;
};

const scalar = (v: unknown): string | number | null =>
  typeof v === "number" ? (Number.isFinite(v) ? v : null)
  : typeof v === "string" ? (v.trim() || null) : null;

/** mc_attributes.decoded_facts (CONTRACT): the decoder's own specs, kept apart from feed values. */
export function decodedFactsFrom(
  payload: unknown,
  meta: { snapshotId: string | null; decodedAt: string | null; parserVersion?: number },
): DecodedFacts {
  const b = neovinBody(payload);
  return {
    engine: scalar(b.engine),
    engine_size: scalar(b.engine_size),
    cylinders: scalar(b.cylinders),
    transmission: scalar(b.transmission_description) ?? scalar(b.transmission),
    drivetrain: scalar(b.drivetrain),
    fuel_type: scalar(b.fuel_type),
    body_type: scalar(b.body_type),
    doors: scalar(b.doors),
    seating_capacity: scalar(b.seating_capacity),
    std_seating: scalar(b.std_seating) ?? scalar(b.seating_capacity),
    city_mpg: scalar(b.city_mpg),
    highway_mpg: scalar(b.highway_mpg),
    combined_mpg: scalar(b.combined_mpg),
    source: "neovin",
    source_snapshot_id: meta.snapshotId,
    parser_version: meta.parserVersion ?? NEOVIN_PARSER_VERSION,
    decoded_at: meta.decodedAt,
  };
}

/**
 * The sheet's pricing and extras lifted to the top of mc_attributes, where the
 * sticker normalizer and the truth layer read them. Every key here must also
 * be in marketcheck-sync's DECODE_OWNED_KEYS or the nightly sync deletes it.
 */
export function liftedFromSheet(sheet: Obj | null | undefined): Obj {
  const out: Obj = {};
  if (!sheet) return out;
  const p = (isObj(sheet.pricing) ? sheet.pricing : {}) as Record<string, number>;
  if (p.base_msrp) out.base_msrp = p.base_msrp;
  if (p.destination_charge) out.delivery_charges = p.destination_charge;
  if (p.total_msrp) out.total_msrp = p.total_msrp;
  if (sheet.installed_options_msrp != null) out.installed_options_msrp = sheet.installed_options_msrp;
  if (sheet.warranty) out.factory_warranty = sheet.warranty;
  if (sheet.msrp_variants) out.msrp_variants = sheet.msrp_variants;
  if (sheet.msrp_label) out.msrp_label = sheet.msrp_label;
  if (sheet.confidence) out.neovin_confidence = sheet.confidence;
  if (sheet.dimensions_raw) out.dimensions_raw = sheet.dimensions_raw;
  if (sheet.country) out.country = sheet.country;
  if (sheet.electric_range != null) out.electric_range = sheet.electric_range;
  if (sheet.taxonomy) out.taxonomy = sheet.taxonomy;
  return out;
}

// ── Staleness ───────────────────────────────────────────────────────────

export type StaleReason =
  | "missing_sheet"
  | "missing_parser_version"
  | "older_parser_version"
  | "missing_source_snapshot"
  | "payload_hash_mismatch";

/**
 * Why a saved sheet should be rebuilt from its saved response. The payload
 * hash check needs the tenant+VIN snapshots: a sheet whose recorded hash is
 * not the hash of the snapshot it names (or of any saved response for the
 * VIN) was not extracted from what we hold.
 */
export function isStaleSheet(sheet: unknown, snapshots?: SnapshotRow[] | null): { stale: boolean; reasons: StaleReason[] } {
  const reasons: StaleReason[] = [];
  if (!isObj(sheet)) return { stale: true, reasons: ["missing_sheet"] };
  const v = Number(sheet.parser_version);
  if (sheet.parser_version == null || !Number.isFinite(v)) reasons.push("missing_parser_version");
  else if (v < NEOVIN_PARSER_VERSION) reasons.push("older_parser_version");
  const ss = isObj(sheet.source_snapshot) ? sheet.source_snapshot : null;
  if (!ss || !ss.id) reasons.push("missing_source_snapshot");
  if (ss && snapshots?.length && ss.payload_hash) {
    const named = ss.id ? snapshots.find((r) => r.id === ss.id) : undefined;
    const mismatch = named
      ? named.payload_hash !== ss.payload_hash
      : ss.id ? !snapshots.some((r) => r.payload_hash === ss.payload_hash) : false;
    if (mismatch) reasons.push("payload_hash_mismatch");
  }
  return { stale: reasons.length > 0, reasons };
}

const sourceSnapshotIdOf = (sheet: Obj | null): string | null => {
  const ss = isObj(sheet?.source_snapshot) ? sheet!.source_snapshot as Obj : null;
  return typeof ss?.id === "string" ? ss.id : null;
};

/**
 * A usable sheet whose own response failed to archive came from a real,
 * current decode; only a saved copy of that same response may replace it.
 * Rebuilding it from an older, different response would trade current facts
 * for provenance, which is a review decision, not an automatic one.
 */
export function rebuildCandidates(current: unknown, rows: SnapshotRow[]): SnapshotRow[] {
  const ss = isObj(current) && isObj(current.source_snapshot) ? current.source_snapshot : null;
  if (!ss || ss.capture_status !== "failed" || !isUsableBuildSheet(current)) return rows;
  return ss.payload_hash ? rows.filter((r) => r.payload_hash === ss.payload_hash) : [];
}

// ── Snapshot selection ──────────────────────────────────────────────────

const TIER_ORDER: Record<string, number> = { neovin_strict: 0, neovin_include_generic: 1, basic_decoder: 2 };

export function marketOf(country: unknown): string | null {
  const c = String(country ?? "").trim().toUpperCase();
  if (!c) return null;
  if (c === "US" || c === "USA" || c === "UNITED STATES") return "US";
  if (c === "CA" || c === "CAN" || c === "CANADA") return "CA";
  return c;
}

export interface SnapshotCandidate {
  id: string | null;
  fetched_at: string | null;
  request_tier: RequestTier | null;
  record_country: string | null;
  market: "match" | "unknown" | "mismatch";
  record_confidence: number | null;
  sticker_sufficient: boolean;
  installed_count: number;
  pricing_present: boolean;
  gap_count: number;
  excluded?: "payload_unreadable" | "payload_vin_missing" | "payload_vin_mismatch" | "row_vin_mismatch";
}

export interface SnapshotSelection {
  chosen: SnapshotRow | null;
  /** Eligible snapshots, best first. */
  ranked: Array<{ row: SnapshotRow; candidate: SnapshotCandidate }>;
  excluded: SnapshotCandidate[];
  /** Why the choice beat the runner-up, and any assumption made. */
  reasons: string[];
  listing_market: string;
}

function candidateOf(row: SnapshotRow, vin: string, listingMarket: string): SnapshotCandidate {
  const tier = (row.request_tier && row.request_tier in TIER_ORDER ? row.request_tier : requestTierOf(row.endpoint)) as RequestTier | null;
  const base: SnapshotCandidate = {
    id: row.id ?? null, fetched_at: row.fetched_at ?? null, request_tier: tier, record_country: null,
    market: "unknown", record_confidence: null, sticker_sufficient: false, installed_count: 0, pricing_present: false, gap_count: 0,
  };
  if (row.vin && row.vin.toUpperCase() !== vin) return { ...base, excluded: "row_vin_mismatch" };
  if (!isObj(row.payload)) return { ...base, excluded: "payload_unreadable" };
  const c = extractNeovin(row.payload);
  if (!c.vin) return { ...base, excluded: "payload_vin_missing" };
  if (c.vin.toUpperCase() !== vin) return { ...base, excluded: "payload_vin_mismatch" };
  const recordMarket = marketOf(c.record_country);
  const conf = Number(c.confidence.record_confidence);
  return {
    ...base,
    record_country: c.record_country,
    market: recordMarket === null ? "unknown" : recordMarket === listingMarket ? "match" : "mismatch",
    record_confidence: c.confidence.record_confidence != null && Number.isFinite(conf) ? conf : null,
    sticker_sufficient: c.sticker_sufficient,
    installed_count: c.installed.length,
    pricing_present: c.pricing.base_msrp !== null || c.pricing.combined_msrp !== null,
    gap_count: c.completeness.gaps.length,
  };
}

const MARKET_SCORE = { match: 2, unknown: 1, mismatch: 0 } as const;

/** Ordered criteria; the first that differs decides, and names itself in the reasons. */
const CRITERIA: Array<[string, (a: SnapshotCandidate, b: SnapshotCandidate) => number]> = [
  ["request_tier", (a, b) => (TIER_ORDER[a.request_tier ?? ""] ?? 3) - (TIER_ORDER[b.request_tier ?? ""] ?? 3)],
  ["record_market", (a, b) => MARKET_SCORE[b.market] - MARKET_SCORE[a.market]],
  ["record_confidence", (a, b) => (b.record_confidence ?? -1) - (a.record_confidence ?? -1)],
  ["sticker_sufficient", (a, b) => Number(b.sticker_sufficient) - Number(a.sticker_sufficient)],
  ["installed_count", (a, b) => b.installed_count - a.installed_count],
  ["pricing_present", (a, b) => Number(b.pricing_present) - Number(a.pricing_present)],
  ["gap_count", (a, b) => a.gap_count - b.gap_count],
  ["fetched_at", (a, b) => (Date.parse(b.fetched_at ?? "") || 0) - (Date.parse(a.fetched_at ?? "") || 0)],
  ["id", (a, b) => String(a.id ?? "").localeCompare(String(b.id ?? ""))],
];

const describeCriterion = (key: string, c: SnapshotCandidate): string =>
  key === "request_tier" ? String(c.request_tier)
  : key === "record_market" ? `${c.record_country ?? "unknown"} (${c.market})`
  : String((c as unknown as Obj)[key] ?? "none");

/**
 * Picks the saved response a sheet is rebuilt from, deterministically:
 * strict over include_generic over basic decoder; a record for the listing's
 * market, then higher record confidence; then completeness (sticker
 * sufficient, installed item count, pricing, fewer gaps); then newest; then id.
 * Rows whose payload VIN is not this VIN are never eligible. A listing whose
 * market is unknown is treated as US: every rooftop on the platform is a US
 * dealer, and a Canadian record carries Canadian pricing.
 */
export function selectSnapshot(
  snapshots: SnapshotRow[],
  opts: { vin: string; listingCountry?: string | null },
): SnapshotSelection {
  const vin = String(opts.vin || "").toUpperCase();
  const listingMarket = marketOf(opts.listingCountry) ?? "US";
  const reasons: string[] = [];
  if (!marketOf(opts.listingCountry)) reasons.push("listing_market_assumed_us");
  const all = snapshots.map((row) => ({ row, candidate: candidateOf(row, vin, listingMarket) }));
  const excluded = all.filter((x) => x.candidate.excluded).map((x) => x.candidate);
  const ranked = all.filter((x) => !x.candidate.excluded).sort((a, b) => {
    for (const [, cmp] of CRITERIA) {
      const d = cmp(a.candidate, b.candidate);
      if (d !== 0) return d;
    }
    return 0;
  });
  if (ranked.length > 1) {
    const [first, second] = ranked;
    const decided = CRITERIA.find(([, cmp]) => cmp(first.candidate, second.candidate) !== 0);
    if (decided) reasons.push(`${decided[0]}: ${describeCriterion(decided[0], first.candidate)} over ${describeCriterion(decided[0], second.candidate)}`);
  }
  return { chosen: ranked[0]?.row ?? null, ranked, excluded, reasons, listing_market: listingMarket };
}

// ── Rebuild ─────────────────────────────────────────────────────────────

export interface RebuildResult {
  sheet: Obj | null;
  decodedFacts: DecodedFacts | null;
  state: RecoveryState;
  detail: string | null;
}

/** Rebuilds a sheet from one saved response. Pure: no network, no database. */
export function rebuildFromSnapshot(
  snapshot: SnapshotRow,
  opts: { previousSheet?: unknown; now?: string } = {},
): RebuildResult {
  if (!isObj(snapshot.payload)) {
    return { sheet: null, decodedFacts: null, state: "raw_unreadable", detail: "saved payload is not a JSON object" };
  }
  const payload = snapshot.payload;
  const parsed = structuredSheet(payload);
  if (!parsed) {
    const loss = detectDrift(describeShape(neovinBody(payload)), { parsedSheet: false }).some((f) => f.kind === "parse_failure");
    return loss
      ? { sheet: null, decodedFacts: null, state: "extraction_failed", detail: "the saved response is rich but nothing was extracted" }
      : { sheet: null, decodedFacts: null, state: "provider_coverage_incomplete", detail: "the saved response carries nothing to keep" };
  }
  const storedTier = snapshot.request_tier && snapshot.request_tier in TIER_ORDER ? snapshot.request_tier as RequestTier : null;
  const tier = storedTier ?? requestTierOf(snapshot.endpoint);
  const source_snapshot: SourceSnapshot = {
    id: snapshot.id ?? null,
    payload_hash: snapshot.payload_hash ?? null,
    endpoint: snapshot.endpoint ? sanitizeEndpoint(snapshot.endpoint) : null,
    request_tier: tier,
    fetched_at: snapshot.fetched_at ?? null,
    capture_status: storedTier ? "stored" : "legacy_unknown",
  };
  const prev = isObj(opts.previousSheet) ? opts.previousSheet : null;
  const sheet: Obj = {
    ...parsed,
    ...(tier ? { request_tier: tier } : {}),
    ...(tier === "basic_decoder" ? { source: "basic_decode" } : {}),
    decoded_at: snapshot.fetched_at ?? parsed.decoded_at,
    ...(opts.now ? { extracted_at: opts.now } : {}),
    source_snapshot,
    ...(prev && prev.reviewed_overrides !== undefined ? { reviewed_overrides: prev.reviewed_overrides } : {}),
  };
  const canonical = parsed.canonical as ReturnType<typeof extractNeovin>;
  const incomplete = parsed.sticker_sufficient === false || canonical.coverage.partial || canonical.completeness.gaps.length > 0;
  return {
    sheet,
    decodedFacts: tier === "basic_decoder" ? null : decodedFactsFrom(payload, { snapshotId: snapshot.id ?? null, decodedAt: snapshot.fetched_at ?? null }),
    state: incomplete ? "provider_coverage_incomplete" : "ok",
    detail: incomplete ? (parsed.sticker_sufficient === false ? "facts only: no equipment or factory pricing" : canonical.completeness.gaps.join(", ")) : null,
  };
}

/** The first ranked snapshot whose rebuild is a usable sticker sheet, or why there is none. */
export function bestRebuild(
  selection: SnapshotSelection,
  previousSheet: unknown,
  now?: string,
): { row: SnapshotRow | null; rebuild: RebuildResult | null; state: RecoveryState; detail: string | null } {
  if (!selection.ranked.length) {
    return selection.excluded.length
      ? { row: null, rebuild: null, state: "raw_unreadable", detail: `no saved response is readable for this VIN (${selection.excluded.map((e) => e.excluded).join(", ")})` }
      : { row: null, rebuild: null, state: "raw_absent", detail: "no saved NeoVIN response for this tenant and VIN" };
  }
  let first: { row: SnapshotRow; rebuild: RebuildResult } | null = null;
  for (const { row } of selection.ranked) {
    const rebuild = rebuildFromSnapshot(row, { previousSheet, now });
    if (!first) first = { row, rebuild };
    if (isUsableBuildSheet(rebuild.sheet)) return { row, rebuild, state: rebuild.state, detail: rebuild.detail };
  }
  const f = first!;
  return { row: null, rebuild: f.rebuild, state: f.rebuild.state === "ok" ? "provider_coverage_incomplete" : f.rebuild.state, detail: f.rebuild.detail ?? "no saved response rebuilds into a usable sticker sheet" };
}

// ── Diff ────────────────────────────────────────────────────────────────

interface SheetItem { name?: unknown; code?: unknown; msrp?: unknown }

const itemKey = (i: SheetItem): string =>
  typeof i.code === "string" && i.code ? i.code : `name:${normalizedName(String(i.name ?? ""))}`;

const itemsOf = (sheet: Obj | null, k: "packages" | "options"): Map<string, SheetItem> => {
  const list = sheet && Array.isArray(sheet[k]) ? sheet[k] as SheetItem[] : [];
  return new Map(list.filter(isObj).map((i) => [itemKey(i), i]));
};

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const SECTIONS = [
  "pricing", "warranty", "msrp_variants", "msrp_label", "installed_options_msrp", "colors", "assembly",
  "confidence", "dimensions_raw", "country", "taxonomy", "canonical", "parser_version", "source_snapshot",
] as const;

export interface SheetDiff {
  packages: { added: string[]; removed: string[] };
  options: { added: string[]; removed: string[] };
  /** Codes that moved between packages and options. */
  rerouted: string[];
  item_prices_changed: Array<{ code: string; from: number | null; to: number | null }>;
  sections_added: string[];
  sections_removed: string[];
  standard_categories: { added: string[]; removed: string[] };
  key_feature_categories: { added: string[]; removed: string[] };
}

export interface PriceDifference { field: string; from: number | null; to: number | null; delta: number | null }

const keysDiff = (a: string[], b: string[]) => ({
  added: b.filter((k) => !a.includes(k)).sort(),
  removed: a.filter((k) => !b.includes(k)).sort(),
});

export function diffSheets(before: unknown, after: unknown): SheetDiff {
  const a = isObj(before) ? before : null;
  const b = isObj(after) ? after : null;
  const [ap, ao, bp, bo] = [itemsOf(a, "packages"), itemsOf(a, "options"), itemsOf(b, "packages"), itemsOf(b, "options")];
  const allBefore = new Map([...ao, ...ap]);
  const allAfter = new Map([...bo, ...bp]);
  const rerouted = [...allAfter.keys()].filter((k) => (ap.has(k) && bo.has(k)) || (ao.has(k) && bp.has(k))).sort();
  const item_prices_changed = [...allAfter.entries()]
    .filter(([k, i]) => allBefore.has(k) && num(allBefore.get(k)!.msrp) !== num(i.msrp))
    .map(([k, i]) => ({ code: k, from: num(allBefore.get(k)!.msrp), to: num(i.msrp) }))
    .sort((x, y) => x.code.localeCompare(y.code));
  const present = (s: Obj | null, k: string) => !!s && s[k] !== undefined && s[k] !== null
    && !(isObj(s[k]) && Object.keys(s[k] as Obj).length === 0);
  const cats = (s: Obj | null, k: string) => (s && isObj(s[k]) ? Object.keys(s[k] as Obj) : []);
  return {
    packages: keysDiff([...ap.keys()].filter((k) => !bo.has(k)), [...bp.keys()].filter((k) => !ao.has(k))),
    options: keysDiff([...ao.keys()].filter((k) => !bp.has(k)), [...bo.keys()].filter((k) => !ap.has(k))),
    rerouted,
    item_prices_changed,
    sections_added: SECTIONS.filter((k) => !present(a, k) && present(b, k)),
    sections_removed: SECTIONS.filter((k) => present(a, k) && !present(b, k)),
    standard_categories: keysDiff(cats(a, "standard"), cats(b, "standard")),
    key_feature_categories: keysDiff(cats(a, "key_features"), cats(b, "key_features")),
  };
}

export function priceDifferences(before: unknown, after: unknown): PriceDifference[] {
  const a = isObj(before) ? before : {};
  const b = isObj(after) ? after : {};
  const pa = (isObj(a.pricing) ? a.pricing : {}) as Obj;
  const pb = (isObj(b.pricing) ? b.pricing : {}) as Obj;
  const va = (isObj(a.msrp_variants) ? a.msrp_variants : {}) as Obj;
  const vb = (isObj(b.msrp_variants) ? b.msrp_variants : {}) as Obj;
  const fields: Array<[string, unknown, unknown]> = [
    ["base_msrp", pa.base_msrp, pb.base_msrp],
    ["destination_charge", pa.destination_charge, pb.destination_charge],
    ["total_msrp", pa.total_msrp, pb.total_msrp],
    ["installed_options_msrp", a.installed_options_msrp, b.installed_options_msrp],
    ...[...new Set([...Object.keys(va), ...Object.keys(vb)])].sort()
      .map((k): [string, unknown, unknown] => [`msrp_variants.${k}`, va[k], vb[k]]),
  ];
  return fields
    .map(([field, x, y]) => ({ field, from: num(x), to: num(y) }))
    .filter((d) => d.from !== d.to)
    .map((d) => ({ ...d, delta: d.from !== null && d.to !== null ? d.to - d.from : null }));
}

export function msrpReference(sheet: unknown): ListingPlan["msrp_reference"] {
  const s = isObj(sheet) ? sheet : {};
  const total = num((isObj(s.pricing) ? s.pricing : {} as Obj).total_msrp);
  const variants = (isObj(s.msrp_variants) ? s.msrp_variants : {}) as Obj;
  const label = typeof s.msrp_label === "string" && num(variants[s.msrp_label]) !== null ? s.msrp_label : "build_specs_msrp";
  const ref = num(variants[label]);
  return total !== null && ref !== null ? { total_msrp: total, label, reference_msrp: ref, gap: ref - total } : null;
}

const VOLATILE = new Set(["decoded_at", "extracted_at"]);
const stable = (v: unknown): string => JSON.stringify(v, (k, x) => {
  if (VOLATILE.has(k)) return undefined;
  if (isObj(x)) return Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]]));
  return x;
});

/** Same sheet apart from extraction timestamps. */
export const sheetsEquivalent = (a: unknown, b: unknown): boolean => stable(a) === stable(b);

// ── Planning ────────────────────────────────────────────────────────────

export interface RecoveryListing {
  id: string;
  vin: string | null;
  tenant_id: string | null;
  condition?: string | null;
  updated_at?: string | null;
  listing_country?: string | null;
  mc_attributes: Obj | null;
}

export interface ListingPlan {
  listing_id: string;
  vin: string | null;
  tenant_id: string | null;
  condition: string | null;
  action: "rebuild" | "keep" | "blocked";
  state: RecoveryState;
  stale_reasons: StaleReason[];
  current: { usable: boolean; parser_version: number | null; sticker_sufficient: boolean | null; source_snapshot_id: string | null };
  chosen_snapshot_id: string | null;
  ranking: { reasons: string[]; candidates: SnapshotCandidate[]; excluded: SnapshotCandidate[] };
  diff: SheetDiff | null;
  price_differences: PriceDifference[];
  /** The planned sheet's stated total against the provider's own MSRP reference (msrp_label), when both exist. */
  msrp_reference: { total_msrp: number; label: string; reference_msrp: number; gap: number } | null;
  blockers: string[];
  detail: string | null;
  /** The sheet and decoded facts an apply would write; omitted from reports. */
  planned?: { sheet: Obj; decoded_facts: DecodedFacts | null };
}

export interface RecoveryReport {
  parser_version: number;
  summary: {
    listings: number;
    actions: Record<ListingPlan["action"], number>;
    states: Partial<Record<RecoveryState, number>>;
    stale_reasons: Partial<Record<StaleReason, number>>;
    with_price_differences: number;
    /** Planned sheets whose stated total differs from the provider's MSRP reference. */
    with_msrp_reference_gap: number;
    packages_added: number;
    packages_removed: number;
    options_added: number;
    options_removed: number;
  };
  listings: ListingPlan[];
}

export function planListing(listing: RecoveryListing, snapshots: SnapshotRow[], opts: { now?: string } = {}): ListingPlan {
  const mc = listing.mc_attributes ?? {};
  const current = isObj(mc.build_sheet) ? mc.build_sheet : null;
  const pv = Number(current?.parser_version);
  const plan: ListingPlan = {
    listing_id: listing.id, vin: listing.vin, tenant_id: listing.tenant_id, condition: listing.condition ?? null,
    action: "keep", state: "ok", stale_reasons: [],
    current: {
      usable: isUsableBuildSheet(current),
      parser_version: current && Number.isFinite(pv) && current.parser_version != null ? pv : null,
      sticker_sufficient: typeof current?.sticker_sufficient === "boolean" ? current.sticker_sufficient : null,
      source_snapshot_id: sourceSnapshotIdOf(current),
    },
    chosen_snapshot_id: null, ranking: { reasons: [], candidates: [], excluded: [] },
    diff: null, price_differences: [], msrp_reference: null, blockers: [], detail: null,
  };
  const vin = String(listing.vin ?? "").toUpperCase();
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return { ...plan, action: "blocked", blockers: ["listing_vin_invalid"] };
  // Only this tenant's responses for this VIN, whatever the caller handed in.
  const rows = snapshots.filter((r) => (r.tenant_id === undefined || r.tenant_id === listing.tenant_id)
    && (!r.vin || r.vin.toUpperCase() === vin));
  const stale = isStaleSheet(current, rows);
  plan.stale_reasons = stale.reasons;
  if (!stale.stale) return plan;

  const selection = selectSnapshot(rebuildCandidates(current, rows), { vin, listingCountry: listing.listing_country });
  plan.ranking = { reasons: selection.reasons, candidates: selection.ranked.map((r) => r.candidate), excluded: selection.excluded };
  const best = bestRebuild(selection, current, opts.now);
  plan.state = best.state;
  plan.detail = best.detail;
  if (!best.row || !best.rebuild?.sheet) {
    return { ...plan, action: "blocked", blockers: [plan.current.usable ? "no_usable_rebuild_kept_current" : "no_usable_rebuild"] };
  }
  plan.chosen_snapshot_id = best.row.id ?? null;
  const sheet = best.rebuild.sheet;
  plan.diff = diffSheets(current, sheet);
  plan.price_differences = priceDifferences(current, sheet);
  plan.msrp_reference = msrpReference(sheet);
  if (current && sheetsEquivalent(current, sheet)) return { ...plan, action: "keep" };
  return { ...plan, action: "rebuild", planned: { sheet, decoded_facts: best.rebuild.decodedFacts } };
}

/** The recovery plan for a set of listings. Pure: snapshots are matched by tenant and VIN here, never trusted from the caller. */
export function planRecovery(
  listings: RecoveryListing[],
  snapshotsByVin: Record<string, SnapshotRow[]> | Map<string, SnapshotRow[]>,
  opts: { now?: string; includePlanned?: boolean } = {},
): RecoveryReport {
  const lookup = (vin: string): SnapshotRow[] =>
    (snapshotsByVin instanceof Map ? snapshotsByVin.get(vin) : snapshotsByVin[vin]) ?? [];
  const plans = [...listings].sort((a, b) => a.id.localeCompare(b.id)).map((l) => {
    const p = planListing(l, lookup(String(l.vin ?? "").toUpperCase()), opts);
    if (!opts.includePlanned) delete p.planned;
    return p;
  });
  const count = <K extends string>(keys: K[]) => keys.reduce((o, k) => ({ ...o, [k]: (o[k] ?? 0) + 1 }), {} as Partial<Record<K, number>>);
  return {
    parser_version: NEOVIN_PARSER_VERSION,
    summary: {
      listings: plans.length,
      actions: { rebuild: 0, keep: 0, blocked: 0, ...count(plans.map((p) => p.action)) },
      states: count(plans.map((p) => p.state)),
      stale_reasons: count(plans.flatMap((p) => p.stale_reasons)),
      with_price_differences: plans.filter((p) => p.price_differences.length > 0).length,
      with_msrp_reference_gap: plans.filter((p) => p.msrp_reference && p.msrp_reference.gap !== 0).length,
      packages_added: plans.reduce((n, p) => n + (p.diff?.packages.added.length ?? 0), 0),
      packages_removed: plans.reduce((n, p) => n + (p.diff?.packages.removed.length ?? 0), 0),
      options_added: plans.reduce((n, p) => n + (p.diff?.options.added.length ?? 0), 0),
      options_removed: plans.reduce((n, p) => n + (p.diff?.options.removed.length ?? 0), 0),
    },
    listings: plans,
  };
}

// ── Recovery against the database (admin client injected) ──────────────

// deno-lint-ignore no-explicit-any
type Admin = any;

export interface RecoveryEvidence {
  stale_reasons: StaleReason[];
  state: RecoveryState;
  snapshot_id: string | null;
  payload_hash: string | null;
  request_tier: RequestTier | null;
  capture_status: SourceCaptureStatus | null;
  parser_version: number | null;
  ranking: string[];
  detail: string | null;
}

export interface RecoverResult {
  /** current: already current, nothing read. rebuilt: written and verified. kept_stale: the usable old sheet stays. */
  status: "current" | "rebuilt" | "kept_stale" | "unavailable" | "persistence_failed";
  /** The usable sheet on the listing after this call, if any. */
  sheet: Obj | null;
  mc: Obj;
  evidence: RecoveryEvidence;
}

/** Tenant-scoped snapshot read; tolerates a database where request_tier is not migrated yet. */
export async function loadSnapshots(admin: Admin, tenantId: string, vin: string): Promise<{ rows: SnapshotRow[]; error: string | null }> {
  const run = (cols: string) => admin.from("neovin_snapshots").select(cols).eq("tenant_id", tenantId).eq("vin", vin)
    .order("fetched_at", { ascending: false }).limit(25);
  try {
    let { data, error } = await run(SNAPSHOT_COLUMNS);
    if (error && /request_tier|42703|PGRST204/.test(`${error.code ?? ""} ${error.message ?? ""}`)) {
      ({ data, error } = await run(LEGACY_SNAPSHOT_COLUMNS));
    }
    if (error) return { rows: [], error: redactSecrets(error.message ?? String(error)).slice(0, 200) };
    return { rows: ((data ?? []) as SnapshotRow[]).filter((r) => r.tenant_id === undefined || r.tenant_id === tenantId), error: null };
  } catch (e) {
    return { rows: [], error: redactSecrets((e as Error)?.message ?? String(e)).slice(0, 200) };
  }
}

async function rereadMc(admin: Admin, tenantId: string, vehicleId: string): Promise<Obj | null> {
  try {
    const { data, error } = await admin.from("vehicle_listings").select("mc_attributes")
      .eq("id", vehicleId).eq("tenant_id", tenantId).maybeSingle();
    if (error) return null;
    return ((data as { mc_attributes?: Obj } | null)?.mc_attributes ?? {}) as Obj;
  } catch {
    return null;
  }
}

const evidenceOf = (
  sheet: Obj | null, stale: StaleReason[], state: RecoveryState, ranking: string[], detail: string | null,
): RecoveryEvidence => {
  const ss = (isObj(sheet?.source_snapshot) ? sheet!.source_snapshot : {}) as Partial<SourceSnapshot>;
  const pv = Number(sheet?.parser_version);
  return {
    stale_reasons: stale, state, ranking, detail,
    snapshot_id: ss.id ?? null, payload_hash: ss.payload_hash ?? null, request_tier: ss.request_tier ?? null,
    capture_status: ss.capture_status ?? null, parser_version: Number.isFinite(pv) ? pv : null,
  };
};

/** The rebuilt sheet is the one on the listing: same response, current parser, usable, with its facts. */
export function verifyRebuilt(mc: Obj | null, expected: { snapshotId: string | null; payloadHash: string | null }): boolean {
  const s = isObj(mc?.build_sheet) ? mc!.build_sheet as Obj : null;
  const ss = isObj(s?.source_snapshot) ? s!.source_snapshot as Obj : null;
  return !!s && !!ss && isUsableBuildSheet(s) && Number(s.parser_version) === NEOVIN_PARSER_VERSION
    && ss.payload_hash === expected.payloadHash && ss.id === expected.snapshotId;
}

/**
 * Brings a listing's sheet up to date from the tenant's saved responses, with
 * no provider call. A current usable sheet is returned without a read; a stale
 * usable sheet is rebuilt from the best saved response and kept when the
 * rebuild is unusable or does not land; a missing or unusable sheet is
 * rebuilt when a saved response allows it.
 */
export async function recoverListingFromSnapshots(admin: Admin, input: {
  tenantId: string; vehicleId: string; vin: string; mc: Obj; listingCountry?: string | null; now?: string;
}): Promise<RecoverResult> {
  const { tenantId, vehicleId } = input;
  const vin = input.vin.toUpperCase();
  const mc = input.mc ?? {};
  const current = isObj(mc.build_sheet) ? mc.build_sheet : null;
  const usable = isUsableBuildSheet(current);
  const structural = isStaleSheet(current);
  if (usable && !structural.stale) {
    return { status: "current", sheet: current, mc, evidence: evidenceOf(current, [], "ok", [], null) };
  }
  const keep = (state: RecoveryState, detail: string | null, ranking: string[] = [], m: Obj = mc): RecoverResult => usable
    ? { status: "kept_stale", sheet: current, mc: m, evidence: evidenceOf(current, structural.reasons, state, ranking, detail) }
    : { status: state === "persistence_failed" ? "persistence_failed" : "unavailable", sheet: null, mc: m, evidence: evidenceOf(null, structural.reasons, state, ranking, detail) };

  const { rows, error } = await loadSnapshots(admin, tenantId, vin);
  if (error) return keep("raw_unreadable", `saved responses could not be read: ${error}`);
  const selection = selectSnapshot(rebuildCandidates(current, rows), { vin, listingCountry: input.listingCountry });
  const best = bestRebuild(selection, current, input.now);
  if (!best.row || !best.rebuild?.sheet) return keep(best.state, best.detail, selection.reasons);

  const sheet = best.rebuild.sheet;
  const ss = sheet.source_snapshot as SourceSnapshot;
  const at = input.now ?? new Date().toISOString();
  let writeError: string | null = null;
  try {
    const fresh = (await rereadMc(admin, tenantId, vehicleId)) ?? mc;
    const { error: upErr } = await admin.from("vehicle_listings").update({
      mc_attributes: {
        ...fresh,
        ...liftedFromSheet(sheet),
        build_sheet: sheet,
        ...(best.rebuild.decodedFacts ? { decoded_facts: best.rebuild.decodedFacts } : {}),
        specs_source: "neovin",
        specs_decoded_at: fresh.specs_decoded_at ?? at,
        specs_last_outcome: { code: "rebuilt_from_snapshot", at },
      },
    }).eq("id", vehicleId).eq("tenant_id", tenantId);
    if (upErr) writeError = redactSecrets(upErr.message ?? String(upErr)).slice(0, 200);
  } catch (e) {
    writeError = redactSecrets((e as Error)?.message ?? String(e)).slice(0, 200);
  }
  const after = writeError ? null : await rereadMc(admin, tenantId, vehicleId);
  if (after && verifyRebuilt(after, { snapshotId: ss.id, payloadHash: ss.payload_hash })) {
    return {
      status: "rebuilt", sheet: after.build_sheet as Obj, mc: after,
      evidence: evidenceOf(after.build_sheet as Obj, structural.reasons, best.state, selection.reasons, best.detail),
    };
  }
  const detail = `the rebuilt sheet could not be written to this listing${writeError ? ` (${writeError})` : " (not verified after the write)"}`;
  if (after && isUsableBuildSheet(after.build_sheet)) {
    return { status: "kept_stale", sheet: after.build_sheet as Obj, mc: after, evidence: evidenceOf(after.build_sheet as Obj, structural.reasons, "persistence_failed", selection.reasons, detail) };
  }
  return keep("persistence_failed", detail, selection.reasons, after ?? mc);
}

/** The listing's market when the row records one. */
export function listingCountryOf(listing: Obj): string | null {
  const dealer = isObj(listing.dealer_snapshot) ? listing.dealer_snapshot : null;
  const c = dealer?.country ?? dealer?.country_code;
  return typeof c === "string" && c.trim() ? c.trim() : null;
}
