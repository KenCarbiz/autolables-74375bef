import { customerSafeView, type CustomerSafeView, type Snapshot } from "./orchestrator.ts";
import type { Right } from "./types.ts";

// One published snapshot feeds every customer-facing surface. MarketProof and
// the Customer Room get the customer-safe comparison; MarketPASS gets only the
// claim for its price badge. Nothing is shown when licensing does not permit
// customer display, when the snapshot is not complete, or when it is too old.

export type Channel = "marketproof" | "customer_room" | "marketpass";
export const CUSTOMER_MAX_AGE_HOURS = 36;

export type ChannelView =
  | { channel: "marketproof" | "customer_room"; show: true; view: CustomerSafeView }
  | { channel: "marketpass"; show: true; badge: { snapshotId: string; vin: string; claim: CustomerSafeView["claim"]; capturedAt: string } }
  | { channel: Channel; show: false; reason: "display_not_licensed" | "snapshot_incomplete" | "snapshot_too_old" | "vehicle_not_in_snapshot" | "no_market_claim" };

export function projectForChannel(s: Snapshot, vin: string, channel: Channel, opts: { customerDisplay: Right; now: string; labelFor: (rooftopId: string) => string }): ChannelView {
  if (opts.customerDisplay !== "permitted") return { channel, show: false, reason: "display_not_licensed" };
  if (s.quality !== "complete") return { channel, show: false, reason: "snapshot_incomplete" };
  if ((Date.parse(opts.now) - Date.parse(s.asOf)) / 3_600_000 > CUSTOMER_MAX_AGE_HOURS) return { channel, show: false, reason: "snapshot_too_old" };
  const view = customerSafeView(s, vin, opts.labelFor);
  if (!view) return { channel, show: false, reason: "vehicle_not_in_snapshot" };
  if (channel === "marketpass") {
    if (view.claim.kind === "unavailable") return { channel, show: false, reason: "no_market_claim" };
    return { channel, show: true, badge: { snapshotId: view.snapshotId, vin: view.vin, claim: view.claim, capturedAt: view.capturedAt } };
  }
  return { channel, show: true, view };
}
