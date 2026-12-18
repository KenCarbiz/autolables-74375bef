// Who owns which key of vehicle_listings.mc_attributes.
//
// The nightly inventory sync (marketcheck-sync) rebuilds mc_attributes from
// the syndication feed on every run, while the VIN decode (marketcheck-specs,
// saved-response recovery) writes its own keys into the same object. A key the
// rebuild does not name is destroyed, so the decode's keys are carried forward
// by name, and the factory facts the feed also happens to carry are decided
// here rather than by whichever writer ran last:
//
//   * decode-owned keys (build sheet with its canonical record, option
//     metadata, factory pricing, warranty, source snapshot and provenance,
//     decoded_facts) survive a feed refresh verbatim;
//   * listing facts (price, colors as advertised, days on market, VDP …)
//     belong to the feed;
//   * mechanical facts belong to the decode once decoded_facts holds them. A
//     feed value that disagrees is recorded in field_conflicts[field] =
//     { decoded, feed, observed_at } instead of silently replacing the decoded
//     value. An unchanged conflict keeps its first observed_at, so a nightly
//     sync does not rewrite the object (and every hash over it) for nothing.

type Obj = Record<string, unknown>;

/** Keys the decode writes and the feed never carries. Every key marketcheck-specs lifts must be named here. */
export const DECODE_OWNED_KEYS = [
  "build_sheet",
  "base_msrp", "delivery_charges", "total_msrp",
  // Lifted by marketcheck-specs from the NeoVIN payload (warranty, options
  // subtotal, MSRP variants, confidence, dimensions, country, EV range,
  // taxonomy). The feed never carries them, so they survive only by name.
  "installed_options_msrp", "factory_warranty", "msrp_variants", "msrp_label",
  "neovin_confidence", "dimensions_raw", "country", "electric_range", "taxonomy",
  "specs_source", "specs_strict_attempted", "specs_decoded_at",
  "specs_attempts", "specs_attempted_at", "specs_no_build_sheet", "specs_last_outcome",
  // The decode's own reading of the mechanical facts, with its provenance.
  // field_conflicts is not listed: the merge recomputes the mechanical entries
  // and carries every other entry forward, so a verbatim copy would undo it.
  "decoded_facts",
] as const;

/** decoded_facts fields the feed also carries at the top level. */
export const DECODED_FACT_FIELDS = [
  "engine", "engine_size", "cylinders", "transmission", "drivetrain", "fuel_type", "body_type",
  "doors", "seating_capacity", "std_seating", "city_mpg", "highway_mpg", "combined_mpg",
] as const;

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const blank = (v: unknown): boolean => v === null || v === undefined || (typeof v === "string" && !v.trim());

/** Same fact, allowing for casing, spacing, punctuation and numeric formatting. */
export function sameFact(a: unknown, b: unknown): boolean {
  const na = Number(a);
  const nb = Number(b);
  if (typeof a !== "boolean" && typeof b !== "boolean" && String(a).trim() !== "" && String(b).trim() !== ""
    && Number.isFinite(na) && Number.isFinite(nb)) return na === nb;
  const norm = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9.]+/g, " ").trim();
  return norm(a) === norm(b);
}

export function decodeOwned(prior: Obj): Obj {
  const out: Obj = {};
  for (const k of DECODE_OWNED_KEYS) {
    if (prior[k] !== undefined && prior[k] !== null) out[k] = prior[k];
  }
  return out;
}

/**
 * The mc_attributes a feed refresh writes: `feed` is what the sync built from
 * the feed row, `prior` the stored value. Pure; `observedAt` is the sync time.
 */
export function mergeFeedMcAttributes(prior: Obj, feed: Obj, observedAt: string): Obj {
  const out: Obj = { ...feed };

  // Decoded equipment lists stay when the decode answered: the feed's lists
  // are listing copy, not the build.
  if (prior.specs_source === "neovin") {
    if (Array.isArray(prior.options)) out.options = prior.options;
    if (Array.isArray(prior.features)) out.features = prior.features;
  }

  const decoded = isObj(prior.decoded_facts) ? prior.decoded_facts : null;
  const priorConflicts = isObj(prior.field_conflicts) ? prior.field_conflicts : {};
  const conflicts: Obj = { ...priorConflicts };
  if (decoded) {
    for (const field of DECODED_FACT_FIELDS) {
      const d = decoded[field];
      if (blank(d)) {
        delete conflicts[field];
        continue;
      }
      const f = feed[field];
      if (!blank(f) && !sameFact(d, f)) {
        const earlier = isObj(priorConflicts[field]) ? priorConflicts[field] as Obj : null;
        const unchanged = earlier && sameFact(earlier.decoded, d) && sameFact(earlier.feed, f);
        conflicts[field] = { decoded: d, feed: f, observed_at: unchanged ? earlier!.observed_at : observedAt };
      } else {
        delete conflicts[field];
      }
      out[field] = d;
    }
    const seats = decoded.std_seating ?? decoded.seating_capacity;
    if (!blank(seats) && "seating" in out) out.seating = seats;
  }

  Object.assign(out, decodeOwned(prior));
  if (Object.keys(conflicts).length) out.field_conflicts = conflicts;
  else delete out.field_conflicts;
  return out;
}
