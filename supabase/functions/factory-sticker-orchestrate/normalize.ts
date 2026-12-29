// Thin server-side adapter: SAVED listing data → FactoryStickerRenderData.
// The full normalization library lives client-side (src/lib/factorySticker)
// where it is unit-tested; this adapter only reshapes what is already stored
// on vehicle_listings (mc_attributes.build_sheet, epa_economy) and
// dealer_profiles.settings. It performs NO provider calls and invents no
// facts: missing fields stay null and lower the confidence grade.
import { parseYmm } from "../_shared/factorySticker/lib/ymm.ts";
import { readEpa } from "../_shared/epaSnapshot.ts";
import { originalLabelCost } from "../_shared/factorySticker/lib/labelCostBasis.ts";
import { exteriorColorConflict } from "../_shared/factorySticker/lib/paintConflict.ts";
import { decideDrivetrain, isRatingMetadata, splitRatingMetadata, type DrivetrainEvidence } from "../_shared/factorySticker/lib/oem/sourceCorrections.ts";

import { driveOf, listingPowertrain, litersOf, storedEpaConflict } from "../_shared/epaMatch.ts";
import { stickerSafety, type NhtsaSafetyRecord } from "../_shared/nhtsaSafety.ts";
import { hasBuiltCatalogTemplates, usesDecodeGasolineFuel } from "../_shared/factorySticker/lib/oem/templateCatalog.ts";
import type { FactoryStickerRenderData } from "../_shared/factorySticker/lib/render/contract.ts";
import { REFERENCE_TOTAL_LABELS, comboComponentIndexes, type MsrpAudit, type MsrpAuditItem } from "../_shared/factorySticker/lib/pricing.ts";
export { dropComboComponents } from "../_shared/factorySticker/lib/pricing.ts";
import { reconcileMsrp } from "../_shared/factorySticker/lib/autoPublish.ts";
import type { MsrpAuditExtras } from "../_shared/factorySticker/lib/generationPlan.ts";
import { originalWarrantyTerms } from "../_shared/factorySticker/lib/warrantyTerms.ts";
import { OEM_LABEL_COPY_NOTE, copyPricesAgree, oemLabelCopyOf } from "./oemLabelCopy.ts";

// deno-lint-ignore no-explicit-any
type AnyRow = Record<string, any>;

export interface NormalizeResult {
  data: FactoryStickerRenderData;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  missing: string[];
  /** Options and packages the decode marks verified=false: available for the model, not proven on this VIN. Never printed as installed. */
  unverifiedOptions: string[];
  /** A guessed factory paint the dealer feed contradicts; the color prints Not Available and the sticker is held. */
  paintConflict: { decoded: string; feed: string } | null;
  /** Dealer-installed items: never on the factory document or in its subtotal; listed for the audit. */
  dealerInstalledItems: string[];
  /** From build_sheet.pricing when present (sticker-grade fields). */
  baseMsrp: number | null;
  destinationCharge: number | null;
  /** Itemized factory MSRP: unique installed items, credits negative, $0 kept, unknown prices left out. */
  optionsTotal: number | null;
  statedTotalMsrp: number | null;
  /** Everything else the MSRP audit reads (installed items, provider subtotal, labelled reference totals). */
  msrpInputs: MsrpAuditExtras;
  /** The shared MSRP audit over these inputs (the same call planGeneration makes). */
  msrpAudit: MsrpAudit;
  /** Source values replaced under a recorded manufacturer rule, and decoder
   *  metadata removed from the equipment list. Persisted for audit. */
  sourceCorrections: {
    drivetrain: { source: string | null; printed: string | null; ruleId: string; evidence: DrivetrainEvidence } | null;
    ratingMetadataRemoved: string[];
  };
}

