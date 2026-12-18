import type { StaffCapabilities } from "./contracts.ts";
import { oemFeatureEnabled, oemFeatureOems } from "./oemRuntime.ts";

// Lightweight navigation capability only. The live endpoint independently
// verifies the employee's explicit rooftop grant and evidence lease.
export function liveChevroletReadEnabled(caps: StaffCapabilities, get: (key: string) => string | undefined): boolean {
  return oemFeatureEnabled(caps, "CHEVROLET", "live", get);
}

export function liveReadOems(caps: StaffCapabilities, get: (key: string) => string | undefined): string[] {
  return oemFeatureOems(caps, "live", get);
}
