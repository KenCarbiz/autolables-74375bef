// Template field coverage, measured from what the real renderer draws.
//
// Each template renders the complete certification record (completeRecord.ts)
// through buildRenderLayout, exactly as automatic generation routes it; the
// generic brand layouts render through the authorized template override,
// which is how production reaches the generic branch for a given brand. A field
// counts as printed when its value is read back from the drawn strings, or,
// for a field drawn as a scale pointer or star row, when changing only that
// value changes the rendered SVG. Nothing is inferred from template code.

import { approvedTemplateRoute, buildRenderLayout, type FactoryStickerRenderData } from "../../render/contract";
import type { LayoutModel } from "../../render/layout";
import { layoutToSvg } from "../../render/previewSvg";
import { REPRODUCTION_BANNER, REPRODUCTION_DISCLOSURE } from "../../reproduction";
import { themeFor } from "../../render/__fixtures__/renderData";
import { INSTANT_VIN_DISCLOSURE } from "../../../../../supabase/functions/instant-vin/contract.ts";
import {
  CERT_COLORS, CERT_EPA_EV, CERT_EPA_GAS, CERT_OPTIONS, CERT_PACKAGE, CERT_PRICING, CERT_VIN, completeRecord,
} from "./completeRecord";
import { templateInventory, type InventoryEntry } from "./inventory";
import { measureInstantVinFlow, type InstantVinFlow } from "./instantVinFlow";

export const COVERAGE_SCHEMA = 1;

export type FieldStatus = "printed" | "partial" | "no_slot" | "not_applicable" | "logo_only";

export interface FieldResult {
  status: FieldStatus;
  /** How the status was measured: "text" (value read back from drawn strings) or "differential" (value change moves the page). */
  method: "text" | "differential" | "count" | "panel";
  detail?: string;
}

export const REQUIRED_FIELDS = [
  "manufacturer", "model_year", "model", "trim", "vin", "exterior_color", "interior_color",
  "standard_equipment", "options_and_packages", "package_contents", "base_msrp", "option_prices",
  "destination_charge", "total_msrp", "epa_fuel_economy_gas", "epa_fuel_economy_electric",
  "co2_g_per_mile", "greenhouse_gas_rating", "smog_rating", "nhtsa_crash_ratings",
  "reproduction_disclosure_every_page", "instant_vin_disclosure_every_page",
] as const;
export type RequiredField = typeof REQUIRED_FIELDS[number];

export type EnvironmentPanel = "epa_gasoline" | "epa_electric" | "epa_plug_in_hybrid" | "carb" | "none";

export interface TemplateCoverage {
  id: string;
  family: InventoryEntry["family"];
  brand: string;
  approval: string;
  routable: boolean;
  rendered: boolean;
  route: string | null;
  page: string | null;
  fuelClass: string | null;
  environmentPanel: EnvironmentPanel | null;
  fields: Partial<Record<RequiredField, FieldResult>>;
  note?: string;
}

const norm = (s: string): string => s.replace(/[–—]/g, "-").replace(/\s+/g, " ").trim().toUpperCase();
const money = (n: number): string => n.toLocaleString("en-US");
const amountIn = (hay: string, n: number): boolean =>
  new RegExp(`(^|[^\\d,.])\\$?${money(n)}(\\.00)?(?![\\d,])`).test(hay);
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A phrase as a whole word run: "SE" is not found inside "SENTINEL". */
const phraseIn = (hay: string, phrase: string): boolean => new RegExp(`(^|[^A-Z0-9])${escape(norm(phrase))}([^A-Z0-9]|$)`).test(hay);
const tokenIn = (strings: string[], n: number | string): boolean =>
  strings.some((s) => new RegExp(`(^|[^\\d.,])${String(n).replace(".", "\\.")}(?![\\d,]|\\.\\d)`).test(s));

const theme = themeFor(null);

// A generic brand layout is reached in production through the authorized
// template override, which takes the generic branch of buildRenderLayout.
const genericTheme = (e: InventoryEntry) => ({ ...theme, templateOverrideKey: `oem-${e.id.split(":")[1].replace(/_/g, "-")}` });

export function renderEntry(e: InventoryEntry, d: FactoryStickerRenderData): LayoutModel {
  return buildRenderLayout(d, e.family === "generic_brand_layout" ? genericTheme(e) : theme);
}

