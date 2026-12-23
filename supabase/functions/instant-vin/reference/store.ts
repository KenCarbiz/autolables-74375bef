// Loads one shard of a government reference dataset on first use and keeps it
// for the life of the isolate. A shard is used only when its bytes hash to the
// value active.ts pins for the active revision, so a stale, truncated or
// substituted file is never read as data.
//
// Where the bytes come from: NHTSA's active shards ship inside this function
// (bundled.ts, base64 of the same gzip files), so a deployed function answers
// with no network and no data directory. EPA's index does not fit the
// function's upload budget; it is read from INSTANT_VIN_REFERENCE_EPA_URL, a
// base URL holding the same files (epa_vehicles/<revision>/<year>.json.gz),
// and is checked against the same pins. Without that URL EPA answers "not
// covered" and fueleconomy.gov answers instead.
import { ACTIVE_REFERENCE, REFERENCE_STATUS, type ActiveReferenceDataset, type ReferenceStatus } from "./active.ts";
import { BUNDLED_SHARDS } from "./bundled.ts";

export type ReferenceDataset = "epa_vehicles" | "nhtsa_ncap";
export type { ActiveReferenceDataset, ReferenceStatus };

/** null = the file is not there. Throwing means the read failed and may succeed later. */
export interface ShardSource { read(path: string): Promise<Uint8Array | null>; kind?: "bundled" | "url" | "custom" }

type DenoFs = { readFile(path: URL): Promise<Uint8Array> };
type DenoEnv = { env?: { get(name: string): string | undefined } };

