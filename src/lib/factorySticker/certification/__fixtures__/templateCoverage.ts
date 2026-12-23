// The one OEM template coverage generator. It writes the template x field
// matrix (templateCoverage.json, docs/instant-vin/oem-coverage-matrix.json,
// which are identical, and the readable docs/instant-vin/oem-coverage-matrix.md)
// from what the real code does:
//
// - fields: each template renders the complete certification record
//   (completeRecord.ts) through buildRenderLayout exactly as automatic
//   generation routes it; the generic brand layouts render through the
//   authorized template override, which is how production reaches them. A
//   field counts as printed when its value is read back from the drawn
//   strings, or, for a scale, star row or EPA figure, when changing only that
//   value changes the rendered SVG. Nothing is read from template code.
// - routing: composeInstantVin on synthetic decodes for every make, model
//   year and fuel class (oemCert/synthetic.ts), so each cell is what Instant
//   VIN answers.

import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RENDERER_VERSION, approvedTemplateRoute, buildRenderLayout, type FactoryStickerRenderData } from "../../render/contract";
import type { LayoutModel } from "../../render/layout";
import { layoutToSvg } from "../../render/previewSvg";
import { REPRODUCTION_BANNER, REPRODUCTION_DISCLOSURE } from "../../reproduction";
import { themeFor } from "../../render/__fixtures__/renderData";
import { TEMPLATE_CATALOG, TEMPLATE_CATALOG_VERSION, isRoutable } from "../../oem/templateCatalog";
import { OEM_REGISTRY, type OemId } from "../../oem/identity";
import { INFINITI_QX_REFERENCES } from "../../__acceptance__/infinitiQx/references";
import { INSTANT_VIN_DISCLOSURE, INSTANT_VIN_TEMPLATES_REVISION, composeInstantVin } from "../../../../../supabase/functions/instant-vin/contract.ts";
import { composeSynthetic, type Fuel } from "../../../../../supabase/tests/edgeShared/oemCert/synthetic.ts";
import {
  CERT_COLORS, CERT_EPA_EV, CERT_EPA_GAS, CERT_OPTIONS, CERT_PACKAGE, CERT_PRICING, CERT_VIN, completeRecord,
} from "./completeRecord";
import { FUEL_CLASSES, templateInventory, type InventoryEntry } from "./inventory";
import { measureInstantVinFlow, type InstantVinFlow } from "./instantVinFlow";

export const COVERAGE_SCHEMA = 2;

/**
 * printed: the value prints. partial: some of its values print. no_slot: the
 * template has no place for it (listed as n.a. with this reason; no slot is
 * ever added). no_source: the slot exists and prints Not Available because no
 * approved source feeds it. not_applicable: not on this label type or fuel
 * class. logo_only: the make prints only as logo artwork.
 */
export type FieldStatus = "printed" | "partial" | "no_slot" | "no_source" | "not_applicable" | "logo_only";

export interface FieldResult {
  status: FieldStatus;
  /** text: read back from drawn strings; differential: the value change moves the page; count; panel; fit. */
  method: "text" | "differential" | "count" | "panel" | "fit";
  detail?: string;
}

