import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEngagementVisitorId, trackCustomerEngagement } from "./customerEngagement";

const TOKEN = "3f2b8c1e-5d4a-4e6f-9a1b-7c8d9e0f1a2b";

const setGpc = (on: boolean | undefined) => {
  Object.defineProperty(navigator, "globalPrivacyControl", { value: on, configurable: true });
};

const sentBody = async (beacon: ReturnType<typeof vi.fn>) => {
  const blob = beacon.mock.calls[0][1] as Blob;
  const text = await new Promise<string>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.readAsText(blob);
  });
  return JSON.parse(text).event as Record<string, unknown>;
};

describe("trackCustomerEngagement", () => {
  let beacon: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    beacon = vi.fn(() => true);
    Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
    setGpc(undefined);
  });

  afterEach(() => {
    setGpc(undefined);
    vi.restoreAllMocks();
  });

  it("sends nothing and stores no visitor id when Global Privacy Control is on", async () => {
    setGpc(true);
    await trackCustomerEngagement({ eventType: "passport_opened", vin: "1HGCM82633A004352" });
    expect(beacon).not.toHaveBeenCalled();
    getEngagementVisitorId();
    expect(localStorage.getItem("autolabels_engagement_visitor_id")).toBeNull();
  });

  it("sends the event when the signal is absent", async () => {
    await trackCustomerEngagement({ eventType: "passport_opened", vin: "1HGCM82633A004352" });
    expect(beacon).toHaveBeenCalledTimes(1);
  });

  it("redacts a private token from the landing URL, referrer and metadata before sending", async () => {
    window.history.pushState({}, "", `/sign/${TOKEN}?utm_source=sms&access=${TOKEN}`);
    Object.defineProperty(document, "referrer", { value: `${window.location.origin}/q/abcdef0123456789`, configurable: true });
    await trackCustomerEngagement({
      eventType: "cta_clicked",
      metadata: { from: `${window.location.origin}/review/${TOKEN}`, count: 2 },
    });
    const event = await sentBody(beacon);
    const text = JSON.stringify(event);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("abcdef0123456789");
    expect(event.landing_url).toBe(`${window.location.origin}/sign/[redacted]?utm_source=sms`);
    expect(event.referrer).toBe(`${window.location.origin}/q/[redacted]`);
    expect((event.metadata as Record<string, unknown>).count).toBe(2);
  });
});
