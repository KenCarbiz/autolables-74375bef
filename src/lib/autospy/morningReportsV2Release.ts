import type { StaffCapabilities } from "./contracts.ts";
import { oemFeatureEnabled, oemFeatureOems } from "./oemRuntime.ts";

// Navigation only. The reader independently checks current grants, report
// scope, policy and source evidence before exposing metadata or prices.
export function morningReportsV2Enabled(caps: StaffCapabilities, get: (key: string) => string | undefined): boolean {
  return oemFeatureEnabled(caps, "CHEVROLET", "reports", get);
}

export function morningReportsV2Oems(caps: StaffCapabilities, get: (key: string) => string | undefined): string[] {
  return oemFeatureOems(caps, "reports", get);
}
