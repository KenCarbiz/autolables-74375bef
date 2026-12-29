import { beforeEach, describe, expect, it, vi } from "vitest";
import { fixtureSource, serverSource } from "./studioSource";
import { buildSnapshot } from "@/lib/autospyStudio/snapshot";
import { DEFAULT_COMPETITOR_IDS, DEFAULT_VINS, FIXTURE_COMPETITORS, FIXTURE_DEALERS, FIXTURE_OFFERS, FIXTURE_VEHICLES } from "@/lib/autospyStudio/fixture";
import type { StudioOnboardingRequest } from "../../../supabase/functions/autospy-studio/onboardingPolicy.ts";

const api = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: api.invoke } } }));
beforeEach(() => api.invoke.mockReset());

const snap = buildSnapshot({
  dealer: FIXTURE_DEALERS[0],
  competitors: FIXTURE_COMPETITORS.filter((c) => DEFAULT_COMPETITOR_IDS.includes(c.id)),
  vehicles: FIXTURE_VEHICLES.filter((v) => DEFAULT_VINS.includes(v.vin)),
  offers: FIXTURE_OFFERS,
  outputs: { png: { executive: true, vin: true, morning: true }, site: true },
  createdAt: "2026-12-11T11:40:00Z",
  sample: true,
});

describe("Demo Studio private link lifecycle (fixture source, server policy)", () => {
  it("opens a fresh link, then refuses it once withdrawn or expired, and never leaks contact", async () => {
    let now = Date.parse("2026-12-11T12:00:00Z");
    const src = fixtureSource({ siteBase: "https://x/site", now: () => now });
    const issued = await src.issueLink(snap, "demo-1", "GM", 7);
    if (!issued.ok) throw new Error("issue failed");
    const token = issued.url.split("/").pop()!;
    const first = await src.resolveLink(token);
    expect(first.ok).toBe(true);
    if (first.ok) expect(JSON.stringify(first.snapshot)).not.toContain("prospect@example.com");
    expect((await src.resolveLink(token.slice(0, -1) + (token.endsWith("A") ? "B" : "A"))).ok).toBe(false);
    now += 8 * 86_400_000;
    expect(await src.resolveLink(token)).toMatchObject({ ok: false, status: 410 });
    now = Date.parse("2026-12-11T12:00:00Z");
    const second = await src.issueLink(snap, "demo-1", "GM 2", 7);
    if (!second.ok) throw new Error("issue failed");
    await src.revokeLink(second.link.id);
    expect(await src.resolveLink(second.url.split("/").pop()!)).toMatchObject({ ok: false, status: 410 });
    expect((await src.listLinks("demo-1")).map((l) => l.revokedAt != null)).toEqual([false, true]);
    expect((await src.listLinks("other")).length).toBe(0);
  });
});

const request = (token: string, commandId = crypto.randomUUID()): StudioOnboardingRequest => ({
  token, commandId, contact: { name: "Alex Dealer", email: "alex.private@example.com", role: "General Manager" }, consent: true,
});
async function issuedLink(source: ReturnType<typeof fixtureSource>, demoId = "demo-1") {
  const result = await source.issueLink(snap, demoId, "Management", 7);
  if (!result.ok) throw new Error("fixture link was not issued");
  return { token: result.url.split("/").pop()!, link: result.link };
}

