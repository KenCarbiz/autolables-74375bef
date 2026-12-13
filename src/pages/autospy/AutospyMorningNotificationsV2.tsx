import { useCallback } from "react";
import { Link } from "react-router-dom";
import { MorningNotificationsV2, type MorningNotificationSeenAction } from "@/components/autospy/MorningNotificationsV2";
import { SpyPage } from "@/components/autospy/ui";
import { useAuth } from "@/contexts/AuthContext";
import { useAutospyScope } from "@/hooks/useAutospyCapabilities";
import { supabase } from "@/integrations/supabase/client";

// The authenticated route supplies the independent, default-off capability gate.
// These requests remain isolated from fixture sources and persistent caches.
export default function AutospyMorningNotificationsV2() {
  const { user } = useAuth();
  const { tenantId, rooftopId } = useAutospyScope();
  const loadList = useCallback(async (signal: AbortSignal): Promise<unknown> => {
    if (!user?.id || !tenantId || !rooftopId) throw Error("scope_unavailable");
    const { data, error } = await supabase.functions.invoke("autospy-morning-notifications", {
      signal,
      body: { op: "morning_notifications_list", tenantId, rooftopId },
    });
    if (error) throw Error("morning_notifications_unavailable");
    return data;
  }, [user?.id, tenantId, rooftopId]);
  const markSeen = useCallback(async ({ reportId, itemVersion, commandId }: MorningNotificationSeenAction, signal: AbortSignal): Promise<unknown> => {
    if (!user?.id || !tenantId || !rooftopId) throw Error("scope_unavailable");
    const { data, error } = await supabase.functions.invoke("autospy-morning-notifications", {
      signal,
      body: { op: "morning_notification_seen", tenantId, rooftopId, reportId, itemVersion, commandId },
    });
    if (error) throw Error("morning_notification_seen_unavailable");
    return data;
  }, [user?.id, tenantId, rooftopId]);
  if (!user?.id || !tenantId || !rooftopId) return null;
  return <SpyPage>
    <Link to="/autospy" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-adm-primary">Back to AutoSpy overview</Link>
    <MorningNotificationsV2 userId={user.id} scope={{ tenantId, rooftopId, oem: "CHEVROLET" }} loadList={loadList} markSeen={markSeen} />
  </SpyPage>;
}