const num = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const str = (v: unknown): string | null => {
  const s = String(v ?? "").trim();
  return s || null;
};
/** An item price as supplied: "" / null / absent → null (unknown); "0" → 0; "-500" → -500 (credit). */
const amount = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.replace(/[,$\s]/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const obj = (v: unknown): AnyRow | null => (v && typeof v === "object" && !Array.isArray(v) ? v as AnyRow : null);
const verifiedOf = (v: unknown): boolean | null =>
  v === true || v === "true" ? true : v === false || v === "false" ? false : null;

/** The decoder's port-installed marker: "Cargo Package (PIO)" is printed "Cargo Package", as the label prints it. */
const withoutPioMarker = (name: string): string => name.replace(/\s*\(\s*PIO\s*\)\s*/gi, " ").replace(/\s+/g, " ").trim();

/** A plug-in hybrid by EPA's own record: its combined MPG (comb08) is the gasoline-only figure. */
const isPlugInRecord = (v: { atvType: string | null; fuelType: string | null }): boolean =>
  /plug-?in/i.test(v.atvType ?? "") || /(gas|gasoline|premium|regular|midgrade|diesel)\s+(and|or)\s+electricity/i.test(v.fuelType ?? "");

// Item fields whose disagreement across provider collections leaves the price table unproven.
const PRICE_CONFLICT_FIELDS = new Set(["msrp", "sale_price", "name", "verified", "provider_type"]);

/**
 * Original factory warranty terms from the decode, as printable lines (see
 * originalWarrantyTerms). These are the terms when new, never coverage remaining.
 */
export function factoryWarrantyLines(value: unknown): NonNullable<FactoryStickerRenderData["warranty"]> | null {
  const t = originalWarrantyTerms(value);
  return t
    ? {
      basic: t.basic ?? null, powertrain: t.powertrain ?? null, corrosion: t.corrosion ?? null,
      roadside: t.roadside ?? null, emissions: t.emissions ?? null,
    }
    : null;
}

const catMap = (obj: unknown): Record<string, string[]> => {
  const out: Record<string, string[]> = {};
  if (obj && typeof obj === "object" && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const names = (Array.isArray(v) ? v : []).map((x) => String(x ?? "").trim()).filter(Boolean);
      if (names.length) out[k] = names;
    }
  }
  return out;
};

