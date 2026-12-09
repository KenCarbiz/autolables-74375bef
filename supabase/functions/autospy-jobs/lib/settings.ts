// GENERATED — do not edit.
// Mirror of src/lib/autospy/settings.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import { isValidLocalTime, isValidTimeZone, type ReportSettings } from "./report.ts";
export const THRESHOLD_PRESETS_CENTS = [0, 25000, 50000] as const;
export const MAX_THRESHOLD_CENTS = 1000000;
export const SUPPORTED_CHANNELS = ["in_app", "email"] as const;
export type Channel = (typeof SUPPORTED_CHANNELS)[number];
export interface MonitoringSettings extends ReportSettings {
    dailyMonitoring: boolean;
    includeNewListings: boolean;
    includePositionLost: boolean;
    channels: Channel[];
    noChanges: "send_all_clear" | "send_nothing";
    recipientUserIds: string[];
}
export const DEFAULT_SETTINGS: MonitoringSettings = {
    dailyMonitoring: true,
    thresholdCents: 25000,
    scope: "all_rivals",
    includeDecreases: true,
    includeIncreases: false,
    includeChangedOffers: true,
    includeNewListings: false,
    includePositionLost: true,
    timezone: "America/New_York",
    deliveryLocalTime: "07:00",
    channels: ["in_app"],
    noChanges: "send_all_clear",
    recipientUserIds: [],
};
export type SettingsError = "threshold_invalid" | "timezone_invalid" | "time_invalid" | "channel_unsupported" | "scope_invalid" | "recipients_invalid";
export function validateSettings(raw: unknown): {
    ok: true;
    value: MonitoringSettings;
} | {
    ok: false;
    errors: SettingsError[];
} {
    const r = (raw ?? {}) as Record<string, unknown>;
    const errors: SettingsError[] = [];
    const bool = (k: keyof MonitoringSettings) => (typeof r[k] === "boolean" ? (r[k] as boolean) : (DEFAULT_SETTINGS[k] as boolean));
    const threshold = r.thresholdCents ?? DEFAULT_SETTINGS.thresholdCents;
    if (typeof threshold !== "number" || !Number.isSafeInteger(threshold) || threshold < 0 || threshold > MAX_THRESHOLD_CENTS)
        errors.push("threshold_invalid");
    const timezone = typeof r.timezone === "string" ? r.timezone : DEFAULT_SETTINGS.timezone;
    if (!isValidTimeZone(timezone))
        errors.push("timezone_invalid");
    const time = typeof r.deliveryLocalTime === "string" ? r.deliveryLocalTime : DEFAULT_SETTINGS.deliveryLocalTime;
    if (!isValidLocalTime(time))
        errors.push("time_invalid");
    const scope = r.scope ?? DEFAULT_SETTINGS.scope;
    if (scope !== "all_rivals" && scope !== "own_match")
        errors.push("scope_invalid");
    const channels = Array.isArray(r.channels) ? r.channels : DEFAULT_SETTINGS.channels;
    if (channels.some((c) => !(SUPPORTED_CHANNELS as readonly string[]).includes(String(c))))
        errors.push("channel_unsupported");
    const recipients = Array.isArray(r.recipientUserIds) ? r.recipientUserIds : [];
    if (recipients.some((u) => typeof u !== "string" || !/^[0-9a-f-]{36}$/i.test(u)))
        errors.push("recipients_invalid");
    if (errors.length)
        return { ok: false, errors };
    return {
        ok: true,
        value: {
            dailyMonitoring: bool("dailyMonitoring"),
            thresholdCents: threshold as number,
            scope: scope as MonitoringSettings["scope"],
            includeDecreases: bool("includeDecreases"),
            includeIncreases: bool("includeIncreases"),
            includeChangedOffers: bool("includeChangedOffers"),
            includeNewListings: bool("includeNewListings"),
            includePositionLost: bool("includePositionLost"),
            timezone,
            deliveryLocalTime: time,
            channels: Array.from(new Set(channels as Channel[])),
            noChanges: r.noChanges === "send_nothing" ? "send_nothing" : "send_all_clear",
            recipientUserIds: Array.from(new Set(recipients as string[])),
        },
    };
}
