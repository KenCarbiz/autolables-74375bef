import type { StudioSnapshot } from "@/lib/autospyStudio/types";
import { cn } from "@/lib/utils";
import { ED } from "../tokens";

/** Use only the authorized snapshot's dealer identity. OEM text is the fallback
 * until a rights-cleared, rooftop-bound logo asset is available. */
export function DealerMasthead({ dealer, sample }: { dealer: StudioSnapshot["dealer"]; sample: boolean }) {
  return (
    <div data-editorial="dealer-masthead" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="flex min-w-0 items-center gap-4">
        <div className="hidden shrink-0 border-r border-[#123F2A] pr-5 text-center sm:block">
          <span className="block text-[11px] font-semibold uppercase tracking-[0.16em] text-[#123F2A]">AutoSpy</span>
          <span className="block max-w-36 break-words text-xs font-medium uppercase tracking-wider text-[#242424]">{dealer.oem}</span>
        </div>
        <div className="min-w-0">
          <p className={cn(ED.serif, "break-words text-[clamp(1.6rem,3.1vw,3.1rem)] font-semibold leading-[1.08] tracking-tight")}>{dealer.name}</p>
          <p className="mt-1 text-xs font-semibold uppercase tracking-[0.18em] text-[#123F2A]">Private market intelligence</p>
        </div>
      </div>
      {sample && <span className={cn(ED.serif, "border-b border-[#123F2A] pb-1 text-lg italic text-[#123F2A]")}>Illustrative demo <span className="sr-only">— Sample data</span></span>}
    </div>
  );
}
