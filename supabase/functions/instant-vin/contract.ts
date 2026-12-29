// Instant VIN: a valid VIN that is confirmed absent from the caller's
// authorized inventory is decoded once, enriched with EPA and NHTSA, and
// rendered on the existing approved factory sticker templates. Nothing here
// performs I/O or writes inventory; the edge function supplies the payloads.
import { structuredSheet } from "../_shared/neovinSheet.ts";
import { neovinBody } from "../_shared/neovinExtract.ts";
import { decodedFactsFrom } from "../_shared/neovinRecovery.ts";
import { normalizeForSticker, type NormalizeResult } from "./normalize.ts";
import { planGeneration, type GenerationPlan } from "../_shared/factorySticker/lib/generationPlan.ts";
import {
  MAKE_WIDE_MASTERS, MASTER_APPROVAL, RENDERER_VERSION, approvedTemplateRoute, templateBlocker, templateRoutingFacts,
  type ApprovedTemplateRoute, type FactoryStickerRenderData, type FactoryStickerTheme,
} from "../_shared/factorySticker/lib/render/contract.ts";
import { TEMPLATE_CATALOG, TEMPLATE_CATALOG_VERSION } from "../_shared/factorySticker/lib/oem/templateCatalog.ts";
import { REFERENCE_VARIANTS } from "../_shared/factorySticker/lib/oem/referenceVariants.ts";
import { sha256HexSync } from "../_shared/factorySticker/lib/fingerprint.ts";
import type { EpaRecord } from "../_shared/epaLookup.ts";
import { listingPowertrain } from "../_shared/epaMatch.ts";
import { NHTSA_SAFETY_VERSION, nhtsaBodyGuard, type NhtsaSafetyRecord } from "../_shared/nhtsaSafety.ts";

export const INSTANT_VIN_CONTRACT = "instant-vin/1";
export const INSTANT_VIN_TEMPLATE_VERSION = "1.0.0";

/**
 * Which drawing an answer carries: the renderer version plus a hash of the
 * approved-template catalog (catalog entries, master approvals, make-wide
 * routing and reference variants). Any approval or routing change, or a
 * renderer bump, changes it. For data_revision.templates.
 */
export const INSTANT_VIN_TEMPLATES_REVISION = `${RENDERER_VERSION}+${sha256HexSync(JSON.stringify({
  catalog: TEMPLATE_CATALOG_VERSION, templates: TEMPLATE_CATALOG, masters: MASTER_APPROVAL, makeWide: MAKE_WIDE_MASTERS, variants: REFERENCE_VARIANTS,
})).slice(0, 12)}`;

export const INSTANT_VIN_STATES = [
  "scanning", "candidate", "validated", "inventory_checking", "match", "ambiguous_match",
  "confirmed_miss", "lookup_failure", "unauthorized", "disabled", "provider_pending",
  "complete", "partial", "unsupported", "unavailable", "rendering", "ready", "cancelled",
] as const;
export type InstantVinState = typeof INSTANT_VIN_STATES[number];

const VIN_CHARS = /^[A-HJ-NPR-Z0-9]{17}$/;
const TRANSLIT: Record<string, number> = {
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
  S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
};
const WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

export type VinVerdict =
  | { ok: true; vin: string; checkDigit: "passed" | "not_applicable" }
  | { ok: false; reason: "length" | "characters" | "check_digit" };

/** Validates as given. I, O and Q are refused, never folded: a repaired VIN could buy a decode for another car. */
export function vinVerdict(raw: unknown): VinVerdict {
  const vin = String(raw ?? "").trim().toUpperCase();
  if (vin.length !== 17) return { ok: false, reason: "length" };
  if (!VIN_CHARS.test(vin)) return { ok: false, reason: "characters" };
  // The check digit is mandatory for North American WMIs (1-5); elsewhere position 9 is free.
  if (!/^[1-5]/.test(vin)) return { ok: true, vin, checkDigit: "not_applicable" };
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const c = vin[i];
    sum += (c >= "0" && c <= "9" ? Number(c) : TRANSLIT[c]) * WEIGHTS[i];
  }
  const expect = sum % 11 === 10 ? "X" : String(sum % 11);
  return vin[8] === expect ? { ok: true, vin, checkDigit: "passed" } : { ok: false, reason: "check_digit" };
}

