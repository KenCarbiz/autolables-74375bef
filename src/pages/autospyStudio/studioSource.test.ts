import { describe, expect, it } from "vitest";
import { fixtureSource } from "./studioSource";
import { buildSnapshot } from "@/lib/autospyStudio/snapshot";
import { DEFAULT_COMPETITOR_IDS, DEFAULT_VINS, FIXTURE_COMPETITORS, FIXTURE_DEALERS, FIXTURE_OFFERS, FIXTURE_VEHICLES } from "@/lib/autospyStudio/fixture";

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
