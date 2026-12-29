import { isVin, type Cents, type FieldSource, type ISO } from "./types.ts";

// Shared VIN intelligence registry: static factory configuration only. Prices,
// dealer add-ons, availability and the rooftop that holds the car are market
// observations and live elsewhere, so a price change, a dealer transfer or a
// change of inventory provider never invalidates factory evidence and never
// triggers another decode.

export type RegistryProduct = "autospy" | "autolabels" | "marketpass" | "autofilm";
export type Purpose = "model_comparison" | "exact_build";

export interface FactoryConfiguration {
  vin: string;
  modelYear: number | null;
  make: string | null;
  model: string | null;
  trim: string | null;
  oemVersion: string | null;
  body: string | null;
  engine: string | null;
  transmission: string | null;
  drivetrain: string | null;
  exteriorColor: string | null;
  interiorColor: string | null;
  standardEquipment: string[] | null;
  installedEquipment: string[] | null;
  optionCodes: string[] | null;
  packageCodes: string[] | null;
  factoryAccessories: string[] | null;
  baseMsrpCents: Cents | null;
  optionMsrpCents: Cents | null;
  destinationCents: Cents | null;
  totalMsrpCents: Cents | null;
  fieldSources: Partial<Record<ConfigField, FieldSource>>;
  decoderRevision: string | null;
  conflicts: string[];
  verifiedAt: ISO;
  retainUntil: ISO | null;
  reuseScope: RegistryProduct[];
}

export type ConfigField = Exclude<keyof FactoryConfiguration, "vin" | "fieldSources" | "decoderRevision" | "conflicts" | "verifiedAt" | "retainUntil" | "reuseScope">;
export const CONFIG_FIELDS: ConfigField[] = [
  "modelYear", "make", "model", "trim", "oemVersion", "body", "engine", "transmission", "drivetrain", "exteriorColor", "interiorColor",
  "standardEquipment", "installedEquipment", "optionCodes", "packageCodes", "factoryAccessories",
  "baseMsrpCents", "optionMsrpCents", "destinationCents", "totalMsrpCents",
];

/** One source's claims about one VIN. Missing is null (unknown), never absent. */
export interface EvidenceRecord {
  vin: string;
  source: FieldSource;
  decoderRevision: string | null;
  observedAt: ISO;
  fields: Partial<Pick<FactoryConfiguration, ConfigField>>;
}

export const DEFAULT_SOURCE_ORDER: FieldSource[] = ["oem_window_sticker", "marketpass_factory_evidence", "oem_inventory_configuration", "neovin_installed", "listing"];

export interface OemEvidenceRules {
  sourceOrder: FieldSource[];
  /** Fields a source may not supply for this OEM (e.g. decoder option codes found wrong against stickers). */
  untrusted: Partial<Record<FieldSource, ConfigField[]>>;
}

// INFINITI: certified on trim, MSRP and destination; decoder option codes are
// not exact-build evidence (owner decision 2026-12-13 after the sticker audit).
export const OEM_RULES: Record<string, OemEvidenceRules> = {
  INFINITI: { sourceOrder: DEFAULT_SOURCE_ORDER, untrusted: { neovin_installed: ["optionCodes", "packageCodes", "oemVersion", "drivetrain", "exteriorColor"], listing: ["optionCodes", "packageCodes", "installedEquipment"] } },
};
export const rulesFor = (make: string | null): OemEvidenceRules => OEM_RULES[(make ?? "").toUpperCase()] ?? { sourceOrder: DEFAULT_SOURCE_ORDER, untrusted: { listing: ["optionCodes", "packageCodes", "installedEquipment"] } };

const IDENTITY: ConfigField[] = ["modelYear", "make", "model", "trim", "totalMsrpCents"];
const canon = (v: unknown) => (Array.isArray(v) ? JSON.stringify([...v].map((x) => String(x).trim().toUpperCase()).sort()) : typeof v === "string" ? v.trim().toUpperCase() : JSON.stringify(v));

/** Field-level merge in the OEM's evidence order, recording provenance and conflicts. */
export function mergeEvidence(records: readonly EvidenceRecord[], opts: { verifiedAt: ISO; retainUntil: ISO | null; reuseScope: RegistryProduct[] }): FactoryConfiguration | null {
  if (!records.length) return null;
  const vin = records[0].vin;
  if (!isVin(vin) || records.some((r) => r.vin !== vin)) return null;
  const make = records.map((r) => r.fields.make).find((m) => typeof m === "string") ?? null;
  const rules = rulesFor(make);
  const rank = (s: FieldSource) => { const i = rules.sourceOrder.indexOf(s); return i < 0 ? 99 : i; };
  const ordered = [...records].sort((a, b) => rank(a.source) - rank(b.source) || b.observedAt.localeCompare(a.observedAt));
  const out = { vin, fieldSources: {}, conflicts: [] as string[], decoderRevision: null as string | null, verifiedAt: opts.verifiedAt, retainUntil: opts.retainUntil, reuseScope: [...opts.reuseScope] } as unknown as FactoryConfiguration;
  for (const f of CONFIG_FIELDS) {
    let chosen: { v: unknown; s: FieldSource } | null = null;
    for (const r of ordered) {
      if (rules.untrusted[r.source]?.includes(f)) continue;
      const v = r.fields[f];
      if (v === null || v === undefined) continue;
      if (!chosen) { chosen = { v, s: r.source }; continue; }
      if (IDENTITY.includes(f) && canon(v) !== canon(chosen.v)) out.conflicts.push(`${f}:${chosen.s}_vs_${r.source}`);
    }
    (out as unknown as Record<string, unknown>)[f] = chosen ? (Array.isArray(chosen.v) ? [...(chosen.v as string[])] : chosen.v) : null;
    if (chosen) out.fieldSources[f] = chosen.s;
  }
  out.decoderRevision = ordered.find((r) => r.source === "neovin_installed")?.decoderRevision ?? null;
  return out;
}

