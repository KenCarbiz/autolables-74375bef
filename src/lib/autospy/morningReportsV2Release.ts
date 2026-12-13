import type { StaffCapabilities } from "./contracts.ts";

// Navigation only. The reader independently checks current grants, report
// scope, policy and source evidence before exposing metadata or prices.
export function morningReportsV2Enabled(caps: StaffCapabilities, get: (key: string) => string | undefined): boolean {
  return caps.available && caps.canViewReports && caps.canViewComparisons && caps.oems.includes("CHEVROLET") &&
    get("AUTOSPY_RELEASE_ENABLED")?.trim().toLowerCase() === "true" &&
    get("AUTOSPY_V2_MORNING_REPORTS_ENABLED")?.trim().toLowerCase() === "true" &&
    !!get("AUTOSPY_V2_CERTIFIED_CONTRACT_REF")?.trim() && !!get("AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION")?.trim();
}
