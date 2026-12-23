// Writes docs/instant-vin/oem-coverage-matrix.{md,json} by running the real
// registry, selection and renderer on synthetic records for every make, model
// year and powertrain. Run: npx vite-node scripts/instant-vin/oem-coverage.ts
import { gunzipSync } from "node:zlib";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { TEMPLATE_CATALOG, TEMPLATE_CATALOG_VERSION, BLOCKED_VARIANT_REQUESTS } from "../../src/lib/factorySticker/oem/templateCatalog";
import { OEM_REGISTRY, type OemId } from "../../src/lib/factorySticker/oem/identity";
import { resolveThemeProfile } from "../../src/lib/factorySticker/oem/profiles";
import { REFERENCE_VARIANTS } from "../../src/lib/factorySticker/oem/referenceVariants";
import { MASTER_APPROVAL, RENDERER_VERSION, buildRenderLayout, productionLayoutKey } from "../../src/lib/factorySticker/render/contract";
import { themeFor } from "../../src/lib/factorySticker/render/__fixtures__/renderData";
import { composeInstantVin } from "../../supabase/functions/instant-vin/contract";
import { composeSynthetic, type Fuel, type SyntheticSpec } from "../../supabase/tests/edgeShared/oemCert/synthetic";
import { INFINITI_QX_REFERENCES } from "../../src/lib/factorySticker/__acceptance__/infinitiQx/references";

const ROOT = resolve(__dirname, "../..");
const YEARS = Array.from({ length: 19 }, (_, i) => 2010 + i);
const FUELS: Fuel[] = ["gasoline", "diesel", "hybrid", "phev", "ev"];
const OTHER_MODEL = "Certmodel";
const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

const registryMakes = (Object.keys(OEM_REGISTRY) as OemId[]).filter((i) => i !== "AUTOLABELS_FALLBACK").map((i) => OEM_REGISTRY[i].displayName);
const registered = new Set(registryMakes.map(norm));
const catalogOnly = [...new Set(TEMPLATE_CATALOG.map((t) => t.brand))].filter((b) => !registered.has(norm(b)));
const makes = [...registryMakes, ...catalogOnly].sort((a, b) => a.localeCompare(b));

interface Cell { instantVin: "sticker" | "refused" | "held" | "no_sticker"; layout: string }

function probe(spec: SyntheticSpec): Cell {
  const c = composeSynthetic(spec);
  const data = c.render?.data ?? c.normalized?.data;
  if (!data) return { instantVin: "no_sticker", layout: "none" };
  const theme = c.render?.theme ?? themeFor(spec.make.toLowerCase());
  const model = buildRenderLayout(data, theme);
  const key = model.fit.ok ? productionLayoutKey(data, theme) : null;
  const catalog = key ? TEMPLATE_CATALOG.find((t) => t.id === key) : null;
  // A brand-wide route that does not fit its template prints on the generic page.
  const onCatalogPage = !catalog || (model.width === catalog.page.widthPt && model.height === catalog.page.heightPt);
  const exact = !!catalog && catalog.match.modelYears.includes(spec.year) && new RegExp(catalog.match.modelPattern).test(norm(spec.model).toLowerCase());
  const layout = !key || !onCatalogPage ? "generic" : catalog ? `${exact ? "exact" : "brand"}:${key}` : `master:${key}`;
  const instantVin = c.result.template.status !== "selected" ? "refused" : model.fit.ok ? "sticker" : "held";
  return { instantVin, layout };
}

// ── Matrix ───────────────────────────────────────────────────────────
const BODY: Record<string, string> = { SUV: "SUV", SEDAN: "Sedan", PICKUP: "Pickup", MINIVAN: "Minivan", COUPE: "Coupe", CONVERTIBLE: "Convertible", HATCHBACK: "Hatchback", WAGON: "Wagon", VAN: "Cargo Van" };
const matrix = makes.map((make) => {
  const own = TEMPLATE_CATALOG.filter((t) => norm(t.brand) === norm(make));
  const models = [
    ...own.map((t) => ({ model: t.source.model, trim: t.source.trim, body: BODY[t.match.bodyClasses[0]], drivetrain: t.match.drivetrains?.[0] ?? "AWD", fuels: [...t.match.fuelClasses] as Fuel[] })),
    { model: OTHER_MODEL, trim: "Base", body: "SUV", drivetrain: "AWD", fuels: FUELS },
  ];
  return {
    make,
    inOemRegistry: registered.has(norm(make)),
    catalogTemplates: own.map((t) => t.id),
    profiles: YEARS.map((year) => {
      const p = resolveThemeProfile(make, year);
      return { year, themeVersion: p.profile.themeVersion, status: p.profile.status, resolution: p.resolution };
    }),
    cells: models.flatMap((m) => m.fuels.flatMap((fuel) => YEARS.map((year) => ({
      model: m.model, fuel, year, ...probe({ make, model: m.model, trim: m.trim, year, body: m.body, drivetrain: m.drivetrain, fuel }),
    })))),
  };
});

