// Builds, activates and rolls back the bundled government reference index.
//
//   node scripts/reference/build.mjs nhtsa --source Safercar_data.csv [--retrieved-at ISO] [--activate]
//   node scripts/reference/build.mjs epa --vehicles vehicles.csv.zip --emissions emissions.csv.zip [--retrieved-at ISO] [--activate]
//   node scripts/reference/build.mjs pending epa_vehicles --detail "why the download is missing"
//   node scripts/reference/build.mjs activate <dataset> <revision>
//   node scripts/reference/build.mjs rollback <dataset>
//   node scripts/reference/build.mjs status
//   node scripts/reference/build.mjs sync [--check]
//
// Common options: --root <dir> (default data/reference), --active-module <file>
// (default supabase/functions/instant-vin/reference/active.ts), --min-year <yyyy>.
// A revision that fails validation is recorded as rejected and can never be
// activated. Sources are read from disk only; this script makes no requests.
import { readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildNhtsa, NHTSA_DATASET, NHTSA_FIELDS, NHTSA_MIN_YEAR, NHTSA_SOURCE_URL } from "./lib/nhtsa.mjs";
import { buildEpa, EPA_DATASET, EPA_EMISSIONS_URL, EPA_FIELDS, EMISSIONS_FIELDS, EPA_MIN_YEAR, EPA_VEHICLES_URL } from "./lib/epa.mjs";
import { activate, loadManifest, registerRevision, renderActiveModule, revisionId, rollback, saveManifest, sha256, writeShards } from "./lib/manifest.mjs";
import { sourceText } from "./lib/zip.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const DEFAULT_ROOT = join(repo, "data/reference");
export const DEFAULT_ACTIVE_MODULE = join(repo, "supabase/functions/instant-vin/reference/active.ts");

function writeActive(m, file) {
  writeFileSync(file, renderActiveModule(m));
}

const retrieved = (opt, file) => opt ?? statSync(file).mtime.toISOString();

export function buildNhtsaRevision({ root, source, sourceUrl = NHTSA_SOURCE_URL, retrievedAt, minYear = NHTSA_MIN_YEAR, requireEveryYear = true }) {
  const buf = readFileSync(source);
  const at = retrieved(retrievedAt, source);
  const sourceSha = sha256(buf);
  const id = revisionId("ncap", at, sourceSha);
  const built = buildNhtsa(sourceText(buf), { minYear, requireEveryYear });
  const m = loadManifest(root);
  const entry = registerRevision(m, NHTSA_DATASET, id, {
    source_url: sourceUrl, retrieved_at: at, sha256: sourceSha, source_bytes: buf.length,
    rows: built.sourceRows, indexed_rows: built.indexedRows, model_years: built.span,
    validation: { ok: built.ok, checks: built.checks }, status: "staged",
  });
  if (entry.status === "staged") {
    const shards = Object.fromEntries(Object.entries(built.years).map(([year, makes]) => {
      const rows = Object.values(makes).reduce((n, models) => n + Object.values(models).reduce((k, r) => k + r.length, 0), 0);
      return [year, { schema: 1, dataset: NHTSA_DATASET, revision: id, year: Number(year), fields: NHTSA_FIELDS, rows, makes }];
    }));
    entry.shards = writeShards(root, NHTSA_DATASET, id, shards);
  }
  saveManifest(root, m);
  return { id, entry, manifest: m };
}

export function buildEpaRevision({ root, vehicles, emissions, retrievedAt, minYear = EPA_MIN_YEAR, requireEveryYear = true, vehiclesUrl = EPA_VEHICLES_URL, emissionsUrl = EPA_EMISSIONS_URL }) {
  const vbuf = readFileSync(vehicles), ebuf = readFileSync(emissions);
  const at = retrieved(retrievedAt, vehicles);
  const sourceSha = sha256(vbuf);
  const id = revisionId("epa", at, sourceSha);
  const built = buildEpa(sourceText(vbuf), sourceText(ebuf), { minYear, requireEveryYear });
  const m = loadManifest(root);
  const entry = registerRevision(m, EPA_DATASET, id, {
    source_url: vehiclesUrl, retrieved_at: at, sha256: sourceSha, source_bytes: vbuf.length,
    rows: built.sourceRows, indexed_rows: built.indexedRows, model_years: built.span,
    emissions: { source_url: emissionsUrl, sha256: sha256(ebuf), source_bytes: ebuf.length, rows: built.emissionsRows, indexed_rows: built.emissionsIndexed ?? 0 },
    validation: { ok: built.ok, checks: built.checks }, status: "staged",
  });
  if (entry.status === "staged") {
    const shards = Object.fromEntries(Object.entries(built.years).map(([year, y]) => {
      const rows = Object.values(y.makes).reduce((n, models) => n + Object.values(models).reduce((k, r) => k + r.length, 0), 0);
      return [year, { schema: 1, dataset: EPA_DATASET, revision: id, year: Number(year), fields: EPA_FIELDS, emissions_fields: EMISSIONS_FIELDS, rows, makes: y.makes, emissions: y.emissions }];
    }));
    entry.shards = writeShards(root, EPA_DATASET, id, shards);
  }
  saveManifest(root, m);
  return { id, entry, manifest: m };
}

