import { lazy, Suspense } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import type { StaffCapabilities } from "@/lib/autospy/contracts";
import { Settings } from "lucide-react";

const PricingView = lazy(() => import("./PricingView").then((m) => ({ default: m.PricingView })));

// Rendered by Inventory only when the server granted comparisons and the New
// tab is open. Inventory keeps its own view; the switch is a pair of links so
// reload and back keep the choice.
export function AutospyPricingSwitch({ caps, active }: { caps: StaffCapabilities; active: boolean }) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="New inventory view" className="inline-flex rounded-lg border border-adm-border bg-adm-surface p-1">
          {[
            { to: "/inventory?condition=new", label: "Inventory", on: !active },
            { to: "/inventory?condition=new&view=autospy", label: "auto(SPY) Pricing", on: active },
          ].map((t) => (
            <Link key={t.label} to={t.to} replace aria-current={t.on ? "page" : undefined}
              className={cn("inline-flex min-h-[40px] items-center rounded-md px-6 text-[15px] font-semibold",
                t.on ? "bg-adm-primary text-white" : "text-adm-ink hover:bg-adm-workspace")}>
              {t.label}
            </Link>
          ))}
        </nav>
        {active && caps.canManageCompetitors && (
          <Link to="/autospy/competitors" className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-adm-primary bg-adm-surface px-4 text-[15px] font-semibold text-adm-primary hover:bg-adm-selected">
            <Settings className="h-5 w-5" aria-hidden="true" /> Manage competitors
          </Link>
        )}
      </div>
      {active && (
        <Suspense fallback={<p className="py-6 text-[15px] text-adm-muted">Loading auto(SPY) pricing...</p>}>
          <PricingView caps={caps} />
        </Suspense>
      )}
    </>
  );
}
