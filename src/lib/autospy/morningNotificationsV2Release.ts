import type { StaffCapabilities } from "./contracts.ts";
import { oemFeatureEnabled, oemFeatureOems } from "./oemRuntime.ts";

// Navigation only. Every inbox read and acknowledgement independently checks
// current recipient authority, delivery revision, report evidence and expiry.
export function morningNotificationsV2Enabled(caps: StaffCapabilities, get: (key: string) => string | undefined): boolean {
  return oemFeatureEnabled(caps, "CHEVROLET", "notifications", get);
}

export function morningNotificationsV2Oems(caps: StaffCapabilities, get: (key: string) => string | undefined): string[] {
  return oemFeatureOems(caps, "notifications", get);
}
