import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as staff from "./staffView";
import { getEngagementVisitorId, trackCustomerEngagement } from "./customerEngagement";

const TOKEN = "3f2b8c1e-5d4a-4e6f-9a1b-7c8d9e0f1a2b";

const setGpc = (on: boolean | undefined) => {
  Object.defineProperty(navigator, "globalPrivacyControl", { value: on, configurable: true });
};

const sentBody = async (send: ReturnType<typeof vi.fn>) => {
  const text = String((send.mock.calls[0][1] as RequestInit).body);
  return JSON.parse(text).event as Record<string, unknown>;
};

describe("trackCustomerEngagement", () => {
  let beacon: ReturnType<typeof vi.fn>;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    beacon = vi.fn(() => true);
    Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
    fetchMock = vi.fn(async () => ({ status: 200, json: async () => ({ ok: true, event_stored: true }) }));
    vi.stubGlobal("fetch", fetchMock);
    window.history.pushState({}, "", "/v/some-car");
    setGpc(undefined);
  });

  afterEach(() => {
    setGpc(undefined);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("sends nothing and stores no visitor id when Global Privacy Control is on", async () => {
    setGpc(true);
    await trackCustomerEngagement({ eventType: "passport_opened", vin: "1HGCM82633A004352" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
    getEngagementVisitorId();
    expect(localStorage.getItem("autolabels_engagement_visitor_id")).toBeNull();
  });

  it("sends the event when the signal is absent", async () => {
    expect(await trackCustomerEngagement({ eventType: "passport_opened", vin: "1HGCM82633A004352" })).toBe("stored");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(beacon).not.toHaveBeenCalled();
  });

  it("sends nothing for a dealer preview and says so", async () => {
    window.history.pushState({}, "", "/v/demo?preview=1");
    expect(await trackCustomerEngagement({ eventType: "passport_opened", vin: "1HGCM82633A004352" })).toBe("suppressed_by_policy");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
  });

  it("gives every event its own id and stamps the page family", async () => {
    await trackCustomerEngagement({ eventType: "passport_opened", vin: "1HGCM82633A004352" });
    await trackCustomerEngagement({ eventType: "passport_opened", vin: "1HGCM82633A004352" });
    const a = await sentBody(fetchMock);
    const b = JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body)).event;
    expect(a.event_id).toBeTruthy();
    expect(a.event_id).not.toBe(b.event_id);
    expect((a.metadata as Record<string, unknown>).route_family).toBe("v");
  });

  it("uses the beacon only when the page is leaving and reports it as unconfirmed", async () => {
    expect(await trackCustomerEngagement({ eventType: "time_on_page", vin: "1HGCM82633A004352" }, { leaving: true })).toBe("queued_unconfirmed");
    expect(beacon).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("redacts a private token from the landing URL, referrer and metadata before sending", async () => {
    window.history.pushState({}, "", `/sign/${TOKEN}?utm_source=sms&access=${TOKEN}`);
    Object.defineProperty(document, "referrer", { value: `${window.location.origin}/q/abcdef0123456789`, configurable: true });
    await trackCustomerEngagement({
      eventType: "cta_clicked",
      metadata: { from: `${window.location.origin}/review/${TOKEN}`, count: 2 },
    });
    const event = await sentBody(fetchMock);
    const text = JSON.stringify(event);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("abcdef0123456789");
    expect(event.landing_url).toBe(`${window.location.origin}/sign/[redacted]?utm_source=sms`);
    expect(event.referrer).toBe(`${window.location.origin}/q/[redacted]`);
    expect((event.metadata as Record<string, unknown>).count).toBe(2);
  });

  it("sends a signed-in staff browser by fetch with its bearer, never by beacon, even when leaving", async () => {
    vi.spyOn(staff, "staffBearer").mockResolvedValue("expired.jwt.token");
    await trackCustomerEngagement({ eventType: "time_on_page", vin: "1HGCM82633A004352" }, { leaving: true });
    expect(beacon).not.toHaveBeenCalled();
    expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer expired.jwt.token" });
  });
});
