import { useMemo } from "react";
import { supabase } from "@/integrations/supabase/client";
import { createSameOriginAdminTransport, studioRouteEnabled, type AdminTransport } from "@/lib/marketpass/adminTransport";

const accessToken = async (): Promise<string | null> => (await supabase.auth.getSession()).data.session?.access_token ?? null;

/** The live transport, or null where the routes are not enabled: the screen then says "not connected" and probes nothing. */
export function useMarketpassTransport(override?: AdminTransport): AdminTransport | null {
  const live = !override && studioRouteEnabled();
  return useMemo(() => override ?? (live ? createSameOriginAdminTransport({ getAccessToken: accessToken }) : null), [override, live]);
}
