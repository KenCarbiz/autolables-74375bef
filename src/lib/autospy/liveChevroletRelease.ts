import type { StaffCapabilities } from "./contracts.ts";

// Lightweight navigation capability only. The live endpoint independently
// verifies the employee's explicit rooftop grant and evidence lease.
export function liveChevroletReadEnabled(caps: StaffCapabilities, get: (key: string) => string | undefined): boolean {
  return caps.available && caps.canViewReports && caps.canViewComparisons && caps.oems.includes("CHEVROLET") &&
    get("AUTOSPY_RELEASE_ENABLED")?.trim().toLowerCase() === "true" &&
    get("AUTOSPY_LIVE_CHEVROLET_READ_ENABLED")?.trim().toLowerCase() === "true" &&
    !!get("AUTOSPY_V2_CERTIFIED_CONTRACT_REF")?.trim() && !!get("AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION")?.trim();
}