describe("Studio link-to-setup request lifecycle", () => {
  it("records a pending request and exposes it in both global and matching-demo queues without exposing contact in the prospect snapshot", async () => {
    const source = fixtureSource({ siteBase: "https://example.test/spy" });
    const { token } = await issuedLink(source, "closed-draft-id");
    const result = await source.requestOnboarding(request(token));
    expect(result).toMatchObject({ ok: true, state: "verification_pending", replayed: false });
    const global = await source.listOnboardingRequests(undefined);
    const matching = await source.listOnboardingRequests("closed-draft-id");
    expect(global).toEqual(matching);
    if (!global.ok) throw new Error("queue was unavailable");
    expect(global.requests).toHaveLength(1);
    expect(global.requests[0]).toMatchObject({ dealerName: snap.dealer.name, contactName: "Alex Dealer", email: "alex.private@example.com", sample: true, state: "verification_pending" });
    expect(await source.listOnboardingRequests("other-demo")).toEqual({ ok: true, requests: [] });
    const publicResult = await source.resolveLink(token);
    expect(publicResult).toMatchObject({ ok: true, onboardingAvailable: true });
    expect(JSON.stringify(publicResult)).not.toContain("alex.private@example.com");
    if (!publicResult.ok) throw new Error("public link did not resolve");
    expect(publicResult.snapshot.sample).toBe(true);
    expect(publicResult.snapshot.dealer).not.toHaveProperty("contact");
    expect(api.invoke).not.toHaveBeenCalled();
  });

  it("replays a normalized command with one receipt and rejects changed contact or link binding", async () => {
    const source = fixtureSource({ siteBase: "https://example.test/spy" });
    const firstLink = await issuedLink(source);
    const input = request(firstLink.token);
    const first = await source.requestOnboarding(input);
    expect(first.ok).toBe(true);
    expect(await source.requestOnboarding({ ...input, contact: { name: " Alex Dealer ", email: "ALEX.PRIVATE@EXAMPLE.COM", role: " General Manager " } })).toEqual({ ...first, replayed: true });
    expect(await source.requestOnboarding({ ...input, contact: { ...input.contact, role: "Owner" } })).toEqual({ ok: false, error: "command_conflict", status: 409 });
    const otherLink = await issuedLink(source, "different-demo");
    expect(await source.requestOnboarding({ ...input, token: otherLink.token })).toEqual({ ok: false, error: "command_conflict", status: 409 });
    const queue = await source.listOnboardingRequests();
    expect(queue.ok && queue.requests.length).toBe(1);
  });

  it.each(["revoked", "expired"] as const)("revalidates a %s link before returning an existing receipt", async mode => {
    let now = Date.parse("2026-12-13T13:00:00Z");
    const source = fixtureSource({ siteBase: "https://example.test/spy", now: () => now });
    const { token, link } = await issuedLink(source);
    const input = request(token);
    expect((await source.requestOnboarding(input)).ok).toBe(true);
    if (mode === "revoked") await source.revokeLink(link.id);
    else now = Date.parse(link.expiresAt);
    expect(await source.requestOnboarding(input)).toEqual({ ok: false, error: "request_unavailable", status: 404 });
    expect(await source.requestOnboarding(request(token))).toEqual({ ok: false, error: "request_unavailable", status: 404 });
    expect((await source.resolveLink(token)).ok).toBe(false);
  });

  it("rejects authority injection before storing any request", async () => {
    const source = fixtureSource({ siteBase: "https://example.test/spy" });
    const { token } = await issuedLink(source);
    expect(await source.requestOnboarding({ ...request(token), tenantId: "wrong-tenant" } as StudioOnboardingRequest)).toEqual({ ok: false, error: "invalid_request", status: 400 });
    expect(await source.listOnboardingRequests()).toEqual({ ok: true, requests: [] });
  });

  it("caps each link at 20 unique commands while keeping valid replays available", async () => {
    const source = fixtureSource({ siteBase: "https://example.test/spy" });
    const { token } = await issuedLink(source);
    const firstInput = request(token);
    const first = await source.requestOnboarding(firstInput);
    for (let index = 1; index < 20; index++) expect((await source.requestOnboarding(request(token))).ok).toBe(true);
    expect(await source.requestOnboarding(request(token))).toEqual({ ok: false, error: "request_limit", status: 429 });
    expect(await source.requestOnboarding(firstInput)).toEqual({ ...first, replayed: true });
    const queue = await source.listOnboardingRequests();
    expect(queue.ok && queue.requests.length).toBe(20);
    const other = await issuedLink(source, "another-demo");
    expect((await source.requestOnboarding(request(other.token))).ok).toBe(true);
  });

  it("removes contact records from the review queue at its 30-day display boundary", async () => {
    let now = Date.parse("2026-12-13T13:00:00Z");
    const source = fixtureSource({ siteBase: "https://example.test/spy", now: () => now });
    const { token } = await issuedLink(source);
    await source.requestOnboarding(request(token));
    now += 30 * 86_400_000 - 1;
    const before = await source.listOnboardingRequests();
    expect(before.ok && before.requests.length).toBe(1);
    now += 1;
    expect(await source.listOnboardingRequests()).toEqual({ ok: true, requests: [] });
  });
});

describe("Studio setup request server adapters", () => {
  it("asks for the global private queue without requiring a local draft ID", async () => {
    api.invoke.mockResolvedValue({ data: { requests: [] }, error: null });
    const source = serverSource("https://example.test/spy");
    expect(await source.listOnboardingRequests(undefined)).toEqual({ ok: true, requests: [] });
    expect(api.invoke).toHaveBeenLastCalledWith("autospy-studio/onboarding/list", { body: { demoId: null } });
    await source.listOnboardingRequests("demo-2");
    expect(api.invoke).toHaveBeenLastCalledWith("autospy-studio/onboarding/list", { body: { demoId: "demo-2" } });
  });

  it("rejects a malformed or excessive queue before rendering contacts", async () => {
    api.invoke.mockResolvedValue({ data: { requests: [{ tenantId: "private" }] }, error: null });
    expect(await serverSource("https://example.test/spy").listOnboardingRequests()).toEqual({ ok: false, error: "invalid_response" });
  });

  it("sends the exact conversion request and treats a malformed saved response as an unknown outcome", async () => {
    api.invoke.mockResolvedValue({ data: { ok: true, state: "active", tenantId: "private" }, error: null });
    const input = request("a".repeat(43));
    expect(await serverSource("https://example.test/spy").requestOnboarding(input)).toEqual({ ok: false, error: "outcome_unknown", status: 503 });
    expect(api.invoke).toHaveBeenCalledExactlyOnceWith("autospy-studio/onboarding/request", { body: input });
  });

  it("requires an explicit true onboarding capability from the server", async () => {
    const source = serverSource("https://example.test/spy");
    for (const onboardingAvailable of [undefined, false, "true", 1]) {
      api.invoke.mockResolvedValue({ data: { snapshot: snap, onboardingAvailable }, error: null });
      expect(await source.resolveLink("a".repeat(43))).toMatchObject({ ok: true, onboardingAvailable: false });
    }
    api.invoke.mockResolvedValue({ data: { snapshot: snap, onboardingAvailable: true }, error: null });
    expect(await source.resolveLink("a".repeat(43))).toMatchObject({ ok: true, onboardingAvailable: true });
  });
});
