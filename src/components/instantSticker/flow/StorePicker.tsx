import { useId } from "react";
import { Loader2, Store } from "lucide-react";
import { AdminButton, ICON, InlineNote } from "@/components/admin/v2/primitives";
import type { StoreChoice } from "@/lib/instantSticker/store";
import { TOUCH_TARGET } from "../touch";
import type { ScanStoreSelection } from "./useScanStore";

const help = (c: StoreChoice): string | null => {
  switch (c.status) {
    case "choose":
      return `This dealership has ${c.stores.length} stores. Choose the one this vehicle is being scanned for before the first scan: Instant VIN is switched on and counted store by store.`;
    case "chosen":
      return c.from === "context" ? "The store you are working in. Lookups are counted for it."
        : c.from === "preference" ? "The store you chose last time. Lookups are counted for it."
          : "Lookups are counted for this store.";
    case "single":
      return "This dealership's only store. Lookups are counted for it.";
    default:
      return null;
  }
};

/** Which store the scans on this screen are for, and the choice between them. */
export function StorePicker({ selection }: { selection: ScanStoreSelection }) {
  const id = useId();
  const c = selection.choice;
  if (!c) return null;
  const note = help(c);
  const icon = <Store className={`${ICON.inline} flex-shrink-0 text-adm-muted`} aria-hidden="true" />;
  return (
    <div className="mb-4 border-b border-adm-border pb-4" data-testid="instant-sticker-store" data-store-status={c.status}>
      {c.status === "failed" ? (
        <InlineNote
          tone="danger"
          title="This dealership's stores could not be read"
          action={<AdminButton onClick={selection.retry} className={TOUCH_TARGET}>Try again</AdminButton>}
        >
          {c.why === "unauthorized" ? "Your account was not allowed to read them. " : ""}Instant VIN is switched on and counted store by store, so no scan starts until the store is known. Nothing was looked up.
        </InlineNote>
      ) : (
        <div className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3">
          {c.status === "choose" || c.status === "chosen" ? (
            <>
              <label htmlFor={id} className="flex items-center gap-2 text-[13px] font-semibold leading-[18px] text-adm-ink">{icon} Store</label>
              <select
                id={id}
                value={c.status === "chosen" ? c.store.id : ""}
                onChange={(e) => selection.pick(e.target.value)}
                aria-describedby={`${id}-help`}
                aria-invalid={c.status === "choose" || undefined}
                className="h-11 min-h-[44px] w-full min-w-0 rounded-md border border-adm-border bg-adm-surface px-3 text-[16px] leading-[22px] text-adm-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary sm:w-auto sm:min-w-[280px] sm:text-[14px]"
              >
                {c.status === "choose" && <option value="" disabled>Choose a store</option>}
                {c.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </>
          ) : (
            <>
              <span className="flex items-center gap-2 text-[13px] font-semibold leading-[18px] text-adm-ink">{icon} Store</span>
              <span className="flex min-h-[44px] min-w-0 items-center gap-2 text-[14px] leading-[20px] text-adm-ink" data-store-name="">
                {c.status === "loading" ? (
                  <>
                    <Loader2 className={`${ICON.inline} flex-shrink-0 animate-spin text-adm-primary`} aria-hidden="true" />
                    <span className="text-adm-muted">Reading this dealership's stores</span>
                  </>
                ) : c.status === "single" ? (
                  <span className="min-w-0 truncate font-semibold">{c.store.name}</span>
                ) : (
                  <span className="text-adm-muted">No store is on record for this dealership, so lookups name none and instant-vin answers for the dealership.</span>
                )}
              </span>
            </>
          )}
          {note && <p id={`${id}-help`} className="w-full text-[12px] leading-[18px] text-adm-muted">{note}</p>}
        </div>
      )}
    </div>
  );
}