const svgOf = (m: LayoutModel): string => (m.fit.ok && m.pages.length === 1 ? layoutToSvg(m) : `unfit:${JSON.stringify(m.fit)}`);

function panelOf(strings: string[], fuel: string): EnvironmentPanel {
  const all = strings.join(" ");
  if (/California Air Resources Board/i.test(all) && !/fueleconomy\.gov/i.test(all)) return "carb";
  if (!/fueleconomy\.gov|Fuel Economy/i.test(all)) return "none";
  if (fuel === "ev") return "epa_electric";
  if (fuel === "phev") return "epa_plug_in_hybrid";
  return "epa_gasoline";
}

const pageText = (m: LayoutModel, i: number): string =>
  norm(m.pages[i].primitives.flatMap((p) => (p.kind === "text" ? [p.str] : [])).join(" "));

const onEveryPage = (m: LayoutModel, text: string): boolean =>
  m.pages.length > 0 && m.pages.every((_, i) => pageText(m, i).includes(norm(text)));

export function measureTemplate(e: InventoryEntry): TemplateCoverage {
  const head = {
    id: e.id, family: e.family, brand: e.brand, approval: e.approval, routable: e.routable,
    fuelClass: e.vehicle?.fuelClass ?? null, ...(e.note ? { note: e.note } : {}),
  };
  if (!e.vehicle) return { ...head, rendered: false, route: null, page: null, environmentPanel: null, fields: {} };
  const v = e.vehicle;
  const base = completeRecord(v);
  const m = renderEntry(e, base);
  const route = e.family === "generic_brand_layout" ? "generic_layout" : (() => {
    const r = approvedTemplateRoute(base, theme);
    return r ? `${r.kind}:${r.key}` : "generic_layout";
  })();
  const strings = m.drawnStrings;
  const hay = norm(strings.join(" "));
  // Item names as the reader sees them: a price or leader dots drawn between two halves of a wrapped name do not split it.
  const namesHay = norm(strings.filter((s) => !/^\$?[\d,]+\.\d{2}$/.test(s.trim()) && !/^\.{3,}$/.test(s.trim())).join(" "));
  const baseSvg = svgOf(m);
  const changes = (patch: (d: FactoryStickerRenderData) => FactoryStickerRenderData): boolean =>
    svgOf(renderEntry(e, patch(completeRecord(v)))) !== baseSvg;
  const fields: Partial<Record<RequiredField, FieldResult>> = {};
  const text = (ok: boolean, detail?: string): FieldResult => ({ status: ok ? "printed" : "no_slot", method: "text", ...(detail ? { detail } : {}) });
  const panel = panelOf(strings, v.fuelClass);

  const hasLogo = m.pages.some((pg) => pg.primitives.some((p) => p.kind === "image"));
  const makeText = phraseIn(hay, v.make);
  fields.manufacturer = makeText ? { status: "printed", method: "text" }
    : { status: hasLogo ? "logo_only" : "no_slot", method: "text", detail: hasLogo ? "make printed only as logo artwork" : "make not printed" };
  fields.model_year = text(new RegExp(`\\b${v.year}\\b`).test(hay));
  fields.model = text(phraseIn(hay, v.model));
  fields.trim = text(phraseIn(hay, v.trim));
  const vinPrinted = hay.includes(CERT_VIN);
  const vinBarcode = m.pages.some((pg) => pg.primitives.some((p) => p.kind === "barcode" && p.payload === CERT_VIN));
  fields.vin = {
    status: vinPrinted && vinBarcode ? "printed" : vinPrinted || vinBarcode ? "partial" : "no_slot", method: "text",
    detail: `text ${vinPrinted ? "printed" : "missing"}; barcode ${vinBarcode ? "encodes the VIN" : "not drawn"}`,
  };
  fields.exterior_color = text(hay.includes(norm(CERT_COLORS.exterior.name)));
  fields.interior_color = text(hay.includes(norm(CERT_COLORS.interior.name)));

  const counts = m.fit.ok ? m.fit.equipmentCounts : undefined;
  fields.standard_equipment = counts && counts.printed > 0
    ? { status: counts.printed === counts.total ? "printed" : "partial", method: "count", detail: `${counts.printed}/${counts.total} items (${m.fit.ok ? m.fit.equipmentScope ?? "full" : ""})` }
    : { status: "no_slot", method: "count" };

  const names = [CERT_PACKAGE.name, ...CERT_OPTIONS.map((o) => o.name)];
  const namesPrinted = names.filter((n) => namesHay.includes(norm(n))).length;
  fields.options_and_packages = { status: namesPrinted === names.length ? "printed" : namesPrinted ? "partial" : "no_slot", method: "text", detail: `${namesPrinted}/${names.length}` };
  const contentsPrinted = CERT_PACKAGE.contents.filter((c) => namesHay.includes(norm(c))).length;
  fields.package_contents = { status: contentsPrinted === CERT_PACKAGE.contents.length ? "printed" : contentsPrinted ? "partial" : "no_slot", method: "text", detail: `${contentsPrinted}/${CERT_PACKAGE.contents.length}` };
  const prices = [CERT_PACKAGE.msrp, ...CERT_OPTIONS.map((o) => o.msrp)];
  const pricesPrinted = prices.filter((n) => amountIn(hay, n)).length;
  fields.option_prices = { status: pricesPrinted === prices.length ? "printed" : pricesPrinted ? "partial" : "no_slot", method: "text", detail: `${pricesPrinted}/${prices.length}` };
  fields.base_msrp = text(amountIn(hay, CERT_PRICING.baseMsrp));
  fields.destination_charge = text(amountIn(hay, CERT_PRICING.destinationCharge));
  fields.total_msrp = text(amountIn(hay, CERT_PRICING.totalMsrp));

  const epaPatch = (over: Partial<NonNullable<FactoryStickerRenderData["epa"]>>) => (d: FactoryStickerRenderData): FactoryStickerRenderData =>
    ({ ...d, epa: d.epa ? { ...d.epa, ...over } : d.epa });
  const figures = (list: Array<[string, Partial<NonNullable<FactoryStickerRenderData["epa"]>>, number | string]>): FieldResult => {
    const hits = list.filter(([, over, shown]) => tokenIn(strings, shown) && changes(epaPatch(over)));
    const label = hits.map(([n]) => n).join(", ");
    const missed = list.filter((x) => !hits.includes(x)).map(([n]) => n).join(", ");
    return {
      status: hits.length === list.length ? "printed" : hits.length ? "partial" : "no_slot", method: "differential",
      detail: [label && `printed: ${label}`, missed && `not printed: ${missed}`].filter(Boolean).join("; "),
    };
  };
  const na = (detail: string): FieldResult => ({ status: "not_applicable", method: "panel", detail });

  if (panel === "carb" || panel === "none") {
    const why = panel === "carb" ? "CARB environmental-performance label: EPA fuel economy is not printed on this label type" : "no environment panel";
    fields.epa_fuel_economy_gas = na(why);
    fields.epa_fuel_economy_electric = na(why);
    fields.co2_g_per_mile = na(why);
    const scales = panel === "carb"
      ? { status: "not_applicable" as const, method: "panel" as const, detail: "CARB letter scales print Not Available: EPA scores are never converted and no CARB source is wired" }
      : na(why);
    fields.greenhouse_gas_rating = scales;
    fields.smog_rating = scales;
  } else {
    if (v.fuelClass === "ev") {
      const e2 = CERT_EPA_EV.ev;
      fields.epa_fuel_economy_gas = na("electric vehicle");
      fields.epa_fuel_economy_electric = figures([
        ["MPGe combined", { combined: 77 }, e2.combined], ["kWh/100 mi", { kwhPer100Miles: 41 }, e2.kwhPer100Miles],
        ["range", { rangeMiles: 233, totalRangeMiles: 233 }, e2.totalRangeMiles],
      ]);
      fields.co2_g_per_mile = na("electric vehicle: 0 g/mi tailpipe");
    } else if (v.fuelClass === "phev") {
      const p = CERT_EPA_EV.phev;
      fields.epa_fuel_economy_gas = figures([["gasoline-only MPG", { gasCombinedMpg: 24 }, p.gasCombinedMpg]]);
      fields.epa_fuel_economy_electric = figures([
        ["MPGe combined", { combinedMpge: 58 }, p.combinedMpge], ["kWh/100 mi", { kwhPer100Miles: 39 }, p.kwhPer100Miles],
        ["electric range", { electricRangeMiles: 31, rangeMiles: 31 }, p.electricRangeMiles],
      ]);
      fields.co2_g_per_mile = figures([["CO2 g/mi", { co2TailpipeGpm: 173 }, 151]]);
    } else {
      fields.epa_fuel_economy_gas = figures([
        ["combined MPG", { combined: 21 }, CERT_EPA_GAS.combined], ["city MPG", { city: 19 }, CERT_EPA_GAS.city],
        ["highway MPG", { highway: 37 }, CERT_EPA_GAS.highway],
      ]);
      fields.epa_fuel_economy_electric = na("gasoline vehicle");
      fields.co2_g_per_mile = figures([["CO2 g/mi", { co2TailpipeGpm: 287 }, CERT_EPA_GAS.co2TailpipeGpm]]);
    }
    const scale = (over: Partial<NonNullable<FactoryStickerRenderData["epa"]>>): FieldResult =>
      changes(epaPatch(over)) ? { status: "printed", method: "differential" } : { status: "no_slot", method: "differential" };
    fields.greenhouse_gas_rating = scale({ ghgScore: 3 });
    fields.smog_rating = scale({ smogScore: 2 });
  }

  const starsMove = changes((d) => ({ ...d, safety: { overall: 2, frontalDriver: 1, frontalPassenger: 2, sideFront: 1, sideRear: 2, rollover: 1 } }));
  const ratingSection = /5-STAR SAFETY|OVERALL (VEHICLE )?SCORE/.test(hay);
  fields.nhtsa_crash_ratings = starsMove
    ? { status: "printed", method: "differential", detail: "star rows follow the ratings" }
    : { status: ratingSection ? "partial" : "no_slot", method: "differential", detail: ratingSection ? "section printed but ratings do not move it" : "no safety section" };

  const banner = onEveryPage(m, REPRODUCTION_BANNER);
  const disclosure = onEveryPage(m, REPRODUCTION_DISCLOSURE);
  fields.reproduction_disclosure_every_page = {
    status: banner && disclosure ? "printed" : banner || disclosure ? "partial" : "no_slot", method: "text",
    detail: `${m.pages.length} page(s); banner ${banner ? "on every page" : "missing"}; disclosure ${disclosure ? "on every page" : "missing"}`,
  };
  const withDisclosure = renderEntry(e, { ...completeRecord(v), disclaimers: [INSTANT_VIN_DISCLOSURE] });
  const instant = withDisclosure.fit.ok && onEveryPage(withDisclosure, INSTANT_VIN_DISCLOSURE);
  fields.instant_vin_disclosure_every_page = {
    status: instant ? "printed" : "no_slot", method: "text",
    detail: instant ? "prints on every page, one page kept, when supplied in render data disclaimers"
      : `not printed when supplied in render data disclaimers (fit ${withDisclosure.fit.ok ? "ok" : "failed"})`,
  };

  return { ...head, rendered: true, route, page: `${m.width}x${m.height}`, environmentPanel: panel, fields };
}

