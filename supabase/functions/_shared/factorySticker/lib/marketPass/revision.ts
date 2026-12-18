// GENERATED — do not edit.
// Mirror of src/lib/marketPass/revision.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import { digest } from "../market/hash.ts";
import { MARKETPASS_ASSESSMENT_VERSION } from "../intelligence/marketPass/contracts.ts";
export const MARKETPASS_REVISION_SCHEMA = "marketpass-revision-1";
const VOLATILE_ROW_KEYS = new Set(["view_count", "last_viewed_at", "updated_at", "views", "unique_view_count"]);
export interface MarketPassRevisionInput {
    row: Record<string, unknown>;
    settings: unknown;
    inspection: unknown;
    recon: unknown;
    documents: unknown[];
    extra?: Record<string, unknown>;
    nowMs: number;
}
export function marketPassRevision(input: MarketPassRevisionInput): string {
    const row = Object.fromEntries(Object.entries(input.row ?? {}).filter(([k]) => !VOLATILE_ROW_KEYS.has(k)));
    return digest({
        schema: MARKETPASS_REVISION_SCHEMA,
        assessment: MARKETPASS_ASSESSMENT_VERSION,
        day: Math.floor(input.nowMs / 86400000),
        row,
        settings: input.settings ?? null,
        inspection: input.inspection ?? null,
        recon: input.recon ?? null,
        documents: input.documents ?? [],
        extra: input.extra ?? null,
    });
}
