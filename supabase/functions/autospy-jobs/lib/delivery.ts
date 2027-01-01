// GENERATED — do not edit.
// Mirror of src/lib/autospy/delivery.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { AccessDecision } from "./access.ts";
import type { MorningReport } from "./contracts.ts";
import { formatCents } from "./money.ts";
import type { MonitoringSettings } from "./settings.ts";
export type DeliveryVerdict = {
    send: true;
} | {
    send: false;
    reason: string;
};
export interface DeliveryCheck {
    access: AccessDecision;
    watchlistActive: boolean;
    settings: MonitoringSettings;
    recipientUserId: string;
    recipientIsMember: boolean;
    recipientRole: string | null;
    channel: string;
    attempts: number;
    maxAttempts?: number;
}
const REPORT_ROLES = new Set(["owner", "general_manager", "gsm", "admin", "manager", "sales_manager", "inventory_manager"]);
export function deliveryVerdict(c: DeliveryCheck): DeliveryVerdict {
    if (c.access.kind !== "granted")
        return { send: false, reason: `access_${c.access.reason}` };
    if (!c.watchlistActive)
        return { send: false, reason: "watchlist_not_active" };
    if (!c.settings.channels.includes(c.channel as MonitoringSettings["channels"][number]))
        return { send: false, reason: "channel_off" };
    if (!c.settings.recipientUserIds.includes(c.recipientUserId))
        return { send: false, reason: "recipient_removed" };
    if (!c.recipientIsMember)
        return { send: false, reason: "recipient_not_staff" };
    if (!REPORT_ROLES.has((c.recipientRole ?? "").toLowerCase()))
        return { send: false, reason: "recipient_role_cannot_view_reports" };
    if (c.attempts >= (c.maxAttempts ?? 3))
        return { send: false, reason: "max_attempts" };
    return { send: true };
}
const COVERAGE_LINE: Record<MorningReport["coverage"], string> = {
    complete: "Every selected dealer returned fresh data.",
    partial: "Some selected dealers did not return fresh data. Results are incomplete.",
    no_new_data: "No selected dealer returned fresh data since the last report.",
    baseline_pending: "Monitoring is collecting its first observations. No price changes are reported from a baseline.",
};
function failedLines(r: MorningReport, dealerName: (id: string) => string): string[] {
    const failed = (r.dealerCoverage ?? []).filter((d) => d.status === "failed");
    if (!failed.length)
        return [];
    const byReason = new Map<string, string[]>();
    for (const d of failed)
        byReason.set(failureLabel(d.reason), [...(byReason.get(failureLabel(d.reason)) ?? []), dealerName(d.dealerId)]);
    return ["", `Not checked today: ${failed.length} of ${r.selectedDealerIds.length} selected dealers.`, ...[...byReason].map(([why, names]) => `- ${names.join(", ")}: ${why}.`)];
}
export function failureLabel(reason: string | null): string {
    if (!reason)
        return "no reason recorded";
    if (reason === "refused_syndication_paused")
        return "collection is paused by the MarketCheck launch control; no request was sent";
    if (reason === "refused_spend_ledger" || reason === "budget_refused")
        return "the spending limit refused the request; no request was sent";
    if (reason === "refused_emergency_stop")
        return "the emergency stop is on; no request was sent";
    if (reason.startsWith("refused_"))
        return `refused before sending (${reason.slice(8).replace(/_/g, " ")})`;
    if (reason === "rate_limited")
        return "the provider rate-limited the request";
    const m = /^provider_status_(\d+|transport)$/.exec(reason);
    if (m)
        return m[1] === "transport" ? "the provider could not be reached" : `the provider answered with error ${m[1]}`;
    return reason.replace(/_/g, " ");
}
export function digestText(r: MorningReport & {
    allClear?: boolean;
}, dealerName: (id: string) => string): {
    subject: string;
    text: string;
} {
    const events = r.events;
    const subject = r.freshDealerIds.length === 0 && r.selectedDealerIds.length > 0 && events.length === 0
        ? `AutoSpy ${r.localDate}: competitors not checked`
        : r.allClear
            ? `AutoSpy ${r.localDate}: no competitor price changes`
            : `AutoSpy ${r.localDate}: ${events.length} competitor price change${events.length === 1 ? "" : "s"}`;
    const lines = [
        `AutoSpy morning report for ${r.localDate} (${r.timezone}).`,
        COVERAGE_LINE[r.coverage],
        `Selected dealers with fresh data: ${r.freshDealerIds.length} of ${r.selectedDealerIds.length}.`,
        `Price changes: ${events.length}. Your vehicles affected: ${r.distinctAffectedOwnListingIds.length}.`,
        ...failedLines(r, dealerName),
        "",
        ...events.slice(0, 25).map((e) => {
            const what = e.classification === "changed_offer" ? "offer terms changed" : e.classification === "price_decrease" ? `down ${formatCents(e.decreaseCents)}` : `up ${formatCents(-e.decreaseCents)}`;
            return `- ${dealerName(e.competitorRooftopId)}, VIN ending ${e.vin.slice(-6)}: ${formatCents(e.oldCents)} to ${formatCents(e.newCents)} (${what}). Seen between ${e.observedWindow.from.slice(0, 10)} and ${e.observedWindow.to.slice(0, 10)}.`;
        }),
        events.length > 25 ? `Plus ${events.length - 25} more in AutoLabels.` : "",
        "",
        "Staff only. Prices are what each dealer advertised; the exact time of a change is not known.",
    ];
    return { subject, text: lines.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n") };
}
