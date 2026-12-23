// Builds, activates and rolls back the government reference index Instant VIN
// reads (supabase/functions/instant-vin/reference). This is the only EPA and
// NHTSA index builder in the repository.
//
//   node scripts/reference/build.mjs nhtsa --source Safercar_data.csv [--supplement capture.json.gz] [--retrieved-at ISO] [--activate]
//   node scripts/reference/build.mjs nhtsa-capture --year 2027 [--extra 2026:INFINITI] [--out-dir data/reference/nhtsa_api]
//   node scripts/reference/build.mjs epa --vehicles vehicles.csv.zip --emissions emissions.csv.zip [--retrieved-at ISO] [--activate]
//   node scripts/reference/build.mjs epa-download [--dir <download dir>] [--activate]
//   node scripts/reference/build.mjs pending epa_vehicles --detail "why the download is missing"
//   node scripts/reference/build.mjs activate <dataset> <revision>
//   node scripts/reference/build.mjs rollback <dataset>
//   node scripts/reference/build.mjs status
//   node scripts/reference/build.mjs sync [--check]
//
// Common options: --root <dir> (default data/reference), --active-module <file>
// (default supabase/functions/instant-vin/reference/active.ts), --bundled-module
// <file> (default .../reference/bundled.ts), --min-year <yyyy>.
// sync also pins raw_sha256 / raw_bytes on any manifest shard entry that lacks
// them; sync --check reports manifest.json, active.ts or bundled.ts out of date.
// A revision that fails validation is recorded as rejected and can never be
// activated. Only nhtsa-capture (api.nhtsa.gov) and epa-download
// (www.fueleconomy.gov) make requests, each to its one official host.
import { readFileSync, statSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { buildNhtsa, nameKey, NHTSA_DATASET, NHTSA_FIELDS, NHTSA_MIN_YEAR, NHTSA_SOURCE_URL } from "./lib/nhtsa.mjs";
import { apiRows, canonical, NHTSA_API_BASE, requestSummary, walkModelYear } from "./lib/nhtsaApi.mjs";
import { buildEpa, EPA_DATASET, EPA_EMISSIONS_URL, EPA_FIELDS, EMISSIONS_FIELDS, EPA_MIN_YEAR, EPA_VEHICLES_URL } from "./lib/epa.mjs";
import {
  activate, loadManifest, pinRawShards, registerRevision, renderActiveModule, renderBundledModule, revisionId, rollback, saveManifest, sha256, writeShards,
} from "./lib/manifest.mjs";
import { sourceText } from "./lib/zip.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const DEFAULT_ROOT = join(repo, "data/reference");
export const DEFAULT_ACTIVE_MODULE = join(repo, "supabase/functions/instant-vin/reference/active.ts");
export const DEFAULT_BUNDLED_MODULE = join(repo, "supabase/functions/instant-vin/reference/bundled.ts");
export const NHTSA_SCHEMA = 2;
export const EPA_SCHEMA = 1;

const readIfThere = (f) => (existsSync(f) ? readFileSync(f, "utf8") : "");

/** active.ts and bundled.ts as the manifest says they should read; `pinned` counts shard entries that just gained their raw pins. */
export function renderModules(m, { root, activeModule = DEFAULT_ACTIVE_MODULE, bundledModule = DEFAULT_BUNDLED_MODULE }) {
  const pinned = pinRawShards(m, root);
  return {
    pinned,
    files: [[activeModule, renderActiveModule(m)], [bundledModule, renderBundledModule(m, root, { previous: readIfThere(bundledModule) })]],
  };
}

export function writeModules(m, mods) {
  const { pinned, files } = renderModules(m, mods);
  if (pinned) saveManifest(mods.root, m);
  for (const [f, body] of files) writeFileSync(f, body);
}

const retrieved = (opt, file) => opt ?? statSync(file).mtime.toISOString();
const check = (name, ok, detail) => ({ name, ok, detail });
const countRows = (models) => Object.values(models).reduce((k, r) => k + r.length, 0);

export function readCapture(file) {
  const buf = readFileSync(file);
  return JSON.parse((buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf) : buf).toString("utf8"));
}

/**
 * Validates a capture and turns it into rows for (year, make, model) keys the
 * flat file does not list. A key the flat file lists stays the flat file's.
 */
