import { describe, expect, it } from "vitest";
import { NO_CAPABILITIES } from "./contracts";
import { oemFeatureOems, oemRouteAllowed, oemRuntimeConfig, runtimeOem, runtimeOemFromSlug } from "./oemRuntime";
import { liveChevroletReadEnabled } from "./liveChevroletRelease";
import { liveChevroletDashboardRequest } from "./liveChevroletDashboardRequest";

const chevrolet = { AUTOSPY_RELEASE_ENABLED: "true", AUTOSPY_LIVE_CHEVROLET_READ_ENABLED: "true",
  AUTOSPY_V2_MORNING_REPORTS_ENABLED: "true", AUTOSPY_V2_MORNING_NOTIFICATIONS_ENABLED: "true",
  AUTOSPY_V2_CERTIFIED_CONTRACT_REF: "chevy-contract", AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION: "chevy-decoder" };
const infiniti = { AUTOSPY_OEM_INFINITI_RUNTIME_ENABLED: "true", AUTOSPY_LIVE_INFINITI_READ_ENABLED: "true",
  AUTOSPY_V2_INFINITI_CONTRACT_REF: "infiniti-contract", AUTOSPY_LIVE_INFINITI_DECODER_REVISION: "infiniti-decoder" };
const caps = { ...NO_CAPABILITIES, available: true, canViewReports: true, canViewComparisons: true, oems: ["CHEVROLET", "INFINITI"] };
const env = (values: Record<string, string>) => (key: string) => values[key];

describe("OEM runtime registry", () => {
  it("knows only explicitly supported OEMs", () => {
    expect(runtimeOem("INFINITI")).toBe("INFINITI");
    expect(runtimeOem("infiniti")).toBeNull();
    expect(runtimeOem("NISSAN")).toBeNull();
    expect(runtimeOemFromSlug("infiniti")).toBe("INFINITI");
    expect(runtimeOemFromSlug("nissan")).toBeNull();
  });
  it("never lets Chevrolet configuration configure INFINITI", () => {
    expect(oemRuntimeConfig("CHEVROLET", "live", env(chevrolet))).toEqual({ oem: "CHEVROLET", contract: "chevy-contract", decoder: "chevy-decoder" });
    for (const feature of ["live", "reports", "notifications"] as const) {
      expect(oemRuntimeConfig("INFINITI", feature, env(chevrolet))).toBeNull();
    }
    expect(oemRuntimeConfig("INFINITI", "live", env({ ...chevrolet, ...infiniti }))).toEqual({ oem: "INFINITI", contract: "infiniti-contract", decoder: "infiniti-decoder" });
  });
  it("requires every INFINITI key, including its default-off runtime switch", () => {
    const all = { ...chevrolet, ...infiniti };
    for (const absent of ["AUTOSPY_RELEASE_ENABLED", ...Object.keys(infiniti)]) {
      const values: Record<string, string> = { ...all }; delete values[absent];
      expect(oemRuntimeConfig("INFINITI", "live", env(values)), absent).toBeNull();
    }
  });
  it("keeps the Chevrolet navigation answer unchanged by INFINITI settings", () => {
    expect(liveChevroletReadEnabled(caps, env(chevrolet))).toBe(true);
    expect(liveChevroletReadEnabled(caps, env(infiniti))).toBe(false);
    expect(oemFeatureOems(caps, "live", env({ ...chevrolet, ...infiniti }))).toEqual(["CHEVROLET", "INFINITI"]);
    expect(oemFeatureOems({ ...caps, oems: ["CHEVROLET"] }, "live", env({ ...chevrolet, ...infiniti }))).toEqual(["CHEVROLET"]);
  });
  it("gates client routes on the server's per-OEM answer", () => {
    expect(oemRouteAllowed({ ...caps, liveReadOems: ["INFINITI"] }, "INFINITI", "live")).toBe(true);
    expect(oemRouteAllowed({ ...caps, liveChevroletReadEnabled: true }, "INFINITI", "live")).toBe(false);
    expect(oemRouteAllowed({ ...caps, liveChevroletReadEnabled: true }, "CHEVROLET", "live")).toBe(true);
    expect(oemRouteAllowed({ ...caps, oems: ["CHEVROLET"], liveReadOems: ["INFINITI"] }, "INFINITI", "live")).toBe(false);
  });
});

