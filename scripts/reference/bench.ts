// Measures the reference index in the edge runtime's engine (Deno) and writes
// the numbers, the shard sizes, the edge upload budget and the INFINITI QX
// agreement to one JSON file. Reads local files only.
//
//   DENO_NO_UPDATE_CHECK=1 deno run --allow-read --allow-write --allow-env --allow-sys=loadavg scripts/reference/bench.ts <out.json>
import { mkdtempSync, readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { configureReference, referenceDiagnostics, referenceEpa, referenceNhtsa, referenceRevision, urlSource } from "../../supabase/functions/instant-vin/reference/index.ts";
import { ACTIVE_REFERENCE } from "../../supabase/functions/instant-vin/reference/active.ts";
import type { ActiveReferenceDataset } from "../../supabase/functions/instant-vin/reference/store.ts";
import type { EpaInput, NhtsaInput } from "../../supabase/functions/instant-vin/contract.ts";
import { INFINITI_QX_REFERENCES, type Stars } from "../../src/lib/factorySticker/__acceptance__/infinitiQx/references.ts";
import { buildEpaRevision } from "./build.mjs";
import { activeEntry, loadManifest } from "./lib/manifest.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = Deno.args[0] ?? join(REPO, "reference-bench.json");

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : null;
};
const stats = (xs: number[]) => ({
  n: xs.length, p50_ms: round(pct(xs, 50)), p95_ms: round(pct(xs, 95)), p99_ms: round(pct(xs, 99)),
  min_ms: round(Math.min(...xs)), max_ms: round(Math.max(...xs)), mean_ms: round(xs.reduce((a, b) => a + b, 0) / xs.length),
});
const round = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 1000);