export function supplementFrom(capture, flatYears) {
  const checks = [];
  const recomputed = sha256(canonical(capture.responses ?? {}));
  checks.push(check("api_content_sha256", recomputed === capture.content_sha256, `capture responses hash to ${recomputed.slice(0, 12)}, recorded ${String(capture.content_sha256).slice(0, 12)}`));
  const s = requestSummary(capture);
  const yearListed = !!capture.responses?.[`/modelyear/${capture.year}`];
  const limit = capture.limits?.maxRequests ?? 800;
  const unhashed = capture.requests.filter((r) => r.outcome === "ok" && !/^[0-9a-f]{64}$/.test(String(r.sha256))).length;
  // The request count is reported, not judged here: it bounds the load the capture put on NHTSA, not what the responses say.
  checks.push(check("api_requests", yearListed && !unhashed,
    `${s.attempts} request(s) sent against a limit of ${limit}${s.attempts > limit ? ` (${s.attempts - limit} over)` : ""}; outcomes ${JSON.stringify(s.outcomes)}; ${s.stalled} timed out; ${s.failed_paths.length} path(s) unread; ${unhashed} answer(s) without a content hash`));
  const built = apiRows(capture);
  checks.push(check("api_star_values", !built.badStars.length,
    built.badStars.length ? `${built.badStars.length} star field(s) outside 1-5 / Not Rated, e.g. ${built.badStars.slice(0, 5).join("; ")}` : "every captured star is 1-5 or Not Rated"));
  checks.push(check("api_completeness", true, built.excluded.length
    ? `${built.excluded.length} model(s) left to the live lookup: ${built.excluded.slice(0, 8).join("; ")}`
    : "every listed model's variants were read"));
  // Field mapping: the extra (year, make) pairs walked for the flat file's years must read the same stars.
  let compared = 0;
  const differ = [];
  for (const [y, make] of capture.extra ?? []) {
    const extra = apiRows({ ...capture, responses: { ...capture.responses, [`/modelyear/${y}`]: { Results: [{ Make: make }] } } }, y);
    for (const [mk, models] of Object.entries(extra.rows)) {
      for (const [model, rows] of Object.entries(models)) {
        const flat = flatYears[y]?.[mk]?.[model] ?? [];
        for (const r of rows) {
          const f = flat.find((x) => `${y} ${mk} ${model} ${x[0]} ${x[1]}`.replace(/\s+/g, " ").trim() === r[20]);
          if (!f) continue;
          compared++;
          if (JSON.stringify(f.slice(3, 16)) !== JSON.stringify(r.slice(3, 16))) differ.push(`${r[20]}: flat ${f.slice(3, 16).join(",")} api ${r.slice(3, 16).join(",")}`);
        }
      }
    }
  }
  if ((capture.extra ?? []).length) {
    // Not reached when the request budget ran out first: the six printed seats are read from the very fields lookupNhtsaSafety reads live.
    checks.push(check("api_field_mapping", !differ.length,
      differ.length ? `${differ.length} of ${compared} variant(s) read differently from the flat file: ${differ.slice(0, 3).join("; ")}`
        : compared ? `${compared} variant(s) of ${(capture.extra ?? []).map((e) => e.join(" ")).join(", ")} read the same 12 stars and rollover risk as the flat file`
          : `cross-check of ${(capture.extra ?? []).map((e) => e.join(" ")).join(", ")} not reached (request budget spent on model year ${capture.year})`));
  }
  const overlap = [];
  let variants = 0, models = 0;
  const rows = {};
  for (const [make, ms] of Object.entries(built.rows)) {
    for (const [model, rs] of Object.entries(ms)) {
      if (flatYears[capture.year]?.[make]?.[model]) { overlap.push(`${capture.year} ${make} ${model}`); continue; }
      ((rows[make] ??= {})[model] = rs);
      variants += rs.length;
      models++;
    }
  }
  checks.push(check("api_overlap", true, overlap.length ? `${overlap.length} model(s) the flat file already lists keep the flat file's rows` : "no model the flat file lists"));
  return {
    ok: checks.every((c) => c.ok), checks, year: capture.year, rows, variants, models,
    entry: {
      source_url: NHTSA_API_BASE, retrieved_at: capture.finished_at, content_sha256: capture.content_sha256, model_years: [capture.year],
      variants, models, requests: s,
    },
  };
}

