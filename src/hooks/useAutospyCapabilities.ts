import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAutospySource } from "@/components/autospy/AutospySource";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useTenant } from "@/contexts/TenantContext";
import { setMapsBrowserKey } from "@/components/autospy/googleMaps";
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

export function useAutospyAccess(wanted = true): AutospyAccess {
  const source = useAutospySource();
  const { user } = useAuth();
  const { tenant, currentStore } = useTenant();
  const tenantId = tenant && tenant.id !== "house" ? tenant.id : undefined;
  const rooftopId = currentStore?.id ?? tenantId;
  const q = useQuery({
    queryKey: autospyCapabilitiesKey(user?.id, tenantId, rooftopId),
    enabled: wanted && Boolean(user?.id && tenantId) && !source,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    retry: false,
    queryFn: async (): Promise<StaffCapabilities> => {
      const { data, error } = await supabase.functions.invoke("autospy", {
        body: { op: "capabilities", tenantId, rooftopId },
      });
      if (error) return NO_CAPABILITIES;
      const caps = (data as { capabilities?: StaffCapabilities } | null)?.capabilities;
      setMapsBrowserKey((data as { mapsBrowserKey?: unknown } | null)?.mapsBrowserKey);
      return caps && caps.schemaVersion === "autospy/1" && caps.available === true ? caps : NO_CAPABILITIES;
    },
  });
  if (source) return source.caps.available ? { state: "ready", caps: source.caps } : { state: "absent", caps: null };
  if (!wanted || !user?.id || !tenantId) return { state: "absent", caps: null };
  if (q.isPending) return { state: "loading", caps: null };
  if (!q.data || !q.data.available) return { state: "absent", caps: null };
  return { state: "ready", caps: q.data };
}

/** `wanted` false skips the read entirely, for screens that need it only in one view. */
export function useAutospyCapabilities(wanted = true): StaffCapabilities | null {
  return useAutospyAccess(wanted).caps;
}

export function useAutospyScope(): { tenantId: string | undefined; rooftopId: string | undefined } {
  const { tenant, currentStore } = useTenant();
  const tenantId = tenant && tenant.id !== "house" ? tenant.id : undefined;
  return { tenantId, rooftopId: currentStore?.id ?? tenantId };
}

export class AutospyError extends Error {
  constructor(public code: string, public status: number) {
    super(code);
  }
}

/** One call to the autospy function, scoped to the current tenant and store. */
export function useAutospyCall() {
  const source = useAutospySource();
  const { tenantId, rooftopId } = useAutospyScope();
  return useCallback(
    async <T,>(op: string, body: Record<string, unknown> = {}): Promise<T> => {
      if (source) return (await source.call(op, body)) as T;
      const { data, error } = await supabase.functions.invoke("autospy", { body: { ...body, op, tenantId, rooftopId } });
      if (error) {
        const ctx = (error as { context?: Response }).context;
        let code = "request_failed";
        let status = 0;
        if (ctx && typeof ctx.status === "number") {
          status = ctx.status;
          try {
            code = ((await ctx.json()) as { error?: string }).error ?? code;
          } catch {
            /* body already read or not JSON */
          }
        }
        throw new AutospyError(code, status);
      }
      return data as T;
    },
    [source, tenantId, rooftopId],
  );
}

export function useAutospyQuery<T>(op: string, body: Record<string, unknown> = {}, enabled = true) {
  const call = useAutospyCall();
  const { tenantId, rooftopId } = useAutospyScope();
  return useQuery({
    queryKey: ["autospy", op, tenantId ?? "", rooftopId ?? "", body],
    enabled,
    staleTime: 30_000,
    retry: false,
    queryFn: () => call<T>(op, body),
  });
}

export function useAutospyMutation<T>(op: string, invalidate: string[] = []) {
  const call = useAutospyCall();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => call<T>(op, body),
    onSuccess: () => {
      for (const k of invalidate) qc.invalidateQueries({ queryKey: ["autospy", k] });
    },
  });
}
