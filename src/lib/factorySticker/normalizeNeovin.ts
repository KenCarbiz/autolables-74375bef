import { parseYmm } from "./ymm.ts";
import type {
  ConfidenceLevel,
  FactoryStickerData,
  SourceClassification,
  StickerWarranty,
  VehicleCondition,
  VerificationStatus,
} from "./types.ts";
import { vinNormalize } from "./validate.ts";
import { buildEquipment, type RawOptionInput, type RawPackageInput, type RawStandardItem } from "./equipment.ts";
import { REFERENCE_TOTAL_LABELS, comboComponentIndexes, derivePriceStatus, reconcileMsrp, type PricedComponent } from "./pricing.ts";
import { originalWarrantyTerms } from "./warrantyTerms.ts";

export class VinMismatchError extends Error {
  readonly listingVin: string;
  readonly payloadVin: string;
  constructor(listingVin: string, payloadVin: string) {
    super(`payload VIN ${payloadVin} does not match listing VIN ${listingVin}`);
    this.name = "VinMismatchError";
    this.listingVin = listingVin;
    this.payloadVin = payloadVin;
  }
}

export class NeovinNormalizeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NeovinNormalizeError";
  }
}

export interface NormalizeNeovinInput {
  listing: {
    id: string;
    vin: string;
    ymm?: string | null;
    trim?: string | null;
    condition?: string | null;
    features?: unknown;
    mc_attributes?: Record<string, unknown> | null;
    warranty_info?: Record<string, unknown> | null;
  };
  dealer: {
    tenantId: string;
    name: string;
    address?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    phone?: string;
    website?: string;
    authorizedLogoUrl?: string;
  };
  document: {
    documentId: string;
    passportUrl: string;
    templateVersion: string;
    rendererVersion: string;
    dataVersion: string;
    generatedAt?: string;
  };
}

const str = (v: unknown): string | undefined => {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t ? t : undefined;
};

const posNum = (v: unknown): number | undefined => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

// One parser, not two. This module used to carry its own copy that knew
// five multi-word makes and no sub-brand remap, so the same ymm could
// resolve to a different make here than in the renderer.
function parseYmmStrict(ymm: string): { year: number; make: string; model: string } {
  const parsed = parseYmm(ymm);
  const year = Number(parsed.year);
  if (!Number.isInteger(year) || year < 1950 || year > 2100 || !parsed.make || !parsed.model) {
    throw new NeovinNormalizeError(`cannot parse year/make/model from ymm "${ymm}"`);
  }
  return { year, make: parsed.make, model: parsed.model };
}

const mapCondition = (raw: string | null | undefined): VehicleCondition => {
  const c = String(raw ?? "").trim().toLowerCase();
  if (c === "new") return "NEW";
  if (c === "cpo" || c === "certified" || c === "certified pre-owned") return "CPO";
  if (c === "demo" || c === "demonstrator") return "DEMO";
  return "USED";
};

const nameList = (v: unknown): string[] =>
  (Array.isArray(v) ? v : [])
    .map((x) => (typeof x === "string" ? x : str((x as Record<string, unknown>)?.name) ?? ""))
    .map((s) => s.trim())
    .filter(Boolean);

interface RawSheetItem {
  name?: unknown;
  msrp?: unknown;
  price?: unknown;
  sale_price?: unknown;
  contents?: unknown;
  included?: unknown;
  price_status?: unknown;
  no_charge?: unknown;
  oem_credit?: unknown;
  code?: unknown;
  description?: unknown;
  verified?: unknown;
  kind?: unknown;
  provider_type?: unknown;
  dealer_installed?: unknown;
  dio?: unknown;
}

/** A price as supplied: "" / absent → undefined (unknown); "0" → 0; "-500" → -500. */
const amountOf = (v: unknown): number | undefined => {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v !== "string") return undefined;
  const s = v.replace(/[,$\s]/g, "");
  return s && Number.isFinite(Number(s)) ? Number(s) : undefined;
};

