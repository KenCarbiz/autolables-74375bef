import { useCallback } from "react";
import { Link } from "react-router-dom";
import { MorningReportsV2 } from "@/components/autospy/MorningReportsV2";
import { SpyPage } from "@/components/autospy/ui";
import { useAuth } from "@/contexts/AuthContext";
import { useAutospyScope } from "@/hooks/useAutospyCapabilities";
import { supabase } from "@/integrations/supabase/client";

// The route supplies the default-off capability gate. These authenticated
// reads bypass fixtures, persistent storage and the shared query cache.
export default function AutospyMorningReportsV2() {
  const { user } = useAuth();
  const { tenantId, rooftopId } = useAutospyScope();
  const loadList = useCallback(async (signal: AbortSignal): Promise<unknown> => {
    if (!user?.id || !tenantId || !rooftopId) throw Error("scope_unavailable");
    const { data, error } = await supabase.functions.invoke("autospy-morning-reports", {
      signal,
      body: { op: "morning_reports_list", tenantId, rooftopId },
    });
    if (error) throw Error("morning_reports_unavailable");
    return data;
  }, [user?.id, tenantId, rooftopId]);
  const loadReport = useCallback(async (reportId: string, signal: AbortSignal): Promise<unknown> => {
    if (!user?.id || !tenantId || !rooftopId) throw Error("scope_unavailable");
    const { data, error } = await supabase.functions.invoke("autospy-morning-reports", {
      signal,
      body: { op: "morning_report_read", tenantId, rooftopId, reportId },
    });
    if (error) throw Error("morning_report_unavailable");
    return data;
  }, [user?.id, tenantId, rooftopId]);
  if (!user?.id || !tenantId || !rooftopId) return null;
  return <SpyPage>
    <Link to="/autospy" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-adm-primary">Back to AutoSpy overview</Link>
    <MorningReportsV2 userId={user.id} scope={{ tenantId, rooftopId, oem: "CHEVROLET" }} loadList={loadList} loadReport={loadReport} />
  </SpyPage>;
}
