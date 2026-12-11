import { describe, expect, it } from "vitest";
import { authorizePlatformAdmin, decideLinkAccess, linkExpiry, linkState, newLinkToken, sha256Hex, type StudioLink } from "../../functions/autospy-studio/policy.ts";

const now = Date.parse("2026-12-11T12:00:00Z");
const token = "A".repeat(43);
const link = async (over: Partial<StudioLink> = {}): Promise<StudioLink> => ({
  id: "l1", snapshotId: "snap-1", demoId: "d1", tokenHash: await sha256Hex(token), createdAt: "2026-12-11T00:00:00Z", expiresAt: "2026-12-25T00:00:00Z", revokedAt: null, label: "GM", ...over,
});

describe("Demo Studio private link policy", () => {
  it("admits a valid, unexpired, unrevoked link", async () => {
    const l = await link();
    expect(decideLinkAccess({ token, tokenHash: await sha256Hex(token), link: l, snapshotExists: true, now }).ok).toBe(true);
  });
  it("denies malformed, unknown, revoked, expired and orphaned links", async () => {
    const h = await sha256Hex(token);
    expect(decideLinkAccess({ token: "short", tokenHash: h, link: await link(), snapshotExists: true, now })).toMatchObject({ ok: false, status: 404, reason: "malformed" });
    expect(decideLinkAccess({ token, tokenHash: h, link: null, snapshotExists: true, now })).toMatchObject({ ok: false, status: 404, reason: "unknown" });
    expect(decideLinkAccess({ token, tokenHash: "0".repeat(64), link: await link(), snapshotExists: true, now })).toMatchObject({ ok: false, reason: "unknown" });
    expect(decideLinkAccess({ token, tokenHash: h, link: await link({ revokedAt: "2026-12-11T11:00:00Z" }), snapshotExists: true, now })).toMatchObject({ ok: false, status: 410, reason: "revoked" });
    expect(decideLinkAccess({ token, tokenHash: h, link: await link({ expiresAt: "2026-12-11T12:00:00Z" }), snapshotExists: true, now })).toMatchObject({ ok: false, status: 410, reason: "expired" });
    expect(decideLinkAccess({ token, tokenHash: h, link: await link(), snapshotExists: false, now })).toMatchObject({ ok: false, reason: "snapshot_mismatch" });
  });
  it("caps expiry at 30 days and labels state", () => {
    expect(linkExpiry(now, 90)).toBe("2027-01-10T12:00:00.000Z");
    expect(linkExpiry(now, 0)).toBe("2026-12-12T12:00:00.000Z");
    expect(linkState({ expiresAt: "2026-12-12T00:00:00Z", revokedAt: null }, now)).toBe("active");
    expect(linkState({ expiresAt: "2026-12-10T00:00:00Z", revokedAt: null }, now)).toBe("expired");
    expect(linkState({ expiresAt: "2026-12-12T00:00:00Z", revokedAt: "x" }, now)).toBe("revoked");
  });
  it("requires a signed-in platform admin", () => {
    expect(authorizePlatformAdmin({ userId: null, hasPlatformRole: true })).toEqual({ ok: false, status: 401 });
    expect(authorizePlatformAdmin({ userId: "u", hasPlatformRole: false })).toEqual({ ok: false, status: 403 });
    expect(authorizePlatformAdmin({ userId: "u", hasPlatformRole: null })).toEqual({ ok: false, status: 403 });
    expect(authorizePlatformAdmin({ userId: "u", hasPlatformRole: true })).toEqual({ ok: true });
  });
  it("mints URL-safe 43-character tokens", () => {
    expect(newLinkToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});
