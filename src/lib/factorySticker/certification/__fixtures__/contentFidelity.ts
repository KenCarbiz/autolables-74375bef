// Content fidelity of the instant-vin path against ten authentic INFINITI
// window-sticker copies (references.ts, transcribed by eye from the PDFs).
//
// Each VIN's saved NeoVIN decode (neovin.json.gz, already purchased; reading
// it calls no provider) goes through composeInstantVin and the edge renderer
// exactly as the instant-vin function runs them. EPA and NHTSA inputs are the
// values each copy prints, so those blocks check rendering only; every other
// field is the decode's own answer. No label copy is supplied: the instant
// path never has one.

import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { composeInstantVin, type EpaInput, type NhtsaInput } from "../../../../../supabase/functions/instant-vin/contract.ts";
import * as pdfLib from "pdf-lib";
import { runRenderPipeline, type FactoryStickerRenderData as EdgeRenderData, type FactoryStickerTheme as EdgeTheme } from "../../../../../supabase/functions/_shared/factorySticker/lib/render/contract.ts";
import type { PdfLibModule } from "../../../../../supabase/functions/_shared/factorySticker/lib/render/toPdf.ts";
import { NHTSA_SAFETY_VERSION } from "../../../../../supabase/functions/_shared/nhtsaSafety.ts";
import { INFINITI_QX_REFERENCES, type InfinitiQxReference } from "../../__acceptance__/infinitiQx/references";

// renderFactorySticker (the edge renderer) is runRenderPipeline over the same mirrored lib with pdf-lib.
const renderFactorySticker = (d: EdgeRenderData, t: EdgeTheme) => runRenderPipeline(d, t, pdfLib as unknown as PdfLibModule);

export const FIDELITY_SCHEMA = 1;
const NOW = "2026-12-22T00:00:00.000Z";

export const PAYLOADS = JSON.parse(
  gunzipSync(readFileSync(join(__dirname, "../../__acceptance__/infinitiQx/neovin.json.gz"))).toString("utf8"),
) as Record<string, Record<string, unknown>>;

export const SCORING_METHOD = {
  normalization: "upper-case; ®, ™ and every character other than A-Z and 0-9 become spaces; runs of spaces collapse",
  name_exact: "normalized names are equal",
  name_exact_without_pio: "equal after removing the decoder's port-installed marker \"(PIO)\" from the decoded name",
  token_match: "two tokens match when equal, or when the shorter (3+ characters) is a prefix of the longer (TECH ~ TECHNOLOGY)",
  name_similarity: "matched tokens / (reference tokens + decoded tokens - matched tokens); similar when >= 0.5",
  option_pairing: "greedy: each reference line pairs with the unpaired decoded package or option of highest score = name similarity + 0.5 when the price is equal; a pair needs similarity > 0 and score >= 0.3",
  option_price: "the paired decoded price equals the printed price (a reference line with no printed price agrees only with a decoded line with no price)",
  color_exact: "normalized decoded colour name equals the printed name",
  color_contains_reference: "every printed alphabetic token is an abbreviation of a decoded token: same first letter and its letters appear in order (RAD ~ RADIANT, WHT ~ WHITE); tokens with digits (2T) are not scored",
  equipment_line: "a printed package content line agrees when some decoded content line of the paired item has name similarity >= 0.5",
  title_year: "the composed model year equals the year the copy's title prints",
  trim: "the composed trim equals the title trim without its drive token; drivetrain compares the drive token with the composed drivetrain",
  pricing: "base MSRP, destination and total equal the printed figures exactly",
  rendered: "each composed value that should print is found in the edge renderer's drawn strings",
};

const normName = (s: string): string => s.toUpperCase().replace(/[®™]/g, " ").replace(/[^A-Z0-9]+/g, " ").trim();
const stripPio = (s: string): string => s.replace(/\(\s*PIO\s*\)/gi, " ");
const tokens = (s: string): string[] => normName(s).split(" ").filter(Boolean);
const tokenMatch = (a: string, b: string): boolean =>
  a === b || (a.length >= 3 && b.startsWith(a)) || (b.length >= 3 && a.startsWith(b));

export function nameSimilarity(a: string, b: string): number {
  const ta = tokens(a), tb = [...tokens(b)];
  if (!ta.length || !tb.length) return 0;
  let matched = 0;
  for (const t of ta) {
    const i = tb.findIndex((u) => tokenMatch(t, u));
    if (i >= 0) { matched++; tb.splice(i, 1); }
  }
  return matched / (ta.length + tokens(b).length - matched);
}

