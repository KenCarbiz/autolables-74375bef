// Loads one model-year shard of a government reference dataset on first use
// and keeps it for the life of the isolate. A shard is used only when its
// bytes hash to the value active.ts pins for the active revision, so a stale,
// truncated or substituted file is never read as data.
import { ACTIVE_REFERENCE, type ActiveReferenceDataset } from "./active.ts";

export type ReferenceDataset = "epa_vehicles" | "nhtsa_ncap";
export type { ActiveReferenceDataset };

/** null = the file is not there. Throwing means the read failed and may succeed later. */
export interface ShardSource { read(path: string): Promise<Uint8Array | null> }

type DenoFs = { readFile(path: URL): Promise<Uint8Array> };

export function urlSource(base: URL | string, timeoutMs = 3000): ShardSource {
  const text = String(base);
  const root = new URL(text.endsWith("/") ? text : `${text}/`);
  return {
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
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`reference_http_${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

// The repository's data/reference/. It is not part of a deployed function,
// so a deployment that does not configure a source answers "not covered".
const DEFAULT_SOURCE = urlSource(new URL("../../../../data/reference/", import.meta.url));
const RETRY_AFTER_MS = 60_000;
const MAX_SHARDS = 8;

let source: ShardSource = DEFAULT_SOURCE;
let active: Record<ReferenceDataset, ActiveReferenceDataset | null> = { ...ACTIVE_REFERENCE };
const cache = new Map<string, Promise<unknown>>();
const failed = new Map<string, { at: number; reason: string }>();

/** Points the index at another source or pinned revision set; with no argument, back to the defaults. Clears the cache. */
export function configureReference(opts: { source?: ShardSource; active?: Partial<Record<ReferenceDataset, ActiveReferenceDataset | null>> } = {}): void {
  source = opts.source ?? DEFAULT_SOURCE;
  active = { ...ACTIVE_REFERENCE, ...(opts.active ?? {}) };
  cache.clear();
  failed.clear();
}

export const activeDataset = (d: ReferenceDataset): ActiveReferenceDataset | null => active[d] ?? null;

export function referenceDiagnostics(): { loaded: string[]; failed: Record<string, string> } {
  return { loaded: [...cache.keys()], failed: Object.fromEntries([...failed].map(([k, v]) => [k, v.reason])) };
}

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

async function fetchShard(dataset: ReferenceDataset, pinned: ActiveReferenceDataset, year: number): Promise<unknown> {
  const [hash, size] = pinned.shards[String(year)];
  const bytes = await source.read(`${dataset}/${pinned.revision}/${year}.json.gz`);
  if (!bytes) throw new Error("shard_missing");
  if (bytes.byteLength !== size || await sha256Hex(bytes) !== hash) throw new Error("shard_integrity");
  const shard = JSON.parse(await gunzipText(bytes)) as { dataset?: unknown; revision?: unknown; year?: unknown; schema?: unknown };
  if (shard.schema !== 1 || shard.dataset !== dataset || shard.revision !== pinned.revision || shard.year !== year) throw new Error("shard_mismatch");
  return shard;
}

export async function loadShard<T>(dataset: ReferenceDataset, year: number): Promise<{ shard: T; pinned: ActiveReferenceDataset } | null> {
  const pinned = active[dataset];
  if (!pinned || !Number.isInteger(year) || !pinned.shards[String(year)]) return null;
  const key = `${dataset}/${pinned.revision}/${year}`;
  let pending = cache.get(key);
  if (pending) {
    cache.delete(key);
    cache.set(key, pending);
  } else {
    const miss = failed.get(key);
    if (miss && Date.now() - miss.at < RETRY_AFTER_MS) return null;
    pending = fetchShard(dataset, pinned, year);
    cache.set(key, pending);
    while (cache.size > MAX_SHARDS) cache.delete(cache.keys().next().value as string);
  }
  try {
    const shard = await pending as T;
    failed.delete(key);
    return { shard, pinned };
  } catch (e) {
    cache.delete(key);
    failed.set(key, { at: Date.now(), reason: e instanceof Error ? e.message : String(e) });
    return null;
  }
}