export function normalizeForSticker(
  listing: AnyRow,
  dealerSettings: Record<string, unknown>,
  passportUrl: string,
  title: string,
): NormalizeResult {
  const mc = (listing.mc_attributes || {}) as AnyRow;
  const sheet = (mc.build_sheet || null) as AnyRow | null;
  const pricing = (sheet?.pricing || {}) as AnyRow;
  const missing: string[] = [];
  // Factory and mechanical facts belong to the decode. The inventory sync
  // rewrites the top-level copies from its feed every night and records a
  // disagreement in field_conflicts, so decoded_facts is read first.
  const decoded = obj(mc.decoded_facts);
  const fact = (key: string): unknown => {
    const d = decoded?.[key];
    return d !== null && d !== undefined && String(d).trim() !== "" ? d : mc[key];
  };

  const condRaw = String(listing.condition || "used").toLowerCase();
  const condition: "new" | "used" | "cpo" =
    condRaw === "new" ? "new" : (condRaw === "cpo" || condRaw === "certified") ? "cpo" : "used";

  // vehicle_listings has no make/model columns — identity comes out of the
  // free-text ymm. parseYmm knows the multi-word brands; a positional split
  // turned "Land Rover Defender" into make "Land" and lost the template.
  const parsed = parseYmm(listing.ymm as string | null | undefined);
  const identity = {
    year: parsed.year,
    make: parsed.make,
    model: parsed.model,
    trim: str(listing.trim),
  };
  if (!identity.year || !identity.make || !identity.model) missing.push("identity");

  // NeoVIN marks an option verified=false when it is only available for the
  // model; printing it under installed options would misstate the build.
  // Dealer-installed items never belong on the factory document. Prices are
  // read as supplied: an explicit $0 stays 0, a credit stays negative and an
  // unknown price stays null (printed as not priced, never as $0).
  const canonical = obj(sheet?.canonical);
  const canonicalItems = (Array.isArray(canonical?.installed) ? canonical!.installed : []) as AnyRow[];
  const canonicalByCode = new Map(canonicalItems.filter((i) => str(i?.code)).map((i) => [String(i.code).trim().toUpperCase(), i]));
  const unverifiedOptions: string[] = [];
  const dealerInstalledItems: string[] = [];
  const auditItems: MsrpAuditItem[] = [];
  const readItem = (x: AnyRow, isPackage: boolean) => {
    const name = withoutPioMarker(String(x?.name ?? ""));
    const code = str(x?.code);
    const msrp = amount(x?.msrp ?? x?.price);
    const verified = verifiedOf(x?.verified);
    const dealerInstalled = x?.dealer_installed === true || x?.dio === true;
    const included = x?.included === true || String(x?.price_status ?? "").toLowerCase() === "included";
    const contents = (Array.isArray(x?.contents) ? x.contents : []).map((c: unknown) => String(c ?? "")).filter(Boolean);
    const flags = obj(canonicalByCode.get(String(code ?? "").toUpperCase())?.flags) ?? {};
    let audit: MsrpAuditItem | null = null;
    if (name) {
      audit = {
        code, name, msrp,
        kind: isPackage ? "package" : str(x?.kind) ?? "option",
        providerType: str(x?.provider_type ?? x?.type),
        salePrice: amount(x?.sale_price),
        verified,
        ...(dealerInstalled ? { dealerInstalled: true } : {}),
        ...(included ? { included: true } : {}),
        ...(x?.on_sticker_unpriced === true || flags.on_sticker_unpriced === true ? { unpricedOnSticker: true } : {}),
        ...(isPackage && contents.length ? { contents } : {}),
      };
      auditItems.push(audit);
      if (verified === false) unverifiedOptions.push(name);
      else if (dealerInstalled) dealerInstalledItems.push(name);
    }
    return { name, code, msrp, included, contents, audit, printed: !!name && verified !== false && !dealerInstalled };
  };
  // A reviewed manufacturer copy of this VIN's label supplies the price lines
  // when its base, destination and total equal the decode's; otherwise the
  // decode's lines stand and the disagreement holds the sticker.
  const labelCopy = oemLabelCopyOf(mc.oem_label_copy, String(listing.vin || ""));
  const copyLines = labelCopy && copyPricesAgree(labelCopy, {
    baseMsrp: num(pricing.base_msrp) ?? num(mc.base_msrp),
    destination: num(pricing.destination_charge),
    total: num(pricing.total_msrp),
  }) ? labelCopy.lines : null;
  if (labelCopy && !copyLines) missing.push("oem_label_copy_price_conflict");
  const copyRow = (l: { name: string; price: number | null; contents: string[] }) => ({
    name: l.name, msrp: l.price ?? 0, verified: true, provider_type: "oem_label_copy", contents: l.contents,
    ...(l.price === null ? { included: true } : {}),
  });
  // Copy lines stay one list in the copy's own print order, contents included.
  const sheetPackages = copyLines ? [] : (Array.isArray(sheet?.packages) ? sheet!.packages : []);
  const sheetOptions = copyLines ? copyLines.map(copyRow) : (Array.isArray(sheet?.options) ? sheet!.options : []);
  const packages = sheetPackages.map((p: AnyRow) => readItem(p, true))
    .filter((p: { printed: boolean }) => p.printed)
    .map((p: { name: string; code: string | null; msrp: number | null; included: boolean; contents: string[] }) => ({
      name: p.name, code: p.code, msrp: p.msrp, contents: p.contents,
      ...(p.msrp === null && !p.included ? { unpriced: true } : {}),
    }));
  const printedOptions = sheetOptions.map((o: AnyRow) => readItem(o, false))
    .filter((o: { printed: boolean }) => o.printed);
  // A combined option and its listed parts are one charge: the parts leave
  // both the printed list and the audit, so neither counts it twice.
  const comboIdx = comboComponentIndexes(printedOptions);
  const options = printedOptions.filter((_: unknown, i: number) => !comboIdx.has(i))
    .map((o: { name: string; code: string | null; msrp: number | null; included: boolean; contents: string[] }) => ({
      name: o.name, code: o.code, msrp: o.msrp, ...(o.included ? { included: true } : {}),
      ...(copyLines && o.contents.length ? { contents: o.contents } : {}),
    }));
  if (comboIdx.size) {
    const parts = new Set(printedOptions.filter((_: unknown, i: number) => comboIdx.has(i)).map((o: { audit: MsrpAuditItem | null }) => o.audit));
    for (let i = auditItems.length - 1; i >= 0; i--) if (parts.has(auditItems[i])) auditItems.splice(i, 1);
  }

  if (!sheet) missing.push("build_sheet");
  if (unverifiedOptions.length) missing.push("option_install_unverified");

  // marketcheck-specs lifts base MSRP to the top level precisely so every
  // consumer can read it there, and DECODE_OWNED_KEYS preserves that copy
  // independently of build_sheet. Reading only the nested value threw away
  // an MSRP we already held.
  const baseMsrp = num(pricing.base_msrp) ?? num(mc.base_msrp);
  const destinationCharge = num(pricing.destination_charge);
  // Deliberately NOT falling back to `mc.msrp`. That field is the feed's
  // current asking/market figure, not a manufacturer price: on the real 2019
  // Q50 (JN1FV7AR5KM800521) it reads 27,887 while the vehicle's actual base
  // MSRP was 53,350. Printing it as TOTAL MSRP puts a fabricated
  // manufacturer price on a compliance document. Both sibling normalizers
  // (vehicleTruth/ingest.ts, normalizeNeovin.ts) already refuse it; this is
  // the path that actually renders the PDF, so it has to refuse it too.
  const statedTotalMsrp = num(pricing.total_msrp);
  if (!baseMsrp) missing.push("base_msrp");
  if (!destinationCharge) missing.push("destination_charge");

  // Everything else the MSRP audit compares. Each figure keeps the
  // provider's own label; the canonical extraction wins over the legacy
  // lifted copies because it keeps an explicit 0 the lifted copy drops.
  const cPricing = obj(canonical?.pricing) ?? {};
  const variants = obj(cPricing.variants) ?? obj(sheet?.msrp_variants) ?? obj(mc.msrp_variants) ?? {};
  const referenceTotals = Object.fromEntries(
    REFERENCE_TOTAL_LABELS.flatMap((label) => (num(variants[label]) !== null ? [[label, num(variants[label])!]] : [])),
  );
  const providerOptionsTotal = canonical && "installed_options_msrp" in cPricing
    ? amount(cPricing.installed_options_msrp)
    : amount(sheet?.installed_options_msrp ?? mc.installed_options_msrp);
  const taxes = (obj(cPricing.taxes) ?? {}) as Record<string, number>;
  const charges = Object.fromEntries(Object.entries(taxes).filter(([k, v]) => /guzzler/i.test(k) && Number(v) > 0));
  const otherTaxes = Object.fromEntries(Object.entries(taxes).filter(([k]) => !/guzzler/i.test(k)));
  const gasGuzzlerTax = Object.values(charges).reduce((s, v) => s + Number(v), 0) || null;
  const exterior = obj(sheet?.colors?.exterior) ?? obj(canonical?.colors?.exterior);
  const completeness = obj(canonical?.completeness) ?? {};
  const recordSource = str(obj(canonical?.coverage)?.record_source) ?? str(obj(sheet?.taxonomy)?.record_source)
    ?? str(obj(mc.taxonomy)?.record_source);
  const msrpInputs: MsrpAuditExtras = {
    items: auditItems,
    providerOptionsTotal,
    referenceTotals,
    msrpLabel: str(cPricing.msrp_label) ?? str(sheet?.msrp_label) ?? str(mc.msrp_label),
    // The copy's own paint line is this VIN's paint charge; the decode's colour price is not.
    exteriorColorMsrp: copyLines ? null : amount(exterior?.msrp),
    codesWithoutDetail: (Array.isArray(completeness.codes_without_detail) ? completeness.codes_without_detail : [])
      .map((c: unknown) => String(c ?? "")).filter(Boolean),
    conflictedItems: canonicalItems
      .filter((i) => (Array.isArray(i?.conflicts) ? i.conflicts : []).some((c: AnyRow) => PRICE_CONFLICT_FIELDS.has(String(c?.field))))
      .map((i) => [str(i.code), str(i.name)].filter(Boolean).join(" ")),
    recordPartial: obj(canonical?.coverage)?.partial === true || /^partial/i.test(recordSource ?? ""),
    recordCountry: str(canonical?.record_country) ?? null,
    charges,
    otherTaxes,
    discounts: (obj(cPricing.discounts) ?? {}) as Record<string, number>,
  };
  const msrpAudit = reconcileMsrp({ ...msrpInputs, baseMsrp, optionsTotal: null, destinationCharge, statedTotalMsrp }).audit;
  const optionsTotal = msrpAudit.itemizedMsrp;

  const colorOf = (c: unknown) => {
    if (typeof c === "string") return { name: str(c), code: null };
    const o = (c || {}) as AnyRow;
    return { name: str(o.name), code: str(o.code) };
  };
  const colors = {
    exterior: colorOf(sheet?.colors?.exterior ?? mc.exterior_color),
    interior: colorOf(sheet?.colors?.interior ?? mc.interior_color),
  };
  // The label copy names this VIN's colours as printed; it outranks the decode.
  const copyColors = obj(mc.oem_label_copy);
  if (labelCopy && str(copyColors?.exterior)) colors.exterior = { name: str(copyColors!.exterior), code: null };
  if (labelCopy && str(copyColors?.interior)) colors.interior = { name: str(copyColors!.interior), code: null };
  const paintConflict = exteriorColorConflict(obj(sheet?.colors?.exterior), str(mc.exterior_color));
  if (paintConflict) {
    colors.exterior = { name: null, code: null };
    missing.push("exterior_color_conflict");
  }

  const assembly = labelCopy?.finalAssembly
    ? { plant: null, city: labelCopy.finalAssembly, country: null }
    : {
      plant: str(sheet?.assembly?.plant),
      city: str(sheet?.assembly?.city),
      country: str(sheet?.assembly?.country),
    };

  // The same reader as the Passport: one snapshot, never a mix of retrievals,
  // and nothing from a snapshot that belongs to another VIN or model year.
  const epaRow = (listing.epa_economy || null) as AnyRow | null;
  const epaView = readEpa(epaRow, { vin: str(listing.vin), year: identity.year });
  const catalogMake = hasBuiltCatalogTemplates(identity.make);
  // Every figure keeps the basis EPA gives it: a plug-in hybrid's city,
  // highway, combined and annual cost are its gasoline-only figures and its
  // electricity+gasoline rating is combinedMpge, each in its own field so a
  // template never has to guess which it holds. An EV has no gallons.
  const plugIn = !!epaView && isPlugInRecord(epaView);
  const electric = !!epaView && !plugIn && (/^ev$/i.test(epaView.atvType ?? "") || /^electricity$/i.test(epaView.fuelType ?? ""));
  const epa = epaView ? {
    city: epaView.city,
    highway: epaView.highway,
    combined: epaView.combined,
    annualFuelCost: epaView.annualFuelCost,
    ghgScore: epaView.ghgScore,
    rangeMiles: epaView.rangeMiles,
    fuelType: epaView.fuelType,
    gallonsPer100Miles: !electric && epaView.combined ? Math.round((100 / epaView.combined) * 10) / 10 : null,
    co2TailpipeGpm: epaView.co2TailpipeGpm,
    // Plug-in and electric figures whenever the snapshot carries them, for every
    // make. A plug-in's combined MPG is EPA's gasoline-only figure, so a row
    // saved before gasCombinedMpg was kept still names it as that.
    ...Object.fromEntries(
      (["combinedMpge", "gasCombinedMpg", "kwhPer100Miles", "chargeTimeHours", "electricRangeMiles", "totalRangeMiles"] as const)
        .flatMap((k) => {
          const v = k === "gasCombinedMpg" && plugIn ? epaView.gasCombinedMpg ?? epaView.combined : epaView[k];
          return v !== null ? [[k, v]] : [];
        }),
    ) as { combinedMpge?: number; gasCombinedMpg?: number; kwhPer100Miles?: number; chargeTimeHours?: number; electricRangeMiles?: number; totalRangeMiles?: number },
    // Smog prints for every make, but only when every EPA certification
    // record for the id agreed; an unresolved or unread list prints no score.
    ...(epaView.smogScore !== null ? { smogScore: epaView.smogScore } : {}),
    ...(catalogMake && epaView.atvType ? { atvType: epaView.atvType } : {}),
    // Cost figures come from one dated retrieval. The 5-year comparison keeps
    // its sign and is withheld for dual-fuel vehicles, where EPA's figure is
    // the gasoline-only one.
    ...(epaView.retrievedAt
      ? {
        checkedAt: str(epaRow?.checkedAt) ?? epaView.retrievedAt,
        ...(epaView.fiveYear ? { fiveYearCostDifference: epaView.fiveYear.difference } : {}),
      }
      : {}),
  } : null;
  // The reproduction prints the original label's cost figures where the
  // model year's EPA letter is on file; otherwise the current estimate prints
  // under a dated note saying so. The current row stays as saved for MarketPASS.
  if (epa) {
    const label = originalLabelCost(Number(identity.year) || null, epa.combined, str(epaRow?.fuelType1) ?? epa.fuelType);
    if (label) {
      epa.annualFuelCost = label.annualFuelCost;
      (epa as { fiveYearCostDifference?: number | null }).fiveYearCostDifference = label.fiveYearCostDifference;
      (epa as { costBasis?: unknown }).costBasis = label.basis;
    } else {
      (epa as { costBasis?: unknown }).costBasis = { kind: "current_estimate", asOf: str(epaRow?.checkedAt) };
    }
  }
  if (!epa) missing.push("epa_economy");
  // The shared matcher's verdict on the saved EPA row against this car's own decode (catalog makes only).
  const epaConflict = epa && hasBuiltCatalogTemplates(identity.make)
    ? storedEpaConflict(epaRow, {
      powertrain: listingPowertrain({ powertrainType: mc.powertrain_type, fuelType: fact("fuel_type"), trim: listing.trim, model: identity.model }),
      drive: driveOf(str(fact("drivetrain")) ?? str(sheet?.mechanical?.drivetrain)),
      liters: litersOf(str(fact("engine")) ?? str(sheet?.mechanical?.engine)),
      text: `${identity.model ?? ""} ${listing.trim ?? ""}`,
    })
    : null;

  const drive = decideDrivetrain({ ...identity, source: str(fact("drivetrain")) ?? str(sheet?.mechanical?.drivetrain) });
  const mechanical = {
    engine: str(fact("engine")) ?? str(sheet?.mechanical?.engine),
    transmission: str(fact("transmission")) ?? str(sheet?.mechanical?.transmission),
    drivetrain: labelCopy?.drivetrain ?? drive.value,
  };
  const standard = splitRatingMetadata(catMap(sheet?.standard));
  const stockNumber = str(mc.stock_no);

  const s = dealerSettings as Record<string, unknown>;
  const dealer = {
    name: str(s.dealer_name),
    address: str(s.dealer_address),
    city: str(s.dealer_city),
    state: str(s.dealer_state),
    zip: str(s.dealer_zip),
    phone: str(s.dealer_phone),
  };

  const generic = Boolean(sheet?.generic);
  const disclaimers: string[] = [];
  // The reproduction banner and disclosure are painted by the renderer on
  // every page for every condition; only situational notes belong here.
  if (generic) {
    disclaimers.push("Equipment shown is typical for this trim; VIN-specific decode was not available.");
  }
  if (labelCopy) disclaimers.push(OEM_LABEL_COPY_NOTE);

  const confidence: NormalizeResult["confidence"] =
    !sheet || generic ? "LOW" : baseMsrp ? "HIGH" : "MEDIUM";
  // Original factory terms only, and only from a VIN-specific decode.
  const warranty = generic ? null : factoryWarrantyLines(sheet?.warranty ?? canonical?.warranty ?? mc.factory_warranty);

  return {
    data: {
      vin: String(listing.vin || "").toUpperCase(),
      condition,
      title,
      identity,
      pricing: {
        baseMsrp,
        destinationCharge,
        optionsTotal,
        totalMsrp: statedTotalMsrp,
        ...(gasGuzzlerTax ? { gasGuzzlerTax } : {}),
      },
      ...(warranty ? { warranty } : {}),
      packages,
      options,
      standardEquipment: standard.equipment,
      keyFeatures: catMap(sheet?.key_features),
      colors,
      assembly,
      mechanical,
      stockNumber,
      bodyClass: str(fact("body_type")),
      epa,
      ...stickerSafety(listing.nhtsa_safety as Partial<NhtsaSafetyRecord> | null | undefined),
      ...(labelCopy
        ? {
          labelCopy: {
            sourceSha256: labelCopy.sourceSha256, titleYear: labelCopy.titleYear, midYearChange: labelCopy.midYearChange,
            modelLine: labelCopy.modelLine, optionCodes: labelCopy.optionCodes,
          },
          ...(labelCopy.partsContent.length ? { partsContent: labelCopy.partsContent } : {}),
          ...(labelCopy.transportMethod ? { transportMethod: labelCopy.transportMethod } : {}),
          ...(labelCopy.emissions ? { factoryCodes: { emissions: labelCopy.emissions } } : {}),
        }
        : {}),
      dealer,
      passportUrl,
      barcodePayload: String(listing.vin || "").toUpperCase(),
      generic,
      disclaimers,
      // Only makes with catalog templates carry the decode facts; every other
      // make's data (and fingerprint) is unchanged.
      ...(hasBuiltCatalogTemplates(identity.make)
        ? {
            neovin: {
              ratingMetadata: [
                ...standard.ratingMetadata,
                ...Object.values(catMap(sheet?.key_features)).flat().filter(isRatingMetadata),
              ],
              madeIn: str(mc.made_in),
              ...(/diesel/i.test(String(fact("fuel_type") ?? "")) || (!epa && usesDecodeGasolineFuel(identity.make, identity.model) && /^(gasoline|unleaded|regular|premium|midgrade)\b/i.test(String(fact("fuel_type") ?? "").trim()) && !/electric|hybrid|diesel/i.test(String(fact("fuel_type") ?? "")))
                ? { fuelType: String(fact("fuel_type")) } : {}),
              ...(epaConflict ? { epaConflict } : {}),
              ...(/^(HEV|FHEV)$/i.test(String(mc.powertrain_type ?? "").trim()) ? { hybridDecode: true as const } : {}),
            },
          }
        : {}),
    },
    confidence,
    missing,
    unverifiedOptions,
    paintConflict,
    dealerInstalledItems,
    baseMsrp,
    destinationCharge,
    optionsTotal,
    statedTotalMsrp,
    msrpInputs,
    msrpAudit,
    sourceCorrections: {
      drivetrain: drive.ruleId && drive.evidence ? { source: drive.sourceValue, printed: drive.value, ruleId: drive.ruleId, evidence: drive.evidence } : null,
      ratingMetadataRemoved: standard.ratingMetadata,
    },
  };
}