export interface TemplateCoverageReport {
  schema: typeof COVERAGE_SCHEMA;
  method: string;
  requiredFields: readonly RequiredField[];
  totals: { templates: number; rendered: number; routable: number; byFamily: Record<string, number> };
  templates: TemplateCoverage[];
  /** Per field: routable templates that print it, and those that do not (not_applicable excluded). */
  gaps: Record<string, { printed: number; partial: string[]; noSlot: string[]; logoOnly: string[] }>;
  instantVinFlow: InstantVinFlow;
}

export function buildTemplateCoverage(): TemplateCoverageReport {
  const templates = templateInventory().map(measureTemplate);
  const routable = templates.filter((t) => t.routable && t.rendered);
  const gaps: TemplateCoverageReport["gaps"] = {};
  for (const f of REQUIRED_FIELDS) {
    const g = { printed: 0, partial: [] as string[], noSlot: [] as string[], logoOnly: [] as string[] };
    for (const t of routable) {
      const r = t.fields[f];
      if (!r || r.status === "not_applicable") continue;
      if (r.status === "printed") g.printed++;
      else if (r.status === "partial") g.partial.push(t.id);
      else if (r.status === "logo_only") g.logoOnly.push(t.id);
      else g.noSlot.push(t.id);
    }
    gaps[f] = g;
  }
  const byFamily: Record<string, number> = {};
  for (const t of templates) byFamily[t.family] = (byFamily[t.family] ?? 0) + 1;
  return {
    schema: COVERAGE_SCHEMA,
    method: "complete synthetic record (certification/__fixtures__/completeRecord.ts) rendered per template through buildRenderLayout: catalog templates and masters by automatic routing, generic brand layouts through the authorized template override (oem-<brand>); text fields read back from drawnStrings, scale/star/EPA figures by differential SVG rendering",
    requiredFields: REQUIRED_FIELDS,
    totals: { templates: templates.length, rendered: templates.filter((t) => t.rendered).length, routable: routable.length, byFamily },
    templates,
    gaps,
    instantVinFlow: measureInstantVinFlow(),
  };
}

