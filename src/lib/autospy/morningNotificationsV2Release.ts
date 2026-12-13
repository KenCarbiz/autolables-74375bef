import type { StaffCapabilities } from "./contracts.ts";
import { morningReportsV2Enabled } from "./morningReportsV2Release.ts";

// Navigation only. Every inbox read and acknowledgement independently checks
// current recipient authority, delivery revision, report evidence and expiry.
export function morningNotificationsV2Enabled(caps: StaffCapabilities, get: (key: string) => string | undefined): boolean {
  return morningReportsV2Enabled(caps, get) &&
    get("AUTOSPY_V2_MORNING_NOTIFICATIONS_ENABLED")?.trim().toLowerCase() === "true";
}