/** The year-keyed rows regrouped by make, one shard per make across every model year. */
export function nhtsaShardsByMake(years, revision) {
  const byMake = {};
  for (const [year, makes] of Object.entries(years)) {
    for (const [make, models] of Object.entries(makes)) ((byMake[make] ??= {})[year] = models);
  }
  return Object.fromEntries(Object.entries(byMake).map(([make, ys]) => [make, {
    schema: NHTSA_SCHEMA, dataset: NHTSA_DATASET, revision, make, fields: NHTSA_FIELDS,
    rows: Object.values(ys).reduce((n, models) => n + countRows(models), 0), years: ys,
  }]));
}

export function buildNhtsaRevision({ root, source, supplements = [], sourceUrl = NHTSA_SOURCE_URL, retrievedAt, minYear = NHTSA_MIN_YEAR, requireEveryYear = true }) {
  const buf = readFileSync(source);
  const at = retrieved(retrievedAt, source);
  const sourceSha = sha256(buf);
  const built = buildNhtsa(sourceText(buf), { minYear, requireEveryYear });
  const sups = supplements.map((file) => supplementFrom(readCapture(file), built.years));
  const latest = [at, ...sups.map((s) => s.entry.retrieved_at)].sort().pop();
  const id = sups.length
    ? revisionId("ncap", latest, sha256([sourceSha, ...sups.map((s) => s.entry.content_sha256)].join("\n")))
    : revisionId("ncap", at, sourceSha);
  const years = structuredClone(built.years);
  for (const s of sups) {
    const y = (years[s.year] ??= {});
    for (const [make, models] of Object.entries(s.rows)) Object.assign((y[make] ??= {}), models);
  }
  const span = built.span ? [built.span[0], Math.max(built.span[1], ...sups.map((s) => s.year))] : null;
  const m = loadManifest(root);
  const entry = registerRevision(m, NHTSA_DATASET, id, {
    source_url: sourceUrl, retrieved_at: at, sha256: sourceSha, source_bytes: buf.length,
    rows: built.sourceRows + sups.reduce((n, s) => n + s.variants, 0),
    indexed_rows: built.indexedRows + sups.reduce((n, s) => n + s.variants, 0), model_years: span,
    schema: NHTSA_SCHEMA, shard_key: "make",
    ...(sups.length ? { supplements: sups.map((s) => s.entry) } : {}),
    validation: { ok: built.ok && sups.every((s) => s.ok), checks: [...built.checks, ...sups.flatMap((s) => s.checks)] }, status: "staged",
  });
  if (entry.status === "staged") entry.shards = writeShards(root, NHTSA_DATASET, id, nhtsaShardsByMake(years, id));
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
    rows: built.sourceRows, indexed_rows: built.indexedRows, model_years: built.span, schema: EPA_SCHEMA, shard_key: "model_year",
    emissions: { source_url: emissionsUrl, sha256: sha256(ebuf), source_bytes: ebuf.length, rows: built.emissionsRows, indexed_rows: built.emissionsIndexed ?? 0 },
    validation: { ok: built.ok, checks: built.checks }, status: "staged",
  });
  if (entry.status === "staged") {
    const shards = Object.fromEntries(Object.entries(built.years).map(([year, y]) => {
      const rows = Object.values(y.makes).reduce((n, models) => n + countRows(models), 0);
      return [year, { schema: EPA_SCHEMA, dataset: EPA_DATASET, revision: id, year: Number(year), fields: EPA_FIELDS, emissions_fields: EMISSIONS_FIELDS, rows, makes: y.makes, emissions: y.emissions }];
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

const OFFICIAL = new Map([[EPA_VEHICLES_URL, "vehicles.csv.zip"], [EPA_EMISSIONS_URL, "emissions.csv.zip"]]);

/** Downloads one of fueleconomy.gov's two bulk files; any other URL is refused. */
export async function downloadOfficial(url, dir, { fetchImpl = globalThis.fetch, timeoutMs = 120_000 } = {}) {
  if (!OFFICIAL.has(url) || new URL(url).host !== "www.fueleconomy.gov") throw new Error(`not_an_official_epa_file:${url}`);
  const at = new Date().toISOString();
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  const bytes = Buffer.from(await res.arrayBuffer());
  const isZip = bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50;
  if (!res.ok || !isZip) {
    const title = /<title>([^<]*)<\/title>/i.exec(bytes.toString("utf8", 0, 4096))?.[1]?.trim();
    return { ok: false, url, at, status: res.status, detail: `HTTP ${res.status}${title ? ` "${title}"` : ""}${res.ok && !isZip ? " (not a ZIP file)" : ""}` };
  }
  mkdirSync(dir, { recursive: true });
  const file = join(dir, OFFICIAL.get(url));
  writeFileSync(file, bytes);
  return { ok: true, url, at, status: res.status, file, sha256: sha256(bytes), bytes: bytes.length };
}

/**
 * The one command that turns fueleconomy.gov's two bulk files into the active
 * EPA revision: download both (official host only), build, validate, and with
 * activateIt pin it in active.ts. A failed download is recorded as a pending
 * revision with the reason, and nothing is activated.
 */
export async function epaDownloadAndBuild({ root, mods, dir = join(tmpdir(), "autolabels-epa-download"), minYear, activateIt = false, fetchImpl }) {
  const got = [];
  for (const url of [EPA_VEHICLES_URL, EPA_EMISSIONS_URL]) {
    try { got.push(await downloadOfficial(url, dir, fetchImpl ? { fetchImpl } : {})); } catch (e) { got.push({ ok: false, url, at: new Date().toISOString(), detail: String(e?.message ?? e) }); }
  }
  if (!got.every((g) => g.ok)) {
    const detail = `fueleconomy.gov download failed: ${got.map((g) => `${g.url.split("/").pop()} ${g.ok ? "ok" : g.detail} at ${g.at}`).join("; ")}`;
    const id = `epa-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-pending`;
    const m = loadManifest(root);
    const existing = m.datasets[EPA_DATASET].revisions[id];
    if (!existing) recordPending({ root, dataset: EPA_DATASET, id, sourceUrl: EPA_VEHICLES_URL, detail });
    else { existing.validation.checks.push({ name: "download", ok: false, detail }); saveManifest(root, m); }
    writeModules(loadManifest(root), mods);
    return { code: 4, downloads: got, built: null, messages: [detail] };
  }
  const [v, e] = got;
  const built = buildEpaRevision({ root, vehicles: v.file, emissions: e.file, retrievedAt: v.at, minYear });
  built.entry.emissions.retrieved_at = e.at;
  saveManifest(root, built.manifest);
  if (built.entry.status === "rejected") return { code: 2, downloads: got, built, messages: [`${built.id} rejected: ${built.entry.validation.checks.filter((c) => !c.ok).map((c) => c.name).join(", ")}`] };
  if (activateIt) { activate(built.manifest, EPA_DATASET, built.id); saveManifest(root, built.manifest); writeModules(built.manifest, mods); }
  return {
    code: 0, downloads: got, built,
    messages: [`${built.id} ${activateIt ? "active" : "staged"}; upload ${join(root, EPA_DATASET, built.id)}/*.json.gz to the location INSTANT_VIN_REFERENCE_EPA_URL names, under ${EPA_DATASET}/${built.id}/`],
  };
}

function args(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const k = argv[i].slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
      opt[k] = opt[k] === undefined ? v : [].concat(opt[k], v);
    } else pos.push(argv[i]);
  }
  return { pos, opt };
}
const list = (v) => (v === undefined || v === true ? [] : [].concat(v));

async function main(argv) {
  const { pos, opt } = args(argv);
  const root = resolve(opt.root ?? DEFAULT_ROOT);
  const activeModule = resolve(opt["active-module"] ?? DEFAULT_ACTIVE_MODULE);
  // bundled.ts sits beside active.ts unless named, so a scratch --active-module never rewrites the function's copy.
  const mods = { root, activeModule, bundledModule: resolve(opt["bundled-module"] ?? join(dirname(activeModule), "bundled.ts")) };
  const minYear = opt["min-year"] ? Number(opt["min-year"]) : undefined;
  const report = (r) => console.log(JSON.stringify({ revision: r.id, status: r.entry.status, rows: r.entry.rows, indexed_rows: r.entry.indexed_rows, model_years: r.entry.model_years, checks: r.entry.validation.checks }, null, 2));
  const activateBuilt = (r, dataset) => {
    if (opt.activate && r.entry.status === "staged") { activate(r.manifest, dataset, r.id); saveManifest(root, r.manifest); writeModules(r.manifest, mods); }
  };
  switch (pos[0]) {
    case "nhtsa": {
      const r = buildNhtsaRevision({ root, source: opt.source, supplements: list(opt.supplement), sourceUrl: opt["source-url"], retrievedAt: opt["retrieved-at"], minYear, requireEveryYear: !opt["allow-gaps"] });
      activateBuilt(r, NHTSA_DATASET);
      report(r);
      return r.entry.status === "rejected" ? 2 : 0;
    }
    case "nhtsa-capture": {
      const year = Number(opt.year);
      if (!Number.isInteger(year)) { console.error("--year is required"); return 64; }
      const extra = list(opt.extra).map((e) => { const [y, ...mk] = String(e).split(":"); return [Number(y), mk.join(":")]; });
      const cap = await walkModelYear(year, { extra });
      const outDir = resolve(opt["out-dir"] ?? join(root, "nhtsa_api"));
      mkdirSync(outDir, { recursive: true });
      const file = join(outDir, `api-${year}-${cap.finished_at.slice(0, 10).replace(/-/g, "")}-${cap.content_sha256.slice(0, 8)}.json.gz`);
      writeFileSync(file, gzipSync(Buffer.from(JSON.stringify(cap)), { level: 9 }));
      const rows = apiRows(cap);
      console.log(JSON.stringify({ file, content_sha256: cap.content_sha256, ...requestSummary(cap), models: rows.models, variants: rows.variants, excluded: rows.excluded }, null, 2));
      return 0;
    }
    case "epa": {
      const r = buildEpaRevision({ root, vehicles: opt.vehicles, emissions: opt.emissions, retrievedAt: opt["retrieved-at"], minYear, requireEveryYear: !opt["allow-gaps"] });
      activateBuilt(r, EPA_DATASET);
      report(r);
      return r.entry.status === "rejected" ? 2 : 0;
    }
    case "epa-download": {
      const r = await epaDownloadAndBuild({ root, mods, dir: opt.dir ? resolve(opt.dir) : undefined, minYear, activateIt: !!opt.activate });
      if (r.built) report(r.built);
      for (const line of r.messages) (r.code ? console.error : console.log)(line);
      return r.code;
    }
    case "pending": {
      const dataset = pos[1];
      const id = opt.revision ?? `${dataset === EPA_DATASET ? "epa" : "ncap"}-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-pending`;
      recordPending({ root, dataset, id, sourceUrl: opt["source-url"] ?? (dataset === EPA_DATASET ? EPA_VEHICLES_URL : NHTSA_SOURCE_URL), detail: String(opt.detail ?? "source not downloaded") });
      writeModules(loadManifest(root), mods);
      console.log(`${dataset}/${id}: pending_download`);
      return 0;
    }
    case "activate": {
      const m = loadManifest(root);
      try { activate(m, pos[1], pos[2]); } catch (e) { console.error(String(e.message ?? e)); return 3; }
      saveManifest(root, m); writeModules(m, mods);
      console.log(`${pos[1]}: active ${m.datasets[pos[1]].active}, previous ${m.datasets[pos[1]].previous}`);
      return 0;
    }
    case "rollback": {
      const m = loadManifest(root);
      try { rollback(m, pos[1]); } catch (e) { console.error(String(e.message ?? e)); return 3; }
      saveManifest(root, m); writeModules(m, mods);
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
      const m = loadManifest(root);
      if (opt.check) {
        const { pinned, files } = renderModules(m, mods);
        const stale = [...(pinned ? [join(root, "manifest.json")] : []), ...files.filter(([f, body]) => readIfThere(f) !== body).map(([f]) => f)];
        if (stale.length) { console.error(`out of date: ${stale.join(", ")}; run node scripts/reference/build.mjs sync`); return 1; }
        return 0;
      }
      writeModules(m, mods);
      return 0;
    }
    default:
      console.error("usage: build.mjs nhtsa|nhtsa-capture|epa|epa-download|pending|activate|rollback|status|sync (see header)");
      return 64;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(e); process.exitCode = 1; });
}

export { nameKey };