export const REQUIRED_FIELDS = [
  "manufacturer", "model_year", "model", "trim", "vin", "exterior_color", "interior_color", "factory_equipment",
  "options_and_packages", "base_msrp", "option_prices", "destination", "total_msrp", "mpg", "mpge", "kwh_per_100mi",
  "range", "co2", "ghg", "smog", "nhtsa", "reproduction_disclosure", "instant_disclosure", "one_page_fit",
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
const genericTheme = (e: InventoryEntry) => ({ ...theme, templateOverrideKey: `oem-${e.id.split(":")[1].replace(/@.*$/, "").replace(/_/g, "-")}` });

export const entryTheme = (e: InventoryEntry) => (e.family === "generic_brand_layout" ? genericTheme(e) : theme);

export function renderEntry(e: InventoryEntry, d: FactoryStickerRenderData): LayoutModel {
  return buildRenderLayout(d, entryTheme(e));
}

/** As the instant composer hands the record to the renderer: the instant disclosure first. */
export const instantRecord = (d: FactoryStickerRenderData): FactoryStickerRenderData => ({ ...d, disclaimers: [INSTANT_VIN_DISCLOSURE, ...d.disclaimers] });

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

type EpaOver = Partial<NonNullable<FactoryStickerRenderData["epa"]>>;

export function measureTemplate(e: InventoryEntry): TemplateCoverage {
  const head = {
    id: e.id, family: e.family, brand: e.brand, approval: e.approval, routable: e.routable,
    fuelClass: e.vehicle?.fuelClass ?? null, ...(e.note ? { note: e.note } : {}),
  };
  if (!e.vehicle) return { ...head, rendered: false, route: null, page: null, environmentPanel: null, fields: {} };
  const v = e.vehicle;
  const record = (): FactoryStickerRenderData => instantRecord(completeRecord(v));
  const base = record();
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
    svgOf(renderEntry(e, patch(record()))) !== baseSvg;
  const fields: Partial<Record<RequiredField, FieldResult>> = {};
  const text = (ok: boolean, detail?: string): FieldResult => ({ status: ok ? "printed" : "no_slot", method: "text", ...(detail ? { detail } : {}) });
  const panel = panelOf(strings, v.fuelClass);

  const hasLogo = m.pages.some((pg) => pg.primitives.some((p) => p.kind === "image"));
  const makeText = phraseIn(hay, v.make);
  fields.manufacturer = makeText ? { status: "printed", method: "text" }
    : { status: hasLogo ? "logo_only" : "no_slot", method: "text", detail: hasLogo ? "make printed only as logo artwork" : "make not printed" };
  fields.model_year = text(new RegExp(`\\b${v.year}\\b`).test(hay), new RegExp(`\\b${v.year}\\b`).test(hay) ? undefined : "the template prints no model year");
  fields.model = text(phraseIn(hay, v.model));
  fields.trim = text(phraseIn(hay, v.trim));
  const vinPrinted = hay.includes(CERT_VIN);
  const vinBarcode = m.pages.some((pg) => pg.primitives.some((p) => p.kind === "barcode" && p.payload === CERT_VIN));
  fields.vin = {
    status: vinPrinted && vinBarcode ? "printed" : vinPrinted || vinBarcode ? "partial" : "no_slot", method: "text",
    detail: `text ${vinPrinted ? "printed" : "missing"}; barcode ${vinBarcode ? "encodes the VIN" : "not drawn (no barcode slot)"}`,
  };
  fields.exterior_color = text(hay.includes(norm(CERT_COLORS.exterior.name)));
  fields.interior_color = text(hay.includes(norm(CERT_COLORS.interior.name)), hay.includes(norm(CERT_COLORS.interior.name)) ? undefined : "the template has no interior colour slot");

  const counts = m.fit.ok ? m.fit.equipmentCounts : undefined;
  fields.factory_equipment = counts && counts.printed > 0
    ? { status: counts.printed === counts.total ? "printed" : "partial", method: "count", detail: `${counts.printed}/${counts.total} standard items (${m.fit.ok ? m.fit.equipmentScope ?? "full" : ""})` }
    : { status: "no_slot", method: "count" };

  const names = [CERT_PACKAGE.name, ...CERT_OPTIONS.map((o) => o.name)];
  const namesPrinted = names.filter((n) => namesHay.includes(norm(n))).length;
  const contentsPrinted = CERT_PACKAGE.contents.filter((c) => namesHay.includes(norm(c))).length;
  const allNames = namesPrinted === names.length && contentsPrinted === CERT_PACKAGE.contents.length;
  fields.options_and_packages = {
    status: allNames ? "printed" : namesPrinted ? "partial" : "no_slot", method: "text",
    detail: `${namesPrinted}/${names.length} names; ${contentsPrinted}/${CERT_PACKAGE.contents.length} package content lines`,
  };
  const prices = [CERT_PACKAGE.msrp, ...CERT_OPTIONS.map((o) => o.msrp)];
  const pricesPrinted = prices.filter((n) => amountIn(hay, n)).length;
  fields.option_prices = { status: pricesPrinted === prices.length ? "printed" : pricesPrinted ? "partial" : "no_slot", method: "text", detail: `${pricesPrinted}/${prices.length}` };
  fields.base_msrp = text(amountIn(hay, CERT_PRICING.baseMsrp));
  fields.destination = text(amountIn(hay, CERT_PRICING.destinationCharge));
  // An unreconciled total never prints: the same record with the total flagged must drop the amount.
  const withheld = renderEntry(e, { ...record(), pricing: { ...record().pricing, totalUnreconciled: true } });
  const totalPrinted = amountIn(hay, CERT_PRICING.totalMsrp);
  const totalWithheld = !amountIn(norm(withheld.drawnStrings.join(" ")), CERT_PRICING.totalMsrp);
  fields.total_msrp = {
    status: totalPrinted ? "printed" : "no_slot", method: "text",
    detail: `reconciled total ${totalPrinted ? "printed" : "missing"}; unreconciled total ${totalWithheld ? "not printed (Not Available)" : "STILL PRINTED"}`,
  };

  const epaPatch = (over: EpaOver) => (d: FactoryStickerRenderData): FactoryStickerRenderData =>
    ({ ...d, epa: d.epa ? { ...d.epa, ...over } : d.epa });
  const figures = (list: Array<[string, EpaOver, number | string]>, noSlot: string): FieldResult => {
    const hits = list.filter(([, over, shown]) => tokenIn(strings, shown) && changes(epaPatch(over)));
    const label = hits.map(([n]) => n).join(", ");
    const missed = list.filter((x) => !hits.includes(x)).map(([n]) => n).join(", ");
    return {
      status: hits.length === list.length ? "printed" : hits.length ? "partial" : "no_slot", method: "differential",
      detail: [label && `printed: ${label}`, missed && `not printed: ${missed}${hits.length ? "" : ` (${noSlot})`}`].filter(Boolean).join("; "),
    };
  };
  const na = (detail: string): FieldResult => ({ status: "not_applicable", method: "panel", detail });
  const fuel = v.fuelClass;

  if (panel === "carb" || panel === "none") {
    const why = panel === "carb" ? "CARB environmental-performance label: no EPA fuel economy on this label type" : "no environment panel";
    for (const f of ["mpg", "mpge", "kwh_per_100mi", "range", "co2"] as const) fields[f] = na(why);
    // FID-8: the CARB scales are slots that print Not Available; EPA scores are never converted and no CARB source is wired.
    const scales: FieldResult = panel === "carb"
      ? { status: "no_source", method: "panel", detail: "CARB scale slot prints Not Available: no approved CARB rating source; EPA scores are never converted" }
      : na(why);
    fields.ghg = scales;
    fields.smog = scales;
  } else {
    const noSlot = "the template has no slot for it";
    if (fuel === "ev") {
      const ev = CERT_EPA_EV.ev;
      fields.mpg = na("electric vehicle: no gasoline MPG");
      fields.mpge = figures([["combined MPGe", { combined: 77 }, ev.combined]], noSlot);
      fields.kwh_per_100mi = figures([["kWh/100 mi", { kwhPer100Miles: 41 }, ev.kwhPer100Miles]], noSlot);
      fields.range = figures([["driving range", { rangeMiles: 233, totalRangeMiles: 233 }, ev.totalRangeMiles]], noSlot);
      fields.co2 = na("electric vehicle: 0 g/mi tailpipe, no CO2 sentence");
    } else if (fuel === "phev") {
      const p = CERT_EPA_EV.phev;
      fields.mpg = figures([["gasoline-only MPG", { gasCombinedMpg: 24 }, p.gasCombinedMpg]], noSlot);
      fields.mpge = figures([["combined MPGe (electricity + gasoline)", { combinedMpge: 58 }, p.combinedMpge]], noSlot);
      fields.kwh_per_100mi = figures([["kWh/100 mi", { kwhPer100Miles: 39 }, p.kwhPer100Miles]], noSlot);
      fields.range = figures([["electric range", { electricRangeMiles: 31, rangeMiles: 31 }, p.electricRangeMiles]], noSlot);
      fields.co2 = figures([["CO2 g/mi", { co2TailpipeGpm: 173 }, 151]], noSlot);
    } else {
      fields.mpg = figures([
        ["combined MPG", { combined: 21 }, CERT_EPA_GAS.combined], ["city MPG", { city: 19 }, CERT_EPA_GAS.city],
        ["highway MPG", { highway: 37 }, CERT_EPA_GAS.highway],
      ], noSlot);
      for (const f of ["mpge", "kwh_per_100mi", "range"] as const) fields[f] = na(`${fuel} vehicle`);
      fields.co2 = figures([["CO2 g/mi", { co2TailpipeGpm: 287 }, CERT_EPA_GAS.co2TailpipeGpm]], noSlot);
    }
    // Never inferred: without EPA's CO2 figure no CO2 number prints.
    if (fields.co2.status !== "not_applicable") {
      const inferred = /VEHICLE EMITS \d+ GRAMS|CO2 EMISSIONS: \d+/.test(norm(renderEntry(e, epaPatch({ co2TailpipeGpm: null })(record())).drawnStrings.join(" ")));
      fields.co2 = { ...fields.co2, detail: `${fields.co2.detail ?? ""}; without EPA's figure: ${inferred ? "A CO2 FIGURE IS DERIVED" : "none printed"}`.replace(/^; /, "") };
    }
    const scale = (over: EpaOver): FieldResult =>
      changes(epaPatch(over)) ? { status: "printed", method: "differential" } : { status: "no_slot", method: "differential", detail: "the template has no slot for it" };
    fields.ghg = scale({ ghgScore: 3 });
    fields.smog = scale({ smogScore: 2 });
  }

  const starsMove = changes((d) => ({ ...d, safety: { overall: 2, frontalDriver: 1, frontalPassenger: 2, sideFront: 1, sideRear: 2, rollover: 1 } }));
  const ratingSection = /5-STAR SAFETY|OVERALL (VEHICLE )?SCORE/.test(hay);
  fields.nhtsa = starsMove
    ? { status: "printed", method: "differential", detail: "star rows follow the ratings" }
    : { status: ratingSection ? "partial" : "no_slot", method: "differential", detail: ratingSection ? "section printed but ratings do not move it" : "the template has no safety section" };

  const banner = onEveryPage(m, REPRODUCTION_BANNER);
  const disclosure = onEveryPage(m, REPRODUCTION_DISCLOSURE);
  fields.reproduction_disclosure = {
    status: banner && disclosure ? "printed" : banner || disclosure ? "partial" : "no_slot", method: "text",
    detail: `${m.pages.length} page(s); banner ${banner ? "on every page" : "missing"}; disclosure ${disclosure ? "on every page" : "missing"}`,
  };
  const instant = m.fit.ok && onEveryPage(m, INSTANT_VIN_DISCLOSURE);
  fields.instant_disclosure = {
    status: instant ? "printed" : "no_slot", method: "text",
    detail: instant ? "first render disclaimer (as composeInstantVin supplies it), printed on every page" : "not printed when supplied",
  };
  fields.one_page_fit = {
    status: m.fit.ok && m.pages.length === 1 ? "printed" : "no_slot", method: "fit",
    detail: m.fit.ok ? `${m.pages.length} page, ${m.fit.equipmentScope ?? "full"} equipment` : m.fit.detail,
  };

  return { ...head, rendered: true, route, page: `${m.width}x${m.height}`, environmentPanel: panel, fields };
}

// ── Routing: what Instant VIN answers per make, model year and fuel class ──

const YEARS = Array.from({ length: 19 }, (_, i) => 2010 + i);
const OTHER_MODEL = "Certmodel";
const tok = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const BODY: Record<string, string> = { SUV: "SUV", SEDAN: "Sedan", PICKUP: "Pickup", MINIVAN: "Minivan", COUPE: "Coupe", CONVERTIBLE: "Convertible", HATCHBACK: "Hatchback", WAGON: "Wagon", VAN: "Cargo Van" };

export interface RoutingRow { make: string; model: string; fuel: Fuel; byYear: string }

/** One synthetic decode per make x model x fuel x year through composeInstantVin; consecutive equal years are merged. */
export function routingMatrix(): RoutingRow[] {
  const makes = (Object.keys(OEM_REGISTRY) as OemId[]).filter((i) => i !== "AUTOLABELS_FALLBACK").map((i) => OEM_REGISTRY[i].displayName)
    .sort((a, b) => a.localeCompare(b));
  const rows: RoutingRow[] = [];
  for (const make of makes) {
    const own = TEMPLATE_CATALOG.filter((t) => tok(t.brand) === tok(make));
    const models = [
      ...own.map((t) => ({ model: t.source.model, trim: t.source.trim, body: BODY[t.match.bodyClasses[0]], drivetrain: t.match.drivetrains?.[0] ?? "AWD", fuels: [...t.match.fuelClasses] as Fuel[] })),
      { model: OTHER_MODEL, trim: "Base", body: "SUV", drivetrain: "AWD", fuels: [...FUEL_CLASSES] as Fuel[] },
    ];
    for (const m of models) {
      for (const fuel of m.fuels) {
        const runs: Array<{ from: number; to: number; v: string }> = [];
        for (const year of YEARS) {
          const c = composeSynthetic({ make, model: m.model, trim: m.trim, year, body: m.body, drivetrain: m.drivetrain, fuel });
          const t = c.result.template;
          const v = t.status === "selected" && t.approved_route ? `${t.approved_route.kind}:${t.approved_route.key}`
            : `REFUSED ${t.status === "selected" ? "" : t.reason.split(":")[0]}`.trim();
          const last = runs[runs.length - 1];
          if (last && last.v === v) last.to = year;
          else runs.push({ from: year, to: year, v });
        }
        rows.push({ make, model: m.model === OTHER_MODEL ? "other model" : m.model, fuel, byYear: runs.map((r) => `${r.from === r.to ? r.from : `${r.from}-${r.to}`} ${r.v}`).join("; ") });
      }
    }
  }
  return rows;
}

// ── INFINITI content comparison (the only OEM-issued label content in the repository) ──

const PAYLOADS = (): Record<string, unknown> =>
  JSON.parse(gunzipSync(readFileSync(join(__dirname, "../../__acceptance__/infinitiQx/neovin.json.gz"))).toString("utf8")) as Record<string, unknown>;

export interface ContentRow { ref: string; stickerDrawn: boolean; route: string | null; reconciliation: string; matched: number; compared: number; missed: string[] }

/** Each copy's VIN composed from its saved decode with EPA unavailable and no label copy; printed strings compared with the copy. */
export function infinitiContentComparison(): ContentRow[] {
  const payloads = PAYLOADS();
  const dollars = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2 });
  return INFINITI_QX_REFERENCES.map((ref) => {
    const c = composeInstantVin({ vin: ref.vin, payload: payloads[ref.vin], epa: { error: "timeout_or_network" }, nhtsa: null, now: "2026-12-22T00:00:00.000Z" });
    const model = c.render ? buildRenderLayout(c.render.data, c.render.theme) : null;
    const textHay = model && model.fit.ok ? tok(model.drawnStrings.join(" ")) : "";
    const amounts = model && model.fit.ok ? model.drawnStrings.join(" ") : "";
    const facts: Array<[string, boolean]> = [
      ["base MSRP", amounts.includes(dollars(ref.baseMsrp))],
      ["destination", amounts.includes(dollars(ref.destination))],
      ["total", amounts.includes(dollars(ref.total))],
      ...ref.options.map((o): [string, boolean] => [`option name ${o.name}`, textHay.includes(tok(o.name))]),
      ...ref.options.filter((o) => o.price !== null).map((o): [string, boolean] => [`option price ${o.name}`, amounts.includes(dollars(o.price!))]),
    ];
    const t = c.result.template;
    return {
      ref: `${ref.model} ${ref.titleYear} ${ref.titleTrim} (${ref.sourceSha256.slice(0, 8)})`,
      stickerDrawn: !!model?.fit.ok, route: t.status === "selected" && t.approved_route ? t.approved_route.key : null,
      reconciliation: c.result.pricing.reconciliation,
      matched: facts.filter((f) => f[1]).length, compared: facts.length, missed: facts.filter((f) => !f[1]).map((f) => f[0]),
    };
  });
}

