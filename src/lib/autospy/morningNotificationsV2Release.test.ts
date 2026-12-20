import { describe, expect, it } from "vitest";
import { NO_CAPABILITIES } from "./contracts";
import { morningNotificationsV2Enabled } from "./morningNotificationsV2Release";

const enabledCaps = { ...NO_CAPABILITIES, available: true, canViewReports: true,
  canViewComparisons: true, oems: ["CHEVROLET"] };
const enabledEnv = {
  AUTOSPY_RELEASE_ENABLED: "true", AUTOSPY_V2_MORNING_REPORTS_ENABLED: "true",
  AUTOSPY_V2_MORNING_NOTIFICATIONS_ENABLED: "true", AUTOSPY_V2_CERTIFIED_CONTRACT_REF: "certified-contract",
  AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION: "certified-decoder",
};
describe("morning notification navigation release control", () => {
  it("requires the independent inbox switch plus the certified report reader", () => {
    for (const absent of Object.keys(enabledEnv)) {
      const env: Record<string, string> = { ...enabledEnv }; delete env[absent];
      expect(morningNotificationsV2Enabled(enabledCaps, key => env[key]), absent).toBe(false);
    }
    const env: Record<string, string> = { ...enabledEnv };
    expect(morningNotificationsV2Enabled(enabledCaps, key => env[key])).toBe(true);
    env.AUTOSPY_V2_MORNING_PUBLICATION_ENABLED = "false";
    expect(morningNotificationsV2Enabled(enabledCaps, key => env[key])).toBe(true);
  });
  it("never advertises inbox access without the required scoped report capabilities", () => {
    const env: Record<string, string> = enabledEnv;
    for (const change of [{ available: false }, { canViewReports: false },
      { canViewComparisons: false }, { oems: ["NISSAN"] }]) {
      expect(morningNotificationsV2Enabled({ ...enabledCaps, ...change }, key => env[key])).toBe(false);
    }
    expect(morningNotificationsV2Enabled(NO_CAPABILITIES, key => env[key])).toBe(false);
  });
});
