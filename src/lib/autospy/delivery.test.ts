import { describe, expect, it } from "vitest";
import { deliveryVerdict, digestText, type DeliveryCheck } from "./delivery";
import { DEFAULT_SETTINGS } from "./settings";

const U = "c0000000-0000-4000-8000-000000000003";
const check = (over: Partial<DeliveryCheck> = {}): DeliveryCheck => ({
  access: { kind: "granted", plan: "autospy", oems: ["INFINITI"], paidThrough: "2027-01-01T00:00:00Z" },
  watchlistActive: true, settings: { ...DEFAULT_SETTINGS, channels: ["email"], recipientUserIds: [U] },
  recipientUserId: U, recipientIsMember: true, recipientRole: "sales_manager", channel: "email", attempts: 0, ...over,
});

describe("delivery (acceptance 15)", () => {
  it("sends to an active internal recipient", () => expect(deliveryVerdict(check())).toEqual({ send: true }));
  it("suppresses when the subscription lapsed after enqueue", () => {
    expect(deliveryVerdict(check({ access: { kind: "absent", reason: "expired" } }))).toEqual({ send: false, reason: "access_expired" });
  });
  it("suppresses a recipient removed from settings or from the dealership", () => {
    expect(deliveryVerdict(check({ settings: { ...DEFAULT_SETTINGS, channels: ["email"], recipientUserIds: [] } })).send).toBe(false);
    expect(deliveryVerdict(check({ recipientIsMember: false }))).toEqual({ send: false, reason: "recipient_not_staff" });
    expect(deliveryVerdict(check({ recipientRole: "salesperson" })).send).toBe(false);
  });
  it("suppresses a paused watchlist, a switched-off channel and exhausted retries", () => {
    expect(deliveryVerdict(check({ watchlistActive: false })).send).toBe(false);
    expect(deliveryVerdict(check({ channel: "in_app" })).send).toBe(false);
    expect(deliveryVerdict(check({ attempts: 3 })).send).toBe(false);
  });
  it("words an incomplete report as incomplete", () => {
    const r = { schemaVersion: "autospy/1" as const, tenantId: "t", rooftopId: "s", oem: "I", id: "r", version: "1", localDate: "2026-12-09", timezone: "America/New_York", deliveryRequestedLocalTime: "07:00", generatedAt: "x", coverage: "partial" as const, selectedDealerIds: ["a", "b"], freshDealerIds: ["a"], failedDealerIds: ["b"], staleDealerIds: [], events: [], distinctAffectedOwnListingIds: [], allClear: false };
    const d = digestText(r, () => "Dealer");
    expect(d.subject).toContain("0 competitor price changes");
    expect(d.text).toContain("Results are incomplete");
    expect(d.text).toContain("1 of 2");
  });
});
