// data/reference/manifest.json: which revision of each government dataset is
// active, which it replaced, and why every other revision was staged,
// retired, rejected or is still waiting for its download.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";

export const DATASETS = ["epa_vehicles", "nhtsa_ncap"];
export const ROW_DRIFT_LIMIT = 0.2;

export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

const sortKeys = (v) => {
  if (Array.isArray(v) || v === null || typeof v !== "object") return v;
  return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
};

export function emptyManifest() {
  return { schema: 1, datasets: Object.fromEntries(DATASETS.map((d) => [d, { active: null, previous: null, revisions: {} }])) };
}

export function loadManifest(root) {
  const file = join(root, "manifest.json");
  if (!existsSync(file)) return emptyManifest();
  const m = JSON.parse(readFileSync(file, "utf8"));
  if (m.schema !== 1 || !m.datasets) throw new Error("manifest_schema");
  for (const d of DATASETS) m.datasets[d] ??= { active: null, previous: null, revisions: {} };
  return m;
}

export function saveManifest(root, m) {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "manifest.json"), `${JSON.stringify(m, null, 2)}\n`);
}

export const revisionId = (prefix, retrievedAt, sourceSha) =>
  `${prefix}-${String(retrievedAt).slice(0, 10).replace(/-/g, "")}-${sourceSha.slice(0, 8)}`;

// Datasets whose active shards ship inside the instant-vin function
// (reference/bundled.ts). EPA's do not fit the function's upload budget and
// are served from INSTANT_VIN_REFERENCE_EPA_URL instead.
export const BUNDLED_DATASETS = ["nhtsa_ncap"];

/** File name of a shard key, as store.ts shardFile() writes it ("LAND ROVER" -> LAND_ROVER). */
export const shardFile = (key) => String(key).replace(/[^A-Za-z0-9-]/g, "_");

/** Gzipped JSON per shard key (a model year, or a make); byte-identical for identical input (gzip header time is 0). */
export function writeShards(root, dataset, revision, shards) {
  const out = {};
  for (const [key, body] of Object.entries(shards).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const file = `${dataset}/${revision}/${shardFile(key)}.json.gz`;
    const bytes = gzipSync(Buffer.from(JSON.stringify(sortKeys(body))), { level: 9 });
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), bytes);
    out[key] = { file, sha256: sha256(bytes), bytes: bytes.length, rows: body.rows };
  }
  return out;
}

/**
 * Adds a built revision. The row-count drift check runs here because it needs
 * the revision this one would replace; a failed check rejects the revision.
 */
export function registerRevision(m, dataset, id, entry) {
  const ds = m.datasets[dataset];
  if (!ds) throw new Error(`unknown_dataset:${dataset}`);
  if (ds.revisions[id] && ds.revisions[id].status !== "pending_download") throw new Error(`revision_exists:${id}`);
  const base = ds.active ? ds.revisions[ds.active] : null;
  const checks = [...entry.validation.checks];
  if (entry.status !== "pending_download") {
    if (base && Number.isFinite(base.rows) && base.rows > 0 && Number.isFinite(entry.rows)) {
      const drift = (entry.rows - base.rows) / base.rows;
      checks.push({
        name: "row_count_vs_previous", ok: Math.abs(drift) <= ROW_DRIFT_LIMIT,
        detail: `${entry.rows} rows against ${base.rows} in ${ds.active} (${(drift * 100).toFixed(1)}%, limit ${ROW_DRIFT_LIMIT * 100}%)`,
      });
    } else {
      checks.push({ name: "row_count_vs_previous", ok: true, detail: "no active revision to compare against" });
    }
  }
  const ok = entry.status === "pending_download" ? false : checks.every((c) => c.ok);
  const status = entry.status === "pending_download" ? "pending_download" : ok ? "staged" : "rejected";
  ds.revisions[id] = { ...entry, validation: { ok, checks }, status, ...(status === "rejected" ? { shards: {} } : {}) };
  return ds.revisions[id];
}

export function activate(m, dataset, id) {
  const ds = m.datasets[dataset];
  const rev = ds?.revisions[id];
  if (!rev) throw new Error(`unknown_revision:${dataset}/${id}`);
  if (rev.status === "pending_download") throw new Error(`refused_pending_download:${id}`);
  if (rev.status === "rejected" || !rev.validation?.ok) throw new Error(`refused_rejected_revision:${id}`);
  if (ds.active === id) return ds;
  if (ds.active) ds.revisions[ds.active].status = "retired";
  ds.previous = ds.active;
  ds.active = id;
  rev.status = "active";
  return ds;
}

/** Swaps active and previous. The revision rolled back to must still be valid. */
export function rollback(m, dataset) {
  const ds = m.datasets[dataset];
  if (!ds?.previous) throw new Error(`no_previous_revision:${dataset}`);
  const back = ds.revisions[ds.previous];
  if (!back || back.status === "rejected" || !back.validation?.ok) throw new Error(`refused_rejected_revision:${ds.previous}`);
  const current = ds.active;
  if (current) ds.revisions[current].status = "retired";
  back.status = "active";
  ds.active = ds.previous;
  ds.previous = current;
  return ds;
}

