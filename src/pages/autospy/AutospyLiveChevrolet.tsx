import { useCallback } from "react";
import { Link } from "react-router-dom";
import { LiveChevroletDashboardCandidate } from "@/components/autospy/LiveChevroletDashboardCandidate";
import { SpyPage } from "@/components/autospy/ui";
import { useAuth } from "@/contexts/AuthContext";
import { useAutospyScope } from "@/hooks/useAutospyCapabilities";
import { supabase } from "@/integrations/supabase/client";
import type { RuntimeOem } from "@/lib/autospy/oemRuntime";

// Live-only loader. Deliberately bypass the fixture source and shared query
// cache so neither sample data nor a prior user's report can fill this view.
export default function AutospyLiveChevrolet({ oem = "CHEVROLET" }: { oem?: RuntimeOem }) {
  const { user } = useAuth();
  const { tenantId, rooftopId } = useAutospyScope();
  const load = useCallback(async (signal: AbortSignal): Promise<unknown> => {
    if (!user?.id || !tenantId || !rooftopId) throw Error("scope_unavailable");
    const { data, error } = await supabase.functions.invoke("autospy-live-chevrolet", {
      signal,
      body: { op: "live_chevrolet_dashboard", tenantId, rooftopId, ...(oem === "CHEVROLET" ? {} : { oem }) },
    });
    if (error) throw Error("live_evidence_unavailable");
    return data;
  }, [user?.id, tenantId, rooftopId, oem]);
  if (!user?.id || !tenantId || !rooftopId) return null;
  return <SpyPage>
    <Link to="/autospy" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-adm-primary">Back to AutoSpy overview</Link>
    <LiveChevroletDashboardCandidate userId={user.id} scope={{ tenantId, rooftopId, oem }} load={load} />
  </SpyPage>;
}