export type InventoryVerdict = "match" | "ambiguous_match" | "confirmed_miss" | "lookup_failure" | "not_checked";
export type EntryKind = "vin" | "stock";

export interface DecodeAdmissionInput {
  entryKind: EntryKind;
  vin: VinVerdict;
  inventory: InventoryVerdict;
  authorized: boolean;
  masterEnabled: boolean;
  rooftopEnabled: boolean;
  automaticMissEnabled: boolean;
  cancelled?: boolean;
}
export type DecodeRefusal =
  | "stock_entry" | "invalid_vin" | "cancelled" | "unauthorized" | "disabled"
  | "inventory_match" | "inventory_ambiguous" | "inventory_unconfirmed";

/** The only door to a paid decode. Every refusal is checked before the one admitting case. */
export function decideDecode(i: DecodeAdmissionInput): { admit: true } | { admit: false; reason: DecodeRefusal; state: InstantVinState } {
  if (i.cancelled) return { admit: false, reason: "cancelled", state: "cancelled" };
  if (i.entryKind !== "vin") return { admit: false, reason: "stock_entry", state: "confirmed_miss" };
  if (!i.vin.ok) return { admit: false, reason: "invalid_vin", state: "candidate" };
  if (!i.authorized) return { admit: false, reason: "unauthorized", state: "unauthorized" };
  if (!i.masterEnabled || !i.rooftopEnabled || !i.automaticMissEnabled) return { admit: false, reason: "disabled", state: "disabled" };
  if (i.inventory === "match") return { admit: false, reason: "inventory_match", state: "match" };
  if (i.inventory === "ambiguous_match") return { admit: false, reason: "inventory_ambiguous", state: "ambiguous_match" };
  if (i.inventory !== "confirmed_miss") return { admit: false, reason: "inventory_unconfirmed", state: "lookup_failure" };
  return { admit: true };
}

/** Dollars as supplied to integer cents, without floating-point arithmetic. "" / null / junk is unknown, never zero. */
export function toCents(v: unknown): number | null {
  const s = typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" ? v.replace(/[,$\s]/g, "") : "";
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const cents = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  return m[1] ? -cents : cents;
}

export type Availability<T> = { status: "available"; value: T } | { status: "missing"; reason: string };
const have = <T>(value: T | null | undefined, reason: string): Availability<T> =>
  value === null || value === undefined || value === "" ? { status: "missing", reason } : { status: "available", value };

export type EpaInput = EpaRecord | { error: string; detail?: string } | null;
export type NhtsaInput = NhtsaSafetyRecord | null;

export interface InstantVinItem { code: string | null; name: string; msrp_cents: number | null; kind: "option" | "package"; contents: string[] }

/** Two different numbers: what EPA computes at today's prices, and what the sticker reproduces. */
export interface FuelCost {
  current_estimate: {
    annual_usd: number | null;
    five_year_difference_usd: number | null;
    /** "conventional_fuel_only" for a plug-in or flex-fuel vehicle, whose figures cover one fuel. */
    covers: "all_fuels" | "conventional_fuel_only";
    as_of: string;
  };
  /**
   * original_label_reconstruction is recomputed from EPA's label-year prices
   * and average; it is not read from this car's printed label.
   */
  sticker: {
    basis: "original_label_reconstruction" | "current_estimate";
    annual_usd: number | null;
    five_year_difference_usd: number | null;
    source: string | null;
  } | null;
}