export type Sufficiency = { sufficient: true } | { sufficient: false; missing: string[] };

export function assessSufficiency(c: FactoryConfiguration, purpose: Purpose): Sufficiency {
  const missing: string[] = [];
  for (const f of ["modelYear", "make", "model", "trim", "drivetrain"] as ConfigField[]) if (c[f] === null) missing.push(f);
  if (purpose === "exact_build") {
    if (c.optionCodes === null && c.packageCodes === null) missing.push("installed_codes");
    if (c.totalMsrpCents === null) missing.push("totalMsrpCents");
    if (c.conflicts.length) missing.push("conflict_free");
  }
  return missing.length ? { sufficient: false, missing } : { sufficient: true };
}

export type ReenrichReason = "no_record" | "incomplete_for_purpose" | "conflicting_evidence" | "decoder_defect" | "retention_expired" | "admin_exception";
export interface ReenrichPolicy { defectiveDecoderRevisions: ReadonlySet<string>; adminApprovedVins: ReadonlySet<string> }

/** The only reasons a VIN may be decoded again. Prices, dealers and providers are not inputs. */
export function enrichmentDecision(c: FactoryConfiguration | null, purpose: Purpose, now: ISO, policy: ReenrichPolicy, vin: string): { action: "reuse" } | { action: "enrich"; reason: ReenrichReason } {
  if (policy.adminApprovedVins.has(vin)) return { action: "enrich", reason: "admin_exception" };
  if (!c) return { action: "enrich", reason: "no_record" };
  if (c.retainUntil && Date.parse(c.retainUntil) <= Date.parse(now)) return { action: "enrich", reason: "retention_expired" };
  if (c.decoderRevision && policy.defectiveDecoderRevisions.has(c.decoderRevision) && Object.values(c.fieldSources).includes("neovin_installed")) return { action: "enrich", reason: "decoder_defect" };
  if (c.conflicts.length && purpose === "exact_build") return { action: "enrich", reason: "conflicting_evidence" };
  const s = assessSufficiency(c, purpose);
  if (!s.sufficient) {
    // A decoder that cannot supply the missing fields for this OEM is not asked again.
    const rules = rulesFor(c.make);
    const decoderCan = s.missing.some((m) => m === "installed_codes" ? !(rules.untrusted.neovin_installed ?? []).includes("optionCodes") : !(rules.untrusted.neovin_installed ?? []).includes(m as ConfigField));
    return decoderCan ? { action: "enrich", reason: "incomplete_for_purpose" } : { action: "reuse" };
  }
  return { action: "reuse" };
}

/** In-process reference of the registry table; the database row is authoritative. */
export class VinRegistry {
  private evidence = new Map<string, EvidenceRecord[]>();
  private configs = new Map<string, FactoryConfiguration>();
  constructor(private opts: { retentionDays: number | null; reuseScope: RegistryProduct[] }) {}

  admit(record: EvidenceRecord, now: ISO): FactoryConfiguration | null {
    if (!isVin(record.vin)) return null;
    const list = (this.evidence.get(record.vin) ?? []).filter((r) => r.source !== record.source);
    list.push(record);
    this.evidence.set(record.vin, list);
    const retainUntil = this.opts.retentionDays === null ? null : new Date(Date.parse(now) + this.opts.retentionDays * 86_400_000).toISOString();
    const merged = mergeEvidence(list, { verifiedAt: now, retainUntil, reuseScope: this.opts.reuseScope });
    if (merged) this.configs.set(record.vin, merged);
    return merged;
  }

  get(vin: string, product: RegistryProduct, now: ISO): FactoryConfiguration | null {
    const c = this.configs.get(vin);
    if (!c || !c.reuseScope.includes(product)) return null;
    if (c.retainUntil && Date.parse(c.retainUntil) <= Date.parse(now)) return null;
    return c;
  }

  /** Retention enforcement: expired rows are removed, not kept as stale truth. */
  purgeExpired(now: ISO): string[] {
    const gone: string[] = [];
    for (const [vin, c] of this.configs) if (c.retainUntil && Date.parse(c.retainUntil) <= Date.parse(now)) { this.configs.delete(vin); this.evidence.delete(vin); gone.push(vin); }
    return gone.sort();
  }

  size() { return this.configs.size; }
}
