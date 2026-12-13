import { useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { MorningReportsV2 } from "@/components/autospy/MorningReportsV2";
import { SpyPage } from "@/components/autospy/ui";
import { useAuth } from "@/contexts/AuthContext";
import { useAutospyScope } from "@/hooks/useAutospyCapabilities";
import { supabase } from "@/integrations/supabase/client";
import type { RuntimeOem } from "@/lib/autospy/oemRuntime";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

// The route supplies the default-off capability gate. These authenticated
// reads bypass fixtures, persistent storage and the shared query cache.
export default function AutospyMorningReportsV2({ oem = "CHEVROLET" }: { oem?: RuntimeOem }) {
  const { user } = useAuth();
  const { tenantId, rooftopId } = useAutospyScope();
  const [searchParams] = useSearchParams();
  const selections = searchParams.getAll("report");
  // Missing means list. Empty, malformed or ambiguous selections fail closed;
  // they must never silently open a different report or the report list.
  const initialReportId = selections.length === 0 ? undefined :
    selections.length === 1 && UUID.test(selections[0]) ? selections[0].toLowerCase() : null;
  const loadList = useCallback(async (signal: AbortSignal): Promise<unknown> => {
    if (!user?.id || !tenantId || !rooftopId) throw Error("scope_unavailable");
    const { data, error } = await supabase.functions.invoke("autospy-morning-reports", {
      signal,
      body: { op: "morning_reports_list", tenantId, rooftopId, ...(oem === "CHEVROLET" ? {} : { oem }) },
    });
    if (error) throw Error("morning_reports_unavailable");
    return data;
  }, [user?.id, tenantId, rooftopId, oem]);
  const loadReport = useCallback(async (reportId: string, signal: AbortSignal): Promise<unknown> => {
    if (!user?.id || !tenantId || !rooftopId) throw Error("scope_unavailable");
    const { data, error } = await supabase.functions.invoke("autospy-morning-reports", {
      signal,
      body: { op: "morning_report_read", tenantId, rooftopId, reportId, ...(oem === "CHEVROLET" ? {} : { oem }) },
    });
    if (error) throw Error("morning_report_unavailable");
    return data;
  }, [user?.id, tenantId, rooftopId, oem]);
  if (!user?.id || !tenantId || !rooftopId) return null;
  return <SpyPage>
    <Link to="/autospy" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-adm-primary">Back to AutoSpy overview</Link>
    <MorningReportsV2 userId={user.id} scope={{ tenantId, rooftopId, oem }} initialReportId={initialReportId} loadList={loadList} loadReport={loadReport} />
  </SpyPage>;
}