const isAbbreviation = (ref: string, dec: string): boolean => {
  if (!ref || ref[0] !== dec[0]) return false;
  let j = 0;
  for (const c of dec) if (c === ref[j]) j++;
  return j === ref.length;
};

export function colorContainsReference(printed: string, decoded: string): boolean {
  const ref = tokens(printed).filter((t) => !/\d/.test(t));
  const dec = tokens(decoded);
  return ref.length > 0 && ref.every((t) => dec.some((d) => isAbbreviation(t, d)));
}

interface DecodedLine { name: string; price: number | null; contents: string[] }

export interface OptionResult {
  reference: string;
  referencePrice: number | null;
  decoded: string | null;
  decodedPrice: number | null;
  similarity: number;
  nameExact: boolean;
  nameExactWithoutPio: boolean;
  nameSimilar: boolean;
  priceEqual: boolean;
  printed: boolean;
  equipmentLines: { reference: number; agree: number };
}

function pairOptions(ref: InfinitiQxReference, decoded: DecodedLine[]): Array<{ r: number; d: number | null; sim: number }> {
  const cands: Array<{ r: number; d: number; sim: number; score: number }> = [];
  ref.options.forEach((o, r) => decoded.forEach((x, d) => {
    const sim = nameSimilarity(o.name, stripPio(x.name));
    const score = sim + (o.price === x.price ? 0.5 : 0);
    if (sim > 0 && score >= 0.3) cands.push({ r, d, sim, score });
  }));
  cands.sort((a, b) => b.score - a.score || a.r - b.r || a.d - b.d);
  const usedR = new Set<number>(), usedD = new Set<number>();
  const pairs: Array<{ r: number; d: number | null; sim: number }> = [];
  for (const c of cands) {
    if (usedR.has(c.r) || usedD.has(c.d)) continue;
    usedR.add(c.r); usedD.add(c.d);
    pairs.push({ r: c.r, d: c.d, sim: c.sim });
  }
  ref.options.forEach((_, r) => { if (!usedR.has(r)) pairs.push({ r, d: null, sim: 0 }); });
  return pairs.sort((a, b) => a.r - b.r);
}

const ratio = (n: number, d: number) => ({ agree: n, total: d, rate: d ? Math.round((n / d) * 10000) / 10000 : null });

export function referenceEpa(ref: InfinitiQxReference): EpaInput {
  return {
    vehicleId: 1, matchedOption: `${ref.titleYear} INFINITI ${ref.model}`, city: ref.epa.city, highway: ref.epa.highway,
    combined: ref.epa.combined, annualFuelCost: ref.epa.annualFuelCost, co2TailpipeGpm: ref.epa.co2, ghgScore: ref.epa.ghg,
    rangeMiles: null, fuelType: "Premium Gasoline", atvType: null,
    matchBasis: { matcher_version: "reference", powertrain: "gas", record_powertrain: "gas", drive: null, liters: null, candidates: 1 } as never,
    matcherVersion: "reference", fiveYearCostDifference: -ref.epa.fiveYearSpend, smogScore: ref.epa.smog, smogStatus: "verified",
    source: "fueleconomy.gov", checkedAt: "2026-12-13T00:00:00.000Z",
  };
}

export function referenceNhtsa(ref: InfinitiQxReference): NhtsaInput {
  const values = Object.values(ref.nhtsa);
  const unrated = values.every((v) => v === null);
  return {
    source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, checkedAt: "2026-12-13T00:00:00.000Z",
    status: unrated ? "not_rated" : "verified",
    ratings: unrated ? null : Object.fromEntries(Object.entries(ref.nhtsa).map(([k, v]) => [k, v === null ? "not_rated" : v])) as never,
    safetyConcerns: [], vehicleIds: [1], vehicleDescriptions: [], matchEvidence: "single_variant",
  };
}

export interface VinFidelity {
  vin: string;
  label: string;
  composedState: string;
  reconciliation: string;
  pages: number;
  fields: {
    titleYear: { reference: string; composed: string; agree: boolean; printed: boolean };
    model: { reference: string; composed: string; agree: boolean; printed: boolean };
    trim: { reference: string; composed: string; agree: boolean; printed: boolean };
    drivetrain: { reference: string; composed: string | null; agree: boolean };
    exteriorColor: { reference: string; composed: string | null; exact: boolean; containsReference: boolean; printed: boolean };
    interiorColor: { reference: string; composed: string | null; exact: boolean; containsReference: boolean; printed: boolean };
    baseMsrp: { reference: number; composed: number | null; agree: boolean; printed: boolean };
    destination: { reference: number; composed: number | null; agree: boolean; printed: boolean };
    totalMsrp: { reference: number; composed: number | null; agree: boolean; withheld: boolean; printed: boolean };
    epaRendered: boolean;
    nhtsaRendered: boolean;
  };
  options: OptionResult[];
  extraDecodedLines: string[];
}

