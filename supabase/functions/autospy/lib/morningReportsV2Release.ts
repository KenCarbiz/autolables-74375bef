// GENERATED — do not edit.
// Mirror of src/lib/autospy/morningReportsV2Release.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { StaffCapabilities } from "./contracts.ts";
export function morningReportsV2Enabled(caps: StaffCapabilities, get: (key: string) => string | undefined): boolean {
    return caps.available && caps.canViewReports && caps.canViewComparisons && caps.oems.includes("CHEVROLET") &&
        get("AUTOSPY_RELEASE_ENABLED")?.trim().toLowerCase() === "true" &&
        get("AUTOSPY_V2_MORNING_REPORTS_ENABLED")?.trim().toLowerCase() === "true" &&
        !!get("AUTOSPY_V2_CERTIFIED_CONTRACT_REF")?.trim() && !!get("AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION")?.trim();
}
