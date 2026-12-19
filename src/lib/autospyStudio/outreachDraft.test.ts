import { describe, expect, it } from "vitest";
import { buildStudioOutreachDraft } from "./outreachDraft";
import { buildSnapshot } from "./snapshot";
import { FIXTURE_COMPETITORS, FIXTURE_DEALERS, FIXTURE_OFFERS, FIXTURE_VEHICLES } from "./fixture";
import type { StudioLink } from "../../../supabase/functions/autospy-studio/policy.ts";

const snapshot = buildSnapshot({ dealer: FIXTURE_DEALERS[0], competitors: FIXTURE_COMPETITORS.slice(0,5), vehicles: FIXTURE_VEHICLES.slice(0,5), offers: FIXTURE_OFFERS, outputs: { site: true, png: { executive: false, vin: false, morning: false } }, createdAt: "2026-12-13T12:00:00Z", sample: true });
const link: StudioLink = { id: "a1000000-0000-4000-8000-000000000001", snapshotId: snapshot.id, demoId: "demo", tokenHash: "a".repeat(64), label: "GM", createdAt: "2026-12-13T12:30:00Z", expiresAt: "2026-12-20T12:30:00Z", revokedAt: null };
const args = { snapshot, link, url: `https://autospy.example/spy/${"a".repeat(43)}`, siteBase: "https://autospy.example/spy", now: Date.parse("2026-12-13T13:00:00Z") };

describe("Snapshot-bound outreach draft", () => {
  it("discloses sample data and the exact chosen scope and expiry", () => {
    const draft = buildStudioOutreachDraft(args)!;
    expect(draft.subject).toContain(snapshot.dealer.name);
    expect(draft.body).toContain("illustrative demo using sample vehicles, prices, and competitor observations");
    for (const competitor of snapshot.competitors) expect(draft.body).toContain(competitor.name);
    expect(draft.body).toContain(args.url);
    expect(draft.body).toContain("2026-12-20T12:30:00.000Z");
    expect(draft.body).toContain("existing account and inventory connection");
    expect(draft.body).not.toContain("prospect@example.com");
  });
  it.each([
    { ...link, snapshotId: "different" }, { ...link, revokedAt: "2026-12-13T12:45:00Z" }, { ...link, expiresAt: "2026-12-13T12:45:00Z" }, { ...link, createdAt: "2026-12-14T00:00:00Z" },
  ])("refuses a mismatched, unavailable or future link", value => { expect(buildStudioOutreachDraft({ ...args, link: value })).toBeNull(); });
  it.each(["javascript:alert(1)", `https://attacker.example/spy/${"a".repeat(43)}`, `${args.url}?next=https://attacker.example`, `${args.url}#fragment`, "https://autospy.example/spy/too-short", `https://username:password@autospy.example/spy/${"a".repeat(43)}`, `https://autospy.example/other/${"a".repeat(43)}`])("refuses an invalid or foreign issued URL", url => { expect(buildStudioOutreachDraft({ ...args, url })).toBeNull(); });
  it("refuses an injected email header in the dealer name", () => { expect(buildStudioOutreachDraft({ ...args, snapshot: { ...snapshot, dealer: { ...snapshot.dealer, name: "Dealer\nBcc: attacker@example.test" } } })).toBeNull(); });
  it("does not invent competitor scope when none is selected", () => { expect(buildStudioOutreachDraft({ ...args, snapshot: { ...snapshot, competitors: [] } })?.body).toContain("no selected competitors"); });
  it("offers a setup button only when the server declared it available", () => {
    expect(buildStudioOutreachDraft(args)?.body).toContain("reply to this email");
    expect(buildStudioOutreachDraft(args)?.body).not.toContain("choose “Set up");
    expect(buildStudioOutreachDraft({ ...args, onboardingAvailable: true })?.body).toContain("choose “Set up AutoSpy for this dealership");
  });
});