const toPricedFields = (item: RawSheetItem) => {
  const price = amountOf(item.msrp ?? item.price);
  return derivePriceStatus({
    price,
    explicitIncluded: item.included === true || String(item.price_status ?? "").toLowerCase() === "included",
    explicitNoCharge: item.no_charge === true || String(item.price_status ?? "").toLowerCase() === "no_charge",
    oemCredit: item.oem_credit === true || String(item.kind ?? "") === "credit",
  });
};

const isUnverified = (item: RawSheetItem): boolean => item.verified === false || item.verified === "false";
const isDealerInstalled = (item: RawSheetItem): boolean => item.dealer_installed === true || item.dio === true;

const objOf = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;

export function normalizeNeovin(input: NormalizeNeovinInput): FactoryStickerData {
  const { listing, dealer, document } = input;
  const mc = (listing.mc_attributes ?? {}) as Record<string, unknown>;

  const vin = vinNormalize(listing.vin);
  const payloadVinRaw = str(mc.vin);
  if (payloadVinRaw) {
    const payloadVin = vinNormalize(payloadVinRaw);
    if (payloadVin !== vin) throw new VinMismatchError(vin, payloadVin);
  }

  const ymm = str(listing.ymm);
  if (!ymm) throw new NeovinNormalizeError("listing.ymm is required to establish vehicle identity");
  const { year, make, model } = parseYmmStrict(ymm);

  // Factory and mechanical facts belong to the decode; the inventory sync
  // rewrites the top-level copies from its feed, so decoded_facts reads first.
  const decoded = objOf(mc.decoded_facts);
  const fact = (key: string): unknown => {
    const d = decoded?.[key];
    return d !== null && d !== undefined && String(d).trim() !== "" ? d : mc[key];
  };

  const sheet = (mc.build_sheet && typeof mc.build_sheet === "object" ? mc.build_sheet : null) as
    | ({ packages?: unknown; options?: unknown; key_features?: unknown; standard?: unknown; generic?: unknown; source?: unknown } & Record<string, unknown>)
    | null;
  const sheetGeneric = sheet?.generic === true;
  const isNeovin = String(mc.specs_source ?? "") === "neovin" || String(sheet?.source ?? "") === "neovin";
  const hasOptionsArray = Array.isArray(mc.options);

  const packages: RawPackageInput[] = [];
  const options: RawOptionInput[] = [];
  const standard: RawStandardItem[] = [];
  // Listed for the MSRP audit, never printed as installed: options the decode
  // did not verify on this VIN, and dealer-installed items.
  const unverifiedItems: PricedComponent[] = [];
  const dealerInstalledItems: PricedComponent[] = [];
  const setAside = (raw: RawSheetItem, name: string): boolean => {
    const bucket = isUnverified(raw) ? unverifiedItems : isDealerInstalled(raw) ? dealerInstalledItems : null;
    if (!bucket) return false;
    bucket.push({ name, ...(str(raw.code) ? { code: str(raw.code) } : {}), ...toPricedFields(raw) });
    return true;
  };
  // buildEquipment re-cases names, so the side tables key on the bare letters and digits.
  const itemKey = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const saleOf = new Map<string, number>();
  const kindOf = new Map<string, string>();

  if (sheet) {
    for (const raw of (Array.isArray(sheet.packages) ? sheet.packages : []) as RawSheetItem[]) {
      const name = str(raw?.name);
      if (!name || setAside(raw, name)) continue;
      const sale = amountOf(raw.sale_price);
      if (sale !== undefined) saleOf.set(itemKey(name), sale);
      packages.push({
        ...(str(raw?.code) !== undefined ? { code: str(raw?.code) } : {}),
        name,
        ...(str(raw?.description) !== undefined ? { description: str(raw?.description) } : {}),
        ...toPricedFields(raw),
        features: nameList(raw?.contents),
      });
    }
    for (const raw of (Array.isArray(sheet.options) ? sheet.options : []) as RawSheetItem[]) {
      const name = str(raw?.name);
      if (!name || setAside(raw, name)) continue;
      const sale = amountOf(raw.sale_price);
      if (sale !== undefined) saleOf.set(itemKey(name), sale);
      const kind = str(raw.kind) ?? str(raw.provider_type);
      if (kind) kindOf.set(itemKey(name), kind);
      options.push({
        ...(str(raw?.code) !== undefined ? { code: str(raw?.code) } : {}),
        name,
        ...(str(raw?.description) !== undefined ? { description: str(raw?.description) } : {}),
        ...toPricedFields(raw),
      });
    }
    for (const src of [sheet.key_features, sheet.standard]) {
      if (src && typeof src === "object" && !Array.isArray(src)) {
        for (const [cat, items] of Object.entries(src as Record<string, unknown>)) {
          for (const name of nameList(items)) standard.push({ name, categoryHint: cat });
        }
      }
    }
  } else {
    for (const name of nameList(mc.options)) options.push({ name, priceStatus: "UNAVAILABLE" });
    for (const name of nameList(mc.features)) standard.push({ name });
  }
  if (!standard.length && !options.length && !packages.length) {
    for (const name of nameList(listing.features)) standard.push({ name });
  }

  // A combined option and its listed parts are one charge (see comboComponentIndexes).
  const comboIdx = comboComponentIndexes(options.map((o) => ({ name: o.name, msrp: typeof o.price === "number" ? o.price : null })));
  const equipmentResult = buildEquipment({
    standard, packages, options: comboIdx.size ? options.filter((_, i) => !comboIdx.has(i)) : options, make,
  });

  // marketcheck-specs extracts Monroney pricing into `build_sheet.pricing`,
  // while this normalizer historically read only the top level of
  // mc_attributes. Reading both recovers pricing already retrieved and
  // stored — a vehicle could otherwise hold a complete base / destination /
  // total set and still render a sticker with no MSRP at all.
  const sheetPricing = (sheet?.pricing && typeof sheet.pricing === "object"
    ? sheet.pricing
    : {}) as Record<string, unknown>;

  // The audit's other inputs: the canonical extraction where the sheet has
  // one, else the legacy lifted copies. Each keeps the provider's own label.
  const canonical = objOf(sheet?.canonical);
  const cPricing = objOf(canonical?.pricing) ?? {};
  const variants = objOf(cPricing.variants) ?? objOf(sheet?.msrp_variants) ?? objOf(mc.msrp_variants) ?? {};
  const referenceTotals = Object.fromEntries(
    REFERENCE_TOTAL_LABELS.flatMap((label) => (posNum(variants[label]) !== undefined ? [[label, posNum(variants[label])]] : [])),
  ) as Record<string, number>;
  const providerOptionsTotal = canonical && "installed_options_msrp" in cPricing
    ? amountOf(cPricing.installed_options_msrp)
    : amountOf(sheet?.installed_options_msrp ?? mc.installed_options_msrp);
  const colors = objOf(sheet?.colors);
  const completeness = objOf(canonical?.completeness) ?? {};
  const recordSource = str(objOf(canonical?.coverage)?.record_source) ?? str(objOf(sheet?.taxonomy)?.record_source)
    ?? str(objOf(mc.taxonomy)?.record_source);
  const canonicalItems = (Array.isArray(canonical?.installed) ? canonical!.installed : []) as Array<Record<string, unknown>>;
  const taxes = (objOf(cPricing.taxes) ?? {}) as Record<string, number>;
  const guzzler = Object.entries(taxes).filter(([k, v]) => /guzzler/i.test(k) && Number(v) > 0)
    .reduce((s, [, v]) => s + Number(v), 0);

  const pricing = reconcileMsrp({
    // `mc.msrp` is deliberately absent here. It is the feed's current
    // asking/market figure, not a manufacturer price: on the real 2019 Q50
    // (JN1FV7AR5KM800521) it reads 27,887 against an actual base MSRP of
    // 53,350. Printing it as "Base MSRP" would put a fabricated
    // manufacturer price on the reproduction, so an unknown base stays
    // unknown and the reconciler reports the gap instead.
    baseMsrp: posNum(mc.base_msrp ?? sheetPricing.base_msrp),
    destinationCharge: posNum(mc.delivery_charges ?? mc.destination_charge ?? sheetPricing.destination_charge),
    sourceReportedTotalMsrp: posNum(mc.total_msrp ?? mc.sticker_total_msrp ?? sheetPricing.total_msrp),
    ...(guzzler > 0 ? { gasGuzzlerTax: guzzler } : {}),
    // A negative price can only have survived derivePriceStatus via an explicit
    // oem_credit flag, so re-flag it for the reconciler.
    packages: equipmentResult.packages.map((p) => ({
      name: p.name, price: p.price, priceStatus: p.priceStatus, oemCredit: (p.price ?? 0) < 0,
      ...(p.code ? { code: p.code } : {}), contents: p.features,
      ...(saleOf.has(itemKey(p.name)) ? { salePrice: saleOf.get(itemKey(p.name)) } : {}),
    })),
    options: equipmentResult.options.map((o) => ({
      name: o.name, price: o.price, priceStatus: o.priceStatus, oemCredit: (o.price ?? 0) < 0,
      ...(o.code ? { code: o.code } : {}),
      ...(saleOf.has(itemKey(o.name)) ? { salePrice: saleOf.get(itemKey(o.name)) } : {}),
      ...(kindOf.has(itemKey(o.name)) ? { kind: kindOf.get(itemKey(o.name)) } : {}),
    })),
    unverifiedItems,
    dealerInstalledItems,
    ...(providerOptionsTotal !== undefined ? { providerOptionsTotal } : {}),
    referenceTotals,
    ...(str(cPricing.msrp_label) ?? str(sheet?.msrp_label) ? { msrpLabel: str(cPricing.msrp_label) ?? str(sheet?.msrp_label) } : {}),
    ...(amountOf(objOf(colors?.exterior)?.msrp) !== undefined ? { exteriorColorMsrp: amountOf(objOf(colors?.exterior)?.msrp) } : {}),
    codesWithoutDetail: nameList(completeness.codes_without_detail),
    conflictedItems: canonicalItems
      .filter((i) => (Array.isArray(i.conflicts) ? i.conflicts as Array<{ field?: unknown }> : [])
        .some((c) => ["msrp", "sale_price", "name", "verified", "provider_type"].includes(String(c.field))))
      .map((i) => [str(i.code), str(i.name)].filter(Boolean).join(" ")),
    recordPartial: objOf(canonical?.coverage)?.partial === true || /^partial/i.test(recordSource ?? ""),
    recordCountry: str(canonical?.record_country) ?? null,
    otherTaxes: Object.fromEntries(Object.entries(taxes).filter(([k]) => !/guzzler/i.test(k))),
    discounts: (objOf(cPricing.discounts) ?? {}) as Record<string, number>,
  });

  let sourceClassification: SourceClassification;
  let confidence: ConfidenceLevel;
  if (isNeovin && hasOptionsArray && !sheetGeneric) {
    sourceClassification = "OEM_BUILD_DATA";
    confidence = "HIGH";
  } else if (standard.length || options.length || packages.length) {
    sourceClassification = "CONFIGURATION_MATCH";
    confidence = "MEDIUM";
  } else {
    sourceClassification = "CONFIGURATION_MATCH";
    confidence = "LOW";
  }
  const verificationStatus: VerificationStatus = confidence === "HIGH" ? "AUTO_VERIFIED" : "REVIEW_REQUIRED";

  const cityMpg = posNum(fact("city_mpg"));
  const highwayMpg = posNum(fact("highway_mpg"));
  const combinedMpg = posNum(fact("combined_mpg"));
  const hasEpa = cityMpg !== undefined || highwayMpg !== undefined || combinedMpg !== undefined;

  const w = (listing.warranty_info ?? {}) as Record<string, unknown>;
  const warrantyFields = {
    basic: str(w.basic ?? w.basic_warranty),
    powertrain: str(w.powertrain ?? w.powertrain_warranty),
    corrosion: str(w.corrosion),
    roadside: str(w.roadside ?? w.roadside_assistance),
    emissions: str(w.emissions),
  };
  const hasWarranty = Object.values(warrantyFields).some((v) => v !== undefined);
  // Without listing-level terms, the decode's original factory terms (from a
  // VIN-specific sheet only) stand in; they are provider-sourced, so verified.
  const decodedTerms = hasWarranty || sheetGeneric
    ? null
    : originalWarrantyTerms(sheet?.warranty ?? canonical?.warranty ?? mc.factory_warranty);
  const warranty: StickerWarranty | undefined = hasWarranty
    ? {
        ...(warrantyFields.basic !== undefined ? { basic: warrantyFields.basic } : {}),
        ...(warrantyFields.powertrain !== undefined ? { powertrain: warrantyFields.powertrain } : {}),
        ...(warrantyFields.corrosion !== undefined ? { corrosion: warrantyFields.corrosion } : {}),
        ...(warrantyFields.roadside !== undefined ? { roadside: warrantyFields.roadside } : {}),
        ...(warrantyFields.emissions !== undefined ? { emissions: warrantyFields.emissions } : {}),
        sourceVerified: w.source_verified === true || w.verified === true,
      }
    : decodedTerms ? { ...decodedTerms, sourceVerified: true } : undefined;

  const optional = <T>(key: string, value: T | undefined): Record<string, T> =>
    value === undefined ? ({} as Record<string, T>) : ({ [key]: value } as Record<string, T>);

  return {
    vehicle: {
      vin,
      year,
      make,
      model,
      ...optional("trim", str(listing.trim) ?? str(mc.trim)),
      ...optional("series", str(mc.series)),
      ...optional("bodyStyle", str(fact("body_type"))),
      ...optional("stockNumber", str(mc.stock_no)),
      condition: mapCondition(listing.condition),
      ...optional("exteriorColor", str(mc.exterior_color) ?? str(mc.base_ext_color)),
      ...optional("exteriorColorCode", str(mc.ext_color_code)),
      ...optional("interiorColor", str(mc.interior_color) ?? str(mc.base_int_color)),
      ...optional("interiorColorCode", str(mc.int_color_code)),
      ...optional("engine", str(fact("engine"))),
      ...optional("transmission", str(fact("transmission"))),
      ...optional("drivetrain", str(fact("drivetrain"))),
      ...optional("fuelType", str(fact("fuel_type"))),
    },
    equipment: {
      standard: equipmentResult.standard,
      packages: equipmentResult.packages,
      options: equipmentResult.options,
    },
    pricing: {
      currency: pricing.currency,
      ...optional("baseMsrp", pricing.baseMsrp),
      ...optional("packagesTotal", pricing.packagesTotal),
      ...optional("optionsTotal", pricing.optionsTotal),
      ...optional("factoryInstalledTotal", pricing.factoryInstalledTotal),
      ...optional("destinationCharge", pricing.destinationCharge),
      ...optional("calculatedTotalMsrp", pricing.calculatedTotalMsrp),
      ...optional("sourceReportedTotalMsrp", pricing.sourceReportedTotalMsrp),
      ...optional("reconciliationDifference", pricing.reconciliationDifference),
      reconciliationStatus: pricing.reconciliationStatus,
      ...optional("reconciliationReasons", pricing.reconciliationReasons),
    },
    regulatory: {
      epaStatus: hasEpa ? "VERIFIED" : "UNAVAILABLE",
      ...optional("cityMpg", cityMpg),
      ...optional("highwayMpg", highwayMpg),
      ...optional("combinedMpg", combinedMpg),
      ...optional("epaSourceReference", hasEpa ? "neovin:build" : undefined),
      nhtsaStatus: "UNAVAILABLE",
    },
    factory: {},
    ...(warranty ? { warranty } : {}),
    dealer: {
      tenantId: dealer.tenantId,
      name: dealer.name,
      ...optional("address", dealer.address),
      ...optional("city", dealer.city),
      ...optional("state", dealer.state),
      ...optional("postalCode", dealer.postalCode),
      ...optional("phone", dealer.phone),
      ...optional("website", dealer.website),
      ...optional("authorizedLogoUrl", dealer.authorizedLogoUrl),
    },
    document: {
      vehicleId: listing.id,
      documentId: document.documentId,
      sourceProvider: "NEOVIN",
      sourceClassification,
      confidence,
      verificationStatus,
      generatedAt: document.generatedAt ?? new Date().toISOString(),
      passportUrl: document.passportUrl,
      templateVersion: document.templateVersion,
      rendererVersion: document.rendererVersion,
      dataVersion: document.dataVersion,
    },
  };
}