describe("live dashboard request OEM scope", () => {
  const scope = { tenantId: "a0000000-0000-4000-8000-000000000001", rooftopId: "b0000000-0000-4000-8000-000000000002" };
  const run = async (body: Record<string, unknown>, values: Record<string, string>, oems: string[]) => {
    const rpc: string[] = [];
    let authenticated = 0;
    const result = await liveChevroletDashboardRequest({ op: "live_chevrolet_dashboard", ...scope, ...body }, "token", {
      getEnv: env(values), now: () => new Date(),
      authenticate: async () => { authenticated++; return { userId: "c0000000-0000-4000-8000-000000000003", ...scope, caps: { ...caps, oems } }; },
      rpc: async (name, args) => { rpc.push(`${name}:${String(args.p_oem)}:${String(args.p_contract)}:${String(args.p_decoder)}`); return { data: null, error: null }; },
    });
    return { result, rpc, authenticated };
  };
  it("refuses unsupported or malformed OEMs before authentication", async () => {
    for (const oem of ["NISSAN", "infiniti", 7, null]) {
      const r = await run({ oem }, { ...chevrolet, ...infiniti }, ["INFINITI"]);
      expect(r.result.status).toBe(404);
      expect(r.authenticated).toBe(0);
    }
  });
  it("binds the INFINITI read to INFINITI's own contract and decoder", async () => {
    const r = await run({ oem: "INFINITI" }, { ...chevrolet, ...infiniti }, ["INFINITI"]);
    expect(r.rpc).toEqual(["autospy_live_inventory_bridge_candidate:INFINITI:infiniti-contract:infiniti-decoder"]);
  });
  it("keeps an omitted OEM on the original Chevrolet request", async () => {
    const r = await run({}, { ...chevrolet, ...infiniti }, ["CHEVROLET"]);
    expect(r.rpc).toEqual(["autospy_live_inventory_bridge_candidate:CHEVROLET:chevy-contract:chevy-decoder"]);
  });
  it("does not read INFINITI for a caller without INFINITI entitlement", async () => {
    const r = await run({ oem: "INFINITI" }, { ...chevrolet, ...infiniti }, ["CHEVROLET"]);
    expect(r.result.status).toBe(404);
    expect(r.rpc).toEqual([]);
  });
});

describe("morning report and inbox OEM scope", async () => {
  const { morningReportsV2Request } = await import("./morningReportsV2");
  const { morningNotificationsV2Request } = await import("./morningNotificationsV2");
  const scope = { tenantId: "a0000000-0000-4000-8000-000000000001", rooftopId: "b0000000-0000-4000-8000-000000000002" };
  const values = { ...chevrolet, ...infiniti };
  const deps = (oems: string[], rpc: string[]) => ({
    getEnv: env(values), now: () => new Date(),
    authenticate: async () => ({ userId: "c0000000-0000-4000-8000-000000000003", role: "general_manager", ...scope, caps: { ...caps, oems } }),
    rpc: async (name: string, args: Record<string, unknown>) => { rpc.push(`${name}:${String(args.p_oem)}:${String(args.p_contract)}:${String(args.p_decoder)}`); return { data: null, error: null }; },
  });
  it("binds INFINITI report and inbox reads to INFINITI configuration", async () => {
    const rpc: string[] = [];
    await morningReportsV2Request({ op: "morning_reports_list", ...scope, oem: "INFINITI" }, "token", deps(["INFINITI"], rpc));
    await morningNotificationsV2Request({ op: "morning_notifications_list", ...scope, oem: "INFINITI" }, "token", deps(["INFINITI"], rpc));
    expect(rpc).toEqual(["autospy_morning_report_list_candidate:INFINITI:infiniti-contract:infiniti-decoder",
      "autospy_morning_inbox_list_candidate:INFINITI:infiniti-contract:infiniti-decoder"]);
  });
  it("keeps omitted OEM on Chevrolet and refuses unentitled or unsupported OEMs", async () => {
    const rpc: string[] = [];
    await morningReportsV2Request({ op: "morning_reports_list", ...scope }, "token", deps(["CHEVROLET"], rpc));
    expect((await morningReportsV2Request({ op: "morning_reports_list", ...scope, oem: "INFINITI" }, "token", deps(["CHEVROLET"], rpc))).status).toBe(404);
    expect((await morningNotificationsV2Request({ op: "morning_notifications_list", ...scope, oem: "NISSAN" }, "token", deps(["NISSAN"], rpc))).status).toBe(404);
    expect(rpc).toEqual(["autospy_morning_report_list_candidate:CHEVROLET:chevy-contract:chevy-decoder"]);
  });
});

describe("pilot publication OEM", async () => {
  const { publishMorningReportAfterCollection } = await import("./morningReportPublicationV2");
  const watchlistId = "d0000000-0000-4000-8000-000000000004";
  const base = { ...chevrolet, ...infiniti, AUTOSPY_V2_MORNING_PUBLICATION_ENABLED: "true", AUTOSPY_V2_PILOT_WATCHLIST_ID: watchlistId };
  const publish = async (values: Record<string, string>, contractRef: string) => {
    const calls: string[] = [];
    await publishMorningReportAfterCollection({ watchlistId, contractRef }, { getEnv: env(values), now: () => new Date(),
      rpc: async (_name, args) => { calls.push(`${String(args.p_contract)}:${String(args.p_decoder)}`); return { data: null, error: null }; } });
    return calls;
  };
  it("publishes with Chevrolet's decoder unless the pilot OEM is configured", async () => {
    expect(await publish(base, "chevy-contract")).toEqual(["chevy-contract:chevy-decoder"]);
    expect(await publish(base, "infiniti-contract")).toEqual([]);
  });
  it("publishes an INFINITI pilot only with INFINITI's own keys", async () => {
    const pilot = { ...base, AUTOSPY_V2_PILOT_OEM: "INFINITI" };
    expect(await publish(pilot, "infiniti-contract")).toEqual(["infiniti-contract:infiniti-decoder"]);
    expect(await publish(pilot, "chevy-contract")).toEqual([]);
    const off: Record<string, string> = { ...pilot }; delete off.AUTOSPY_OEM_INFINITI_RUNTIME_ENABLED;
    expect(await publish(off, "infiniti-contract")).toEqual([]);
    expect(await publish({ ...base, AUTOSPY_V2_PILOT_OEM: "NISSAN" }, "chevy-contract")).toEqual([]);
  });
});