export function recordPending({ root, dataset, id, sourceUrl, detail }) {
  const m = loadManifest(root);
  registerRevision(m, dataset, id, {
    source_url: sourceUrl, retrieved_at: null, sha256: null, rows: null, model_years: null,
    validation: { ok: false, checks: [{ name: "download", ok: false, detail }] }, status: "pending_download",
  });
  saveManifest(root, m);
  return m;
}

function args(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const k = argv[i].slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
      opt[k] = v;
    } else pos.push(argv[i]);
  }
  return { pos, opt };
}

function main(argv) {
  const { pos, opt } = args(argv);
  const root = resolve(opt.root ?? DEFAULT_ROOT);
  const activeModule = resolve(opt["active-module"] ?? DEFAULT_ACTIVE_MODULE);
  const minYear = opt["min-year"] ? Number(opt["min-year"]) : undefined;
  const report = (r) => console.log(JSON.stringify({ revision: r.id, status: r.entry.status, rows: r.entry.rows, indexed_rows: r.entry.indexed_rows, model_years: r.entry.model_years, checks: r.entry.validation.checks }, null, 2));
  switch (pos[0]) {
    case "nhtsa": {
      const r = buildNhtsaRevision({ root, source: opt.source, sourceUrl: opt["source-url"], retrievedAt: opt["retrieved-at"], minYear, requireEveryYear: !opt["allow-gaps"] });
      if (opt.activate && r.entry.status === "staged") { activate(r.manifest, NHTSA_DATASET, r.id); saveManifest(root, r.manifest); writeActive(r.manifest, activeModule); }
      report(r);
      return r.entry.status === "rejected" ? 2 : 0;
    }
    case "epa": {
      const r = buildEpaRevision({ root, vehicles: opt.vehicles, emissions: opt.emissions, retrievedAt: opt["retrieved-at"], minYear, requireEveryYear: !opt["allow-gaps"] });
      if (opt.activate && r.entry.status === "staged") { activate(r.manifest, EPA_DATASET, r.id); saveManifest(root, r.manifest); writeActive(r.manifest, activeModule); }
      report(r);
      return r.entry.status === "rejected" ? 2 : 0;
    }
    case "pending": {
      const dataset = pos[1];
      const id = opt.revision ?? `${dataset === EPA_DATASET ? "epa" : "ncap"}-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-pending`;
      recordPending({ root, dataset, id, sourceUrl: opt["source-url"] ?? (dataset === EPA_DATASET ? EPA_VEHICLES_URL : NHTSA_SOURCE_URL), detail: String(opt.detail ?? "source not downloaded") });
      console.log(`${dataset}/${id}: pending_download`);
      return 0;
    }
    case "activate": {
      const m = loadManifest(root);
      try { activate(m, pos[1], pos[2]); } catch (e) { console.error(String(e.message ?? e)); return 3; }
      saveManifest(root, m); writeActive(m, activeModule);
      console.log(`${pos[1]}: active ${m.datasets[pos[1]].active}, previous ${m.datasets[pos[1]].previous}`);
      return 0;
    }
    case "rollback": {
      const m = loadManifest(root);
      try { rollback(m, pos[1]); } catch (e) { console.error(String(e.message ?? e)); return 3; }
      saveManifest(root, m); writeActive(m, activeModule);
      console.log(`${pos[1]}: active ${m.datasets[pos[1]].active}, previous ${m.datasets[pos[1]].previous}`);
      return 0;
    }
    case "status": {
      const m = loadManifest(root);
      for (const [d, ds] of Object.entries(m.datasets)) {
        console.log(`${d}: active ${ds.active ?? "none"}, previous ${ds.previous ?? "none"}`);
        for (const [id, r] of Object.entries(ds.revisions)) console.log(`  ${id} ${r.status} rows=${r.rows ?? "-"} years=${r.model_years ? r.model_years.join("-") : "-"}`);
      }
      return 0;
    }
    case "sync": {
      const want = renderActiveModule(loadManifest(root));
      if (opt.check) {
        const have = existsSync(activeModule) ? readFileSync(activeModule, "utf8") : "";
        if (have !== want) { console.error("active.ts is out of date: run node scripts/reference/build.mjs sync"); return 1; }
        return 0;
      }
      writeFileSync(activeModule, want);
      return 0;
    }
    default:
      console.error("usage: build.mjs nhtsa|epa|pending|activate|rollback|status|sync (see header)");
      return 64;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