export interface InstantVinResult {
  contract: typeof INSTANT_VIN_CONTRACT;
  vin: string;
  state: "complete" | "partial" | "unsupported" | "unavailable";
  generated_at: string;
  document_label: "Reconstructed factory build report";
  disclosure: string;
  identity: Record<"year" | "make" | "model" | "trim" | "version" | "body" | "engine" | "transmission" | "drivetrain" | "fuel_type", Availability<string>>;
  colors: { exterior: Availability<{ name: string; code: string | null }>; interior: Availability<{ name: string; code: string | null }> };
  installed: InstantVinItem[];
  /** Offered for the model but not proven on this VIN. Never printed as installed. */
  unverified_options: string[];
  standard_equipment_count: number;
  pricing: {
    currency: "USD";
    base_msrp_cents: number | null;
    options_total_cents: number | null;
    destination_cents: number | null;
    stated_total_cents: number | null;
    calculated_total_cents: number | null;
    reconciliation: string;
    reasons: string[];
  };
  epa:
    | { status: "matched"; label_basis: "current_epa_estimate"; record: EpaRecord; fuel_cost?: FuelCost }
    | { status: "ambiguous" | "missing" | "source_unavailable" | "not_requested"; reason: string; detail?: string };
  nhtsa:
    | { status: "rated"; ratings: NonNullable<NhtsaSafetyRecord["ratings"]>; vehicle_ids: number[]; evidence: string }
    | { status: "not_rated" | "ambiguous" | "not_yet_available" | "source_unavailable" | "not_requested"; reason: string };
  template:
    | {
      status: "selected"; template_key: string | null; layout_family: string; theme_version: string; approved_master: boolean;
      /** The owner-approved layout the page prints on. */
      approved_route?: { key: string; kind: ApprovedTemplateRoute["kind"] };
    }
    | { status: "unsupported" | "ineligible"; reason: string; /** With no_approved_template: each missing approval or template, named. */ missing_templates?: string[] };
  provenance: {
    decode: { source: "marketcheck_neovin"; record_source: string | null; partial: boolean; parser_version: number; fixture: boolean };
    epa_source: "fueleconomy.gov" | null;
    nhtsa_source: "api.nhtsa.gov" | null;
    nhtsa_version: string;
  };
  missing: string[];
  persisted: false;
}

export interface InstantVinComposition {
  result: InstantVinResult;
  /** Present only when a template was selected; the edge function renders from these. */
  render: { data: FactoryStickerRenderData; theme: FactoryStickerTheme } | null;
  normalized: NormalizeResult | null;
  plan: GenerationPlan | null;
}

export const INSTANT_VIN_DISCLOSURE =
  "Reconstructed factory build report compiled from licensed decode data and public EPA and NHTSA records. " +
  "It is not the original manufacturer-issued Monroney label and is not an FTC Buyers Guide.";

function fuelCostOf(record: EpaRecord, sticker: FactoryStickerRenderData["epa"] | undefined): FuelCost {
  const dual = /plug-?in|ffv|flex|bifuel|bi-fuel/i.test(record.atvType ?? "") || /\s(or|and)\s/i.test(record.fuelType ?? "");
  const basis = sticker?.costBasis;
  return {
    current_estimate: {
      annual_usd: record.annualFuelCost,
      // EPA's five-year figure for a dual-fuel vehicle is gasoline only, so it is not given.
      five_year_difference_usd: dual ? null : record.fiveYearCostDifference ?? null,
      covers: dual ? "conventional_fuel_only" : "all_fuels",
      as_of: record.checkedAt,
    },
    sticker: sticker
      ? {
        basis: basis?.kind === "original_label" ? "original_label_reconstruction" : "current_estimate",
        annual_usd: sticker.annualFuelCost ?? null,
        five_year_difference_usd: sticker.fiveYearCostDifference ?? null,
        source: basis?.kind === "original_label" ? basis.source : null,
      }
      : null,
  };
}

const text = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : "";
  return s || null;
};

