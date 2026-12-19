import { Store } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useTenant } from "@/contexts/TenantContext";
import { saveAutospyRooftopPick } from "@/hooks/useAutospyCapabilities";
import type { OpenableRooftop } from "@/lib/autospy/rooftopChoice";

// Shown when the member may open auto(SPY) for more than one store and has not
// picked one. Only stores the server says are open are listed.
export function RooftopPicker({ options }: { options: OpenableRooftop[] }) {
  const { user } = useAuth();
  const { tenant } = useTenant();
  const pick = (id: string) => {
    if (user?.id && tenant?.id) saveAutospyRooftopPick(user.id, tenant.id, id);
  };
  return (
    <main className="flex min-h-[60vh] items-center justify-center px-4 py-10">
      <section aria-labelledby="autospy-rooftop-title" className="w-full max-w-[560px] rounded-[12px] border border-[#DDE3EE] bg-white p-6 shadow-[0_1px_2px_rgba(13,33,58,0.06)]">
        <div className="text-[18px] font-bold text-[#0D1B3D]">auto<span className="text-[#004DE8]">(SPY)</span></div>
        <h1 id="autospy-rooftop-title" className="mt-2 text-[24px] font-extrabold leading-[30px] text-[#0E1730]">Choose a store</h1>
        <p className="mt-1 text-[15px] leading-[21px] text-[#4A5873]">Competitor pricing is kept separately for each store.</p>
        <ul className="mt-5 space-y-2">
          {options.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                onClick={() => pick(o.id)}
                className="flex min-h-[56px] w-full items-center gap-3 rounded-[10px] border border-[#DDE3EE] px-4 text-left hover:border-[#004DE8] hover:bg-[#F1F3FB] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#004DE8]"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[#DBE5FC] text-[#1E3A8A]">
                  <Store className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[16px] font-semibold text-[#0E1730]">{o.name ?? "Unnamed store"}</span>
                  {(o.city || o.state) && (
                    <span className="block text-[14px] text-[#4A5873]">{[o.city, o.state].filter(Boolean).join(", ")}</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
