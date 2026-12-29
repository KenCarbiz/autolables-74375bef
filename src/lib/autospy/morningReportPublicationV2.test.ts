import { describe, expect, it, vi } from "vitest";
import { MORNING_PUBLICATION_TIMEOUT_MS, publishMorningReportAfterCollection } from "./morningReportPublicationV2";
import { morningReportsV2Enabled } from "./morningReportsV2Release";
import { NO_CAPABILITIES } from "./contracts";

const watchlistId = "10000000-0000-4000-8000-000000000001";
const reportId = "20000000-0000-4000-8000-000000000001";
const scope = { watchlistId, contractRef: "synthetic-contract" };
const at = new Date("2026-12-13T12:00:00Z");
const published = { state: "published", reportId, publishedAt: at.toISOString(),
  expiresAt: "2026-12-13T12:10:00Z", notificationsHeld: 2 };
function fixture() {
  const env: Record<string, string> = { AUTOSPY_RELEASE_ENABLED: "true", AUTOSPY_V2_MORNING_PUBLICATION_ENABLED: "true",
    AUTOSPY_V2_MORNING_REPORTS_ENABLED: "true", AUTOSPY_V2_PILOT_WATCHLIST_ID: watchlistId,
    AUTOSPY_V2_CERTIFIED_CONTRACT_REF: scope.contractRef, AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION: "synthetic-decoder/1" };
  const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>, _signal: AbortSignal): Promise<{ data: unknown; error: unknown }> => ({ data: published, error: null }));
  return { env, deps: { getEnv: (key: string) => env[key], rpc, now: () => at } };
}