// ── Report ──

export interface TemplateCoverageReport {
  schema: typeof COVERAGE_SCHEMA;
  generatedBy: string;
  versions: { renderer: string; catalog: string; templatesRevision: string };
  authenticReferenceImagesInRepository: 0;
  method: string;
  requiredFields: readonly RequiredField[];
  totals: { templates: number; rendered: number; routable: number; byFamily: Record<string, number> };
  templates: TemplateCoverage[];
  /** Per field: routable templates that print it, and those that do not (not_applicable excluded). */
  gaps: Record<string, { printed: number; partial: string[]; noSlot: string[]; noSource: string[]; logoOnly: string[] }>;
  catalog: Array<{ id: string; brand: string; approval: string; routable: boolean; servedByMaster: string | null; modelYears: readonly number[]; fuelClasses: readonly string[]; page: string; referencePdf: string; referenceFileInRepository: false }>;
  routing: { years: [number, number]; rows: RoutingRow[] };
  infinitiContentComparison: ContentRow[];
  instantVinFlow: InstantVinFlow;
}

export function buildTemplateCoverage(): TemplateCoverageReport {
  const templates = templateInventory().map(measureTemplate);
  const routable = templates.filter((t) => t.routable && t.rendered);
  const gaps: TemplateCoverageReport["gaps"] = {};
  for (const f of REQUIRED_FIELDS) {
    const g = { printed: 0, partial: [] as string[], noSlot: [] as string[], noSource: [] as string[], logoOnly: [] as string[] };
    for (const t of routable) {
      const r = t.fields[f];
      if (!r || r.status === "not_applicable") continue;
      if (r.status === "printed") g.printed++;
      else if (r.status === "partial") g.partial.push(t.id);
      else if (r.status === "logo_only") g.logoOnly.push(t.id);
      else if (r.status === "no_source") g.noSource.push(t.id);
      else g.noSlot.push(t.id);
    }
    gaps[f] = g;
  }
  const byFamily: Record<string, number> = {};
  for (const t of templates) byFamily[t.family] = (byFamily[t.family] ?? 0) + 1;
  return {
    schema: COVERAGE_SCHEMA,
    generatedBy: "buildTemplateCoverage (src/lib/factorySticker/certification/__fixtures__/templateCoverage.ts); write with `npx vite-node scripts/instant-vin/oem-coverage.ts` or CERTIFICATION_WRITE=1 bunx vitest run src/lib/factorySticker/certification/templateCoverage.test.ts",
    versions: { renderer: RENDERER_VERSION, catalog: TEMPLATE_CATALOG_VERSION, templatesRevision: INSTANT_VIN_TEMPLATES_REVISION },
    authenticReferenceImagesInRepository: 0,
    method: "complete synthetic record (certification/__fixtures__/completeRecord.ts) with the instant disclosure first in its disclaimers, rendered per template through buildRenderLayout: catalog templates and masters by automatic routing, generic brand layouts through the authorized template override (oem-<brand>); text fields read back from drawnStrings, scale/star/EPA figures by differential SVG rendering; routing by composeInstantVin on synthetic decodes",
    requiredFields: REQUIRED_FIELDS,
    totals: { templates: templates.length, rendered: templates.filter((t) => t.rendered).length, routable: routable.length, byFamily },
    templates,
    gaps,
    catalog: TEMPLATE_CATALOG.map((t) => ({
      id: t.id, brand: t.brand, approval: t.approval, routable: isRoutable(t), servedByMaster: t.existingMasterKey ?? null,
      modelYears: t.match.modelYears, fuelClasses: t.match.fuelClasses, page: `${t.page.widthPt}x${t.page.heightPt}`,
      referencePdf: t.referencePdf, referenceFileInRepository: false as const,
    })),
    routing: { years: [YEARS[0], YEARS[YEARS.length - 1]], rows: routingMatrix() },
    infinitiContentComparison: infinitiContentComparison(),
    instantVinFlow: measureInstantVinFlow(),
  };
}