// ── INFINITI content comparison ──────────────────────────────────────
// The only OEM-issued label content in the repository: ten informational
// copies transcribed by hand (no images). Instant VIN composes each VIN from
// its saved decode with no label copy, and the printed strings are compared.
const payloads = JSON.parse(gunzipSync(readFileSync(resolve(ROOT, "src/lib/factorySticker/__acceptance__/infinitiQx/neovin.json.gz"))).toString("utf8")) as Record<string, unknown>;
const dollars = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2 });
const content = INFINITI_QX_REFERENCES.map((ref) => {
  const c = composeInstantVin({ vin: ref.vin, payload: payloads[ref.vin], epa: null, nhtsa: null, now: "2026-12-22T00:00:00.000Z" });
  const model = c.render ? buildRenderLayout(c.render.data, c.render.theme) : null;
  const text = model && model.fit.ok ? norm(model.drawnStrings.join(" ")) : "";
  const amounts = model && model.fit.ok ? model.drawnStrings.join(" ") : "";
  const facts: Array<[string, boolean]> = [
    ["base MSRP", amounts.includes(dollars(ref.baseMsrp))],
    ["destination", amounts.includes(dollars(ref.destination))],
    ["total", amounts.includes(dollars(ref.total))],
    ...ref.options.map((o): [string, boolean] => [`option name ${o.name}`, text.includes(norm(o.name))]),
    ...ref.options.filter((o) => o.price !== null).map((o): [string, boolean] => [`option price ${o.name}`, amounts.includes(dollars(o.price!))]),
  ];
  return {
    ref: `${ref.model} ${ref.titleYear} ${ref.titleTrim} (${ref.sourceSha256.slice(0, 8)})`,
    stickerDrawn: !!model?.fit.ok, reconciliation: c.result.pricing.reconciliation,
    matched: facts.filter((f) => f[1]).length, compared: facts.length,
    missed: facts.filter((f) => !f[1]).map((f) => f[0]),
  };
});

const json = {
  generatedBy: "scripts/instant-vin/oem-coverage.ts",
  versions: { renderer: RENDERER_VERSION, catalog: TEMPLATE_CATALOG_VERSION },
  authenticReferenceImagesInRepository: 0,
  years: [YEARS[0], YEARS[YEARS.length - 1]],
  templates: TEMPLATE_CATALOG.map((t) => ({
    id: t.id, brand: t.brand, approval: t.approval, layoutStatus: t.layoutStatus, servedByMaster: t.existingMasterKey ?? null,
    modelYears: t.match.modelYears, modelPattern: t.match.modelPattern, fuelClasses: t.match.fuelClasses, bodyClasses: t.match.bodyClasses,
    page: t.page, referencePdfName: t.referencePdf, referenceFileInRepository: false, referenceStatus: t.referenceStatus,
    brandInOemRegistry: registered.has(norm(t.brand)),
  })),
  referenceVariants: REFERENCE_VARIANTS.map((v) => ({ key: v.key, make: v.make, modelYear: v.modelYear, powertrain: v.powertrain, approval: MASTER_APPROVAL[v.key] ?? null, layoutStatus: v.layoutStatus })),
  notBuilt: BLOCKED_VARIANT_REQUESTS.map((b) => b.id),
  matrix,
  infinitiContentComparison: content,
};
writeFileSync(resolve(ROOT, "docs/instant-vin/oem-coverage-matrix.json"), `${JSON.stringify(json)}\n`);

