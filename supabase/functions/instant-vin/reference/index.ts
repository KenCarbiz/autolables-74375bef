// Government reference index for Instant VIN: EPA fuel economy and NHTSA
// 5-Star ratings answered from a pinned, validated revision of the public
// datasets instead of a live request per scan. Each call loads only one shard
// (a model year of EPA, a make of NHTSA). A null answer means the revision
// does not cover the vehicle and the caller asks the live service, so no
// value is ever invented here.
import type { EpaRecord } from "../../_shared/epaLookup.ts";
import type { NhtsaFacts, NhtsaSafetyRecord } from "../../_shared/nhtsaSafety.ts";
import { epaFromShard, type EpaShard } from "./epa.ts";
import { matchNhtsa, nameKey, type NhtsaShard } from "./nhtsa.ts";
import { activeDataset, loadShard } from "./store.ts";

export {
  bundledSource, configureReference, epaUrlFromEnv, referenceDiagnostics, referenceHealth, urlSource,
  type ReferenceDatasetHealth, type ShardSource,
} from "./store.ts";
export type { ReferenceEpaRecord } from "./epa.ts";
export type { ReferenceNhtsaRecord } from "./nhtsa.ts";

/** Same shape as EpaInput / NhtsaInput in instant-vin/contract.ts. */
export async function referenceEpa(facts: { ymm: string; trim: string | null; payload: unknown }): Promise<EpaRecord | { error: string; detail?: string } | null> {
  const year = String(facts.ymm ?? "").trim().split(/\s+/)[0];
  if (!/^\d{4}$/.test(year)) return null;
  const loaded = await loadShard<EpaShard>("epa_vehicles", year);
  return loaded ? await epaFromShard(loaded.shard, facts, loaded.pinned) : null;
}

/** The same facts lookupNhtsaSafety takes: body, doors and cab narrow the tested variant as they do live. */
export async function referenceNhtsa(car: NhtsaFacts): Promise<NhtsaSafetyRecord | null> {
  if (!/^\d{4}$/.test(String(car.year ?? "").trim()) || !nameKey(car.make) || !nameKey(car.model)) return null;
  const loaded = await loadShard<NhtsaShard>("nhtsa_ncap", nameKey(car.make));
  if (!loaded) return null;
  return matchNhtsa(loaded.shard, car, loaded.pinned);
}

export function referenceRevision(): { epa: string | null; nhtsa: string | null } {
  return { epa: activeDataset("epa_vehicles")?.revision ?? null, nhtsa: activeDataset("nhtsa_ncap")?.revision ?? null };
}