function epaBlock(epa: EpaInput): InstantVinResult["epa"] {
  if (!epa) return { status: "not_requested", reason: "epa_not_requested" };
  if ("error" in epa) {
    if (epa.error === "timeout_or_network") {
      return { status: "source_unavailable", reason: epa.error, ...(epa.detail ? { detail: epa.detail } : {}) };
    }
    if (epa.error.startsWith("ambiguous") || epa.error === "powertrain_unverified") return { status: "ambiguous", reason: epa.error };
    return { status: "missing", reason: epa.error };
  }
  return { status: "matched", label_basis: "current_epa_estimate", record: epa };
}

function nhtsaBlock(rec: NhtsaInput, modelYear: number | null, currentYear: number): InstantVinResult["nhtsa"] {
  if (!rec) return { status: "not_requested", reason: "nhtsa_not_requested" };
  if (rec.status === "verified" && rec.ratings) {
    return { status: "rated", ratings: rec.ratings, vehicle_ids: rec.vehicleIds, evidence: String(rec.matchEvidence ?? "") };
  }
  if (rec.status === "not_rated") return { status: "not_rated", reason: "nhtsa_lists_variant_unrated" };
  if (rec.status === "manual_review") return { status: "ambiguous", reason: String(rec.matchEvidence ?? "candidates_disagree") };
  if (rec.status === "unavailable") return { status: "source_unavailable", reason: "request_failed" };
  // NHTSA publishes a model year's tests after it goes on sale: an unlisted current or future year is pending, not unrated.
  if (modelYear !== null && modelYear >= currentYear) return { status: "not_yet_available", reason: String(rec.matchEvidence ?? "no_variant") };
  return { status: "ambiguous", reason: String(rec.matchEvidence ?? "no_variant") };
}

/** The decode's own powertrain as a fuel name the template router reads; null when it does not say. */
function decodeFuelType(body: Record<string, unknown>): string | null {
  const pt = listingPowertrain({ powertrainType: body.powertrain_type, fuelType: body.fuel_type, trim: body.trim, model: body.model });
  if (pt === "ev") return "Electricity";
  if (pt === "phev") return "Plug-in Hybrid";
  if (pt === "hybrid") return "Hybrid";
  if (pt === "diesel") return "Diesel";
  const fuel = text(body.fuel_type) ?? "";
  if (/electric|hybrid|diesel|e85|flex|cng|hydrogen/i.test(fuel)) return null;
  // A mild hybrid carries the gasoline label.
  return pt === "gas" || pt === "mild_hybrid" || /^(gasoline|unleaded|regular|premium|midgrade)\b/i.test(fuel.trim()) ? "Gasoline" : null;
}

