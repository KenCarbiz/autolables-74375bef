// GENERATED — do not edit.
// Mirror of src/lib/autospy/morningNotificationsV2Release.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { StaffCapabilities } from "./contracts.ts";
import { oemFeatureEnabled, oemFeatureOems } from "./oemRuntime.ts";
export function morningNotificationsV2Enabled(caps: StaffCapabilities, get: (key: string) => string | undefined): boolean {
    return oemFeatureEnabled(caps, "CHEVROLET", "notifications", get);
}
export function morningNotificationsV2Oems(caps: StaffCapabilities, get: (key: string) => string | undefined): string[] {
    return oemFeatureOems(caps, "notifications", get);
}