const MARK: Record<FieldStatus, string> = { printed: "yes", partial: "PART", no_slot: "NO", not_applicable: "n/a", logo_only: "logo" };

export function coverageMarkdown(r: TemplateCoverageReport): string {
  const short: Record<RequiredField, string> = {
    manufacturer: "make", model_year: "year", model: "model", trim: "trim", vin: "VIN", exterior_color: "ext", interior_color: "int",
    standard_equipment: "std eq", options_and_packages: "opts", package_contents: "pkg lines", base_msrp: "base", option_prices: "opt $",
    destination_charge: "dest", total_msrp: "total", epa_fuel_economy_gas: "EPA gas", epa_fuel_economy_electric: "EPA EV",
    co2_g_per_mile: "CO2", greenhouse_gas_rating: "GHG", smog_rating: "smog", nhtsa_crash_ratings: "NHTSA",
    reproduction_disclosure_every_page: "repro discl", instant_vin_disclosure_every_page: "IV discl*",
  };
  const lines: string[] = [];
  lines.push("# Template field coverage (measured)", "");
  lines.push(`Method: ${r.method}.`, "");
  lines.push(`Templates inventoried: ${r.totals.templates} (${Object.entries(r.totals.byFamily).map(([k, n]) => `${k} ${n}`).join(", ")}); rendered: ${r.totals.rendered}; routable for automatic generation: ${r.totals.routable}.`, "");
  lines.push("Legend: yes = printed; PART = some of the values print; NO = the template has no place for it; n/a = not on this label type; logo = make shown only as logo artwork.");
  lines.push("* IV discl = INSTANT_VIN_DISCLOSURE printed on every page when it is supplied in render data disclaimers. The instant-vin composer does not supply it today (see the instant-vin section).", "");
  const head = ["template", "family", "approval", "panel", ...REQUIRED_FIELDS.map((f) => short[f])];
  lines.push(`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`);
  for (const t of r.templates) {
    const cells = REQUIRED_FIELDS.map((f) => (t.fields[f] ? MARK[t.fields[f]!.status] : "-"));
    lines.push(`| ${t.id} | ${t.family} | ${t.approval}${t.rendered ? "" : " (not rendered)"} | ${t.environmentPanel ?? "-"} | ${cells.join(" | ")} |`);
  }
  const f = r.instantVinFlow;
  lines.push("", "## What the instant-vin composer fills", "", `${f.method}.`, "");
  lines.push("| render-data field | decodes filled |", "|---|---|");
  for (const [k, n] of Object.entries(f.filled)) lines.push(`| ${k} | ${n}/${f.vins} |`);
  lines.push("", `Full-hybrid decode (powertrain_type HEV) marked hybrid for catalog matching: composer ${f.hybridPowertrain.composerMarksHybrid ? "yes" : "NO"}; normalizer when the listing carries powertrain_type ${f.hybridPowertrain.normalizerMarksHybridWhenGiven ? "yes" : "no"}.`);
  lines.push("", "## Gaps on routable templates", "");
  for (const f of REQUIRED_FIELDS) {
    const g = r.gaps[f];
    if (!g.partial.length && !g.noSlot.length && !g.logoOnly.length) continue;
    lines.push(`- ${f}: printed on ${g.printed}; ${[g.partial.length && `partial on ${g.partial.join(", ")}`, g.noSlot.length && `no place on ${g.noSlot.join(", ")}`, g.logoOnly.length && `logo only on ${g.logoOnly.join(", ")}`].filter(Boolean).join("; ")}`);
    for (const id of [...g.partial, ...g.noSlot]) {
      const d = r.templates.find((t) => t.id === id)?.fields[f]?.detail;
      if (d) lines.push(`  - ${id}: ${d}`);
    }
  }
  return lines.join("\n") + "\n";
}
