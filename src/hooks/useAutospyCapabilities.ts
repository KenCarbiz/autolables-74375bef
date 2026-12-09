import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useTenant } from "@/contexts/TenantContext";
import { NO_CAPABILITIES, type StaffCapabilities } from "@/lib/autospy/contracts";

// The only client read of AutoSpy access. The server decides; the browser keeps
// the answer in memory under a key of user + tenant + rooftop, so signing out or
// switching store never shows another scope's answer. Until the answer arrives,
// and on any error, callers get null and render nothing AutoSpy, so an unpaid or
// unverified dealer never sees a flash of the module.
export const autospyCapabilitiesKey = (userId: string | undefined, tenantId: string | undefined, rooftopId: string | undefined) =>
  ["autospy", "capabilities", userId ?? "", tenantId ?? "", rooftopId ?? ""] as const;

export type AutospyAccess =
  | { state: "loading"; caps: null }
  | { state: "absent"; caps: null }
  | { state: "ready"; caps: StaffCapabilities };

export function useAutospyAccess(): AutospyAccess {
  const { user } = useAuth();
  const { tenant, currentStore } = useTenant();
  const tenantId = tenant && tenant.id !== "house" ? tenant.id : undefined;
  const rooftopId = currentStore?.id ?? tenantId;
  const q = useQuery({
    queryKey: autospyCapabilitiesKey(user?.id, tenantId, rooftopId),
    enabled: Boolean(user?.id && tenantId),
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    retry: false,
    queryFn: async (): Promise<StaffCapabilities> => {
      const { data, error } = await supabase.functions.invoke("autospy", {
        body: { op: "capabilities", tenantId, rooftopId },
      });
      if (error) return NO_CAPABILITIES;
      const caps = (data as { capabilities?: StaffCapabilities } | null)?.capabilities;
      return caps && caps.schemaVersion === "autospy/1" && caps.available === true ? caps : NO_CAPABILITIES;
    },
  });
  if (!user?.id || !tenantId) return { state: "absent", caps: null };
  if (q.isPending) return { state: "loading", caps: null };
  if (!q.data || !q.data.available) return { state: "absent", caps: null };
  return { state: "ready", caps: q.data };
}

export function useAutospyCapabilities(): StaffCapabilities | null {
  return useAutospyAccess().caps;
}

export function useAutospyScope(): { tenantId: string | undefined; rooftopId: string | undefined } {
  const { tenant, currentStore } = useTenant();
  const tenantId = tenant && tenant.id !== "house" ? tenant.id : undefined;
  return { tenantId, rooftopId: currentStore?.id ?? tenantId };
}