describe("morning publication after scoped collection", () => {
  it("keeps publication off independently of the enabled report reader", async () => {
    const f = fixture(); delete f.env.AUTOSPY_V2_MORNING_PUBLICATION_ENABLED;
    expect(await publishMorningReportAfterCollection(scope, f.deps)).toEqual({ state: "not_configured" });
    expect(f.deps.rpc).not.toHaveBeenCalled();
    delete f.env.AUTOSPY_V2_MORNING_REPORTS_ENABLED;
    f.env.AUTOSPY_V2_MORNING_PUBLICATION_ENABLED = "true";
    expect(await publishMorningReportAfterCollection(scope, f.deps)).toEqual(published);
  });
  it("binds publication to the configured watchlist and certified contract/decoder only", async () => {
    const f = fixture();
    expect(await publishMorningReportAfterCollection(scope, f.deps)).toEqual(published);
    expect(f.deps.rpc).toHaveBeenCalledExactlyOnceWith("autospy_morning_report_publish_candidate", {
      p_watchlist: watchlistId, p_contract: scope.contractRef, p_decoder: "synthetic-decoder/1",
    }, expect.any(AbortSignal));
  });
  it("never invokes publication for missing authorization or mismatched configuration", async () => {
    for (const key of ["AUTOSPY_RELEASE_ENABLED", "AUTOSPY_V2_MORNING_PUBLICATION_ENABLED", "AUTOSPY_V2_PILOT_WATCHLIST_ID",
      "AUTOSPY_V2_CERTIFIED_CONTRACT_REF", "AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION"]) {
      const f = fixture(); delete f.env[key];
      expect(await publishMorningReportAfterCollection(scope, f.deps)).toEqual({ state: "not_configured" });
      expect(f.deps.rpc).not.toHaveBeenCalled();
    }
    for (const bad of [{ ...scope, watchlistId: "invalid" }, { ...scope, watchlistId: reportId }, { ...scope, contractRef: "other" }]) {
      const f = fixture();
      expect(await publishMorningReportAfterCollection(bad, f.deps)).toEqual({ state: "not_configured" });
      expect(f.deps.rpc).not.toHaveBeenCalled();
    }
  });
  it("preserves replay receipt times instead of making old evidence fresh", async () => {
    const f = fixture(), replay = { ...published, state: "replayed", publishedAt: "2026-12-13T11:59:00Z" };
    f.deps.rpc.mockResolvedValue({ data: replay, error: null });
    expect(await publishMorningReportAfterCollection(scope, f.deps)).toEqual(replay);
  });
  it("sanitizes rejected, malformed and expired results without attempting another operation", async () => {
    const values = [null, [], {}, { ...published, state: "sent" }, { ...published, reportId: "bad" },
      { ...published, notificationsHeld: 101 }, { ...published, notificationsHeld: -1 },
      { ...published, expiresAt: at.toISOString() }, { ...published, expiresAt: "invalid" },
      { ...published, publishedAt: "2026-12-13T12:01:00Z" }, { ...published, rawSource: "SYNTHETIC_PRIVATE_DATA" }];
    for (const data of values) {
      const f = fixture(); f.deps.rpc.mockResolvedValue({ data, error: null });
      expect(await publishMorningReportAfterCollection(scope, f.deps)).toEqual({ state: "unavailable" });
      expect(f.deps.rpc).toHaveBeenCalledTimes(1);
    }
    const f = fixture(); f.deps.rpc.mockRejectedValue(Error("SYNTHETIC_PRIVATE_DATABASE_ERROR"));
    expect(await publishMorningReportAfterCollection(scope, f.deps)).toEqual({ state: "unavailable" });
    expect(f.deps.rpc).toHaveBeenCalledTimes(1);
  });
  it("checks configuration and expiry again after the awaited publication", async () => {
    for (const key of ["AUTOSPY_RELEASE_ENABLED", "AUTOSPY_V2_MORNING_PUBLICATION_ENABLED", "AUTOSPY_V2_CERTIFIED_CONTRACT_REF",
      "AUTOSPY_V2_PILOT_WATCHLIST_ID", "AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION"]) {
      const f = fixture(); f.deps.rpc.mockImplementation(async () => { f.env[key] = "changed"; return { data: published, error: null }; });
      expect(await publishMorningReportAfterCollection(scope, f.deps)).toEqual({ state: "unavailable" });
    }
    const f = fixture(); let clock = at;
    f.deps.now = () => clock;
    f.deps.rpc.mockImplementation(async () => { clock = new Date(published.expiresAt); return { data: published, error: null }; });
    expect(await publishMorningReportAfterCollection(scope, f.deps)).toEqual({ state: "unavailable" });
  });
  it("bounds a hung publication without retrying or hanging completed collection", async () => {
    vi.useFakeTimers();
    try {
      const f = fixture(); let signal: AbortSignal | undefined;
      f.deps.rpc.mockImplementation(async (_name, _args, requestSignal) => {
        signal = requestSignal;
        return await new Promise<never>(() => {});
      });
      const pending = publishMorningReportAfterCollection(scope, f.deps);
      await vi.advanceTimersByTimeAsync(MORNING_PUBLICATION_TIMEOUT_MS);
      expect(await pending).toEqual({ state: "unavailable" });
      expect(signal?.aborted).toBe(true);
      expect(f.deps.rpc).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
  it("rejects a late result even when a delayed event loop has not run the timeout callback", async () => {
    for (const elapsed of [MORNING_PUBLICATION_TIMEOUT_MS - 1, MORNING_PUBLICATION_TIMEOUT_MS, MORNING_PUBLICATION_TIMEOUT_MS + 1]) {
      const f = fixture(); let clock = at;
      f.deps.now = () => clock;
      f.deps.rpc.mockImplementation(async () => {
        clock = new Date(at.getTime() + elapsed);
        return { data: published, error: null };
      });
      expect(await publishMorningReportAfterCollection(scope, f.deps)).toEqual(
        elapsed < MORNING_PUBLICATION_TIMEOUT_MS ? published : { state: "unavailable" });
      expect(f.deps.rpc).toHaveBeenCalledTimes(1);
    }
  });
});

describe("morning report navigation capability", () => {
  const caps = { ...NO_CAPABILITIES, available: true, canViewReports: true, canViewComparisons: true, oems: ["CHEVROLET"] };
  it("requires independent read configuration and eligible staff capabilities", () => {
    const f = fixture(); expect(morningReportsV2Enabled(caps, f.deps.getEnv)).toBe(true);
    for (const changed of [{ available: false }, { canViewReports: false }, { canViewComparisons: false }, { oems: ["FORD"] }]) {
      expect(morningReportsV2Enabled({ ...caps, ...changed }, f.deps.getEnv)).toBe(false);
    }
    delete f.env.AUTOSPY_V2_MORNING_REPORTS_ENABLED;
    expect(morningReportsV2Enabled(caps, f.deps.getEnv)).toBe(false);
  });
});
