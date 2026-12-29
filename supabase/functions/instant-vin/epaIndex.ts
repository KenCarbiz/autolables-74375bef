// The local EPA index is built by scripts/reference/build.mjs (one shard per
// model year, SHA-256 pinned in reference/active.ts) and read by
// reference/epa.ts. This module keeps the first release's names for it.
import type { EpaReferenceIndex } from "../_shared/epaLookup.ts";
import { optionText, shardIndex, type EpaShard } from "./reference/epa.ts";

export type { EpaShard };

/** The option text fueleconomy.gov's menu shows: "Auto (S8), 4 cyl, 2.5 L, Turbo". */
export const menuOptionText = (r: Record<string, string | undefined>): string => optionText((f) => String(r[f] ?? "").trim());

/** The reader lookupEpa takes, over one model-year shard. */
export const epaReferenceIndex = (shard: EpaShard, sourceDate: string): EpaReferenceIndex => shardIndex(shard, null, sourceDate);
