import { describe, expect, it, vi } from "vitest";
import { NO_CAPABILITIES } from "./contracts";
import { liveChevroletDashboardRequest, liveChevroletDashboardHttpResponse, type DashboardRequestDependencies } from "./liveChevroletDashboardRequest";
import { liveChevroletReadEnabled } from "./liveChevroletRelease";

const scope = { tenantId: "a0000000-0000-4000-8000-000000000001", rooftopId: "10000000-0000-4000-8000-000000000001" };
const userId = "40000000-0000-4000-8000-000000000001";
const now = new Date("2026-12-13T12:00:00Z");
const later = "2026-12-14T00:00:00Z";
const fingerprint = "0123456789abcdef0123456789abcdef";
const caps = { ...NO_CAPABILITIES, available: true, canViewReports: true, canViewComparisons: true, oems: ["CHEVROLET"] };
const body = { op: "live_chevrolet_dashboard", ...scope };
function fixture() {
  const env: Record<string, string> = {
    AUTOSPY_RELEASE_ENABLED: "true", AUTOSPY_LIVE_CHEVROLET_READ_ENABLED: "true",
    AUTOSPY_V2_CERTIFIED_CONTRACT_REF: "certified-contract", AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION: "certified-decoder",
  };
  const packet = { state: "ready", schema: "autospy-live-evidence-candidate/1", scope: { ...scope, oem: "CHEVROLET" },
    asOf: now.toISOString(), licenseExpiresAt: later, watchlistVersion: 7, watchlistFingerprint: fingerprint,
    unclassifiedOwnInventory: 0, own: [], selectedDealers: [], competitors: [] };
  const deps = {
    getEnv: (key: string) => env[key], now: () => now,
    authenticate: vi.fn<DashboardRequestDependencies["authenticate"]>(async () => ({ ...scope, userId, caps })),
    rpc: vi.fn<DashboardRequestDependencies["rpc"]>(async (name) => ({
      data: name === "autospy_live_inventory_bridge_candidate" ? packet : { validUntil: later }, error: null,
    })),
  } satisfies DashboardRequestDependencies;
  return { deps, env };
}

describe("live Chevrolet authenticated request binding", () => {
  it("binds every RPC to the authenticated employee, exact rooftop and server configuration", async () => {
    const { deps } = fixture();
    const result = await liveChevroletDashboardRequest(body, "verified-bearer", deps);
    expect(result.status).toBe(200);
    expect(deps.authenticate).toHaveBeenCalledTimes(2);
    expect(deps.authenticate).toHaveBeenCalledWith("verified-bearer", scope);
    expect(deps.rpc.mock.calls).toEqual([
      ["autospy_live_inventory_bridge_candidate", { p_user: userId, p_tenant: scope.tenantId, p_store: scope.rooftopId,
        p_oem: "CHEVROLET", p_contract: "certified-contract", p_decoder: "certified-decoder" }],
      ["autospy_live_dashboard_lease_candidate", { p_user: userId, p_tenant: scope.tenantId, p_store: scope.rooftopId,
        p_oem: "CHEVROLET", p_contract: "certified-contract", p_watchlist_version: 7, p_watchlist_fingerprint: fingerprint }],
    ]);
  });
  it("refuses browser-supplied authority, license, decoder, observations and price fields", async () => {
    for (const key of ["userId", "p_user", "contract", "decoder", "observations", "price", "validUntil", "oem"]) {
      const { deps } = fixture();
      const result = await liveChevroletDashboardRequest({ ...body, [key]: "forged" }, "token", deps);
      expect(result.status).toBe(404);
      expect(result.headers["Cache-Control"]).toContain("no-store");
      expect(deps.authenticate).not.toHaveBeenCalled();
      expect(deps.rpc).not.toHaveBeenCalled();
    }
  });
  it("denies unauthenticated and mismatched scope requests without reading prices", async () => {
    const a = fixture();
    expect((await liveChevroletDashboardRequest(body, "", a.deps)).status).toBe(404);
    expect(a.deps.rpc).not.toHaveBeenCalled();
    const b = fixture();
    b.deps.authenticate.mockResolvedValue({ ...scope, rooftopId: "10000000-0000-4000-8000-000000000002", userId, caps });
    expect((await liveChevroletDashboardRequest(body, "token", b.deps)).status).toBe(404);
    expect(b.deps.rpc).not.toHaveBeenCalled();
  });
  it("withholds prices if the post-read lease RPC denies or fails", async () => {
    for (const denied of [{ data: null, error: null }, { data: { validUntil: later }, error: "database_error" }, { data: {}, error: null }]) {
      const { deps } = fixture();
      const read = deps.rpc.getMockImplementation()!;
      deps.rpc.mockImplementation(async (name, args) => name === "autospy_live_dashboard_lease_candidate" ? denied : read(name, args));
      expect((await liveChevroletDashboardRequest(body, "token", deps)).body).toEqual({ error: "not_found" });
    }
  });
  it("exposes navigation only when independent deployment configuration and manager capabilities permit it", () => {
    const { deps, env } = fixture();
    expect(liveChevroletReadEnabled(caps, deps.getEnv)).toBe(true);
    expect(liveChevroletReadEnabled({ ...caps, canViewReports: false }, deps.getEnv)).toBe(false);
    expect(liveChevroletReadEnabled({ ...caps, oems: ["FORD"] }, deps.getEnv)).toBe(false);
    delete env.AUTOSPY_LIVE_CHEVROLET_READ_ENABLED;
    expect(liveChevroletReadEnabled(caps, deps.getEnv)).toBe(false);
  });
  it("returns the actual no-store response only while its authorization is current", async () => {
    const { deps } = fixture();
    const result = await liveChevroletDashboardRequest(body, "token", deps);
    const response = liveChevroletDashboardHttpResponse(result,
      (status, value, headers) => new Response(JSON.stringify(value), { status, headers }), () => now);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(await response.json()).toMatchObject({ schema: "autospy-live-dashboard-candidate/1", scope });
  });
  it("withholds the serialized HTTP body when response construction consumes the remaining lease", async () => {
    const { deps } = fixture();
    const result = await liveChevroletDashboardRequest(body, "token", deps);
    let clock = now;
    const response = liveChevroletDashboardHttpResponse(result, (status, value, headers) => {
      const built = new Response(JSON.stringify(value), { status, headers });
      clock = new Date(now.getTime() + 15_000);
      return built;
    }, () => clock);
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(await response.json()).toEqual({ error: "live_evidence_unavailable" });
  });
});
