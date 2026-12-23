// fueleconomy.gov figures from the bundled vehicles/emissions index. The
// shard is served to the same lookupEpa + matchEpa that read the live web
// service, through an EpaClient, so every matching rule (powertrain, drive,
// liters, cylinders, transmission, trim phrase, MPG disagreement) applies
// unchanged. EPA's structured drive column additionally removes a candidate
// whose drive contradicts the decode, the rule matchEpa applies to drive
// words in a model name.
import { lookupEpa, type EpaRecord } from "../../_shared/epaLookup.ts";
import { driveOf, type Drive, type EpaClient, type EpaVehicle, type MenuItem } from "../../_shared/epaMatch.ts";
import { decodedFactsFrom } from "../../_shared/neovinRecovery.ts";
import type { ActiveReferenceDataset } from "./store.ts";

export interface EpaShard {
  schema: 1;
  dataset: "epa_vehicles";
  revision: string;
  year: number;
  fields: string[];
  emissions_fields: string[];
  rows: number;
  makes: Record<string, Record<string, string[][]>>;
  emissions: Record<string, string[][]>;
}

export type ReferenceEpaRecord = EpaRecord & {
  reference: { dataset: "fueleconomy.gov vehicles.csv + emissions.csv"; revision: string; sourceUrl: string; sourceSha256: string; retrievedAt: string };
};

/** EPA's drive column ("4-Wheel or All-Wheel Drive", "Front-Wheel Drive") to the matcher's classes. */
export function epaDrive(s: string): Drive | null {
  const t = s.toLowerCase();
  if (/all-wheel|4-wheel|four-wheel|\b4wd\b|\bawd\b/.test(t)) return "4";
  if (/front-wheel|rear-wheel|2-wheel|two-wheel|\b[fr2]wd\b/.test(t)) return "2";
  return null;
}

const TRUTHY = /^(t|true|y|yes|1)$/i;

/** The option label as the fueleconomy.gov menu prints it: "Auto (S8), 4 cyl, 2.5 L, Turbo". */
export function optionText(g: (f: string) => string): string {
  const parts = [g("trany").replace(/^Automatic\b/i, "Auto").replace(/^Manual\b/i, "Man")];
  const cyl = Number(g("cylinders")), displ = Number(g("displ"));
  if (Number.isInteger(cyl) && cyl > 0) parts.push(`${cyl} cyl`);
  if (g("displ") && Number.isFinite(displ) && displ > 0) parts.push(`${displ.toFixed(1)} L`);
  if (TRUTHY.test(g("tCharger"))) parts.push("Turbo");
  if (/^(s|sc)$/i.test(g("sCharger")) || TRUTHY.test(g("sCharger"))) parts.push("S/C");
  if (g("eng_dscr")) parts.push(g("eng_dscr"));
  return parts.filter(Boolean).join(", ");
}

interface Indexed { byMake: Map<string, { make: string; models: Record<string, string[][]> }>; byId: Map<string, { make: string; model: string; row: string[] }>; at: Record<string, number> }
const indexed = new WeakMap<EpaShard, Indexed>();

function indexOf(shard: EpaShard): Indexed {
  let ix = indexed.get(shard);
  if (ix) return ix;
  const at = Object.fromEntries(shard.fields.map((f, i) => [f, i]));
  if (at.id === undefined || at.model === undefined) throw new Error("epa_shard_fields");
  const byMake = new Map<string, { make: string; models: Record<string, string[][]> }>();
  const byId = new Map<string, { make: string; model: string; row: string[] }>();
  for (const [make, models] of Object.entries(shard.makes)) {
    byMake.set(make.toUpperCase(), { make, models });
    for (const [model, rows] of Object.entries(models)) for (const row of rows) byId.set(row[at.id], { make, model, row });
  }
  ix = { byMake, byId, at };
  indexed.set(shard, ix);
  return ix;
}

export const shardHasMake = (shard: EpaShard, make: string): boolean => indexOf(shard).byMake.has(make.trim().toUpperCase());

export function localEpaClient(shard: EpaShard, decodedDrive: Drive | null): EpaClient {
  const ix = indexOf(shard);
  const get = (row: string[]) => (f: string) => (ix.at[f] === undefined ? "" : String(row[ix.at[f]] ?? "").trim());
  const sameYear = (y: string) => String(y).trim() === String(shard.year);
  return {
    models: async (year, make): Promise<MenuItem[]> => {
      const m = sameYear(year) ? ix.byMake.get(make.trim().toUpperCase()) : undefined;
      return m ? Object.keys(m.models).sort().map((t) => ({ text: t, value: t })) : [];
    },
    options: async (year, make, model): Promise<MenuItem[]> => {
      const m = sameYear(year) ? ix.byMake.get(make.trim().toUpperCase()) : undefined;
      return (m?.models[model] ?? [])
        .filter((row) => {
          const d = epaDrive(get(row)("drive"));
          return !decodedDrive || !d || d === decodedDrive;
        })
        .map((row) => ({ text: optionText(get(row)), value: get(row)("id") }));
    },
    vehicle: async (id): Promise<EpaVehicle | null> => {
      const hit = ix.byId.get(String(id));
      if (!hit) return null;
      const out: EpaVehicle = { id: get(hit.row)("id"), year: String(shard.year), make: hit.make };
      for (const f of shard.fields) out[f] = get(hit.row)(f);
      return out;
    },
    emissions: async (id) => {
      const cols = shard.emissions_fields;
      return (shard.emissions[String(id)] ?? []).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i] ?? ""])));
    },
  };
}

/**
 * null when this revision does not cover the car (no such make or model in
 * the shard, or the local read failed): the caller then asks the live service.
 * A refusal (ambiguous, powertrain unverified) is returned as lookupEpa
 * returns it, so the sticker prints nothing rather than another car's figures.
 */
export async function epaFromShard(
  shard: EpaShard,
  facts: { ymm: string; trim: string | null; payload: unknown },
  pinned: ActiveReferenceDataset,
): Promise<ReferenceEpaRecord | { error: string } | null> {
  const [year, make] = String(facts.ymm ?? "").trim().split(/\s+/);
  if (!year || String(shard.year) !== year || !make || !shardHasMake(shard, make)) return null;
  const decoded = decodedFactsFrom(facts.payload, { snapshotId: null, decodedAt: null }) as unknown as Record<string, unknown>;
  const p = (facts.payload && typeof facts.payload === "object" ? facts.payload : {}) as Record<string, unknown>;
  const mc: Record<string, unknown> = { ...decoded, powertrain_type: p.powertrain_type, trim: facts.trim };
  const client = localEpaClient(shard, driveOf(String(mc.drivetrain ?? "")));
  const r = await lookupEpa({ ymm: facts.ymm, trim: facts.trim, mc }, client);
  if ("error" in r) return r.error === "no_model_match" || r.error === "timeout_or_network" ? null : r;
  return {
    ...r,
    checkedAt: pinned.retrievedAt,
    reference: {
      dataset: "fueleconomy.gov vehicles.csv + emissions.csv", revision: pinned.revision, sourceUrl: pinned.sourceUrl,
      sourceSha256: pinned.sourceSha256, retrievedAt: pinned.retrievedAt,
    },
  };
}