const money = (n: number): string => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export async function measureVin(ref: InfinitiQxReference): Promise<VinFidelity> {
  const payload = PAYLOADS[ref.vin];
  const c = composeInstantVin({ vin: ref.vin, payload, epa: referenceEpa(ref), nhtsa: referenceNhtsa(ref), now: NOW });
  if (!c.render) throw new Error(`no render for ${ref.vin}: ${JSON.stringify(c.result.template)}`);
  const out = await renderFactorySticker(c.render.data, c.render.theme);
  const d = c.render.data;
  const drawn = out.layout.drawnStrings;
  const hay = normName(drawn.join(" "));
  const has = (s: string | null | undefined) => !!s && hay.includes(normName(s));
  const decoded: DecodedLine[] = [
    ...d.packages.map((p) => ({ name: p.name, price: p.msrp, contents: p.contents })),
    ...d.options.map((o) => ({ name: o.name, price: o.msrp, contents: o.contents ?? [] })),
  ];
  const pairs = pairOptions(ref, decoded);
  const options: OptionResult[] = pairs.map(({ r, d: di, sim }) => {
    const o = ref.options[r];
    const x = di === null ? null : decoded[di];
    const lines = o.contents.filter((line) => x?.contents.some((dl) => nameSimilarity(line, dl) >= 0.5)).length;
    return {
      reference: o.name, referencePrice: o.price, decoded: x?.name ?? null, decodedPrice: x?.price ?? null,
      similarity: Math.round(sim * 1000) / 1000,
      nameExact: !!x && normName(o.name) === normName(x.name),
      nameExactWithoutPio: !!x && normName(o.name) === normName(stripPio(x.name)),
      nameSimilar: sim >= 0.5,
      priceEqual: !!x && x.price === o.price,
      printed: !!x && has(x.name) && (x.price === null || hay.includes(normName(money(x.price)))),
      equipmentLines: { reference: o.contents.length, agree: lines },
    };
  });
  const used = new Set(pairs.flatMap((p) => (p.d === null ? [] : [p.d])));
  const words = ref.titleTrim.split(" ");
  const drive = words.pop() ?? "";
  const trimName = words.join(" ");
  const composedTrim = d.identity.trim ?? "";
  const drivePrinted = d.mechanical?.drivetrain ?? null;
  const ext = d.colors.exterior.name, int = d.colors.interior.name;
  return {
    vin: ref.vin,
    label: `${ref.titleYear} ${ref.model} ${ref.titleTrim}`,
    composedState: c.result.state,
    reconciliation: c.result.pricing.reconciliation,
    pages: out.layout.pages,
    fields: {
      titleYear: { reference: ref.titleYear, composed: d.identity.year, agree: d.identity.year === ref.titleYear, printed: has(`${d.identity.year} INFINITI ${d.identity.model}`) },
      model: { reference: ref.model, composed: d.identity.model, agree: normName(d.identity.model) === normName(ref.model), printed: has(d.identity.model) },
      trim: { reference: trimName, composed: composedTrim, agree: normName(composedTrim) === normName(trimName), printed: has(`${composedTrim} ${drivePrinted ?? ""}`) },
      drivetrain: { reference: drive, composed: drivePrinted, agree: normName(drivePrinted ?? "") === normName(drive) },
      exteriorColor: { reference: ref.exterior, composed: ext, exact: !!ext && normName(ext) === normName(ref.exterior), containsReference: !!ext && colorContainsReference(ref.exterior, ext), printed: has(ext) },
      interiorColor: { reference: ref.interior, composed: int, exact: !!int && normName(int) === normName(ref.interior), containsReference: !!int && colorContainsReference(ref.interior, int), printed: has(int) },
      baseMsrp: { reference: ref.baseMsrp, composed: d.pricing.baseMsrp, agree: d.pricing.baseMsrp === ref.baseMsrp, printed: d.pricing.baseMsrp !== null && hay.includes(normName(money(d.pricing.baseMsrp))) },
      destination: { reference: ref.destination, composed: d.pricing.destinationCharge, agree: d.pricing.destinationCharge === ref.destination, printed: d.pricing.destinationCharge !== null && hay.includes(normName(money(d.pricing.destinationCharge))) },
      // A total the decode's own lines do not add up to is withheld by the composer; "printed as composed" is then its absence.
      totalMsrp: {
        reference: ref.total, composed: d.pricing.totalMsrp, agree: d.pricing.totalMsrp === ref.total, withheld: d.pricing.totalUnreconciled === true,
        printed: d.pricing.totalMsrp !== null && hay.includes(normName(money(d.pricing.totalMsrp))) !== (d.pricing.totalUnreconciled === true),
      },
      epaRendered: [String(ref.epa.combined), String(ref.epa.city), String(ref.epa.highway), `$${ref.epa.annualFuelCost.toLocaleString("en-US")}`, `$${ref.epa.fiveYearSpend.toLocaleString("en-US")}`]
        .every((s) => drawn.includes(s)) && drawn.join(" ").includes(`${ref.epa.co2} g`),
      nhtsaRendered: Object.values(ref.nhtsa).every((v) => v === null) ? drawn.filter((s) => s === "Not Rated").length >= 6 : drawn.includes("Overall Vehicle Score"),
    },
    options,
    extraDecodedLines: decoded.filter((_, i) => !used.has(i)).map((x) => `${x.name} ${x.price ?? "unpriced"}`),
  };
}

