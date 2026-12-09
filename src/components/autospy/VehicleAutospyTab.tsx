import type { StaffCapabilities } from "@/lib/autospy/contracts";
import { PositionBody } from "./PositionDrawer";
import { SpyWordmark } from "./NativeAsset";

// AL03: the vehicle file's auto(SPY) tab for one new vehicle, staff only.
export function VehicleAutospyTab({ caps, listingId }: { caps: StaffCapabilities; listingId: string }) {
  return (
    <section aria-label="auto(SPY) price position" className="max-w-[720px] rounded-xl border border-adm-border bg-adm-surface">
      <div className="flex items-center gap-3 border-b border-adm-border px-5 py-3">
        <SpyWordmark size="128x28" />
        <span className="text-[14px] text-adm-muted">Price position against your selected competitors. Staff only.</span>
      </div>
      <PositionBody caps={caps} listingId={listingId} showFileLink={false} />
    </section>
  );
}