/** What the edge module pins for one dataset: revision, provenance and one hash per shard. */
export function activeEntry(m, dataset) {
  const ds = m.datasets[dataset];
  const rev = ds?.active ? ds.revisions[ds.active] : null;
  if (!rev) return null;
  return {
    revision: ds.active, retrievedAt: rev.retrieved_at, sourceUrl: rev.source_url, sourceSha256: rev.sha256,
    modelYears: rev.model_years, schema: rev.schema ?? 1, shardKey: rev.shard_key ?? "model_year",
    rows: rev.indexed_rows ?? rev.rows ?? 0,
    ...(rev.supplements?.length
      ? { supplements: rev.supplements.map((s) => ({ sourceUrl: s.source_url, sourceSha256: s.content_sha256, retrievedAt: s.retrieved_at, modelYears: s.model_years, variants: s.variants })) }
      : {}),
    shards: Object.fromEntries(Object.entries(rev.shards ?? {}).map(([k, s]) => [k, [s.sha256, s.bytes]])),
  };
}

/** The newest revision still waiting for its download, so the edge can say why a dataset has none active. */
export function pendingEntry(m, dataset) {
  const ds = m.datasets[dataset];
  const ids = Object.keys(ds?.revisions ?? {}).filter((id) => ds.revisions[id].status === "pending_download");
  const id = ids[ids.length - 1];
  if (!id) return null;
  const check = ds.revisions[id].validation?.checks?.find((c) => c.name === "download");
  return { revision: id, status: "pending_download", detail: check?.detail ?? null };
}

export function renderActiveModule(m) {
  const body = `{\n${DATASETS.map((d) => `  ${d}: ${JSON.stringify(activeEntry(m, d))},`).join("\n")}\n}`;
  const status = `{\n${DATASETS.map((d) => `  ${d}: ${JSON.stringify({ pending: pendingEntry(m, d) })},`).join("\n")}\n}`;
  return [
    "// Generated by scripts/reference/build.mjs from data/reference/manifest.json. Do not edit by hand.",
    "export interface ActiveReferenceDataset {",
    "  revision: string;",
    "  retrievedAt: string;",
    "  sourceUrl: string;",
    "  sourceSha256: string;",
    "  modelYears: [number, number];",
    "  /** Shard layout: 1 = one shard per model year (EPA), 2 = one shard per make across model years (NHTSA). */",
    "  schema: number;",
    "  shardKey: \"model_year\" | \"make\";",
    "  /** Indexed rows (EPA vehicle records, NHTSA tested variants). */",
    "  rows: number;",
    "  /** Rows captured from api.nhtsa.gov for model years the flat file does not carry; sourceSha256 is the capture's content hash. */",
    "  supplements?: { sourceUrl: string; sourceSha256: string; retrievedAt: string; modelYears: number[]; variants: number }[];",
    "  /** Shard key to [sha256, bytes] of its gzipped shard. */",
    "  shards: Record<string, [string, number]>;",
    "}",
    "",
    "export interface ReferenceStatus { pending: { revision: string; status: string; detail: string | null } | null }",
    "",
    `export const ACTIVE_REFERENCE: Record<"epa_vehicles" | "nhtsa_ncap", ActiveReferenceDataset | null> = ${body};`,
    "",
    `export const REFERENCE_STATUS: Record<"epa_vehicles" | "nhtsa_ncap", ReferenceStatus> = ${status};`,
    "",
  ].join("\n");
}

/** The active revisions' shards of BUNDLED_DATASETS as base64, keyed by their path under data/reference. */
export function renderBundledModule(m, root, datasets = BUNDLED_DATASETS) {
  const lines = [];
  for (const d of datasets) {
    const ds = m.datasets[d];
    const rev = ds?.active ? ds.revisions[ds.active] : null;
    for (const s of Object.values(rev?.shards ?? {}).sort((a, b) => (a.file < b.file ? -1 : 1))) {
      const bytes = readFileSync(join(root, s.file));
      if (bytes.length !== s.bytes || sha256(bytes) !== s.sha256) throw new Error(`bundled_shard_mismatch:${s.file}`);
      lines.push(`  ${JSON.stringify(s.file)}: ${JSON.stringify(bytes.toString("base64"))},`);
    }
  }
  return [
    "// Generated by scripts/reference/build.mjs from data/reference. Do not edit by hand.",
    "// The active NHTSA revision's gzipped shards, base64, keyed by their path under",
    "// data/reference. store.ts checks each against the sha256 active.ts pins before use.",
    "export const BUNDLED_SHARDS: Record<string, string> = {",
    ...lines,
    "};",
    "",
  ].join("\n");
}