export interface FidelityReport {
  schema: typeof FIDELITY_SCHEMA;
  source: string;
  method: typeof SCORING_METHOD;
  overall: Record<string, { agree: number; total: number; rate: number | null }>;
  perVin: VinFidelity[];
}

export async function measureContentFidelity(): Promise<FidelityReport> {
  const perVin: VinFidelity[] = [];
  for (const ref of INFINITI_QX_REFERENCES) perVin.push(await measureVin(ref));
  const count = (pick: (v: VinFidelity) => boolean) => ratio(perVin.filter(pick).length, perVin.length);
  const opts = perVin.flatMap((v) => v.options);
  const optCount = (pick: (o: OptionResult) => boolean) => ratio(opts.filter(pick).length, opts.length);
  const lines = opts.reduce((n, o) => n + o.equipmentLines.reference, 0);
  const linesAgree = opts.reduce((n, o) => n + o.equipmentLines.agree, 0);
  const rendered = perVin.flatMap((v) => [
    v.fields.titleYear.printed, v.fields.model.printed, v.fields.trim.printed, v.fields.exteriorColor.printed, v.fields.interiorColor.printed,
    v.fields.baseMsrp.printed, v.fields.destination.printed, v.fields.totalMsrp.printed, v.fields.epaRendered, v.fields.nhtsaRendered,
    ...v.options.filter((o) => o.decoded).map((o) => o.printed),
  ]);
  return {
    schema: FIDELITY_SCHEMA,
    source: "src/lib/factorySticker/__acceptance__/infinitiQx (references.ts transcriptions of 10 authentic INFINITI copies; neovin.json.gz decodes of the same VINs)",
    method: SCORING_METHOD,
    overall: {
      title_year: count((v) => v.fields.titleYear.agree),
      model: count((v) => v.fields.model.agree),
      trim: count((v) => v.fields.trim.agree),
      drivetrain: count((v) => v.fields.drivetrain.agree),
      exterior_color_exact: count((v) => v.fields.exteriorColor.exact),
      exterior_color_contains_reference: count((v) => v.fields.exteriorColor.containsReference),
      interior_color_exact: count((v) => v.fields.interiorColor.exact),
      interior_color_contains_reference: count((v) => v.fields.interiorColor.containsReference),
      base_msrp: count((v) => v.fields.baseMsrp.agree),
      destination: count((v) => v.fields.destination.agree),
      total_msrp: count((v) => v.fields.totalMsrp.agree),
      option_paired: optCount((o) => o.decoded !== null),
      option_name_exact: optCount((o) => o.nameExact),
      option_name_exact_without_pio: optCount((o) => o.nameExactWithoutPio),
      option_name_similar: optCount((o) => o.nameSimilar),
      option_price: optCount((o) => o.priceEqual),
      equipment_lines: ratio(linesAgree, lines),
      rendered_as_composed: ratio(rendered.filter(Boolean).length, rendered.length),
      one_page: count((v) => v.pages === 1),
    },
    perVin,
  };
}