export function urlSource(base: URL | string, timeoutMs = 3000): ShardSource {
  const text = String(base);
  const root = new URL(text.endsWith("/") ? text : `${text}/`);
  return {
    kind: "url",
    async read(path) {
      const url = new URL(path, root);
      if (url.protocol === "file:") {
        const deno = (globalThis as unknown as { Deno?: DenoFs }).Deno;
        try {
          if (deno) return await deno.readFile(url);
          const fs = await import("node:fs/promises");
          return new Uint8Array(await fs.readFile(url));
        } catch (_e) {
          return null;
        }
      }
      if (url.protocol !== "https:") throw new Error("reference_source_not_https");
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`reference_http_${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

const fromBase64 = (s: string): Uint8Array => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/** The shards shipped in bundled.ts, by the same relative path a URL source serves them at. */
export function bundledSource(shards: Record<string, string> = BUNDLED_SHARDS): ShardSource {
  return { kind: "bundled", read: async (path) => (Object.hasOwn(shards, path) ? fromBase64(shards[path]) : null) };
}

const NO_SOURCE: ShardSource = { kind: "custom", read: async () => { throw new Error("source_not_configured"); } };

/** The EPA base URL from INSTANT_VIN_REFERENCE_EPA_URL, when set and https. */
export function epaUrlFromEnv(): string | null {
  try {
    const v = (globalThis as unknown as { Deno?: DenoEnv }).Deno?.env?.get("INSTANT_VIN_REFERENCE_EPA_URL")?.trim();
    return v && /^https:\/\/[^\s]+$/i.test(v) ? v : null;
  } catch (_e) {
    return null;
  }
}

function defaultSource(d: ReferenceDataset): ShardSource {
  if (d === "nhtsa_ncap") return bundledSource();
  const url = epaUrlFromEnv();
  return url ? urlSource(url) : NO_SOURCE;
}

const RETRY_AFTER_MS = 60_000;
// An EPA year shard parses to a few MB; an NHTSA make shard to tens of KB.
const MAX_SHARDS: Record<ReferenceDataset, number> = { epa_vehicles: 4, nhtsa_ncap: 24 };

let sources: Partial<Record<ReferenceDataset, ShardSource>> = {};
let active: Record<ReferenceDataset, ActiveReferenceDataset | null> = { ...ACTIVE_REFERENCE };
const cache = new Map<string, Promise<unknown>>();
const failed = new Map<string, { at: number; reason: string }>();

/**
 * Points the index at other sources or another pinned revision set; with no
 * argument, back to the defaults. `source` applies to every dataset and
 * `sources` to one. Clears the cache.
 */
export function configureReference(opts: {
  source?: ShardSource;
  sources?: Partial<Record<ReferenceDataset, ShardSource>>;
  active?: Partial<Record<ReferenceDataset, ActiveReferenceDataset | null>>;
} = {}): void {
  sources = { ...(opts.source ? { epa_vehicles: opts.source, nhtsa_ncap: opts.source } : {}), ...(opts.sources ?? {}) };
  active = { ...ACTIVE_REFERENCE, ...(opts.active ?? {}) };
  cache.clear();
  failed.clear();
}

const sourceOf = (d: ReferenceDataset): ShardSource => sources[d] ?? defaultSource(d);

export const activeDataset = (d: ReferenceDataset): ActiveReferenceDataset | null => active[d] ?? null;

export function referenceDiagnostics(): { loaded: string[]; failed: Record<string, string> } {
  return { loaded: [...cache.keys()], failed: Object.fromEntries([...failed].map(([k, v]) => [k, v.reason])) };
}

/** File name of a shard key: a make such as "LAND ROVER" is written LAND_ROVER. */
export const shardFile = (key: string): string => key.replace(/[^A-Za-z0-9-]/g, "_");

export const shardPath = (d: ReferenceDataset, revision: string, key: string): string => `${d}/${revision}/${shardFile(key)}.json.gz`;

const copyOf = (bytes: Uint8Array) => {
  const out = new Uint8Array(bytes.byteLength);
  out.set(bytes);
  return out;
};

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", copyOf(bytes)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function gunzipText(bytes: Uint8Array): Promise<string> {
  const stream = new Blob([copyOf(bytes)]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).text();
}

async function fetchShard(dataset: ReferenceDataset, pinned: ActiveReferenceDataset, key: string): Promise<unknown> {
  const [hash, size] = pinned.shards[key];
  const bytes = await sourceOf(dataset).read(shardPath(dataset, pinned.revision, key));
  if (!bytes) throw new Error("shard_missing");
  if (bytes.byteLength !== size || await sha256Hex(bytes) !== hash) throw new Error("shard_integrity");
  const shard = JSON.parse(await gunzipText(bytes)) as Record<string, unknown>;
  const keyField = pinned.shardKey === "make" ? shard.make : shard.year;
  if (shard.schema !== pinned.schema || shard.dataset !== dataset || shard.revision !== pinned.revision || String(keyField) !== key) {
    throw new Error("shard_mismatch");
  }
  return shard;
}

/** The active revision's shard for one key (a model year for EPA, a make for NHTSA), or null when it has none or it cannot be read. */
export async function loadShard<T>(dataset: ReferenceDataset, key: string): Promise<{ shard: T; pinned: ActiveReferenceDataset } | null> {
  const pinned = active[dataset];
  if (!pinned || !key || !Object.hasOwn(pinned.shards, key)) return null;
  const id = `${dataset}/${pinned.revision}/${key}`;
  let pending = cache.get(id);
  if (pending) {
    cache.delete(id);
    cache.set(id, pending);
  } else {
    const miss = failed.get(id);
    if (miss && Date.now() - miss.at < RETRY_AFTER_MS) return null;
    pending = fetchShard(dataset, pinned, key);
    cache.set(id, pending);
    const mine = [...cache.keys()].filter((k) => k.startsWith(`${dataset}/`));
    for (const k of mine.slice(0, Math.max(0, mine.length - MAX_SHARDS[dataset]))) cache.delete(k);
  }
  try {
    const shard = await pending as T;
    failed.delete(id);
    return { shard, pinned };
  } catch (e) {
    cache.delete(id);
    failed.set(id, { at: Date.now(), reason: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

export interface ReferenceDatasetHealth {
  revision: string | null;
  /** active: pinned and readable from its source; pending_download / rejected: no revision can be active yet; source_not_configured: pinned but nothing to read it from. */
  status: "active" | "pending_download" | "source_not_configured" | "none";
  retrieved_at: string | null;
  rows: number | null;
  model_years: [number, number] | null;
  source: "bundled" | "url" | "custom" | "none";
  /** Shards this isolate could not read, with the reason (shard_missing, shard_integrity, reference_http_503...). */
  failed_shards: Record<string, string>;
  /** The newest revision that is not active (an EPA download still pending, for example). */
  pending: { revision: string; status: string; detail: string | null } | null;
  /** Model years answered from a stored api.nhtsa.gov capture rather than the flat file, and when it was taken. */
  supplements: { retrieved_at: string; model_years: number[]; variants: number }[];
}

/** What System Controls shows for the reference index: which revision answers, from where, and since when. */
export function referenceHealth(): { epa: ReferenceDatasetHealth; nhtsa: ReferenceDatasetHealth } {
  const one = (d: ReferenceDataset): ReferenceDatasetHealth => {
    const pinned = active[d];
    const st: ReferenceStatus | undefined = REFERENCE_STATUS[d];
    const source = sources[d] ?? (d === "nhtsa_ncap" ? bundledSource() : epaUrlFromEnv() ? urlSource(epaUrlFromEnv()!) : null);
    const failedHere = Object.fromEntries([...failed].filter(([k]) => k.startsWith(`${d}/`)).map(([k, v]) => [k.split("/").pop() as string, v.reason]));
    return {
      revision: pinned?.revision ?? null,
      status: pinned ? (source ? "active" : "source_not_configured") : st?.pending ? "pending_download" : "none",
      retrieved_at: pinned?.retrievedAt ?? null,
      rows: pinned?.rows ?? null,
      model_years: pinned?.modelYears ?? null,
      source: source?.kind ?? "none",
      failed_shards: failedHere,
      pending: st?.pending ?? null,
      supplements: (pinned?.supplements ?? []).map((x) => ({ retrieved_at: x.retrievedAt, model_years: x.modelYears, variants: x.variants })),
    };
  };
  return { epa: one("epa_vehicles"), nhtsa: one("nhtsa_ncap") };
}