export function composeInstantVin(input: {
  vin: string;
  payload: unknown;
  epa: EpaInput;
  nhtsa: NhtsaInput;
  now: string;
  fixture?: boolean;
  stickerSettings?: Record<string, unknown>;
}): InstantVinComposition {
  const verdict = vinVerdict(input.vin);
  if (!verdict.ok) throw new Error(`instant_vin_invalid_vin:${verdict.reason}`);
  const vin = verdict.vin;
  const body = neovinBody(input.payload);
  const payloadVin = text(body.vin)?.toUpperCase() ?? null;
  if (payloadVin && payloadVin !== vin) throw new Error("instant_vin_vin_mismatch");

  const idText = (k: string) => have(text(body[k]), `decode_missing_${k}`);
  const color = (v: unknown, k: string) => {
    const o = v && typeof v === "object" ? v as Record<string, unknown> : null;
    const name = o ? text(o.name) : null;
    return name ? { status: "available" as const, value: { name, code: text(o!.code) } } : { status: "missing" as const, reason: `decode_missing_${k}` };
  };
  const identity = {
    year: idText("year"), make: idText("make"), model: idText("model"), trim: idText("trim"), version: idText("version"),
    body: idText("body_type"), engine: idText("engine"),
    transmission: have(text(body.transmission_description) ?? text(body.transmission), "decode_missing_transmission"),
    drivetrain: idText("drivetrain"), fuel_type: idText("fuel_type"),
  };
  const base = {
    contract: INSTANT_VIN_CONTRACT as typeof INSTANT_VIN_CONTRACT, vin, generated_at: input.now,
    document_label: "Reconstructed factory build report" as const, disclosure: INSTANT_VIN_DISCLOSURE,
    identity,
    colors: { exterior: color(body.exterior_color, "exterior_color"), interior: color(body.interior_color, "interior_color") },
    persisted: false as const,
  };
  const year = text(body.year), make = text(body.make), model = text(body.model);
  const modelYear = year && /^\d{4}$/.test(year) ? Number(year) : null;
  const epa = epaBlock(input.epa);
  const rated = nhtsaBodyGuard(input.nhtsa, {
    body: text(body.body_type), doors: text(body.doors), cab: `${text(body.version) ?? ""} ${text(body.trim) ?? ""}`,
  });
  const nhtsa = nhtsaBlock(rated, modelYear, new Date(input.now).getUTCFullYear());
  const sheet = structuredSheet(input.payload);
  const provenance: InstantVinResult["provenance"] = {
    decode: {
      source: "marketcheck_neovin", record_source: text(body.record_source),
      partial: /partial/i.test(text(body.record_source) ?? ""),
      parser_version: Number((sheet as Record<string, unknown> | null)?.parser_version ?? 0) || 0,
      fixture: input.fixture === true,
    },
    epa_source: epa.status === "matched" ? "fueleconomy.gov" : null,
    nhtsa_source: nhtsa.status === "rated" || nhtsa.status === "not_rated" ? "api.nhtsa.gov" : null,
    nhtsa_version: NHTSA_SAFETY_VERSION,
  };
  const emptyPricing: InstantVinResult["pricing"] = {
    currency: "USD", base_msrp_cents: toCents(body.msrp), options_total_cents: toCents(body.installed_options_msrp),
    destination_cents: toCents(body.delivery_charges), stated_total_cents: toCents(body.combined_msrp),
    calculated_total_cents: null, reconciliation: "NOT_RUN", reasons: [],
  };

  if (!sheet || !year || !make || !model) {
    const missing = [!sheet && "build_sheet", !year && "year", !make && "make", !model && "model"].filter(Boolean) as string[];
    return {
      result: {
        ...base, state: "unavailable", installed: [], unverified_options: [], standard_equipment_count: 0,
        pricing: emptyPricing, epa, nhtsa, template: { status: "unsupported", reason: "decode_insufficient" }, provenance, missing,
      },
      render: null, normalized: null, plan: null,
    };
  }

  const ymm = `${year} ${make} ${model}`;
  const listing = {
    id: `instant-${vin}`, vin, slug: vin.toLowerCase(), ymm, trim: text(body.trim), condition: "new",
    mc_attributes: {
      specs_source: "neovin", make,
      // The sticker normalizer reads hybrid evidence from here, as on a synced
      // listing. Without it a hybrid with an EPA gasoline fuel name prints on a
      // gasoline design.
      powertrain_type: text(body.powertrain_type) ?? undefined,
      decoded_facts: decodedFactsFrom(input.payload, { snapshotId: null, decodedAt: input.now }),
      build_sheet: sheet,
    },
    epa_economy: input.epa && !("error" in input.epa) ? input.epa : null,
    nhtsa_safety: rated,
  };
  // The QR on a saved sticker resolves to a published passport. An instant decode has none, so it carries no URL.
  const normalized = normalizeForSticker(listing, {}, "", "Reconstructed Factory Build Report");
  const plan = planGeneration({
    vin, condition: "new", corroboratingCondition: null, corroboratingMake: null,
    manufacturer: text((sheet as Record<string, unknown>).manufacturer),
    stickerSettings: input.stickerSettings ?? {}, dealerSettings: {}, normalized,
    templateVersion: INSTANT_VIN_TEMPLATE_VERSION, storedOverride: null,
  });

  const n = normalized.data;
  const audit = normalized.msrpAudit;
  // A total its printed lines do not add up to is not drawn.
  const unreconciled = audit.comparisons.some((c) => c.role === "combined_total" && c.status !== "MATCHED");
  const d: FactoryStickerRenderData = {
    ...n,
    pricing: { ...n.pricing, ...(unreconciled ? { totalUnreconciled: true as const } : {}) },
    disclaimers: [INSTANT_VIN_DISCLOSURE, ...n.disclaimers],
    decodeFuelType: decodeFuelType(body),
    approvedTemplateOnly: true,
  };
  const route = plan.kind === "ready" && !d.generic ? approvedTemplateRoute(d, plan.theme) : null;
  if (epa.status === "matched") epa.fuel_cost = fuelCostOf(epa.record, d.epa);
  const installed: InstantVinItem[] = [
    ...d.packages.map((p) => ({ code: p.code ?? null, name: p.name, msrp_cents: toCents(p.msrp), kind: "package" as const, contents: p.contents ?? [] })),
    ...d.options.map((o) => ({ code: o.code ?? null, name: o.name, msrp_cents: toCents(o.msrp), kind: "option" as const, contents: [] })),
  ];
  const pricing: InstantVinResult["pricing"] = {
    currency: "USD",
    base_msrp_cents: toCents(normalized.baseMsrp), options_total_cents: toCents(normalized.optionsTotal),
    destination_cents: toCents(normalized.destinationCharge), stated_total_cents: toCents(normalized.statedTotalMsrp),
    calculated_total_cents: toCents(audit.calculatedTotal),
    reconciliation: plan.kind === "ready" ? plan.reconciliation.status : "NOT_RUN",
    reasons: [...audit.reasons, ...(unreconciled ? ["total_msrp_unreconciled"] : [])],
  };
  // Only an owner-approved template is ever served; the generic layout is not one.
  const routing = plan.kind === "ready" && route ? templateRoutingFacts(d) : null;
  const template: InstantVinResult["template"] = plan.kind === "ready" && route && routing
    ? {
      status: "selected", template_key: plan.theme.templateOverrideKey ?? routing.template?.id ?? null,
      layout_family: plan.profileFamily, theme_version: plan.theme.oemThemeVersion,
      approved_master: routing.servedByApprovedMaster, approved_route: { key: route.key, kind: route.kind },
    }
    : plan.kind === "ready" ? { status: "unsupported", reason: "no_approved_template", missing_templates: templateBlocker(d).missing }
    : plan.kind === "selection_blocked" ? { status: "unsupported", reason: plan.reason }
    : { status: "ineligible", reason: plan.eligibility.reasons.join("; ") || plan.eligibility.status };

  const missing = [...normalized.missing];
  if (unreconciled) missing.push("total_msrp_unreconciled");
  if (epa.status !== "matched") missing.push(`epa:${epa.status}`);
  if (nhtsa.status !== "rated" && nhtsa.status !== "not_rated") missing.push(`nhtsa:${nhtsa.status}`);
  const state: InstantVinResult["state"] = template.status !== "selected" ? "unsupported"
    : missing.length || pricing.reconciliation !== "MATCHED" || provenance.decode.partial ? "partial" : "complete";

  return {
    result: {
      ...base, state, installed, unverified_options: normalized.unverifiedOptions,
      standard_equipment_count: Object.values(d.standardEquipment).reduce((n, lines) => n + lines.length, 0),
      pricing, epa, nhtsa, template, provenance, missing: [...new Set(missing)],
    },
    render: plan.kind === "ready" && template.status === "selected" ? { data: d, theme: plan.theme } : null,
    normalized, plan,
  };
}