async function gunzipBytes(b: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([new Uint8Array(b)]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

// --- timer resolution ------------------------------------------------------
const ticks: number[] = [];
for (let i = 0, last = performance.now(); ticks.length < 50 && i < 1e7; i++) {
  const t = performance.now();
  if (t !== last) { ticks.push(t - last); last = t; }
}

// --- NHTSA -----------------------------------------------------------------
// The default source: the shards bundled in the function (bundled.ts), as deployed.
const nhtsa = ACTIVE_REFERENCE.nhtsa_ncap as ActiveReferenceDataset;
const shardDir = join(REPO, "data/reference/nhtsa_ncap", nhtsa.revision);
const shards: { make: string; bytes: number; uncompressed_bytes: number; rows: number }[] = [];
const cars: { year: string; make: string; model: string; drive: string | null }[] = [];
for (const f of readdirSync(shardDir).sort()) {
  const bytes = readFileSync(join(shardDir, f));
  const raw = await gunzipBytes(bytes);
  const shard = JSON.parse(new TextDecoder().decode(raw));
  shards.push({ make: shard.make, bytes: bytes.length, uncompressed_bytes: raw.length, rows: shard.rows });
  for (const [year, models] of Object.entries(shard.years as Record<string, Record<string, unknown[]>>)) {
    for (const model of Object.keys(models)) for (const drive of ["AWD", "FWD", "RWD", "4WD", null]) cars.push({ year, make: shard.make, model, drive });
  }
}

const COLD_ROUNDS = 20;
const cold: number[] = [];
const coldByMake: Record<string, number[]> = {};
for (let r = 0; r < COLD_ROUNDS; r++) {
  for (const s of shards) {
    configureReference();
    const car = cars.find((c) => c.make === s.make)!;
    const t0 = performance.now();
    const res = await referenceNhtsa(car);
    const dt = performance.now() - t0;
    if (!res) throw new Error(`cold lookup answered null for ${car.make}`);
    cold.push(dt);
    (coldByMake[s.make] ??= []).push(dt);
  }
}

configureReference();
// 24 make shards stay resident; time lookups within the 24 largest makes so no lookup reloads.
const residentMakes = new Set([...shards].sort((a, b) => b.rows - a.rows).slice(0, 24).map((s) => s.make));
for (const make of residentMakes) await referenceNhtsa(cars.find((c) => c.make === make)!);
let seed = 20261222;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const WARM = 20000;
const warm: number[] = [];
const outcomes: Record<string, number> = {};
const resident = cars.filter((c) => residentMakes.has(c.make));
for (let i = 0; i < WARM; i++) {
  const car = resident[Math.floor(rand() * resident.length)];
  const t0 = performance.now();
  const res = await referenceNhtsa(car);
  warm.push(performance.now() - t0);
  const k = res ? res.status : "null";
  outcomes[k] = (outcomes[k] ?? 0) + 1;
}
const nhtsaLoads = referenceDiagnostics().loaded.length;

// --- EPA (repository fixture revision; the real download is pending) --------
const tmp = mkdtempSync(join(Deno.env.get("TMPDIR") ?? "/tmp", "refbench-"));
const built = buildEpaRevision({
  root: tmp, vehicles: join(REPO, "data/reference/fixtures/epa/vehicles.csv"), emissions: join(REPO, "data/reference/fixtures/epa/emissions.csv"),
  retrievedAt: "2026-12-22T00:00:00.000Z", requireEveryYear: false,
});
const m = loadManifest(tmp);
m.datasets.epa_vehicles.active = built.id;
const epaPinned = activeEntry(m, "epa_vehicles") as ActiveReferenceDataset;
const epaSource = urlSource(new URL(`file://${tmp}/`));
const tucson = { ymm: "2026 Hyundai Tucson", trim: "SE", payload: { year: "2026", make: "Hyundai", model: "Tucson", trim: "SE", drivetrain: "AWD", engine: "2.5L I4", powertrain_type: "Combustion" } };
const epaCold: number[] = [];
for (let r = 0; r < 50; r++) {
  configureReference({ source: epaSource, active: { epa_vehicles: epaPinned } });
  const t0 = performance.now();
  const res = await referenceEpa(tucson);
  epaCold.push(performance.now() - t0);
  if (!res || "error" in res) throw new Error("epa cold lookup failed");
}
const epaWarm: number[] = [];
for (let i = 0; i < 5000; i++) {
  const t0 = performance.now();
  await referenceEpa(tucson);
  epaWarm.push(performance.now() - t0);
}
const epaShards = Object.values(built.entry.shards as Record<string, { bytes: number; rows: number }>);

// --- contract shape (type-checked by deno check) ----------------------------
configureReference();
const asEpa: EpaInput = await referenceEpa(tucson);
const asNhtsa: NhtsaInput = await referenceNhtsa({ year: "2024", make: "INFINITI", model: "QX60", drive: "AWD" });

// --- INFINITI QX agreement --------------------------------------------------
const gz = readFileSync(join(REPO, "src/lib/factorySticker/__acceptance__/infinitiQx/neovin.json.gz"));
const PAYLOADS = JSON.parse(new TextDecoder().decode(await gunzipBytes(gz))) as Record<string, Record<string, unknown>>;
const printed = (s: Stars) => (s === null ? "not_rated" : s);
const infiniti = [];
for (const ref of INFINITI_QX_REFERENCES) {
  const p = PAYLOADS[ref.vin];
  const n = await referenceNhtsa({ year: String(p.year), make: String(p.make), model: String(p.model), drive: String(p.drivetrain), body: String(p.body_type ?? ""), doors: String(p.doors ?? ""), cab: String(p.cab_type ?? "") });
  const e = await referenceEpa({ ymm: `${p.year} ${p.make} ${p.model}`, trim: String(p.trim), payload: p });
  const want = Object.fromEntries(Object.entries(ref.nhtsa).map(([k, v]) => [k, printed(v)]));
  infiniti.push({
    vin: ref.vin, copy: `${ref.titleYear} ${ref.model} ${ref.titleTrim}`, decode: `${p.year} ${p.make} ${p.model} ${p.trim} ${p.drivetrain}`,
    nhtsa: { verdict: !n ? `not_covered (outside revision ${nhtsa.revision})` : JSON.stringify(n.ratings) === JSON.stringify(want) ? "agree" : "disagree", local_status: n?.status ?? null, local: n?.ratings ?? null, printed: want, evidence: n?.vehicleDescriptions ?? [] },
    epa: { verdict: e ? ("error" in e ? `refused:${e.error}` : "compared") : "not_covered (epa_vehicles pending_download)", printed: { city: ref.epa.city, highway: ref.epa.highway, combined: ref.epa.combined, ghg: ref.epa.ghg, smog: ref.epa.smog } },
  });
}

// --- edge upload budget (same arithmetic as edgeLibSync.test.ts) ------------
const fnRoot = join(REPO, "supabase/functions");
const size = (p: string): number => statSync(p).isDirectory() ? readdirSync(p).reduce((n, e) => n + size(join(p, e)), 0) : statSync(p).size;
const entries = readdirSync(fnRoot);
const deployable = entries.filter((e) => !e.startsWith("_") && statSync(join(fnRoot, e)).isDirectory() && existsSync(join(fnRoot, e, "index.ts")));
const shared = entries.filter((e) => !deployable.includes(e)).reduce((n, e) => n + size(join(fnRoot, e)), 0);
const largest = deployable.map((e) => [e, size(join(fnRoot, e))] as const).sort((a, b) => b[1] - a[1])[0];
const referenceCode = readdirSync(join(fnRoot, "instant-vin/reference")).reduce((n, e) => n + size(join(fnRoot, "instant-vin/reference", e)), 0);

const report = {
  measured_at: new Date().toISOString(),
  runtime: { deno: Deno.version.deno, v8: Deno.version.v8, typescript: Deno.version.typescript, os: Deno.build.os, arch: Deno.build.arch },
  timer_resolution_ms: { median_tick: pct(ticks, 50) },
  load_average: Deno.loadavg(),
  revisions: referenceRevision(),
  nhtsa: {
    revision: nhtsa.revision,
    shards: { count: shards.length, total_bytes: shards.reduce((a, s) => a + s.bytes, 0), total_uncompressed_bytes: shards.reduce((a, s) => a + s.uncompressed_bytes, 0), largest_bytes: Math.max(...shards.map((s) => s.bytes)), per_make: shards },
    cold_shard_load_and_first_lookup: { ...stats(cold), method: `fresh shard cache per call; one lookup per make x ${COLD_ROUNDS} rounds from the bundled source; includes the shard's sha256 check, JSON.parse and the match. The pack itself (base64 decode, sha256, gunzip, parse) is inflated once per isolate, on the first call, and counted only there` },
    warm_lookup: { ...stats(warm), method: `${WARM} lookups over random (year, make, model, drive) of the 24 largest makes with those shards resident`, outcomes, shards_resident: nhtsaLoads },
  },
  epa: {
    status: "epa_vehicles revision pending_download: fueleconomy.gov answered HTTP 503; no real EPA shard exists, so no real EPA size or latency was measured",
    fixture_revision: {
      note: "22 stored fueleconomy.gov records from this repository (20 in the indexed span); tiny shards, so these latencies show matcher cost, not real shard load cost",
      shards: epaShards.length, total_bytes: epaShards.reduce((a, s) => a + s.bytes, 0),
      cold_shard_load_and_first_lookup: stats(epaCold), warm_lookup: stats(epaWarm),
    },
  },
  edge_upload_budget: {
    limit_bytes: 4_300_000, shared_bytes: shared, largest_function: largest[0], largest_function_bytes: largest[1],
    total_bytes: shared + largest[1], headroom_bytes: 4_300_000 - (shared + largest[1]),
    reference_module_bytes: referenceCode, reference_data_in_edge_tree_bytes: size(join(fnRoot, "instant-vin/reference/bundled.ts")),
    note: "the active NHTSA shards ship in instant-vin/reference/bundled.ts (one gzip pack, base64, of their uncompressed JSON); EPA shards are read from INSTANT_VIN_REFERENCE_EPA_URL",
  },
  contract_shape: { epa: asEpa === null ? "null" : "value", nhtsa: asNhtsa?.status ?? null },
  infiniti_qx_agreement: infiniti,
};
await Deno.writeTextFile(OUT, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ out: OUT, nhtsa_cold: report.nhtsa.cold_shard_load_and_first_lookup, nhtsa_warm: report.nhtsa.warm_lookup, budget: report.edge_upload_budget }, null, 2));
