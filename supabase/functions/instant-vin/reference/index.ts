// Government reference index for Instant VIN: EPA fuel economy and NHTSA
// 5-Star ratings answered from a pinned, validated revision of the public
// datasets instead of a live request per scan. Each call loads only its model
// year's shard. A null answer means the revision does not cover the vehicle
// and the caller asks the live service, so no value is ever invented here.
import type { EpaRecord } from "../../_shared/epaLookup.ts";
import type { NhtsaSafetyRecord } from "../../_shared/nhtsaSafety.ts";
import { neovinBody } from "../../_shared/neovinExtract.ts";
import { epaFromShard, type EpaShard } from "./epa.ts";
import { matchNhtsa, type NhtsaShard } from "./nhtsa.ts";
import { activeDataset, loadShard } from "./store.ts";

export { configureReference, referenceDiagnostics, urlSource, type ShardSource } from "./store.ts";
export type { ReferenceEpaRecord } from "./epa.ts";
export type { ReferenceNhtsaRecord } from "./nhtsa.ts";

/** Same shape as EpaInput / NhtsaInput in instant-vin/contract.ts. */
export async function referenceEpa(facts: { ymm: string; trim: string | null; payload: unknown }): Promise<EpaRecord | { error: string } | null> {
  const year = Number(String(facts.ymm ?? "").trim().split(/\s+/)[0]);
  if (!/^\d{4}$/.test(String(year))) return null;
  const loaded = await loadShard<EpaShard>("epa_vehicles", year);
  return loaded ? await epaFromShard(loaded.shard, facts, loaded.pinned) : null;
}

export async function referenceNhtsa(car: { year: string; make: string; model: string; drive: string | null; payload?: unknown }): Promise<NhtsaSafetyRecord | null> {
  if (!/^\d{4}$/.test(String(car.year ?? "").trim()) || !car.make || !car.model) return null;
  const loaded = await loadShard<NhtsaShard>("nhtsa_ncap", Number(car.year));
  if (!loaded) return null;
  const body = car.payload === undefined ? null : neovinBody(car.payload).body_type;
  return matchNhtsa(loaded.shard, { ...car, body }, loaded.pinned);
}

export function referenceRevision(): { epa: string | null; nhtsa: string | null } {
  return { epa: activeDataset("epa_vehicles")?.revision ?? null, nhtsa: activeDataset("nhtsa_ncap")?.revision ?? null };
}