const MARK: Record<FieldStatus, string> = { printed: "yes", partial: "part", no_slot: "n.a.*", no_source: "NA-src", not_applicable: "n/a", logo_only: "logo" };

const SHORT: Record<RequiredField, string> = {
  manufacturer: "make", model_year: "year", model: "model", trim: "trim", vin: "VIN", exterior_color: "ext", interior_color: "int",
  factory_equipment: "equip", options_and_packages: "opts+pkgs", base_msrp: "base", option_prices: "opt $", destination: "dest",
  total_msrp: "total", mpg: "MPG", mpge: "MPGe", kwh_per_100mi: "kWh/100mi", range: "range", co2: "CO2", ghg: "GHG", smog: "smog",
  nhtsa: "NHTSA", reproduction_disclosure: "repro", instant_disclosure: "instant", one_page_fit: "1 page",
};

export function coverageMarkdown(r: TemplateCoverageReport): string {
  const lines: string[] = [];
  lines.push(
    "# Instant VIN: OEM template coverage matrix",
    "",
    `Generated by ${r.generatedBy}. Do not edit by hand. The same data is in \`oem-coverage-matrix.json\` and \`src/lib/factorySticker/certification/templateCoverage.json\` (identical files).`,
    "",
    `Renderer ${r.versions.renderer}, template catalog ${r.versions.catalog}, templates revision \`${r.versions.templatesRevision}\`. Model years ${r.routing.years[0]}-${r.routing.years[1]} were probed for routing.`,
    "",
    "**No visual certification is claimed for any manufacturer.** The repository holds no authentic manufacturer label image or PDF. The catalog names a reference PDF per template, but none is committed. \"approved\" is the owner approval recorded in code, not a measurement made here.",
    "",
    "Instant VIN serves only an owner-approved template (catalog template, make-wide master or exact reference variant). Anything else answers `unsupported` with reason `no_approved_template`; the generic layout is never served.",
    "",
    `Method: ${r.method}.`,
    "",
    `Templates inventoried: ${r.totals.templates} (${Object.entries(r.totals.byFamily).map(([k, n]) => `${k} ${n}`).join(", ")}); rendered: ${r.totals.rendered}; routable for automatic generation and Instant VIN: ${r.totals.routable}.`,
    "",
    "Legend: yes = printed; part = some of its values print; n.a.* = the template has no slot for it (none is added; reason under Gaps); NA-src = the slot exists and prints Not Available because no approved source feeds it; n/a = not on this label type or fuel class; logo = make shown only as logo artwork.",
    "",
    "## Template x field",
    "",
  );
  const head = ["template", "family", "approval", "fuel", "panel", ...REQUIRED_FIELDS.map((f) => SHORT[f])];
  lines.push(`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`);
  for (const t of r.templates) {
    const cells = REQUIRED_FIELDS.map((f) => (t.fields[f] ? MARK[t.fields[f]!.status] : "-"));
    lines.push(`| ${t.id} | ${t.family} | ${t.approval}${t.rendered ? "" : " (not rendered)"} | ${t.fuelClass ?? "-"} | ${t.environmentPanel ?? "-"} | ${cells.join(" | ")} |`);
  }
  lines.push("", "## Gaps on routable templates", "");
  for (const f of REQUIRED_FIELDS) {
    const g = r.gaps[f];
    if (!g.partial.length && !g.noSlot.length && !g.logoOnly.length && !g.noSource.length) continue;
    lines.push(`- ${f}: printed on ${g.printed}; ${[g.partial.length && `partial on ${g.partial.join(", ")}`, g.noSlot.length && `no slot (n.a.) on ${g.noSlot.join(", ")}`, g.noSource.length && `Not Available, no source, on ${g.noSource.join(", ")}`, g.logoOnly.length && `logo only on ${g.logoOnly.join(", ")}`].filter(Boolean).join("; ")}`);
    for (const id of [...g.partial, ...g.noSlot, ...g.noSource]) {
      const d = r.templates.find((t) => t.id === id)?.fields[f]?.detail;
      if (d) lines.push(`  - ${id}: ${d}`);
    }
  }
  lines.push("", "## Catalog templates", "", "| Template | Approval | Routable | Served by master | Years | Fuel | Page (pt) | Reference PDF (not in repository) |", "| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const t of r.catalog) lines.push(`| ${t.id} | ${t.approval} | ${t.routable ? "yes" : "no"} | ${t.servedByMaster ?? "-"} | ${t.modelYears.join(", ")} | ${t.fuelClasses.join("/")} | ${t.page} | ${t.referencePdf} |`);
  lines.push(
    "", "## Instant VIN routing: make x model x fuel x model year", "",
    "`catalog_exact`/`catalog_brand` = the approved catalog template (exact configuration / the make's approved template for the same fuel class, model year 2013 on); `make_master` = an approved make-wide master; `exact_variant` = an approved reference variant for its own configuration; `REFUSED no_approved_template` = no approved design serves that make and fuel class; `REFUSED OEM_TEMPLATE_UNSUPPORTED` = make not registered. \"other model\" is a made-up SUV nameplate.",
    "", "| Make | Model | Fuel | Result by model year |", "| --- | --- | --- | --- |",
  );
  for (const row of r.routing.rows) lines.push(`| ${row.make} | ${row.model} | ${row.fuel} | ${row.byYear} |`);
  const c = r.infinitiContentComparison;
  lines.push(
    "", "## INFINITI content comparison (not a visual comparison)", "",
    "The ten hand-transcribed INFINITI informational copies (`src/lib/factorySticker/__acceptance__/infinitiQx`) against the strings Instant VIN draws from each VIN's saved decode with EPA unavailable and no label copy: base MSRP, destination, total, each option name and printed option price.",
    "", "| Copy | Sticker drawn | Template | Reconciliation | Facts found | Not found |", "| --- | --- | --- | --- | --- | --- |",
    ...c.map((x) => `| ${x.ref} | ${x.stickerDrawn ? "yes" : "no"} | ${x.route ?? "-"} | ${x.reconciliation} | ${x.matched}/${x.compared} | ${x.missed.join("; ") || "-"} |`),
    "", `Total: ${c.reduce((n, x) => n + x.matched, 0)}/${c.reduce((n, x) => n + x.compared, 0)}.`,
  );
  const f = r.instantVinFlow;
  lines.push("", "## What the instant-vin composer fills", "", `${f.method}.`, "", "| render-data field | decodes filled |", "|---|---|");
  for (const [k, n] of Object.entries(f.filled)) lines.push(`| ${k} | ${n}/${f.vins} |`);
  lines.push("", `Full-hybrid decode (powertrain_type HEV) marked hybrid for catalog matching: composer ${f.hybridPowertrain.composerMarksHybrid ? "yes" : "NO"}; normalizer when the listing carries powertrain_type ${f.hybridPowertrain.normalizerMarksHybridWhenGiven ? "yes" : "no"}.`);
  return lines.join("\n") + "\n";
}