// ── Markdown ─────────────────────────────────────────────────────────
const ranges = (cells: Array<{ year: number; instantVin: string; layout: string }>): string => {
  const out: Array<{ from: number; to: number; v: string }> = [];
  for (const c of cells) {
    const v = c.instantVin === "sticker" ? c.layout : c.instantVin === "refused" ? `REFUSED${c.layout.startsWith("exact") || c.layout.startsWith("brand") ? ` (renderer would use ${c.layout})` : ""}` : c.instantVin;
    const last = out[out.length - 1];
    if (last && last.v === v) last.to = c.year;
    else out.push({ from: c.year, to: c.year, v });
  }
  return out.map((r) => `${r.from === r.to ? r.from : `${r.from}-${r.to}`} ${r.v}`).join("; ");
};
const short = (s: string) => s.replace(/_(20\d\d)_/g, " $1 ");
const md: string[] = [
  "# Instant VIN: OEM template coverage matrix",
  "",
  "Generated by `npx vite-node scripts/instant-vin/oem-coverage.ts` from the live registry, selection and renderer (synthetic records). Do not edit by hand.",
  "Full per-cell data: `oem-coverage-matrix.json`.",
  "",
  `Renderer ${RENDERER_VERSION}, template catalog ${TEMPLATE_CATALOG_VERSION}. Model years ${YEARS[0]}-${YEARS[YEARS.length - 1]} were probed.`,
  "",
  "**No visual certification is claimed for any manufacturer.** The repository holds no authentic manufacturer label image or PDF. The catalog names a reference PDF per template, but none of those files is committed. \"approved\" below is the owner approval recorded in the registry, not a measurement made here.",
  "",
  "## Open defects found by the certification tests",
  "",
  "Each is pinned as `it.fails` in `supabase/tests/edgeShared/instantVinOemCertification.test.ts`.",
  "",
  "1. Eight makes with an approved template (Alfa Romeo, Aston Martin, Bentley, FIAT, Lamborghini, Maserati, Mitsubishi, Rolls-Royce) are not in `OEM_REGISTRY`, so selection refuses them (`oem/selection.ts`, UNRESOLVED branch; `oem/identity.ts`).",
  "2. An EPA fuel name of the form `... Gas or Electricity` is read as pure electric: `render/layout.ts` `isPlugInFuel` matches only `and electricity`, and `render/contract.ts` `fuelClassOf` then answers `ev`. A plug-in on the generic layout prints as Electric Vehicle with gasoline MPG labelled MPGe.",
  "3. `render/contract.ts` `masterFor` reads only the EPA fuel name, so a full hybrid (EPA says Regular) prints on the INFINITI or Nissan gasoline master, and the approved Santa Fe hybrid master is not reached.",
  "4. The generic layout tags a full hybrid Gasoline Vehicle.",
  "5. The generic layout computes CO2 from MPG when EPA supplies none and states it as this vehicle's emissions (`render/layout.ts` `paintEpaPanel`).",
  "6. A decode whose combined MSRP does not equal base + options + destination still draws, printing a total its lines do not add up to. The result carries `REVIEW_REQUIRED` and state `partial`; the page says nothing.",
  "",
  "## Legend",
  "",
  "- `exact:<template>` the template built for that model and year.",
  "- `brand:<template>` the make's approved template serving another model or year (owner decision, years 2013 and later).",
  "- `master:<key>` an approved make-wide master or reference variant.",
  "- `generic` the neutral factory-sticker layout with the brand theme; not a manufacturer design.",
  "- `REFUSED` Instant VIN answers `unsupported` and draws no sticker.",
  "- `held` the content did not fit; no sticker.",
  "",
  "## Catalog templates",
  "",
  "| Template | Approval | Years matched exactly | Fuel | Page (pt) | Make in OEM registry | Instant VIN can use it |",
  "| --- | --- | --- | --- | --- | --- | --- |",
  ...json.templates.map((t) => `| ${t.id} | ${t.approval}${t.servedByMaster ? ` (served by ${t.servedByMaster})` : ""} | ${t.modelYears.join(", ")} | ${t.fuelClasses.join("/")} | ${t.page.widthPt}x${t.page.heightPt} | ${t.brandInOemRegistry ? "yes" : "**no**"} | ${t.brandInOemRegistry ? "yes" : "**no (refused)**"} |`),
  "",
  `Catalog variants with no layout built: ${json.notBuilt.join(", ")}.`,
  "",
  "## Reference-variant masters",
  "",
  "| Key | Year | Powertrain | Owner approval |",
  "| --- | --- | --- | --- |",
  ...json.referenceVariants.map((v) => `| ${v.key} | ${v.modelYear} | ${v.powertrain} | ${v.approval ?? "not listed"} |`),
  "",
  "## Manufacturer x model year x powertrain",
  "",
  `"Other model" is a made-up SUV nameplate, showing what an unlisted model of the make receives.`,
  "",
];
for (const m of matrix) {
  const statuses = [...new Set(m.profiles.map((p) => p.status))];
  md.push(`### ${m.make}`, "", m.inOemRegistry
    ? `Theme profile status over the probed years: ${statuses.join(", ")}.`
    : "**Not in OEM_REGISTRY: every vehicle of this make is refused.**", "");
  md.push("| Model | Fuel | Result by model year |", "| --- | --- | --- |");
  const keys = [...new Set(m.cells.map((c) => `${c.model}|${c.fuel}`))];
  for (const k of keys) {
    const [model, fuel] = k.split("|");
    md.push(`| ${model === OTHER_MODEL ? "other model" : model} | ${fuel} | ${short(ranges(m.cells.filter((c) => c.model === model && c.fuel === fuel)))} |`);
  }
  md.push("");
}
md.push(
  "## INFINITI content comparison (not a visual comparison)",
  "",
  "Method: the ten hand-transcribed INFINITI informational copies in `src/lib/factorySticker/__acceptance__/infinitiQx` were compared with the strings Instant VIN draws from each VIN's saved decode (no label copy applied). Compared per VIN: base MSRP, destination, total, each option name and each printed option price. EPA and NHTSA values are excluded (they would be fed from the same transcription). Names are compared ignoring case and punctuation.",
  "",
  "| Copy | Sticker drawn | Reconciliation | Facts found | Not found |",
  "| --- | --- | --- | --- | --- |",
  ...content.map((c) => `| ${c.ref} | ${c.stickerDrawn ? "yes" : "no"} | ${c.reconciliation} | ${c.matched}/${c.compared} | ${c.missed.join("; ") || "-"} |`),
  "",
  `Total: ${content.reduce((n, c) => n + c.matched, 0)}/${content.reduce((n, c) => n + c.compared, 0)}. This says nothing about other manufacturers or about visual likeness.`,
  "",
);
writeFileSync(resolve(ROOT, "docs/instant-vin/oem-coverage-matrix.md"), md.join("\n"));
console.log("written");
