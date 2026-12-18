import { describe, expect, it } from "vitest";
import {
  channelAuthorized, channelsStatus, geographicStatus, newVehicleStatus, parseStudioProjection, restrictions, seasonalAuthorized,
  seasonalStatus, usedModeAllowed, usedStatus, vinStatus, STUDIO_CHANNELS, type StudioProjection,
} from "./imageStudio";

const STORE = "60000000-0000-4000-8000-000000000001";
const base = (): StudioProjection => structuredClone({
  tenant: "60000000-0000-4000-8000-000000000000", role: "manager",
  store: { id: STORE, active: true, subscribed: true },
  platform: { revision: "11", enabled: true, preparation: true, paidGeneration: false, delivery: true },
  rooftop: { revision: "7", enabled: true, preparation: true, geographic: true, seasonal: true, marketpass: true, customerRoom: true, websiteInventory: true,
    inventoryFeed: true, myDomainInventory: true, marketing: true, usedEnhancement: true, representativeUsed: true, cpo: true },
  preferences: { revision: "3", platformRevision: "11", rooftopRevision: "7", current: true, newMode: "factory", usedMode: "intelligent", cpoMode: "actual-enhanced", seasonMode: "automatic", channels: ["marketpass", "social"] },
  climate: { region: "northeast", label: "Northeast", revision: "c1", timeZone: "America/New_York", snowMonths: [1, 2, 12] },
  vinOverrides: [{ stay: "60000000-0000-4000-8000-000000000009", vin: "JN1TESTADMN000001", condition: "used", heads: [{ channel: "marketpass", profile: "wide-16x9", revision: "1", versionId: "60000000-0000-4000-8000-00000000000a", action: "assign" }] }],
} as StudioProjection);
const all = (p: StudioProjection) => [newVehicleStatus(p), usedStatus(p, false), usedStatus(p, true), geographicStatus(p), seasonalStatus(p), channelsStatus(p), vinStatus(p)];

describe("studio projection parsing", () => {
  it("accepts the server shape", () => { expect(parseStudioProjection(base(), STORE)).not.toBeNull(); });
  it.each([
    ["another rooftop's answer (cross-dealership)", (p: StudioProjection) => { p.store.id = "60000000-0000-4000-8000-0000000000ff"; }],
    ["unknown channel", (p: StudioProjection) => { (p.preferences!.channels as string[]).push("fax"); }],
    ["duplicate channel", (p: StudioProjection) => { p.preferences!.channels.push("marketpass"); }],
    ["stretched profile", (p: StudioProjection) => { (p.vinOverrides[0].heads[0] as { profile: string }).profile = "stretch-21x9"; }],
    ["bad VIN", (p: StudioProjection) => { p.vinOverrides[0].vin = "BADVIN"; }],
    ["string boolean", (p: StudioProjection) => { (p.platform as unknown as Record<string, unknown>).delivery = "true"; }],
    ["negative revision", (p: StudioProjection) => { p.platform.revision = "-1"; }],
    ["bad climate month", (p: StudioProjection) => { p.climate!.snowMonths = [13]; }],
  ])("rejects %s", (_n, mutate) => { const p = base(); mutate(p); expect(parseStudioProjection(p, STORE)).toBeNull(); });
});

describe("Super Admin and subscription precedence", () => {
  it("fully granted: authorized, configured, never delivering", () => {
    const p = base();
    for (const s of all(p)) expect(s.delivering).toBe("no");
    expect(newVehicleStatus(p)).toMatchObject({ configured: "yes", authorized: "yes" });
    expect(restrictions(p)).toEqual([]);
  });
  it.each([
    ["platform suspended", (p: StudioProjection) => { p.platform.enabled = false; }],
    ["rooftop disabled by Super Admin", (p: StudioProjection) => { p.rooftop!.enabled = false; }],
    ["rooftop never set up", (p: StudioProjection) => { p.rooftop = null; }],
    ["subscription cancelled", (p: StudioProjection) => { p.store.subscribed = false; }],
    ["store disabled", (p: StudioProjection) => { p.store.active = false; }],
  ])("%s: no section is authorized even with saved dealer choices", (_n, mutate) => {
    const p = base(); mutate(p);
    for (const s of all(p)) expect(s.authorized).toBe("no");
    for (const [c] of STUDIO_CHANNELS) expect(channelAuthorized(p, c)).toBe(false);
    expect(seasonalAuthorized(p)).toBe(false);
    expect(usedModeAllowed(p, "actual-enhanced", false)).toBe(false);
    expect(usedModeAllowed(p, "original", false)).toBe(true);
    expect(restrictions(p).length).toBeGreaterThan(0);
  });
  it("platform delivery paused stops factory imagery and every channel", () => {
    const p = base(); p.platform.delivery = false;
    expect(newVehicleStatus(p).authorized).toBe("no");
    expect(channelsStatus(p).authorized).toBe("no");
  });
  it("stale preferences are not reported as configured", () => {
    const p = base(); p.preferences!.current = false;
    expect(newVehicleStatus(p).configured).toBe("no");
    expect(usedStatus(p, false).configured).toBe("no");
    expect(channelsStatus(p).configured).toBe("no");
    expect(restrictions(p).join(" ")).toMatch(/predate a Super Admin change/);
  });
  it("each channel follows its own rooftop grant", () => {
    const p = base(); p.rooftop!.marketing = false; p.rooftop!.websiteInventory = false;
    expect(channelAuthorized(p, "social")).toBe(false);
    expect(channelAuthorized(p, "website-vdp")).toBe(false);
    expect(channelAuthorized(p, "marketpass")).toBe(true);
  });
  it("CPO needs its own grant; used modes need theirs", () => {
    const p = base(); p.rooftop!.cpo = false; p.rooftop!.representativeUsed = false;
    expect(usedModeAllowed(p, "actual-enhanced", true)).toBe(false);
    expect(usedModeAllowed(p, "representative", false)).toBe(false);
    expect(usedModeAllowed(p, "intelligent", false)).toBe(true);
  });
  it("geography without a verified climate is unconfigured and says neutral only", () => {
    const p = base(); p.climate = null;
    expect(geographicStatus(p).configured).toBe("no");
    expect(geographicStatus(p).notes.join(" ")).toMatch(/neutral/);
  });
  it("absent is not zero: no VINs means approval unknown, not 'no'", () => {
    const p = base(); p.vinOverrides = [];
    expect(vinStatus(p).approved).toBe("unknown");
    expect(newVehicleStatus(p).approved).toBe("unknown");
  });
});
