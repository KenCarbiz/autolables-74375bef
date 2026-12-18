// GENERATED — do not edit.
// Mirror of src/lib/autospy/oemRuntime.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { StaffCapabilities } from "./contracts.ts";
export const RUNTIME_OEMS = ["CHEVROLET", "INFINITI"] as const;
export type RuntimeOem = (typeof RUNTIME_OEMS)[number];
export type OemFeature = "live" | "reports" | "notifications";
interface OemRuntimeSpec {
    label: string;
    slug: string;
    enableKey: string | null;
    liveKey: string;
    contractKey: string;
    decoderKey: string;
    decoderOptionCodes: boolean;
}
export const OEM_RUNTIME: Readonly<Record<RuntimeOem, Readonly<OemRuntimeSpec>>> = Object.freeze({
    CHEVROLET: Object.freeze({
        label: "Chevrolet",
        slug: "chevrolet",
        enableKey: null,
        liveKey: "AUTOSPY_LIVE_CHEVROLET_READ_ENABLED",
        contractKey: "AUTOSPY_V2_CERTIFIED_CONTRACT_REF",
        decoderKey: "AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION",
        decoderOptionCodes: true,
    }),
    INFINITI: Object.freeze({
        label: "INFINITI",
        slug: "infiniti",
        enableKey: "AUTOSPY_OEM_INFINITI_RUNTIME_ENABLED",
        liveKey: "AUTOSPY_LIVE_INFINITI_READ_ENABLED",
        contractKey: "AUTOSPY_V2_INFINITI_CONTRACT_REF",
        decoderKey: "AUTOSPY_LIVE_INFINITI_DECODER_REVISION",
        decoderOptionCodes: false,
    }),
});
export function runtimeOem(value: unknown): RuntimeOem | null {
    return typeof value === "string" && (RUNTIME_OEMS as readonly string[]).includes(value) ? value as RuntimeOem : null;
}
export function runtimeOemFromSlug(value: unknown): RuntimeOem | null {
    return RUNTIME_OEMS.find((oem) => OEM_RUNTIME[oem].slug === value) ?? null;
}
const on = (value: string | undefined) => value?.trim().toLowerCase() === "true";
export function oemRuntimeConfig(oem: unknown, feature: OemFeature, get: (key: string) => string | undefined): {
    oem: RuntimeOem;
    contract: string;
    decoder: string;
} | null {
    const known = runtimeOem(oem);
    if (!known || !on(get("AUTOSPY_RELEASE_ENABLED")))
        return null;
    const spec = OEM_RUNTIME[known];
    if (spec.enableKey && !on(get(spec.enableKey)))
        return null;
    if (feature === "live" && !on(get(spec.liveKey)))
        return null;
    if (feature !== "live" && !on(get("AUTOSPY_V2_MORNING_REPORTS_ENABLED")))
        return null;
    if (feature === "notifications" && !on(get("AUTOSPY_V2_MORNING_NOTIFICATIONS_ENABLED")))
        return null;
    const contract = get(spec.contractKey)?.trim(), decoder = get(spec.decoderKey)?.trim();
    return contract && decoder && contract.length <= 500 && decoder.length <= 500 ? { oem: known, contract, decoder } : null;
}
export function pilotOemRuntime(get: (key: string) => string | undefined): {
    oem: RuntimeOem;
    contract: string;
    decoder: string;
} | null {
    const oem = runtimeOem(get("AUTOSPY_V2_PILOT_OEM")?.trim() || "CHEVROLET");
    if (!oem || !on(get("AUTOSPY_RELEASE_ENABLED")))
        return null;
    const spec = OEM_RUNTIME[oem];
    if (spec.enableKey && !on(get(spec.enableKey)))
        return null;
    const contract = get(spec.contractKey)?.trim(), decoder = get(spec.decoderKey)?.trim();
    return contract && decoder ? { oem, contract, decoder } : null;
}
export function oemFeatureEnabled(caps: StaffCapabilities, oem: RuntimeOem, feature: OemFeature, get: (key: string) => string | undefined): boolean {
    return caps.available && caps.canViewReports && caps.canViewComparisons && caps.oems.includes(oem) &&
        oemRuntimeConfig(oem, feature, get) !== null;
}
export function oemFeatureOems(caps: StaffCapabilities, feature: OemFeature, get: (key: string) => string | undefined): RuntimeOem[] {
    return RUNTIME_OEMS.filter((oem) => oemFeatureEnabled(caps, oem, feature, get));
}
const FEATURE_LIST: Record<OemFeature, "liveReadOems" | "morningReportsV2Oems" | "morningNotificationsV2Oems"> = {
    live: "liveReadOems",
    reports: "morningReportsV2Oems",
    notifications: "morningNotificationsV2Oems",
};
const CHEVROLET_FLAG: Record<OemFeature, "liveChevroletReadEnabled" | "morningReportsV2Enabled" | "morningNotificationsV2Enabled"> = {
    live: "liveChevroletReadEnabled",
    reports: "morningReportsV2Enabled",
    notifications: "morningNotificationsV2Enabled",
};
export function oemRouteAllowed(caps: StaffCapabilities, oem: RuntimeOem, feature: OemFeature): boolean {
    if (!caps.canViewReports || !caps.canViewComparisons || !caps.oems.includes(oem))
        return false;
    const listed = caps[FEATURE_LIST[feature]];
    if (Array.isArray(listed) && listed.includes(oem))
        return true;
    return oem === "CHEVROLET" && caps[CHEVROLET_FLAG[feature]] === true;
}
export function oemLabel(oem: unknown): string {
    const known = runtimeOem(oem);
    return known ? OEM_RUNTIME[known].label : "Unsupported OEM";
}
